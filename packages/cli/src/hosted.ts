// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import {
  CLOUD_ADDRESS,
  CLOUD_BRAIN_MODEL,
  CLOUD_KEY_STARTS,
  CLOUD_LIMITS,
  CLOUD_REFUSALS,
  FREE_CALL_HEADER,
  Voice,
  isRecord,
  scrubSecrets,
  toErrorMessage,
  tryParseJsonRecord,
  utf8Decode,
  type FindAsk,
  type FreeCallView,
  type Plans,
  type RefusalCode,
} from "@bluebox/core";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import { Duration, Effect } from "effect";
import { isSafeCloudAddress } from "./cloud-address.ts";
import { fingerprintOfThisMac } from "./this-mac.ts";

const KEY_FILE = "cloud-key.json";
const PICKED_VOICE_FILE = "picked-voice";
const KEY_SHAPE = new RegExp(`^${CLOUD_KEY_STARTS.api}[A-Za-z0-9_-]{16,200}$`);
const PLAIN_WORDS = /^[\x20-\x7e]{1,300}$/;
export const ANSWER_MS = 8_000;
export const ANSWER_IN_A_CALL_MS = 3_500;
const LINES_AT_ONCE = 4;
const IDLE_LINE_MS = 120_000;
const BUSY_TRIES = 4;
const BUSY_WAIT_MS = 250;
const MOST_REFUSAL_LETTERS = 4_000;

export const NO_KEY_MESSAGE = `Bluebox needs your Bluebox key for the voice, the ears and the brain: make one on ${CLOUD_ADDRESS}/account and enter it with "pnpm bluebox key add".`;

export const NOT_SAFE_MESSAGE = "The address of the hosted service must start with https://. Nothing was sent.";

export interface HostedAccess {
  readonly address: string;
  readonly key: string;
  readonly mac?: string;
}

export interface HostedVoiceEntry {
  readonly id: string;
  readonly name: string;
  readonly language: string;
  readonly createdAt: number;
  readonly kind: "ready" | "own";
  readonly line: string;
  readonly needsPlan?: true;
}

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface HostedMoney {
  readonly left: number;
  readonly hasPlan: boolean;
  readonly freeCall: FreeCallView | null;
}

export interface Ask {
  readonly method: "GET" | "POST" | "DELETE";
  readonly route: string;
  readonly body?: Uint8Array | string;
  readonly type?: string;
}

export interface HostedEngines {
  readonly address: string;
  readonly ask: (ask: Ask) => Promise<Readonly<Record<string, unknown>>>;
  readonly fetchFile: (ask: Ask) => Promise<Uint8Array>;
  readonly voices: () => Promise<readonly HostedVoiceEntry[]>;
  readonly money: () => Promise<HostedMoney | undefined>;
  readonly find: (asks: FindAsk) => Promise<Readonly<Record<string, unknown>>>;
  readonly speak: (text: string, voiceId: string, onSound: (pcm: Uint8Array) => void) => Promise<void>;
  readonly hear: (wav: Uint8Array, language?: string) => Promise<string>;
  readonly think: (messages: readonly ChatMessage[], mostTokens: number, onText: (text: string) => void, temperature?: number) => Promise<void>;
  readonly close: () => void;
}

export type TroubleCode = RefusalCode | "NO_KEY" | "NO_ANSWER";

const PASSING_TROUBLE: ReadonlySet<TroubleCode> = new Set(["NO_ANSWER", "PROVIDER_FAILED", "BUSY", "BAD_REQUEST", "TOO_LARGE"]);

export class HostedTrouble extends Error {
  readonly code: TroubleCode;

  constructor(code: TroubleCode, message: string) {
    super(message);
    this.name = "HostedTrouble";
    this.code = code;
  }

  get isRefusal(): boolean {
    return !PASSING_TROUBLE.has(this.code);
  }
}

export function isRefusal(error: unknown): boolean {
  return error instanceof HostedTrouble && error.isRefusal;
}

function keyFile(dataDir: string): string {
  return path.join(dataDir, KEY_FILE);
}

export function isBlueboxKey(key: string): boolean {
  return KEY_SHAPE.test(key);
}

export function saveHostedKey(dataDir: string, { address, key }: HostedAccess): void {
  writePrivateFile(keyFile(dataDir), `${JSON.stringify({ address, key }, undefined, 2)}\n`);
}

export function forgetHostedKey(dataDir: string): boolean {
  const had = fs.existsSync(keyFile(dataDir));
  fs.rmSync(keyFile(dataDir), { force: true });
  return had;
}

// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"
export function readPickedVoice(dataDir: string): string {
  return (readTextIfExists(path.join(dataDir, PICKED_VOICE_FILE)) ?? "").trim();
}

export function savePickedVoice(dataDir: string, voiceId: string): void {
  writePrivateFile(path.join(dataDir, PICKED_VOICE_FILE), `${voiceId}\n`);
}

export function isOutOfMoney(error: unknown): boolean {
  return error instanceof HostedTrouble && (error.code === "NO_MONEY" || error.code === "NO_PLAN" || error.code === "FREE_OVER");
}

export function hostedAddress(): string {
  return (process.env.BLUEBOX_CLOUD?.trim() || CLOUD_ADDRESS).replace(/\/+$/, "");
}

export function readHostedAccess(dataDir: string): HostedAccess | undefined {
  const given = process.env.BLUEBOX_KEY?.trim() ?? "";
  if (given !== "") {
    const address = hostedAddress();
    if (!isBlueboxKey(given)) throw new HostedTrouble("NO_KEY", `BLUEBOX_KEY is set, but it is not a Bluebox key. ${NO_KEY_MESSAGE}`);
    if (!isSafeCloudAddress(address)) throw new HostedTrouble("NO_KEY", NOT_SAFE_MESSAGE);
    return { address, key: given, mac: fingerprintOfThisMac(dataDir) };
  }
  const saved = tryParseJsonRecord(readTextIfExists(keyFile(dataDir)) ?? "");
  return typeof saved?.key === "string" && typeof saved.address === "string" && isBlueboxKey(saved.key) && isSafeCloudAddress(saved.address)
    ? { address: saved.address, key: saved.key, mac: fingerprintOfThisMac(dataDir) }
    : undefined;
}

export function chooseEngines(
  dataDir: string,
  askedForLocal: boolean,
): { readonly source: "LocalEngines" } | { readonly source: "HostedEngines"; readonly access: HostedAccess } {
  const access = askedForLocal ? undefined : readHostedAccess(dataDir);
  const source = Voice.engineSource(access !== undefined, askedForLocal);
  if (source === "LocalEngines") return { source };
  if (access === undefined || source === "NoEngines") throw new HostedTrouble("NO_KEY", NO_KEY_MESSAGE);
  return { source, access };
}

export function whyNoKey(dataDir: string): string {
  try {
    return readHostedAccess(dataDir) === undefined ? NO_KEY_MESSAGE : "";
  } catch (cause: unknown) {
    return toErrorMessage(cause);
  }
}

export function needHostedAccess(dataDir: string): HostedAccess {
  const chosen = chooseEngines(dataDir, false);
  if (chosen.source === "LocalEngines") throw new HostedTrouble("NO_KEY", NO_KEY_MESSAGE);
  return chosen.access;
}

function isRefusalCode(value: unknown): value is RefusalCode {
  return typeof value === "string" && Object.hasOwn(CLOUD_REFUSALS, value);
}

function codeForStatus(status: number): TroubleCode {
  if (status === 401) return "SIGN_IN";
  if (status === 402) return "NO_MONEY";
  if (status === 403) return "NOT_ALLOWED";
  if (status === 404) return "NOT_FOUND";
  if (status === 429) return "BUSY";
  return status >= 400 && status < 500 ? "BAD_REQUEST" : "NO_ANSWER";
}

const NO_ANSWER_MESSAGE = "The hosted service did not answer. Check your connection, then try again.";

function readTrouble(status: number, body: string): HostedTrouble {
  const answer = tryParseJsonRecord(body);
  const inner = isRecord(answer?.error) ? answer.error : answer;
  const code = [answer?.error, inner?.code, inner?.type].find(isRefusalCode) ?? codeForStatus(status);
  const said = typeof inner?.message === "string" && PLAIN_WORDS.test(inner.message) ? inner.message : undefined;
  return new HostedTrouble(
    code,
    code === "SIGN_IN"
      ? `Your Bluebox key does not work any more. Make a new one on ${CLOUD_ADDRESS}/account and enter it with "pnpm bluebox key add".`
      : scrubSecrets(said ?? (isRefusalCode(code) ? CLOUD_REFUSALS[code].message : NO_ANSWER_MESSAGE)).text,
  );
}

export function signsOf({ key, mac }: HostedAccess): Readonly<Record<string, string>> {
  return { authorization: `Bearer ${key}`, ...(mac === undefined ? {} : { [FREE_CALL_HEADER]: mac }) };
}

const FREE_ANSWERS: ReadonlySet<unknown> = new Set<Plans.FreeCallAnswer>(["ItIsThere", "ItIsUsedUp", "UsedUpForToday", "TooManyAtOnce", "NoFreeCalls"]);

export function readFreeCall(value: unknown): FreeCallView | null {
  return isRecord(value) && FREE_ANSWERS.has(value.answer) && typeof value.tries_left === "number"
    ? { answer: value.answer as Plans.FreeCallAnswer, triesLeft: value.tries_left }
    : null;
}

function asTrouble(cause: unknown): HostedTrouble {
  return cause instanceof HostedTrouble
    ? cause
    : new HostedTrouble("NO_ANSWER", `${NO_ANSWER_MESSAGE} (${scrubSecrets(toErrorMessage(cause)).text})`);
}

export async function thinkWhole(
  engines: Pick<HostedEngines, "think">,
  prompt: string,
  asked: string,
  mostTokens: number,
  temperature: number,
): Promise<string> {
  let answer = "";
  await engines.think(
    [
      { role: "system", content: prompt },
      { role: "user", content: asked },
    ],
    mostTokens,
    (part) => {
      answer += part;
    },
    temperature,
  );
  return answer;
}

export function connectHosted(access: HostedAccess, mostWaitMs: () => number = () => ANSWER_MS): HostedEngines {
  if (!isSafeCloudAddress(access.address)) throw new HostedTrouble("NO_KEY", NOT_SAFE_MESSAGE);
  const base = new URL(access.address);
  const transport = base.protocol === "https:" ? https : http;
  const lines = new transport.Agent({ keepAlive: true, maxSockets: LINES_AT_ONCE, timeout: IDLE_LINE_MS });
  const closing = new AbortController();

  const send = (ask: Ask, isSecondTry = false): Promise<http.IncomingMessage> =>
    new Promise((resolve, reject) => {
      const waitMs = mostWaitMs();
      const body = ask.body === undefined ? undefined : Buffer.from(ask.body);
      const request = transport.request(
        new URL(ask.route, base),
        {
          method: ask.method,
          agent: lines,
          signal: closing.signal,
          timeout: waitMs,
          headers: {
            ...signsOf(access),
            ...(ask.type === undefined ? {} : { "content-type": ask.type }),
            ...(body === undefined ? {} : { "content-length": String(body.byteLength) }),
          },
        },
        resolve,
      );
      request.on("timeout", () => request.destroy(new Error(`no answer for ${String(waitMs / 1000)} seconds`)));
      request.on("error", (cause: NodeJS.ErrnoException) => {
        const lineHadClosed = request.reusedSocket && (cause.code === "ECONNRESET" || cause.code === "EPIPE");
        if (lineHadClosed && !isSecondTry) resolve(send(ask, true));
        else reject(cause);
      });
      request.end(body);
    });

  const open = async (ask: Ask): Promise<http.IncomingMessage> => {
    for (let tries = 1; ; tries += 1) {
      const answer = await send(ask);
      if (answer.statusCode === 200) return answer;
      let body = "";
      for await (const part of answer as AsyncIterable<Buffer>) {
        if (body.length < MOST_REFUSAL_LETTERS) body += part.toString("utf8");
      }
      const trouble = readTrouble(answer.statusCode ?? 500, body);
      if (trouble.code !== "BUSY" || tries >= BUSY_TRIES) throw trouble;
      await Effect.runPromise(Effect.sleep(Duration.millis(BUSY_WAIT_MS * tries)));
    }
  };

  const reading = async (ask: Ask, read: (answer: http.IncomingMessage) => Promise<void>): Promise<void> => {
    try {
      await read(await open(ask));
    } catch (cause: unknown) {
      throw asTrouble(cause);
    }
  };

  const readFile = async (ask: Ask): Promise<Uint8Array> => {
    const parts: Buffer[] = [];
    await reading(ask, async (answer) => {
      for await (const part of answer as AsyncIterable<Buffer>) parts.push(part);
    });
    return new Uint8Array(Buffer.concat(parts));
  };

  const readAll = async (ask: Ask): Promise<Readonly<Record<string, unknown>>> => {
    const parsed = tryParseJsonRecord(utf8Decode(await readFile(ask)));
    if (parsed === undefined) throw new HostedTrouble("NO_ANSWER", "The hosted service gave an answer Bluebox does not understand.");
    return parsed;
  };

  return {
    address: access.address,
    ask: readAll,
    fetchFile: readFile,
    voices: async () => {
      const { data } = await readAll({ method: "GET", route: "/v1/voices" });
      return (Array.isArray(data) ? data : []).filter(isRecord).flatMap((voice) =>
        typeof voice.id === "string" && typeof voice.name === "string"
          ? {
              id: voice.id,
              name: voice.name,
              language: typeof voice.language === "string" ? voice.language : "en",
              createdAt: typeof voice.created_at === "number" ? voice.created_at : 0,
              kind: voice.kind === "ready" ? "ready" : "own",
              line: typeof voice.line === "string" ? voice.line : "",
              ...(voice.needs_plan === true ? { needsPlan: true as const } : {}),
            }
          : [],
      );
    },
    money: async () => {
      try {
        const { left_micros: left, plan, free_call: freeCall } = await readAll({ method: "GET", route: "/v1/left" });
        return typeof left === "number" ? { left, hasPlan: typeof plan === "string", freeCall: readFreeCall(freeCall) } : undefined;
      } catch (cause: unknown) {
        if (cause instanceof HostedTrouble && cause.code === "NOT_FOUND") return undefined;
        throw cause;
      }
    },
    find: (asks) => readAll({ method: "POST", route: "/v1/find", type: "application/json", body: JSON.stringify(asks) }),
    speak: (text, voiceId, onSound) =>
      reading(
        {
          method: "POST",
          route: "/tts/bytes",
          type: "application/json",
          body: JSON.stringify({
            transcript: text,
            voice: { mode: "id", id: voiceId },
            output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: CLOUD_LIMITS.speechSampleRate },
          }),
        },
        async (answer) => {
          let odd = Buffer.alloc(0);
          for await (const part of answer as AsyncIterable<Buffer>) {
            const sound = odd.length === 0 ? part : Buffer.concat([odd, part]);
            const whole = sound.length - (sound.length % 2);
            odd = Buffer.from(sound.subarray(whole));
            if (whole > 0) onSound(sound.subarray(0, whole));
          }
        },
      ),
    hear: async (wav, language = "en") => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "said.wav");
      form.append("language", language.slice(0, 2));
      const sent = new Response(form);
      const { text } = await readAll({
        method: "POST",
        route: "/v1/audio/transcriptions",
        type: sent.headers.get("content-type") ?? "",
        body: new Uint8Array(await sent.arrayBuffer()),
      });
      return typeof text === "string" ? text.trim() : "";
    },
    think: (messages, mostTokens, onText, temperature = 0.7) =>
      reading(
        {
          method: "POST",
          route: "/v1/chat/completions",
          type: "application/json",
          body: JSON.stringify({ model: CLOUD_BRAIN_MODEL, messages, max_tokens: mostTokens, temperature, stream: true }),
        },
        async (answer) => {
          let waiting = "";
          let ended = false;
          const words = new TextDecoder();
          for await (const part of answer as AsyncIterable<Buffer>) {
            waiting += words.decode(part, { stream: true });
            const rows = waiting.split("\n");
            waiting = rows.pop() ?? "";
            for (const row of rows) {
              const said = readThought(row);
              if (said.ended) ended = true;
              if (said.text !== "") onText(said.text);
            }
          }
          const last = readThought(waiting);
          if (last.text !== "") onText(last.text);
          if (!ended && !last.ended) throw new HostedTrouble("NO_ANSWER", "The answer of the brain broke off.");
        },
      ),
    close: () => {
      closing.abort();
      lines.destroy();
    },
  };
}

function readThought(row: string): { readonly text: string; readonly ended: boolean } {
  const data = /^data:\s?(.*)$/.exec(row.trim())?.[1]?.trim() ?? "";
  if (data === "[DONE]") return { text: "", ended: true };
  const parsed = data === "" ? undefined : tryParseJsonRecord(data);
  if (parsed?.error !== undefined) throw readTrouble(500, data);
  const choice: unknown = Array.isArray(parsed?.choices) ? parsed.choices[0] : undefined;
  if (!isRecord(choice)) return { text: "", ended: false };
  const text = isRecord(choice.delta) && typeof choice.delta.content === "string" ? choice.delta.content : "";
  return { text, ended: typeof choice.finish_reason === "string" };
}
