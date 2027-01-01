import { randomUUID } from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo, Socket } from "node:net";
import { Effect } from "effect";
import { WebSocketServer, type WebSocket } from "ws";

export const WORDS = ["we", "have", "a", "table", "at", "seven", "thirty", "yes", "no", "hello", "one", "moment", "please", "goodbye"] as const;
export type Word = (typeof WORDS)[number];

export const EARS_KEY = "fake-cartesia-key";
export const RATE = 16_000;
export const PIECE_BYTES = 2_560;
export const PIECE_MILLIS = 80;

const VERSION = "2026-08-14";
const FIRST_WORD = 1_000;
const APART = 10;
const NOISE = 500;
const PIECES_A_WORD = 2;
const EARLY_END_MILLIS = 240;
const END_MILLIS = 480;

const NOT_THEIRS = 1_011;
const NOT_LIKE_THAT = 1_008;
const TIRED = 1_001;
const LONGEST_ADDRESS = 8_192;
export const LONGEST_NAP = 180_000;

const ENCODINGS = ["pcm_s16le", "pcm_s32le", "pcm_f16le", "pcm_f32le", "pcm_mulaw", "pcm_alaw"];

export type EarsMood = "well" | "refuse the key" | "are full" | "say error" | "never open";

type Says = "start" | "update" | "early end" | "resume" | "end";

export interface Listener {
  readonly hear: (sound: Buffer) => void;
  readonly finish: () => void;
}

export type MakeListener = (firstTurn: number, tell: (says: Says, transcript: string, turn: number) => void, hearWord: (word: Word) => void) => Listener;

export interface FakeEars {
  readonly url: string;
  readonly opened: readonly { readonly params: URLSearchParams; readonly key: string }[];
  readonly linesOpen: () => number;
  readonly pieces: () => readonly number[];
  readonly closedPolitely: () => number;
  readonly feel: (mood: EarsMood) => void;
  readonly breakAt: (word: Word) => void;
  readonly answerAfter: (millis: number) => void;
  readonly breakWhenClosing: () => void;
  readonly tireAfter: (millis: number) => void;
  readonly close: () => Promise<void>;
}

interface Refusal {
  readonly status: number;
  readonly type: string;
  readonly body: string;
}

interface Trouble {
  readonly title: string;
  readonly message: string;
  readonly status_code: number;
  readonly error_code: string | null;
  readonly doc_url?: string;
}

type Dialect = (says: Says, transcript: string, turn: number) => object;

function pieces(count: number, value: number): Buffer {
  const sound = Buffer.alloc(count * PIECE_BYTES);
  for (let at = 0; at < sound.length; at += 2) sound.writeInt16LE(value, at);
  return sound;
}

export function quiet(count: number): Buffer {
  return pieces(count, 0);
}

export function noise(count: number): Buffer {
  return pieces(count, NOISE);
}

export function spoken(sentence: string): Buffer {
  return Buffer.concat(sentence.split(" ").map((word) => pieces(PIECES_A_WORD, FIRST_WORD + APART * WORDS.indexOf(word as Word))));
}

const turnListener: MakeListener = (firstTurn, tell, hearWord) => {
  let turn = firstTurn - 1;
  let isOpen = false;
  let isEarly = false;
  let quietFor = 0;
  let last = 0;
  let words: string[] = [];
  const say = (says: Says) => tell(says, words.join(" "), turn);
  const end = () => {
    if (!isEarly) say("early end");
    say("end");
    isOpen = false;
    isEarly = false;
    words = [];
  };
  return {
    hear: (sound: Buffer) => {
      for (let at = 0; at < sound.length; at += PIECE_BYTES / PIECES_A_WORD) {
        const value = sound.readInt16LE(at);
        const isQuiet = value === 0;
        quietFor = isQuiet ? quietFor + PIECE_MILLIS / PIECES_A_WORD : 0;
        if (!isQuiet && !isOpen) {
          isOpen = true;
          turn += 1;
          say("start");
        }
        if (!isQuiet && isEarly) {
          isEarly = false;
          say("resume");
        }
        const word = value === last ? undefined : WORDS[(value - FIRST_WORD) / APART];
        last = value;
        if (word !== undefined) {
          words.push(word);
          say("update");
          hearWord(word);
        }
        if (isOpen && !isEarly && quietFor >= EARLY_END_MILLIS) {
          isEarly = true;
          say("early end");
        }
        if (isOpen && quietFor >= END_MILLIS) end();
      }
    },
    finish: () => {
      if (isOpen) end();
    },
  };
};

interface Kind {
  readonly path: string;
  readonly refusal: (params: URLSearchParams, key: string, address: string) => Refusal | undefined;
  readonly wrongWish: (params: URLSearchParams) => Trouble | undefined;
  readonly notUnderstood: (message: string) => Trouble | undefined;
  readonly hello: () => object;
  readonly dialect: Dialect;
  readonly firstTurn: number;
  readonly closing: string;
  readonly goodbye: string;
  readonly endsTurnWhenClosed: boolean;
  readonly full: Refusal;
  readonly trouble: Trouble;
  readonly tired: Trouble | undefined;
  readonly tell: (trouble: Trouble) => object;
}

const INK_SAYS = { start: "turn.start", update: "turn.update", "early end": "turn.eager_end", resume: "turn.resume", end: "turn.end" } as const;
const FLUX_SAYS = { start: "StartOfTurn", update: "Update", "early end": "EagerEndOfTurn", resume: "TurnResumed", end: "EndOfTurn" } as const;

const inkRequest = randomUUID();

function jsonRefusal(status: number, message: object): Refusal {
  return { status, type: "application/json", body: JSON.stringify({ ...message, request_id: inkRequest }) };
}

const DOCS = "https://docs.cartesia.ai";
const LINE_DOCS = "/api-reference/stt/turns/websocket";
const SOUND_DOCS = "/build-with-cartesia/capability-guides/stt-input-encodings";

function trouble(title: string, message: string, code: string | null = null, status = 400, docs = ""): Trouble {
  return { title, message, status_code: status, error_code: code, ...(docs === "" ? {} : { doc_url: `${DOCS}${docs}` }) };
}

function inkWish(params: URLSearchParams): Trouble | undefined {
  const [model = "", encoding = "", rate = ""] = ["model", "encoding", "sample_rate"].map((name) => params.get(name) ?? "");
  const names = [...new Set(params.getAll("keyterm"))];
  const letters = names.join("").length;
  if (model !== "ink-2") return trouble("Invalid model", `Could not resolve model "${model}". Check that it is valid and supported.`, "model_not_found", 400, "/build-with-cartesia/stt-models/latest");
  if (!ENCODINGS.includes(encoding)) {
    return trouble("Invalid encoding", `Encoding "${encoding}" is not supported. Must be one of: ${ENCODINGS.join(", ")}.`, "unsupported_audio_format", 400, SOUND_DOCS);
  }
  if (!(Number.isInteger(Number(rate)) && Number(rate) >= 8_000 && Number(rate) <= 48_000)) {
    return trouble("Invalid sample_rate", `sample_rate "${rate}" is invalid; must be an integer between 8000 and 48000.`, "unsupported_audio_format", 400, SOUND_DOCS);
  }
  if (params.has("language_hint")) return trouble("Language hints not supported", "Model does not support language hints.", null, 400, LINE_DOCS);
  if (names.length > 100) return trouble("Too many keyterms", `At most 100 keyterms are allowed; got ${String(names.length)}.`, null, 400, LINE_DOCS);
  if (letters > 1_200) return trouble("Keyterms too long", `Keyterms must total at most 1200 characters; got ${String(letters)}.`, null, 400, LINE_DOCS);
  return undefined;
}

function inkMisunderstands(message: string): Trouble | undefined {
  let type: unknown;
  try {
    ({ type } = JSON.parse(message) as { readonly type?: unknown });
  } catch {
    return trouble("Invalid client message", `Could not parse text message "${message}" as JSON.`);
  }
  if (type === "close" || type === "done" || type === "config") return undefined;
  return trouble("Invalid client message", `Unrecognized message type "${String(type)}". Expected one of: "done", "close", "config".`);
}

export const INK: Kind = {
  path: "/stt/turns/websocket",
  refusal: (params, key, address) => {
    if (address.length > LONGEST_ADDRESS) return { status: 414, type: "text/html", body: "<TITLE>ERROR: The request could not be satisfied</TITLE>" };
    if (key !== EARS_KEY) {
      const message = key === "" ? "No credentials were provided." : "Invalid API key.";
      return jsonRefusal(401, { error_code: null, message, title: "Unauthorized" });
    }
    const why = `Invalid Cartesia-Version header: Cartesia-Version header is required in YYYY-MM-DD form, latest version is ${VERSION}`;
    return params.has("cartesia_version") ? undefined : { status: 400, type: "text/plain; charset=utf-8", body: why };
  },
  wrongWish: inkWish,
  notUnderstood: inkMisunderstands,
  hello: () => ({ type: "connected", request_id: inkRequest }),
  dialect: (says, transcript, turn) => ({
    type: INK_SAYS[says],
    ...(says === "start" || says === "resume" ? {} : { transcript }),
    request_id: inkRequest,
    turn_id: String(turn),
  }),
  firstTurn: 1,
  closing: "close",
  goodbye: "Close message",
  endsTurnWhenClosed: true,
  full: jsonRefusal(429, {
    error_code: "concurrency_limited",
    message: "You have exceeded your plan's concurrency limit.",
    title: "Too many concurrent requests",
    status_code: 429,
  }),
  trouble: trouble("Unexpected error", "An unexpected error occurred, please contact support@cartesia.ai if the problem persists.", null, 500),
  tired: trouble("Streaming ASR idle timeout", "The streaming ASR session timed out due to inactivity.", "websocket_idle_timeout", 408),
  tell: (told) => ({ ...told, type: "error", request_id: inkRequest }),
};

let sequence = 0;
const numbered = (message: object) => ({ ...message, request_id: inkRequest, sequence_id: (sequence += 1) });

export const FLUX: Kind = {
  path: "/@cf/deepgram/flux",
  refusal: (params) => (params.get("encoding") === "linear16" && /^\d+$/.test(params.get("sample_rate") ?? "") ? undefined : { status: 400, type: "text/plain", body: "" }),
  wrongWish: () => undefined,
  notUnderstood: () => undefined,
  hello: () => numbered({ type: "Connected" }),
  dialect: (says, transcript, turn) =>
    numbered({ type: "TurnInfo", event: FLUX_SAYS[says], turn_index: turn, audio_window_start: 0, audio_window_end: 1, transcript, words: [], end_of_turn_confidence: 0.5 }),
  firstTurn: 0,
  closing: "CloseStream",
  goodbye: "",
  endsTurnWhenClosed: false,
  full: { status: 429, type: "text/plain", body: "" },
  trouble: trouble("INTERNAL_SERVER_ERROR", "An unexpected error occurred."),
  tired: undefined,
  tell: ({ title, message }) => numbered({ type: "Error", code: title, description: message }),
};

type Fetch = typeof globalThis.fetch;

const inWrangler = createRequire(createRequire(import.meta.url).resolve("wrangler"));

export function letSocketsOut(): () => void {
  const usual = globalThis.fetch;
  const { fetch: withSockets } = inWrangler("miniflare") as { readonly fetch: Fetch };
  globalThis.fetch = ((address: string, asked?: Request) => {
    const isSocket = typeof asked?.headers.get === "function" && asked.headers.get("upgrade") === "websocket";
    return isSocket ? withSockets(address, asked) : usual(address, asked);
  }) as Fetch;
  return () => {
    globalThis.fetch = usual;
  };
}

export async function startEars(kind: Kind, makeListener = turnListener): Promise<FakeEars> {
  const opened: { readonly params: URLSearchParams; readonly key: string }[] = [];
  const lines = new Set<WebSocket>();
  const heard: number[] = [];
  let mood: EarsMood = "well";
  let breaksAt: Word | undefined;
  let breaksWhenClosing = false;
  let quietMillis = LONGEST_NAP;
  let lateMillis = 0;
  let polite = 0;
  const server = http.createServer((_, response) => response.writeHead(404).end());
  const connections = new Set<Socket>();
  server.on("connection", (connection) => connections.add(connection));
  const door = new WebSocketServer({ noServer: true });

  const talk = (line: WebSocket, params: URLSearchParams) => {
    const send = (message: object) => line.send(JSON.stringify(message));
    const breakOff = (why: Trouble, code: number) => {
      send(kind.tell(why));
      line.close(code, why.title);
    };
    const wrong = kind.wrongWish(params);
    if (wrong !== undefined) {
      breakOff(wrong, NOT_LIKE_THAT);
      return;
    }
    const answer = async (message: object) => {
      if (lateMillis > 0) await Effect.runPromise(Effect.sleep(`${lateMillis} millis`));
      if (line.readyState === line.OPEN) send(message);
    };
    const listener = makeListener(
      kind.firstTurn,
      (says, transcript, turn) => void answer(kind.dialect(says, transcript, turn)),
      (word) => {
        if (word !== breaksAt) return;
        breaksAt = undefined;
        line.terminate();
      },
    );
    let heardAt = Date.now();
    let isHalfASample = false;
    const napWhenQuiet = async (tired: Trouble) => {
      while (line.readyState === line.OPEN) {
        await Effect.runPromise(Effect.sleep("100 millis"));
        if (line.readyState === line.OPEN && Date.now() - heardAt >= quietMillis) breakOff(tired, TIRED);
      }
    };
    line.on("message", (data: Buffer, isBinary) => {
      heardAt = Date.now();
      if (isBinary) {
        isHalfASample = (data.length % 2 === 1) !== isHalfASample;
        heard.push(data.length);
        listener.hear(data.subarray(0, data.length - (data.length % 2)));
        return;
      }
      const message = data.toString("utf8");
      const why = kind.notUnderstood(message);
      if (why !== undefined) {
        send(kind.tell(why));
        return;
      }
      if ((JSON.parse(message) as { readonly type?: string }).type !== kind.closing) return;
      if (breaksWhenClosing) {
        breaksWhenClosing = false;
        line.terminate();
        return;
      }
      if (isHalfASample) {
        breakOff(kind.trouble, NOT_THEIRS);
        return;
      }
      polite += 1;
      if (kind.endsTurnWhenClosed) listener.finish();
      line.close(1000, kind.goodbye);
    });
    send(kind.hello());
    if (kind.tired !== undefined) void napWhenQuiet(kind.tired);
    if (mood === "say error") breakOff(kind.trouble, NOT_THEIRS);
  };

  server.on("upgrade", (request, socket, head) => {
    const address = request.url ?? "/";
    const { pathname, searchParams: params } = new URL(address, "http://127.0.0.1");
    const key = String(request.headers["x-api-key"] ?? "");
    if (mood === "never open") return;
    const no = pathname !== kind.path ? jsonRefusal(404, {}) : mood === "are full" ? kind.full : kind.refusal(params, mood === "refuse the key" ? "old" : key, address);
    if (no !== undefined) {
      const { status, type, body } = no;
      socket.end(`HTTP/1.1 ${String(status)} No\r\ncontent-type: ${type}\r\ncontent-length: ${String(Buffer.byteLength(body))}\r\nconnection: close\r\n\r\n${body}`);
      return;
    }
    door.handleUpgrade(request, socket, head, (line) => {
      opened.push({ params, key });
      lines.add(line);
      line.on("close", () => lines.delete(line));
      talk(line, params);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    opened,
    linesOpen: () => lines.size,
    pieces: () => heard,
    closedPolitely: () => polite,
    feel: (next) => {
      mood = next;
    },
    breakAt: (word) => {
      breaksAt = word;
    },
    answerAfter: (millis) => {
      lateMillis = millis;
    },
    breakWhenClosing: () => {
      breaksWhenClosing = true;
    },
    tireAfter: (millis) => {
      quietMillis = millis;
    },
    close: () =>
      new Promise((resolve) => {
        for (const connection of connections) connection.destroy();
        server.close(() => resolve());
      }),
  };
}
