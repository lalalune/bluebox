import { Effect } from "effect";
import type { Env } from "../src/env.vibe";
import { standIn, type Heard, type Said, type StandIn } from "./stand-in.ts";

export type BrainMood =
  | "well"
  | "refuses"
  | "has an empty account"
  | "lost the model"
  | "only thinks"
  | "stops before a word"
  | "is slow"
  | "thinks for long"
  | "never ends"
  | "breaks halfway"
  | "says that it broke"
  | "forgets the end"
  | "forgets to count"
  | "counts too much"
  | "does not stream";

export const BRAIN_KEY = "fake-brain-key";
export const BRAIN_SAYS = "Sí, three o’clock works. See you then.";

const MODEL = "gpt-oss-120b";
const AT_CLOUDFLARE = `@cf/openai/${MODEL}`;
const HIDDEN_THOUGHT = "secret thought: the table is free";
const ROLES = ["system", "developer", "user", "assistant", "tool"];
const KNOWN = [
  "model",
  "messages",
  "max_completion_tokens",
  "max_tokens",
  "stream",
  "reasoning_effort",
  "reasoning_format",
  "temperature",
  "top_p",
  "stop",
];
const KNOWN_AT_CLOUDFLARE = ["messages", "max_tokens", "stream", "stream_options", "reasoning_effort", "temperature", "top_p", "stop"];
const THINKS_FOR: Readonly<Record<string, number>> = { none: 0, minimal: 5, low: 20, medium: 150, high: 400, xhigh: 800, max: 1_600 };
const EFFORTS = Object.keys(THINKS_FOR);
const FRAME_TOKENS = 70;
const PIECE_BYTES = 31;
const EVENTS = "text/event-stream; charset=utf-8";

type Messages = readonly { readonly role: string; readonly content: string }[];

interface Asks {
  readonly model?: string;
  readonly messages?: Messages;
  readonly max_completion_tokens?: number;
  readonly max_tokens?: number;
  readonly stream?: boolean;
  readonly reasoning_effort?: string;
  readonly reasoning_format?: string;
  readonly top_p?: number;
  readonly stream_options?: { readonly include_usage?: boolean };
}

export interface FakeCerebras extends StandIn {
  readonly asked: readonly Asks[];
  readonly answered: () => number;
  readonly feel: (mood: BrainMood) => void;
  readonly say: (answer: (messages: Messages) => string) => void;
}

export function brainVars(brain: FakeCerebras): Readonly<Record<string, string>> {
  return { CLOUD_BRAIN_KIND: "cerebras", CLOUD_BRAIN_API: `${brain.url}/v1`, CLOUD_BRAIN_KEY: BRAIN_KEY };
}

export function cloudflareVars(brain: FakeCerebras): Readonly<Record<string, string>> {
  return { CLOUD_BRAIN_KIND: "cloudflare", CLOUD_SPEECH_API: brain.url };
}

export function bindingTo(brain: FakeCerebras): NonNullable<Env["AI"]> {
  return {
    run: async (model, input, options) => {
      const body = JSON.stringify(input);
      const response = await fetch(`${brain.url}/${model}`, { method: "POST", body, signal: options?.signal ?? null });
      if (!response.ok) throw new Error("InferenceUpstreamError");
      return response.headers.get("content-type") === "application/json" ? response.json() : response.body;
    },
  };
}

export function tokensIn(messages: readonly { readonly content: string }[]): number {
  return FRAME_TOKENS + Math.ceil(messages.reduce((sum, { content }) => sum + Buffer.byteLength(content), 0) / 4);
}

const USUAL_LENGTH = BRAIN_SAYS.split(" ").length;

export const TOKENS_OUT = (THINKS_FOR.medium ?? 0) + USUAL_LENGTH;
export const TOKENS_OUT_AT_CLOUDFLARE = (THINKS_FOR.low ?? 0) + USUAL_LENGTH;

interface Answer {
  readonly words: readonly string[];
  readonly reason: "stop" | "length";
  readonly thought: number;
  readonly out: number;
}

function sayIt(says: string, { max_completion_tokens: newest, max_tokens: older, reasoning_effort: effort = "medium" }: Asks, feeling: BrainMood): Answer {
  const all = says.split(" ");
  const most = newest ?? older ?? Infinity;
  const thought = Math.min(feeling === "only thinks" ? Infinity : (THINKS_FOR[effort] ?? 0), most);
  if (feeling === "stops before a word") return { words: [], reason: "stop", thought, out: thought };
  const words = all.slice(0, most - thought);
  return { words: words.map((word, at) => (at === 0 ? word : ` ${word}`)), reason: words.length < all.length ? "length" : "stop", thought, out: thought + words.length };
}

function refuse(status: number, type: string, param: string, code: string, message: string, rest: object = {}): Said {
  return { status, body: JSON.stringify({ message, type, param, code, ...rest }) };
}

function wrongFormat(message: string): Said {
  return refuse(400, "invalid_request_error", "validation_error", "wrong_api_format", message);
}

const REFUSALS = {
  refuses: refuse(429, "too_many_tokens_error", "quota", "token_quota_exceeded", "Tokens per minute limit exceeded - too many tokens processed."),
  "has an empty account": { status: 402, body: "" },
  "lost the model": refuse(404, "not_found_error", "model", "model_not_found", "Model does not exist or you do not have access to it."),
} as const;

function whatIsWrong({ messages = [], max_tokens: old, max_completion_tokens: most, reasoning_effort: effort = "medium", ...asks }: Asks): Said | undefined {
  if (old !== undefined && most !== undefined) {
    return refuse(400, "invalid_request_error", "max_tokens", "wrong_api_format", 'Setting "max_tokens" and "max_completion_tokens" at the same time is not supported.', { id: "" });
  }
  if (messages.length === 0) return wrongFormat("messages: List should have at least 1 item after validation, not 0");
  const at = messages.findIndex(({ role, content }) => !ROLES.includes(role) || typeof content !== "string");
  if (at >= 0) {
    return wrongFormat(`messages.${String(at)}: Input tag '${messages[at]?.role ?? ""}' found using 'role' does not match any of the expected tags: ${ROLES.map((role) => `'${role}'`).join(", ")}`);
  }
  if (!EFFORTS.includes(effort)) return wrongFormat("reasoning_effort: Input should be 'none', 'minimal', 'low', 'medium', 'high', 'xhigh' or 'max'");
  const unknown = Object.keys(asks).find((name) => !KNOWN.includes(name));
  return unknown === undefined ? undefined : wrongFormat(`${unknown}: property '${unknown}' is unsupported`);
}

export async function startCerebras(port = 0): Promise<FakeCerebras> {
  const asked: Asks[] = [];
  let mood: BrainMood = "well";
  let answered = 0;
  let thinkOf: (messages: Messages) => string = () => BRAIN_SAYS;
  const answerTo = (asks: Asks, feeling: BrainMood) => sayIt(thinkOf(asks.messages ?? []), asks, feeling);

  const usage = ({ messages = [] }: Asks, { thought, out }: Answer, feeling: BrainMood) => {
    const answeredTokens = feeling === "counts too much" ? 1_000_000 : out;
    return {
      total_tokens: tokensIn(messages) + answeredTokens,
      completion_tokens: answeredTokens,
      completion_tokens_details: { accepted_prediction_tokens: 0, rejected_prediction_tokens: 0, reasoning_tokens: thought },
      prompt_tokens: tokensIn(messages),
      prompt_tokens_details: { cached_tokens: 0 },
    };
  };

  const about = (object: string) => ({ created: 1, model: MODEL, system_fingerprint: "fp_secret", object });
  const time = { time_info: { created: 1.5, queue_time: 0.002, prompt_time: 0.001, completion_time: 0.03, total_time: 0.04 } };

  function* lines(asks: Asks, feeling: BrainMood): Generator<string> {
    const answer = answerTo(asks, feeling);
    const line = (delta: object, reason?: string, rest: object = {}) =>
      `data: ${JSON.stringify({ id: "chatcmpl-secret", choices: [{ delta, ...(reason === undefined ? {} : { finish_reason: reason }), index: 0 }], ...about("chat.completion.chunk"), ...rest })}\n\n`;
    const thinks = asks.reasoning_format === "hidden" ? {} : { reasoning: HIDDEN_THOUGHT };
    yield line({ role: "assistant" });
    if (answer.thought > 0) yield line(thinks) + line(thinks);
    for (const [at, content] of answer.words.entries()) {
      if (at === 3 && feeling === "breaks halfway") throw new Error("Cerebras broke off");
      if (at === 3 && feeling === "says that it broke") yield `data: ${JSON.stringify({ error: { message: "secret trouble", code: "internal" } })}\n\n`;
      if (at === 3 && feeling === "forgets the end") return;
      yield line({ content });
    }
    yield line({}, answer.reason, feeling === "forgets to count" ? {} : { usage: usage(asks, answer, feeling), ...time });
    yield "data: [DONE]\n\n";
  }

  const whole = (asks: Asks, feeling: BrainMood): string => {
    const answer = answerTo(asks, feeling);
    const thinks = asks.reasoning_format === "hidden" ? {} : { reasoning: HIDDEN_THOUGHT };
    const message = { ...(answer.words.length === 0 ? {} : { content: answer.words.join("") }), ...thinks, role: "assistant" };
    const choices = [{ finish_reason: answer.reason, index: 0, message }];
    return JSON.stringify({ id: "chatcmpl-secret", choices, ...about("chat.completion"), usage: usage(asks, answer, feeling), ...time });
  };

  async function* stream(said: Iterable<string>, feeling: BrainMood): AsyncGenerator<Uint8Array> {
    for (const line of said) {
      const bytes = Buffer.from(line);
      for (let at = 0; at < bytes.length; at += PIECE_BYTES) yield bytes.subarray(at, at + PIECE_BYTES);
      const waits = (feeling === "thinks for long" && !line.includes("content")) || (feeling === "never ends" && line.includes("three"));
      while (waits && mood === feeling) await Effect.runPromise(Effect.sleep("100 millis"));
      if (feeling === "is slow") await Effect.runPromise(Effect.sleep("100 millis"));
      if (feeling === "breaks halfway") await Effect.runPromise(Effect.sleep("20 millis"));
    }
    answered += 1;
  }

  function* linesAtCloudflare(asks: Asks, feeling: BrainMood): Generator<string> {
    const answer = answerTo(asks, feeling);
    const counts = asks.stream_options?.include_usage === true && feeling !== "forgets to count";
    const since = (asked: number, out: number) =>
      counts ? { usage: { prompt_tokens: asked, completion_tokens: out, total_tokens: asked + out, prompt_tokens_details: { cached_tokens: 0 }, neurons: 0.5 } } : {};
    const line = (rest: object) =>
      `data: ${JSON.stringify({ id: "chatcmpl-secret", object: "chat.completion.chunk", created: 1, model: AT_CLOUDFLARE, ...rest, p: "xyl6pf8ih" })}\n\n`;
    const choice = (delta: object, out: number, reason: string | null = null) =>
      line({ choices: [{ index: 0, delta, logprobs: null, finish_reason: reason, token_ids: null }], ...since(0, out) });
    yield line({ choices: [{ index: 0, delta: { role: "assistant", content: "" }, logprobs: null, finish_reason: null }], ...since(tokensIn(asks.messages ?? []), 0) });
    if (answer.thought > 0) yield choice({ reasoning: HIDDEN_THOUGHT, reasoning_content: HIDDEN_THOUGHT }, answer.thought);
    for (const [at, content] of answer.words.entries()) {
      if (at === 3 && feeling === "breaks halfway") throw new Error("Cloudflare broke off");
      if (at === 3 && feeling === "says that it broke") yield `data: ${JSON.stringify({ error: { message: "secret trouble" } })}\n\n`;
      if (at === 3 && feeling === "forgets the end") return;
      yield choice({ content }, 1);
    }
    yield choice({}, 0, answer.reason);
    if (counts) {
      yield line({ choices: [], ...since(0, 0) });
      yield `data: ${JSON.stringify({ response: "", usage: usage(asks, answer, feeling) })}\n\n`;
    }
    yield "data: [DONE]\n\n";
  }

  const answerAtCloudflare = (asks: Asks): Said => {
    const { messages = [], max_tokens: most = 256, reasoning_effort: effort = "medium", top_p: topP = 1, stream: streams } = asks;
    const isKnown = Object.keys(asks).every((name) => KNOWN_AT_CLOUDFLARE.includes(name));
    if (messages.length === 0 || !Number.isInteger(most) || !EFFORTS.includes(effort) || topP < 0.001 || !isKnown || streams !== true) {
      return wrongFormat("invalid_input");
    }
    if (mood !== "does not stream") return { type: "text/event-stream", body: stream(linesAtCloudflare(asks, mood), mood) };
    answered += 1;
    const answer = answerTo(asks, mood);
    const message = { role: "assistant", content: answer.words.join(""), reasoning_content: HIDDEN_THOUGHT };
    return { body: JSON.stringify({ id: "secret", choices: [{ index: 0, message, finish_reason: answer.reason }], usage: usage(asks, answer, mood) }) };
  };

  const server = await standIn(({ method, path, body, bearer }: Heard) => {
    if (method === "POST" && path === `/${AT_CLOUDFLARE}`) {
      const asks = JSON.parse(body.toString("utf8")) as Asks;
      asked.push({ model: AT_CLOUDFLARE, ...asks });
      return mood === "refuses" ? refuse(429, "invalid_request_error", "", "3040", "Capacity temporarily exceeded, please try again.") : answerAtCloudflare(asks);
    }
    if (method !== "POST" || path !== "/v1/chat/completions") return { status: 404, type: "text/plain; charset=utf-8", body: "" };
    if (bearer !== BRAIN_KEY) return refuse(401, "invalid_request_error", "api_key", "wrong_api_key", "Wrong API Key");
    const asks = JSON.parse(body.toString("utf8")) as Asks;
    asked.push(asks);
    if (mood === "refuses" || mood === "has an empty account" || mood === "lost the model") return REFUSALS[mood];
    if (asks.model !== MODEL) return REFUSALS["lost the model"];
    const wrong = whatIsWrong(asks);
    if (wrong !== undefined) return wrong;
    if (asks.stream === true) return { type: EVENTS, body: stream(lines(asks, mood), mood) };
    answered += 1;
    return { body: whole(asks, mood) };
  }, port);
  return {
    ...server,
    asked,
    answered: () => answered,
    feel: (next) => {
      mood = next;
    },
    say: (next) => {
      thinkOf = next;
    },
  };
}
