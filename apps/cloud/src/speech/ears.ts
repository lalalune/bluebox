import { base64Encode } from "@bluebox/core";
import { Duration, Effect } from "effect";
import { firstEars, spareAfterMillis } from "../../gen/cloud__ears.ts";
import { standInAddress, type Env } from "../env.vibe";
import { LISTENING_MODEL, askModel } from "./model.ts";
import { secondsOf, writeWav, type Sound } from "./wav.vibe";

const NOVA = "@cf/deepgram/nova-3";
const WAV = "audio/wav";

interface NovaAnswer {
  readonly results?: { readonly channels?: readonly { readonly alternatives?: readonly { readonly transcript?: unknown }[] }[] };
}

function wordsIn(text: unknown): string {
  if (typeof text !== "string") {
    throw new Error("The ears gave no answer");
  }
  return text.trim();
}

async function askNova(env: Env, file: Uint8Array<ArrayBuffer>, language: string, signal: AbortSignal): Promise<string> {
  const wishes = { punctuate: true, ...(language === "" ? { detect_language: true } : { language }) };
  const standIn = standInAddress(env.CLOUD_SPEECH_API);
  let answer: unknown;
  if (standIn === undefined) {
    answer = await env.AI?.run(NOVA, { audio: { body: new Response(file).body, contentType: WAV }, ...wishes }, { signal });
  } else {
    const asked = new URLSearchParams(Object.entries(wishes).map(([name, value]) => [name, String(value)]));
    const response = await fetch(`${standIn}/${NOVA}?${asked.toString()}`, { method: "POST", headers: { "content-type": WAV }, body: file, signal });
    answer = response.ok ? await response.json() : undefined;
  }
  return wordsIn((answer as NovaAnswer | null | undefined)?.results?.channels?.[0]?.alternatives?.[0]?.transcript);
}

async function askWhisper(env: Env, file: Uint8Array, language: string, signal: AbortSignal): Promise<string> {
  const input = { audio: base64Encode(file), ...(language === "" ? {} : { language }) };
  const ask = async (more: object) =>
    wordsIn(((await askModel(env, LISTENING_MODEL, { ...input, ...more }, signal)) as { readonly text?: unknown } | null | undefined)?.text);
  const [all, voices] = await Promise.allSettled([ask({}), ask({ vad_filter: true })]);
  if (voices.status === "fulfilled" && (voices.value === "" || all.status === "rejected")) return voices.value;
  if (all.status === "rejected") throw all.reason;
  return all.value;
}

// spec/cloud/ears.md, "Story: Be heard right and at once / Whisper writes down the pieces, and makes up no words in silence"
export async function hearPiece(env: Env, sound: Sound, language: string, signal: AbortSignal): Promise<string> {
  const file = writeWav(sound);
  if (firstEars(env.CLOUD_EARS_KIND ?? "") === "Whisper") return askWhisper(env, file, language, signal);
  const first = askNova(env, file, language, signal);
  const inTime = await Promise.race([
    first.then((words) => ({ words })),
    Effect.runPromise(Effect.sleep(Duration.millis(spareAfterMillis(secondsOf(sound))))),
  ]).catch(() => undefined);
  return inTime === undefined ? Promise.any([first, askWhisper(env, file, language, signal)]) : inTime.words;
}
