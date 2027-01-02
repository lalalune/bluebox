import { Effect } from "effect";
import { standIn, type Heard, type Said, type StandIn } from "./stand-in.ts";

export type Mood = "well" | "refuses" | "says nothing" | "is slow" | "breaks halfway" | "loses the answer" | "never ends";

type Fields = Readonly<Record<string, unknown>>;

export const VOICE_KEY = "fake-voice-key";
export const SOUND_BYTES = 4_800;

export const REFUSED_SIGN = "\u2620";

const NOVA = "@cf/deepgram/nova-3";
const PARTS = 3;
const MARK = /<\|[^|>]*\|>/g;
const SPOKEN = /[\p{L}\p{N}_]/u;
const tone = new Uint8Array(Int16Array.from({ length: SOUND_BYTES / PARTS / 2 }, (_, at) => 8_000 * Math.sin(at / 8)).buffer);

export interface FakeWord {
  readonly word: string;
  readonly start: number;
  readonly end: number;
}

type Talk = string | ((input: Fields) => string) | readonly FakeWord[];

const WORD_SECONDS = 0.3;
const SMALL_MODEL = "@cf/openai/whisper";

export function secondsOf(audio: unknown): number {
  const wav = typeof audio === "string" ? Buffer.from(audio, "base64") : Buffer.from(audio as readonly number[]);
  return (wav.length - 44) / wav.readUInt32LE(28);
}

export function spread(text: string, seconds: number): readonly FakeWord[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const each = Math.min(WORD_SECONDS, seconds / Math.max(1, words.length));
  return words.map((word, at) => ({ word, start: at * each, end: (at + 0.9) * each }));
}

const wordsOf = (said: string | readonly FakeWord[]): string => (typeof said === "string" ? said : said.map(({ word }) => word).join(" "));

export interface FakeSpeech extends StandIn {
  readonly asked: readonly { readonly model: string; readonly input: Fields }[];
  readonly voices: ReadonlyMap<string, Buffer>;
  readonly spoken: () => number;
  readonly feel: (mood: Mood) => void;
  readonly hear: (words: Talk) => void;
  readonly timesFrom: (which: "both" | "the small one" | "nobody") => void;
  readonly holdCopies: (until: Promise<unknown>) => void;
}

export function voiceVars(speech: FakeSpeech): Readonly<Record<string, string>> {
  return { CLOUD_SPEECH_API: speech.url, CLOUD_VOICE_KIND: "own", CLOUD_VOICE_API: speech.url, CLOUD_VOICE_KEY: VOICE_KEY };
}

function askedInAddress(path: string): Fields {
  return Object.fromEntries(new URL(path, "http://127.0.0.1").searchParams);
}

const pause = () => Effect.runPromise(Effect.sleep("700 millis"));

export async function startSpeech(port = 0): Promise<FakeSpeech> {
  const asked: { readonly model: string; readonly input: Fields }[] = [];
  const voices = new Map<string, Buffer>();
  let mood: Mood = "well";
  let words: Talk = "Hello from the file.";
  let timesFrom: Parameters<FakeSpeech["timesFrom"]>[0] = "both";
  let spoken = 0;
  let copiesWaitFor: Promise<unknown> = Promise.resolve();

  async function* sound(feeling: Mood): AsyncGenerator<Uint8Array> {
    for (let part = 0; part < PARTS; part += 1) {
      if (part > 0 && feeling === "is slow") await pause();
      if (part > 0 && feeling === "never ends") await new Promise(() => undefined);
      if (part > 0 && feeling === "breaks halfway") {
        await Effect.runPromise(Effect.sleep("50 millis"));
        throw new Error("The voice service broke off");
      }
      yield tone;
    }
    spoken += 1;
  }

  const saidIn = (input: Fields): string | readonly FakeWord[] => (typeof words === "function" ? words(input) : words);

  const listen = (model: string, input: Fields): Said => {
    if (mood === "says nothing") return { body: "{}" };
    const said = saidIn(input);
    const timed = typeof said === "string" ? spread(said, secondsOf(input.audio)) : said;
    const isSmall = model === SMALL_MODEL;
    const isTimed = timesFrom === "both" || (isSmall && timesFrom === "the small one");
    const times = { words: isTimed ? timed.map((each) => ({ ...each, word: ` ${each.word}` })) : [] };
    const text = ` ${timed.map(({ word }) => word).join(" ")} `;
    return { body: JSON.stringify({ text, word_count: timed.length, ...(isSmall ? times : { segments: [{ start: 0, end: timed.at(-1)?.end ?? 0, text, ...times }] }) }) };
  };

  const voiceService = ({ method, path, body, bearer }: Heard): Said => {
    if (bearer !== VOICE_KEY) return { status: 401 };
    const [, , id = ""] = path.split("/");
    if (path === "/health") return { body: JSON.stringify({ ok: true, engine: "fake", sample_rate: 24_000, mark: "off" }) };
    if (path === "/voices/clone") {
      if (mood === "says nothing") return {};
      const made = /name="id"\r\n\r\n([0-9a-f]{32})\r\n/.exec(body.toString("latin1"))?.[1];
      if (made === undefined || voices.has(made)) return { status: 409 };
      voices.set(made, body);
      return mood === "loses the answer" ? { status: 504 } : { body: JSON.stringify({ id: made }) };
    }
    if (method === "DELETE") {
      voices.delete(id);
      return { status: 204, body: "" };
    }
    const { voice, transcript } = JSON.parse(body.toString("utf8")) as { readonly voice: { readonly id: string }; readonly transcript: string };
    if (!voices.has(voice.id)) return { status: 404 };
    if (!SPOKEN.test(transcript.replace(MARK, " ")) || transcript.includes(REFUSED_SIGN)) return { status: 422 };
    return { type: "audio/pcm", body: mood === "says nothing" ? new Uint8Array(0) : sound(mood) };
  };

  const server = await standIn(async (heard) => {
    const model = heard.path.slice(1);
    const isJson = heard.body[0] === 123;
    const input = isJson ? (JSON.parse(heard.body.toString("utf8")) as Fields) : askedInAddress(heard.path);
    asked.push({ model, input });
    if (model === "voices/clone") await copiesWaitFor;
    if (mood === "is slow") await pause();
    if (mood === "refuses") return { status: 500 };
    if (model.startsWith(NOVA)) {
      const results = { channels: [{ alternatives: [{ transcript: wordsOf(saidIn(input)), confidence: 0.99, words: [] }] }] };
      return { body: JSON.stringify(mood === "says nothing" ? {} : { results }) };
    }
    if (model.includes("whisper")) return listen(model, input);
    return voiceService(heard);
  }, port);
  return {
    ...server,
    asked,
    voices,
    spoken: () => spoken,
    feel: (next) => {
      mood = next;
    },
    hear: (next) => {
      words = next;
    },
    timesFrom: (which) => {
      timesFrom = which;
    },
    holdCopies: (until) => {
      copiesWaitFor = until;
    },
  };
}
