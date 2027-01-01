import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { REFUSED_SIGN } from "./fake-speech.ts";
import { standIn, type Heard, type Said, type StandIn } from "./stand-in.ts";

export type CartesiaMood = "well" | "refuses" | "is full" | "has nothing left" | "says nothing" | "is slow" | "breaks halfway" | "loses the answer";

export const CARTESIA_KEY = "fake-cartesia-key";
export const CARTESIA_BYTES = 4_802;

const VERSION = "2026-08-14";
const MODELS = ["sonic-3.6", "sonic-3.5", "sonic-3", "sonic-latest"];
const LIBRARY = [
  "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4",
  "47c38ca4-5f35-497b-b1a3-415245fb35e1",
  "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc",
  "62ae83ad-4f6a-430b-af41-a9bede9286ca",
  "ef191366-f52f-447a-a398-ed8c0f2943a1",
];
const RATES = [8_000, 16_000, 22_050, 24_000, 44_100, 48_000];
const PARTS = 3;
const BYTES_A_LETTER = 2_400;

type Fields = Readonly<Record<string, unknown>>;

export interface FakeCartesia extends StandIn {
  readonly taken: Set<string>;
  readonly voices: Map<string, Buffer>;
  readonly spoken: readonly Fields[];
  readonly deleted: readonly string[];
  readonly whole: () => number;
  readonly turnedAway: () => number;
  readonly fullFor: (times: number) => void;
  readonly feel: (mood: CartesiaMood) => void;
  readonly speakInFull: (isInFull?: boolean) => void;
}

export function cartesiaVars(cartesia: FakeCartesia): Readonly<Record<string, string>> {
  return { CLOUD_VOICE_KIND: "cartesia", CLOUD_VOICE_API: cartesia.url, CLOUD_VOICE_KEY: CARTESIA_KEY };
}

function refuse(status: number, code: string): Said {
  return { status, body: JSON.stringify({ error_code: code, title: code, message: code, request_id: randomUUID() }) };
}

function field(form: string, name: string): string | undefined {
  return new RegExp(`name="${name}"\\r\\n(?:[^\\r\\n]+\\r\\n)*\\r\\n([^\\r\\n]*)`).exec(form)?.[1];
}

export async function startCartesia(): Promise<FakeCartesia> {
  const voices = new Map<string, Buffer>();
  const spoken: Fields[] = [];
  const deleted: string[] = [];
  const sound = new Uint8Array(CARTESIA_BYTES).map((_, at) => (at * 7) % 251);
  let mood: CartesiaMood = "well";
  let spokenInFull = 0;
  let speaksInFull = false;
  const taken = new Set<string>();
  let turnedAway = 0;
  let timesFull = 0;

  const soundFor = (transcript: string): Uint8Array =>
    speaksInFull ? new Uint8Array(Int16Array.from({ length: (transcript.length * BYTES_A_LETTER) / 2 }, (_, at) => 7_000 * Math.sin(at / 9)).buffer) : sound;

  async function* speak(whole: Uint8Array, feeling: CartesiaMood): AsyncGenerator<Uint8Array> {
    const cut = Math.floor(whole.byteLength / PARTS / 2) * 2 + 1;
    for (let part = 0; part < PARTS; part += 1) {
      if (part > 0 && feeling === "is slow") await Effect.runPromise(Effect.sleep("700 millis"));
      if (part > 0 && feeling === "breaks halfway") {
        await Effect.runPromise(Effect.sleep("50 millis"));
        throw new Error("Cartesia broke off");
      }
      yield whole.slice(part * cut, part === PARTS - 1 ? whole.byteLength : (part + 1) * cut);
    }
    spokenInFull += 1;
  }

  const clone = (body: Buffer): Said => {
    const form = body.toString("latin1");
    const [name, language, access = "private"] = ["name", "language", "access"].map((one) => field(form, one));
    if (!form.includes('name="clip"') || !name || !language || access !== "private") return refuse(400, "invalid_form");
    const id = randomUUID();
    voices.set(id, body);
    if (mood === "loses the answer") return refuse(504, "timeout");
    return { body: JSON.stringify({ id, access, visibility: "owner", name, tagline: "", description: "", language }) };
  };

  const list = (asks: URLSearchParams): Said => {
    const isOwnOnly = asks.get("is_owner") === "true";
    if ((asks.has("q") && !isOwnOnly) || Number(asks.get("limit")) > 100) return refuse(400, "invalid_request");
    const wanted = asks.get("q") ?? "";
    const data = [...voices].flatMap(([id, body]) => {
      const name = field(body.toString("latin1"), "name") ?? "";
      return name.includes(wanted) ? [{ id, name, is_owner: true, status: "active", access: "private", visibility: "owner" }] : [];
    });
    const library = isOwnOnly ? [] : LIBRARY.map((id) => ({ id, name: "Ready", is_owner: false, status: "active", access: "public", visibility: "all" }));
    return { body: JSON.stringify({ data: [...data, ...library], has_more: false, next_page: null }) };
  };

  const isThere = (id: string) => voices.has(id) || (LIBRARY.includes(id) && !taken.has(id));

  const tts = (body: Buffer): Said => {
    const asks = JSON.parse(body.toString("utf8")) as Fields;
    const { model_id: model, transcript, voice, output_format: output, language } = asks;
    const { container, encoding, sample_rate: rate } = (output ?? {}) as Fields;
    const { id } = (voice ?? {}) as Fields;
    if (!MODELS.includes(String(model)) || typeof transcript !== "string" || transcript === "" || typeof id !== "string") {
      return refuse(400, "invalid_request");
    }
    if (container !== "raw" || encoding !== "pcm_s16le" || !RATES.includes(Number(rate)) || language !== "en") {
      return refuse(400, "invalid_output_format");
    }
    if (!isThere(id)) return refuse(404, "voice_not_found");
    if (transcript.includes(REFUSED_SIGN)) return refuse(400, "blocked_characters");
    spoken.push(asks);
    return { type: "audio/pcm", body: mood === "says nothing" ? new Uint8Array(0) : speak(soundFor(transcript), mood) };
  };

  const server = await standIn(({ method, path, body, bearer, headers }: Heard) => {
    if (headers["cartesia-version"] !== VERSION) return refuse(400, "invalid_version");
    if (bearer !== CARTESIA_KEY) return refuse(401, "unauthorized");
    if (mood === "refuses") return refuse(500, "internal");
    if (mood === "has nothing left") return refuse(429, "quota_exceeded");
    if (method === "POST" && (mood === "is full" || timesFull > 0)) {
      timesFull -= 1;
      turnedAway += 1;
      return refuse(429, "concurrency_limited");
    }
    if (method === "POST" && path === "/voices/clone") return clone(body);
    if (method === "POST" && path === "/tts/bytes") return tts(body);
    const asked = new URL(path, "http://fake");
    if (method === "GET" && asked.pathname === "/voices") return list(asked.searchParams);
    const id = /^\/voices\/([^/]+)$/.exec(path)?.[1];
    if (method === "GET" && id !== undefined) return isThere(id) ? { body: JSON.stringify({ id }) } : refuse(404, "voice_not_found");
    if (method !== "DELETE" || id === undefined) return refuse(404, "route_not_found");
    deleted.push(id);
    return voices.delete(id) ? { status: 204, body: "" } : refuse(404, "voice_not_found");
  });
  return {
    ...server,
    taken,
    voices,
    spoken,
    deleted,
    whole: () => spokenInFull,
    turnedAway: () => turnedAway,
    fullFor: (times) => {
      timesFull = times;
    },
    feel: (next) => {
      mood = next;
    },
    speakInFull: (isInFull = true) => {
      speaksInFull = isInFull;
    },
  };
}
