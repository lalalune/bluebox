// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"; spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the person and their own Mac look after the voices, and no agent ever makes one"
import { base64Encode, isRecord, type ConsoleSnapshot } from "@bluebox/core";
import { consoleHeaders } from "../consoleKey.ts";
import { createResource } from "../resource.ts";
import { withTimeout } from "../timeout.ts";
import { extractErrorMessage } from "../useConsole.ts";

export interface AccountVoice {
  readonly voiceId: string;
  readonly name: string;
  readonly line: string;
  readonly kind: "ready" | "own";
  readonly isChosen: boolean;
}

export interface AccountVoices {
  readonly voices: readonly AccountVoice[];
  readonly ownAllowed: number;
  readonly ownUsed: number;
  readonly whyNoOwn: string | null;
}

export interface ReadingText {
  readonly sentenceId: string;
  readonly words: string;
  readonly page: string;
}

export interface VoiceSound {
  readonly address: string;
  readonly said: string;
}

export type Told<A> = { readonly ok: true; readonly gives: A } | { readonly ok: false; readonly message: string };

const LOOK_MS = 12_000;
const LISTEN_MS = 75_000;
const COPY_MS = 150_000;
const NOT_UNDERSTOOD = "Bluebox gave an answer that this page does not understand. Update Bluebox, then try again.";
const NO_ANSWER = "Bluebox on this computer did not answer. Try again.";

function asVoice(value: unknown): AccountVoice | undefined {
  if (!isRecord(value)) return undefined;
  const { voiceId, name, line, kind, isChosen } = value;
  if (typeof voiceId !== "string" || typeof name !== "string" || typeof line !== "string" || typeof isChosen !== "boolean") return undefined;
  return kind === "ready" || kind === "own" ? { voiceId, name, line, kind, isChosen } : undefined;
}

function asVoices(value: unknown): AccountVoices | undefined {
  if (!isRecord(value) || !Array.isArray(value.voices)) return undefined;
  const { ownAllowed, ownUsed, whyNoOwn } = value;
  const voices = value.voices.flatMap((each) => asVoice(each) ?? []);
  if (voices.length !== value.voices.length || typeof ownAllowed !== "number" || typeof ownUsed !== "number") return undefined;
  return { voices, ownAllowed, ownUsed, whyNoOwn: typeof whyNoOwn === "string" ? whyNoOwn : null };
}

function asReadingText(value: unknown): ReadingText | undefined {
  if (!isRecord(value)) return undefined;
  const { sentenceId, words, page } = value;
  return typeof sentenceId === "string" && typeof words === "string" && typeof page === "string" ? { sentenceId, words, page } : undefined;
}

function asSound(value: unknown): VoiceSound | undefined {
  if (!isRecord(value) || typeof value.sound !== "string" || typeof value.said !== "string") return undefined;
  return { address: `data:audio/wav;base64,${value.sound}`, said: value.said };
}

async function ask<A>(
  method: "GET" | "POST" | "DELETE",
  route: string,
  parse: (value: unknown) => A | undefined,
  waitMs: number,
  sending?: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<Told<A>> {
  try {
    const response = await fetch(`/api/console/${route}`, {
      method,
      headers: { accept: "application/json", ...(sending === undefined ? {} : { "content-type": "application/json" }), ...consoleHeaders() },
      ...(sending === undefined ? {} : { body: JSON.stringify(sending) }),
      signal: withTimeout(signal, waitMs) ?? null,
    });
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) return { ok: false, message: extractErrorMessage(payload, `${NO_ANSWER} (HTTP ${String(response.status)})`) };
    const gives = parse(payload);
    return gives === undefined ? { ok: false, message: NOT_UNDERSTOOD } : { ok: true, gives };
  } catch {
    return { ok: false, message: NO_ANSWER };
  }
}

export const accountVoices = createResource<Told<AccountVoices> | null>(null, (signal) => ask("GET", "voices", asVoices, LOOK_MS, undefined, signal));

export const noAccountVoices = createResource<Told<AccountVoices> | null>(null, () => Promise.resolve(null));

export const readingText = createResource<Told<ReadingText> | null>(null, (signal) => ask("POST", "voices/sentence", asReadingText, LOOK_MS, {}, signal));

const sounds = new Map<string, VoiceSound>();

async function change(method: "POST" | "DELETE", route: string, sending?: Readonly<Record<string, unknown>>): Promise<string> {
  const told = await ask(method, route, asVoices, LOOK_MS, sending);
  if (!told.ok) return told.message;
  accountVoices.set(told);
  return "";
}

export const chooseVoice = (voiceId: string): Promise<string> => change("POST", "voices/choose", { voiceId });

export const renameVoice = (voiceId: string, name: string): Promise<string> => change("POST", "voices/rename", { voiceId, name });

export function deleteVoice(voiceId: string): Promise<string> {
  sounds.delete(voiceId);
  return change("DELETE", `voices/${encodeURIComponent(voiceId)}`);
}

export async function soundOf(voiceId: string): Promise<Told<VoiceSound>> {
  const kept = sounds.get(voiceId);
  if (kept !== undefined) return { ok: true, gives: kept };
  const told = await ask("POST", "voices/try", asSound, LISTEN_MS, { voiceId });
  if (told.ok) sounds.set(voiceId, told.gives);
  return told;
}

export async function makeVoice(recorded: { readonly file: Blob; readonly sentenceId: string; readonly name: string; readonly replaces: string | null }): Promise<Told<AccountVoice>> {
  const { file, ...rest } = recorded;
  const sound = base64Encode(new Uint8Array(await file.arrayBuffer()));
  const made = await ask("POST", "voices", asVoice, COPY_MS, { ...rest, sound });
  if (!made.ok) return made;
  if (rest.replaces !== null) sounds.delete(rest.replaces);
  const now = await ask("GET", "voices", asVoices, LOOK_MS);
  if (now.ok) accountVoices.set(now);
  else accountVoices.reload();
  return made;
}

// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key / Everything that speaks, listens or thinks is hosted, and nothing local steps in for it"
export function runsLocalEngines(snapshot: ConsoleSnapshot): boolean {
  return snapshot.metadata.engines.some(({ id }) => id !== "hosted-voice" && id !== "hosted-ears");
}
