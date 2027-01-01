import type { FakeCartesia } from "./fake-cartesia.ts";
import { CARTESIA_KEY, startCartesia } from "./fake-cartesia.ts";
import { BRAIN_KEY, startCerebras, type FakeCerebras } from "./fake-cerebras.ts";
import { standIn, type Heard, type Said, type StandIn } from "./stand-in.ts";

export const KEYS = {
  cartesia: "sk_car_pretend_1234567890abcdef",
  cloudflare: "pretend-cloudflare-token-1234567890abcdefgh",
  cerebras: "csk-pretend1234567890abcdefghij",
} as const;
export const ACCOUNT = "0123456789abcdef0123456789abcdef";
export const QUESTION = "Could Sam get a cleaning next week, on any day but Monday?";

const BYTES_A_LETTER = 2_400;
const PART_BYTES = 9_601;
const RUN = `/client/v4/accounts/${ACCOUNT}/ai/run/`;
const WHISPER = "@cf/openai/whisper-large-v3-turbo";
const WRITES_THE_QUESTION = "You write what an AI says next on a phone call";

interface OwnVoice {
  readonly id: string;
  readonly name: string;
}

export interface FirstHour {
  readonly cartesia: FakeCartesia;
  readonly brain: FakeCerebras;
  readonly vars: Readonly<Record<string, string>>;
  readonly strangers: readonly string[];
  readonly asked: readonly string[];
  readonly own: readonly OwnVoice[];
  readonly archive: (id: string) => void;
  readonly keepCopies: () => void;
  readonly slowAfterACopy: () => void;
  readonly onlyCerebrasCounts: () => void;
  hear: (wav: Buffer) => string;
  readonly close: () => Promise<void>;
}

function toneFor(letters: number): Uint8Array {
  const samples = (letters * BYTES_A_LETTER) / 2;
  return new Uint8Array(Int16Array.from({ length: samples }, (_, at) => 7_000 * Math.sin(at / 9)).buffer);
}

function* inParts(sound: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at < sound.byteLength; at += PART_BYTES) yield sound.subarray(at, at + PART_BYTES);
}

async function* slowly(sound: Uint8Array): AsyncGenerator<Uint8Array> {
  for (const part of inParts(sound)) yield await Promise.resolve(part);
}

function questionStream(): string {
  const line = (rest: object) => `data: ${JSON.stringify({ object: "chat.completion.chunk", ...rest })}\n\n`;
  return [
    line({ choices: [{ index: 0, delta: { content: QUESTION }, finish_reason: null }] }),
    line({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }),
    line({ choices: [], usage: { prompt_tokens: 210, completion_tokens: 40, total_tokens: 250 } }),
    "data: [DONE]\n\n",
  ].join("");
}

async function passOn(url: string, { method, body, headers }: Heard, key: string): Promise<Said> {
  const type = headers["content-type"];
  const version = headers["cartesia-version"];
  const answer = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(type === undefined ? {} : { "content-type": type }),
      ...(typeof version === "string" ? { "cartesia-version": version } : {}),
    },
    ...(method === "POST" ? { body: new Uint8Array(body) } : {}),
  });
  const said = { status: answer.status, type: answer.headers.get("content-type") ?? "application/json" };
  return answer.body === null || answer.status === 204 ? { ...said, body: "" } : { ...said, body: answer.body };
}

export async function startFirstHour(ready: readonly { readonly id: string; readonly name: string }[]): Promise<FirstHour> {
  const [cartesia, brain] = await Promise.all([startCartesia(), startCerebras()]);
  const strangers: string[] = [];
  const asked: string[] = [];
  const own: OwnVoice[] = [];
  const archived = new Set<string>();
  let keepsCopies = false;
  let isSlowAfterACopy = false;
  let cloudflareCounts = true;
  for (const { id } of ready) cartesia.voices.set(id, Buffer.alloc(0));

  const door = (who: keyof typeof KEYS, answer: (heard: Heard) => Said | Promise<Said>): Promise<StandIn> =>
    standIn((heard) => {
      asked.push(`${who} ${heard.method} ${heard.path}`);
      if (Object.entries(KEYS).some(([owner, key]) => owner !== who && JSON.stringify(heard.headers).concat(heard.path, heard.body.toString("latin1")).includes(key))) strangers.push(who);
      return heard.bearer === KEYS[who] ? answer(heard) : { status: 401, body: "{}" };
    });

  const listVoices = (path: string): Said => {
    const wants = new URL(path, "http://voices").searchParams;
    const all = [
      ...own.map((one) => ({ ...one, is_owner: true, access: "private", status: "active", language: "en" })),
      ...ready.map((one) => ({ ...one, is_owner: false, access: "public", status: archived.has(one.id) ? "archived" : "active", language: "en" })),
    ];
    const q = wants.get("q") ?? "";
    const found = all.filter((one) => (q === "" || one.id === q || one.name.includes(q)) && (wants.get("is_owner") !== "true" || one.is_owner));
    const from = found.findIndex(({ id }) => id === wants.get("starting_after")) + 1;
    const page = found.slice(from, from + 2);
    const more = from + 2 < found.length;
    return { body: JSON.stringify({ data: page, has_more: more, next_page: more ? page.at(-1)?.id : null }) };
  };

  const voiceDoor = await door("cartesia", async (heard) => {
    const { method, path, body } = heard;
    if (method === "GET" && path.startsWith("/voices?")) return listVoices(path);
    if (method === "DELETE" && keepsCopies) return { status: 500, body: "{}" };
    const said = await passOn(`${cartesia.url}${path}`, heard, CARTESIA_KEY);
    if (said.status !== 200) {
      const at = own.findIndex(({ id }) => path === `/voices/${id}`);
      if (method === "DELETE" && at >= 0) own.splice(at, 1);
      return said;
    }
    const whole = Buffer.from(await new Response(said.body as ReadableStream).arrayBuffer());
    if (path === "/tts/bytes" && whole.byteLength > 0) {
      const { transcript } = JSON.parse(body.toString("utf8")) as { readonly transcript: string };
      return { type: "audio/pcm", body: slowly(toneFor(transcript.length)) };
    }
    if (path === "/voices/clone") {
      own.push(JSON.parse(whole.toString("utf8")) as OwnVoice);
      if (isSlowAfterACopy) cartesia.feel("is slow");
    }
    return { type: said.type ?? "", body: new Uint8Array(whole) };
  });

  const think = (heard: Heard, url: string): Said | Promise<Said> =>
    heard.body.includes(WRITES_THE_QUESTION) ? { type: "text/event-stream", body: questionStream() } : passOn(url, heard, BRAIN_KEY);

  const cloudflareDoor = await door("cloudflare", async (heard) => {
    if (!heard.path.startsWith(RUN)) return { status: 404, body: "{}" };
    const model = new URL(heard.path.slice(RUN.length), "http://models").pathname.slice(1);
    const asks = JSON.parse(heard.body.toString("utf8")) as { readonly audio?: string; readonly stream_options?: object };
    if (model === WHISPER) {
      return { body: JSON.stringify({ success: true, errors: [], messages: [], result: { text: hour.hear(Buffer.from(asks.audio ?? "", "base64")) } }) };
    }
    const { stream_options: _, ...uncounted } = asks;
    const body = cloudflareCounts ? heard.body : Buffer.from(JSON.stringify(uncounted));
    return think({ ...heard, body }, `${brain.url}/${model}`);
  });
  const cerebrasDoor = await door("cerebras", (heard) => think(heard, `${brain.url}${heard.path}`));

  const hour: FirstHour = {
    cartesia,
    brain,
    vars: { CLOUD_VOICE_API: voiceDoor.url, CLOUD_SPEECH_API: cloudflareDoor.url, CLOUD_BRAIN_API: cerebrasDoor.url },
    strangers,
    asked,
    own,
    archive: (id) => archived.add(id),
    keepCopies: () => {
      keepsCopies = true;
    },
    slowAfterACopy: () => {
      isSlowAfterACopy = true;
    },
    onlyCerebrasCounts: () => {
      cloudflareCounts = false;
    },
    hear: () => "Hello?",
    close: async () => {
      await Promise.all([voiceDoor, cloudflareDoor, cerebrasDoor, cartesia, brain].map((server) => server.close()));
    },
  };
  return hour;
}
