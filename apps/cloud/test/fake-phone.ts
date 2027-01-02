import crypto from "node:crypto";
import { Effect } from "effect";
import { WebSocket } from "ws";
import { secondsOf, spread } from "./fake-speech.ts";
import { standIn } from "./stand-in.ts";

export interface Move {
  readonly say: string;
  readonly done: boolean;
  readonly result: string;
}

export interface Placed {
  readonly sid: string;
  readonly to: string;
  readonly from: string;
  readonly stream: string;
  readonly secret: string;
  readonly statusCallback: string;
  readonly recordingCallback: string;
  readonly recorded: boolean;
  readonly timeLimit: number;
}

const ACCOUNT = "ACtest";
const TOKEN = "carrier-token";
const LOOKS = 250;
const LINE_RATE = 8_000;

export const RECORDED_SOUND = new Uint8Array(4_000).fill(7);

export function recordingOf(sid: string): string {
  return sid.replace("CA", "RE");
}

export async function until<A>(look: () => A | undefined | Promise<A | undefined>, what: string): Promise<A> {
  for (let tried = 0; tried < LOOKS; tried += 1) {
    const found = await look();
    if (found !== undefined) return found;
    await Effect.runPromise(Effect.sleep("20 millis"));
  }
  throw new Error(`${what} did not happen`);
}

export class Line {
  readonly sound: number[] = [];
  readonly marks: string[] = [];
  closed = false;
  readonly #socket: WebSocket;
  readonly #placed: Placed;

  constructor(placed: Placed) {
    this.#placed = placed;
    this.#socket = new WebSocket(placed.stream);
    this.#socket.on("error", () => undefined);
    this.#socket.on("close", () => {
      this.closed = true;
    });
    this.#socket.on("message", (raw: Buffer) => {
      const message = JSON.parse(raw.toString("utf8")) as { readonly event: string; readonly media?: { readonly payload: string }; readonly mark?: { readonly name: string } };
      if (message.event === "media") this.sound.push(Buffer.from(message.media?.payload ?? "", "base64").byteLength);
      if (message.event === "mark") {
        this.marks.push(message.mark?.name ?? "");
        this.#say({ event: "mark", streamSid: "MZ1", mark: message.mark });
      }
    });
  }

  #say(message: unknown): void {
    this.#socket.send(JSON.stringify(message));
  }

  async answer(secret = this.#placed.secret): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#socket.once("open", () => resolve());
    });
    this.#say({ event: "connected", protocol: "Call", version: "1.0.0" });
    this.#say({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: this.#placed.sid, customParameters: { secret } } });
  }

  #sound(frames: number, coded: number): void {
    for (let sent = 0; sent < frames; sent += 1) {
      this.#say({ event: "media", streamSid: "MZ1", media: { track: "inbound", payload: Buffer.alloc(160, coded).toString("base64") } });
    }
  }

  talk(frames = 25): void {
    this.#sound(frames, 0x10);
    this.#sound(40, 0xff);
  }

  hum(frames = 100): void {
    this.#sound(frames, 0xff);
  }

  async #tell(address: string, fields: Readonly<Record<string, string>>, token: string): Promise<number> {
    const signed = Object.entries(fields)
      .sort(([one], [other]) => (one < other ? -1 : 1))
      .reduce((text, [name, value]) => `${text}${name}${value}`, address);
    const response = await fetch(address, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": crypto.createHmac("sha1", token).update(signed).digest("base64"),
      },
      body: new URLSearchParams(fields).toString(),
    });
    return response.status;
  }

  async end(status: string, seconds: number, token = TOKEN): Promise<number> {
    const fields = { CallSid: this.#placed.sid, CallStatus: status, ...(status === "completed" ? { CallDuration: String(seconds) } : {}) };
    const answered = await this.#tell(this.#placed.statusCallback, fields, token);
    this.#socket.close();
    return answered;
  }

  recording(token = TOKEN): Promise<number> {
    return this.#tell(this.#placed.recordingCallback, { CallSid: this.#placed.sid, RecordingSid: recordingOf(this.#placed.sid), RecordingStatus: "completed" }, token);
  }
}

export interface FakePhone {
  readonly vars: Readonly<Record<string, string>>;
  readonly placed: Placed[];
  readonly ended: string[];
  readonly asked: string[];
  readonly moves: Move[];
  readonly unrecorded: string[];
  readonly copySays: string[];
  readonly heard: { readonly bytes: number }[];
  readonly lineSays: string[];
  clipSays: string;
  carrierWorks: boolean;
  readonly hear: (words: unknown) => void;
  readonly close: () => Promise<void>;
}

export async function startPhone(): Promise<FakePhone> {
  const placed: Placed[] = [];
  const ended: string[] = [];
  const asked: string[] = [];
  const moves: Move[] = [];
  const unrecorded: string[] = [];
  const copySays: string[] = [];
  const heard: { readonly bytes: number }[] = [];
  const lineSays: string[] = [];
  let read = "";

  const carrier = await standIn(({ method, path, body }) => {
    const form = new URLSearchParams(body.toString("utf8"));
    if (!phone.carrierWorks) return { status: 500 };
    if (path === `/2010-04-01/Accounts/${ACCOUNT}/Calls.json`) {
      const twiml = form.get("Twiml") ?? "";
      const sid = `CA${String(placed.length + 1).padStart(4, "0")}`;
      placed.push({
        sid,
        to: form.get("To") ?? "",
        from: form.get("From") ?? "",
        stream: /url="([^"]+)"/.exec(twiml)?.[1] ?? "",
        secret: /name="secret" value="([^"]+)"/.exec(twiml)?.[1] ?? "",
        statusCallback: form.get("StatusCallback") ?? "",
        recordingCallback: form.get("RecordingStatusCallback") ?? "",
        recorded: form.get("Record") === "true",
        timeLimit: Number(form.get("TimeLimit")),
      });
      return { status: 201, body: JSON.stringify({ sid, status: "queued" }) };
    }
    const recording = new RegExp(`^/2010-04-01/Accounts/${ACCOUNT}/Recordings/(RE\\d+)\\.(mp3|json)$`).exec(path)?.[1];
    if (recording !== undefined && method === "GET") {
      return unrecorded.includes(recording) ? { status: 404 } : { type: "audio/mpeg", body: RECORDED_SOUND };
    }
    if (recording !== undefined && method === "DELETE") {
      unrecorded.push(recording);
      return { status: 204, body: "" };
    }
    const sid = new RegExp(`^/2010-04-01/Accounts/${ACCOUNT}/Calls/(CA\\d+)\\.json$`).exec(path)?.[1];
    if (sid !== undefined && form.get("Status") === "completed") {
      ended.push(sid);
      return { body: JSON.stringify({ sid, status: "completed" }) };
    }
    return { status: 404 };
  });

  const brain = await standIn(({ path, body }) => {
    if (path !== "/v1/messages") return { status: 404 };
    const sent = JSON.parse(body.toString("utf8")) as {
      readonly model: string;
      readonly messages: readonly { readonly content: string }[];
      readonly output_config?: { readonly format?: unknown };
    };
    const trial = sent.output_config?.format === undefined;
    asked.push(trial ? sent.messages.map(({ content }) => content).join(" | ") : (sent.messages[0]?.content ?? ""));
    const move = trial ? undefined : (moves.shift() ?? { say: "Could you say that again?", done: false, result: "" });
    return {
      body: JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: sent.model,
        content: [{ type: "text", text: trial ? (copySays.shift() ?? "Hello to you too.") : JSON.stringify(move) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    };
  });

  const speech = await standIn(({ path, body }) => {
    if (!path.includes("whisper")) return { status: 404 };
    const sent = JSON.parse(body.toString("utf8")) as { readonly audio?: string; readonly language?: string; readonly vad_filter?: boolean };
    const sound = Buffer.from(sent.audio ?? "", "base64");
    const fromLine = sound.subarray(0, 4).toString("latin1") === "RIFF" && sound.readUInt32LE(24) === LINE_RATE;
    if (fromLine && sent.vad_filter === true) return { body: JSON.stringify({ text: "Somebody speaks." }) };
    if (sent.language !== undefined && !fromLine) {
      const words = spread(read, secondsOf(sent.audio)).map((each) => ({ ...each, word: ` ${each.word}` }));
      const text = ` ${read} `;
      return { body: JSON.stringify({ text, word_count: words.length, segments: [{ start: 0, end: words.at(-1)?.end ?? 0, text, words }] }) };
    }
    if (fromLine) heard.push({ bytes: sound.byteLength });
    return { body: JSON.stringify({ text: fromLine ? (lineSays.shift() ?? "") : phone.clipSays }) };
  });

  const phone: FakePhone = {
    vars: {
      CLOUD_CARRIER_API: carrier.url,
      CLOUD_CALL_BRAIN_API: brain.url,
      CLOUD_SPEECH_API: speech.url,
      TWILIO_ACCOUNT_SID: ACCOUNT,
      TWILIO_AUTH_TOKEN: TOKEN,
      TWILIO_FROM_NUMBER: "+14155550100",
    },
    placed,
    ended,
    asked,
    moves,
    unrecorded,
    copySays,
    heard,
    lineSays,
    clipSays: "",
    carrierWorks: true,
    hear: (words) => {
      read = typeof words === "string" ? words : "";
    },
    close: async () => {
      await Promise.all([carrier.close(), brain.close(), speech.close()]);
    },
  };
  return phone;
}
