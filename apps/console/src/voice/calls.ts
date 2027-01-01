// spec/cloud/voices.md, "Story: Speak with my own copied voice"
import type { SpeakAsk, VoicesView } from "@bluebox/core";
import { createResource } from "../resource.ts";
import { callCloud, isVoices, readRefusal, type Reply } from "../cloud/client.ts";
import { withTimeout } from "../timeout.ts";

const COPY_TIMEOUT_MS = 180_000;
const SPEAK_TIMEOUT_MS = 90_000;

export const voices = createResource<Reply<VoicesView> | null>(null, (signal) => callCloud("GET /api/cloud/voices", { signal }));

export function showVoices(gives: VoicesView): void {
  voices.set({ ok: true, gives });
}

function lost(message: string): Reply<never> {
  return { ok: false, refusal: { error: "NO_ANSWER", message } };
}

async function send(path: string, init: RequestInit, timeoutMs: number, lostWords: string): Promise<Reply<Response>> {
  try {
    const response = await fetch(path, {
      method: "POST",
      ...init,
      headers: { "x-bluebox": "1", ...(init.headers as Readonly<Record<string, string>> | undefined) },
      signal: withTimeout(undefined, timeoutMs) ?? null,
    });
    if (response.ok) return { ok: true, gives: response };
    const refusal = readRefusal((await response.json()) as unknown);
    return refusal === undefined ? lost(lostWords) : { ok: false, refusal };
  } catch {
    return lost(lostWords);
  }
}

const LOST_COPY = "No answer came, so we do not know if your voice was made. Check your connection, then reload this page and look.";
const LOST_SOUND = "No answer came. Check your connection, then try again.";

export async function copyVoice(asks: {
  readonly file: Blob;
  readonly sentenceId: string;
  readonly name: string;
  readonly replaces: string | null;
}): Promise<Reply<VoicesView>> {
  const body = new FormData();
  body.set("file", asks.file, "voice.wav");
  body.set("sentenceId", asks.sentenceId);
  body.set("name", asks.name);
  body.set("agree", "yes");
  if (asks.replaces !== null) body.set("replaces", asks.replaces);
  const reply = await send("/api/cloud/voices", { body }, COPY_TIMEOUT_MS, LOST_COPY);
  if (!reply.ok) return reply;
  const gives = (await reply.gives.json().catch(() => null)) as unknown;
  return isVoices(gives) ? { ok: true, gives } : lost(LOST_COPY);
}

export async function previewVoice(id: string): Promise<Reply<Blob>> {
  const reply = await send(`/api/cloud/voices/${encodeURIComponent(id)}/preview`, {}, SPEAK_TIMEOUT_MS, LOST_SOUND);
  if (!reply.ok) return reply;
  const sound = await reply.gives.blob().catch(() => null);
  return sound === null || sound.size === 0 ? lost(LOST_SOUND) : { ok: true, gives: sound };
}

export async function askToSpeak(asks: SpeakAsk): Promise<Reply<ReadableStream<Uint8Array>>> {
  const reply = await send(
    "/api/cloud/speak",
    { body: JSON.stringify(asks), headers: { "content-type": "application/json" } },
    SPEAK_TIMEOUT_MS,
    "No answer came, so we do not know if this was spoken. Look at your account before you try again.",
  );
  if (!reply.ok) return reply;
  return reply.gives.body === null ? lost(LOST_SOUND) : { ok: true, gives: reply.gives.body };
}

export async function readSound(sound: ReadableStream<Uint8Array>, hear: (part: Uint8Array) => void): Promise<boolean> {
  const reader = sound.getReader();
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) hear(next.value);
    return true;
  } catch {
    return false;
  }
}
