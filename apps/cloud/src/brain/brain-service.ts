import { answerAndThinkingTokens, brainTrouble, effortOf, pickedBrainIsReady, type Effort } from "../../gen/cloud__brain.ts";
import { serviceAddress, type Env } from "../env.vibe";
import { askModel, hasModels } from "../speech/model.ts";

const CEREBRAS_MODEL = "gpt-oss-120b";
const CLOUDFLARE_MODEL = "@cf/openai/gpt-oss-120b";
const CLOUDFLARE_LEAST_TOP_P = 0.001;
const LAST_LINE = "[DONE]";
const EFFORTS: Readonly<Record<Effort, string>> = { LittleEffort: "low", MediumEffort: "medium" };
const WHAT_STOPS = "Calls say goodbye at once, and nobody is charged.";
const EMPTY = 402;
const NO_MODEL = 404;
const WRONG_QUESTIONS: readonly number[] = [400, 413, 422];

export class QuestionIsWrong extends Error {}

// spec/cloud/brain.md, "Story: Let my calls think with the same key / When only the owner can bring the brain back, a call ends with a goodbye and the owner is told at once"
export class BrainNeedsOwner extends Error {
  readonly note: string;

  constructor(status: number) {
    super(`The brain answered ${String(status)}`);
    this.note =
      status === EMPTY
        ? `The account at Cerebras is empty. ${WHAT_STOPS} Put money in at https://cloud.cerebras.ai.`
        : status === NO_MODEL
          ? `Cerebras does not have ${CEREBRAS_MODEL} any more. ${WHAT_STOPS} Look at https://inference-docs.cerebras.ai, or pick Cloudflare as CLOUD_BRAIN_KIND.`
          : `Cerebras does not take our key any more. ${WHAT_STOPS} Put a new one in as CLOUD_BRAIN_KEY.`;
  }
}

export interface Message {
  readonly role: "system" | "developer" | "user" | "assistant";
  readonly content: string;
}

export interface Question {
  readonly messages: readonly Message[];
  readonly answerTokens: number;
  readonly wishes: { readonly temperature?: number; readonly top_p?: number; readonly stop?: string | readonly string[] };
}

export interface Piece {
  readonly words: string;
  readonly reason: string | undefined;
  readonly tokens: { readonly asked: number; readonly answered: number } | undefined;
}

export interface Thought {
  readonly next: () => Promise<Piece | undefined>;
  readonly stop: () => void;
}

interface Said {
  readonly content?: unknown;
}

interface Chunk {
  readonly choices?: readonly { readonly delta?: Said; readonly message?: Said; readonly finish_reason?: unknown }[];
  readonly usage?: { readonly prompt_tokens?: unknown; readonly completion_tokens?: unknown } | null;
  readonly error?: unknown;
}

/** @throws {never} */
function addressOf(env: Env): string | undefined {
  return serviceAddress((env.CLOUD_BRAIN_API ?? "").replace(/\/v1$/, ""));
}

// spec/cloud/brain.md, "Story: Let my calls think with the same key / The owner picks who runs the brain, and nothing changes over by itself"
/** @throws {never} */
export function hasBrain(env: Env): boolean {
  const { CLOUD_BRAIN_KIND: picked = "", CLOUD_BRAIN_KEY: key = "" } = env;
  return pickedBrainIsReady(picked, hasModels(env), addressOf(env) !== undefined && key !== "");
}

/** @throws {never} */
function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function pieceOf({ choices, usage, error }: Chunk): Piece {
  if (error !== undefined) throw new Error("The brain broke off");
  const { delta, message, finish_reason: reason } = choices?.[0] ?? {};
  const { content } = delta ?? message ?? {};
  const { prompt_tokens: asked, completion_tokens: answered } = usage ?? {};
  return {
    words: typeof content === "string" ? content : "",
    reason: typeof reason === "string" ? reason : undefined,
    tokens: isCount(asked) && isCount(answered) ? { asked, answered } : undefined,
  };
}

function readLine(line: string): Piece | undefined {
  const data = /^data:\s*(.*?)\s*$/.exec(line)?.[1] ?? "";
  return data === "" || data === LAST_LINE ? undefined : pieceOf(JSON.parse(data) as Chunk);
}

async function askCerebras(env: Env, { messages, answerTokens, wishes }: Question, signal: AbortSignal): Promise<unknown> {
  const answer = await fetch(`${addressOf(env) ?? ""}/v1/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.CLOUD_BRAIN_KEY ?? ""}`, "content-type": "application/json" },
    redirect: "manual",
    signal,
    body: JSON.stringify({
      ...wishes,
      model: CEREBRAS_MODEL,
      messages,
      max_completion_tokens: answerAndThinkingTokens(answerTokens),
      reasoning_effort: EFFORTS[effortOf("cerebras")],
      reasoning_format: "hidden",
      stream: true,
    }),
  });
  if (!answer.ok) {
    await answer.body?.cancel();
    throw brainTrouble(answer.status) === "OnlyTheOwnerCanHelp"
      ? new BrainNeedsOwner(answer.status)
      : new (WRONG_QUESTIONS.includes(answer.status) ? QuestionIsWrong : Error)(`The brain answered ${String(answer.status)}`);
  }
  return answer.body;
}

async function askCloudflare(env: Env, { messages, answerTokens, wishes }: Question, signal: AbortSignal): Promise<unknown> {
  const { top_p: topP } = wishes;
  const input = {
    ...wishes,
    ...(topP === undefined ? {} : { top_p: Math.max(topP, CLOUDFLARE_LEAST_TOP_P) }),
    messages,
    max_tokens: answerAndThinkingTokens(answerTokens),
    reasoning_effort: EFFORTS[effortOf("cloudflare")],
    stream: true,
    stream_options: { include_usage: true },
  };
  return askModel(env, CLOUDFLARE_MODEL, input, signal);
}

function readStream(stream: ReadableStream<Uint8Array>): Thought {
  const reader = stream.getReader();
  const letters = new TextDecoder();
  const lines: string[] = [];
  let begun = "";
  let isOver = false;
  return {
    next: async () => {
      for (;;) {
        for (let line = lines.shift(); line !== undefined; line = lines.shift()) {
          const piece = readLine(line);
          if (piece !== undefined) return piece;
        }
        if (isOver) return undefined;
        const { value, done } = await reader.read();
        isOver = done;
        lines.push(...(begun + letters.decode(value, { stream: !done })).split("\n"));
        begun = done ? "" : (lines.pop() ?? "");
      }
    },
    stop: () => {
      reader.cancel().catch(() => undefined);
    },
  };
}

function readWhole(answer: object): Thought {
  const pieces = [pieceOf(answer)];
  return { next: () => Promise.resolve(pieces.shift()), stop: () => undefined };
}

export async function startThought(env: Env, question: Question, signal: AbortSignal): Promise<Thought> {
  if (!hasBrain(env)) {
    throw new Error("The brain is not set up");
  }
  const answer = await (env.CLOUD_BRAIN_KIND === "cloudflare" ? askCloudflare : askCerebras)(env, question, signal);
  if (answer instanceof ReadableStream) return readStream(answer as ReadableStream<Uint8Array>);
  if (typeof answer !== "object" || answer === null) throw new Error("The brain gave no answer");
  return readWhole(answer);
}
