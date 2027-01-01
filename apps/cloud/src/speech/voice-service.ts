import { CLOUD_LIMITS } from "@bluebox/core";
import { serviceAddress, type Env } from "../env.vibe";

const DELETE_MS = 10_000;
const NOT_THERE = 404;
const TOO_MANY = 429;
const WRONG_REQUESTS: readonly number[] = [400, 422];
const TOO_MANY_AT_ONCE = "concurrency_limited";
const NOTHING_LEFT = "quota_exceeded";
const BY_NAME = "name=";
const MOST_LISTED = "100";

const ENGINES = {
  cartesia: {
    headers: { "cartesia-version": "2026-08-14" },
    planned: (name: string) => `${BY_NAME}${name}`,
    copying: () => ({ access: "private" }),
    speaking: (id: string) => ({ model_id: "sonic-3.6", voice: { id } }),
    goneAlready: true,
    fullAt: 429,
  },
  own: {
    headers: {},
    planned: () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    copying: (id: string) => ({ id }),
    speaking: (id: string) => ({ voice: { mode: "id", id } }),
    goneAlready: false,
    fullAt: 503,
  },
} as const;

type Kind = keyof typeof ENGINES;

interface Service {
  readonly kind: Kind;
  readonly address: string;
  readonly key: string;
}

export class VoiceServiceIsFull extends Error {}

export class VoiceIsGone extends Error {}

export class RequestIsWrong extends Error {}

export interface Sound {
  readonly next: () => Promise<Uint8Array | undefined>;
  readonly stop: () => void;
}

/** @throws {never} */
function isKind(kind: string): kind is Kind {
  return Object.hasOwn(ENGINES, kind);
}

/** @throws {never} */
function serviceOf(env: Env): Service | undefined {
  const { CLOUD_VOICE_KIND: kind = "", CLOUD_VOICE_KEY: key = "" } = env;
  const address = serviceAddress(env.CLOUD_VOICE_API ?? "");
  return isKind(kind) && address !== undefined && key !== "" ? { kind, address, key } : undefined;
}

/** @throws {never} */
export function hasVoiceService(env: Env): boolean {
  return serviceOf(env) !== undefined;
}

function serviceHere(env: Env): Service {
  const service = serviceOf(env);
  if (service === undefined) {
    throw new Error("The voice service is not set up");
  }
  return service;
}

// spec/cloud/voices.md, "Story: Speak with my own copied voice / A copied voice belongs to one account, and a removed voice never comes back"
function idThere(service: Service, copy: string): string {
  const [kind, id = ""] = copy.split(":");
  if (kind !== service.kind || id === "") {
    throw new VoiceIsGone("This copy was made at another voice service");
  }
  return id;
}

async function ask(
  service: Service,
  method: "GET" | "POST" | "DELETE",
  path: string,
  signal: AbortSignal,
  body?: string | FormData,
): Promise<Response> {
  return fetch(`${service.address}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${service.key}`,
      ...ENGINES[service.kind].headers,
      ...(typeof body === "string" ? { "content-type": "application/json" } : {}),
    },
    redirect: "manual",
    signal,
    ...(body === undefined ? {} : { body }),
  });
}

async function codeOf(answer: Response): Promise<unknown> {
  const said: unknown = await answer.json().catch(() => undefined);
  return typeof said === "object" && said !== null && "error_code" in said ? said.error_code : undefined;
}

// spec/cloud/money.md, "Story: Pay first, then use / A full voice service is asked again for a few seconds, and then it costs nobody anything"
async function answered(service: Service, answer: Response): Promise<Response> {
  if (answer.ok) return answer;
  const { status } = answer;
  const code = await codeOf(answer);
  const isFull = status === TOO_MANY || status === ENGINES[service.kind].fullAt || code === TOO_MANY_AT_ONCE;
  throw isFull && code !== NOTHING_LEFT
    ? new VoiceServiceIsFull("The voice service is full")
    : new Error(`The voice service answered ${String(status)}`);
}

// spec/cloud/voices.md, "Story: Speak with my own copied voice / A copy whose answer got lost is found again and deleted"
export function planCopy(env: Env, name: string): string {
  const { kind } = serviceHere(env);
  return `${kind}:${ENGINES[kind].planned(name)}`;
}

export async function makeCopy(
  env: Env,
  copy: { readonly planned: string; readonly clip: Uint8Array<ArrayBuffer>; readonly name: string; readonly language: string },
  signal: AbortSignal,
): Promise<string> {
  const service = serviceHere(env);
  const form = new FormData();
  form.append("clip", new Blob([copy.clip], { type: "audio/wav" }), "clip.wav");
  form.append("name", copy.name);
  form.append("language", copy.language);
  const more = ENGINES[service.kind].copying(idThere(service, copy.planned));
  for (const [name, value] of Object.entries(more)) form.append(name, value);
  const answer = await answered(service, await ask(service, "POST", "/voices/clone", signal, form));
  const { id } = (await answer.json()) as { readonly id?: unknown };
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw new Error("The voice service gave no voice");
  }
  return `${service.kind}:${id}`;
}

async function findByName(service: Service, name: string, signal: AbortSignal): Promise<readonly string[]> {
  const asked = new URLSearchParams({ q: name, is_owner: "true", limit: MOST_LISTED });
  const list = (await (await answered(service, await ask(service, "GET", `/voices?${asked.toString()}`, signal))).json()) as {
    readonly data?: unknown;
    readonly has_more?: unknown;
  };
  if (!Array.isArray(list.data)) {
    throw new Error("The voice service gave no list");
  }
  const found = (list.data as readonly { readonly id?: unknown; readonly name?: unknown }[]).flatMap((voice) =>
    voice.name === name && typeof voice.id === "string" ? [voice.id] : [],
  );
  if (found.length === 0 && list.has_more === true) {
    throw new Error("The voice service gave only a part of its list");
  }
  return found;
}

export async function deleteCopy(env: Env, copy: string): Promise<void> {
  const service = serviceHere(env);
  const signal = AbortSignal.timeout(DELETE_MS);
  const known = idThere(service, copy);
  const ids = known.startsWith(BY_NAME) ? await findByName(service, known.slice(BY_NAME.length), signal) : [known];
  for (const id of ids) {
    const answer = await ask(service, "DELETE", `/voices/${encodeURIComponent(id)}`, signal);
    if (answer.status === NOT_THERE && ENGINES[service.kind].goneAlready) {
      await answer.body?.cancel();
    } else {
      await (await answered(service, answer)).body?.cancel();
    }
  }
}

export interface Begun {
  heard: number;
  asked: number;
  trouble?: unknown;
}

// spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
export async function startCounted(
  env: Env,
  asked: Parameters<typeof startSound>[1] & { readonly letters: number },
  begun: Begun,
  signal: AbortSignal,
): Promise<Sound> {
  begun.asked += asked.letters;
  try {
    return await startSound(env, asked, signal);
  } catch (cause: unknown) {
    if (!signal.aborted) {
      begun.asked -= asked.letters;
      begun.trouble = cause;
    }
    throw cause;
  }
}

export async function voiceIsThere(env: Env, copy: string): Promise<boolean> {
  const service = serviceHere(env);
  const answer = await ask(service, "GET", `/voices/${encodeURIComponent(idThere(service, copy))}`, AbortSignal.timeout(DELETE_MS));
  await answer.body?.cancel();
  return answer.ok;
}

export async function startSound(
  env: Env,
  asked: { readonly voice: string; readonly text: string; readonly language: string },
  signal: AbortSignal,
): Promise<Sound> {
  const service = serviceHere(env);
  const body = JSON.stringify({
    transcript: asked.text,
    ...ENGINES[service.kind].speaking(idThere(service, asked.voice)),
    output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: CLOUD_LIMITS.speechSampleRate },
    language: asked.language,
  });
  const given = await ask(service, "POST", "/tts/bytes", signal, body);
  if (given.status === NOT_THERE || WRONG_REQUESTS.includes(given.status)) {
    await given.body?.cancel();
    throw given.status === NOT_THERE ? new VoiceIsGone("The voice service has no such voice") : new RequestIsWrong("The voice service calls this request wrong");
  }
  const answer = await answered(service, given);
  const reader = answer.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  return {
    next: async () => (await reader?.read())?.value,
    stop: () => {
      reader?.cancel().catch(() => undefined);
    },
  };
}
