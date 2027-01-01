import { Effect } from "effect";
import { WebSocket } from "ws";
import { PIECE_BYTES, PIECE_MILLIS } from "./fake-ears.ts";

export interface Told {
  readonly type: string;
  readonly text?: string;
  readonly error?: string;
  readonly message?: string;
}

const pause = (millis: number) => Effect.runPromise(Effect.sleep(`${millis} millis`));

export class Caller {
  readonly told: Told[] = [];
  readonly status: Promise<number>;
  readonly closed: Promise<number>;
  readonly #socket: WebSocket;

  constructor(address: string, key: string, search = "", more: Readonly<Record<string, string>> = {}) {
    this.#socket = new WebSocket(`${address.replace(/^http/, "ws")}/v1/audio/live${search}`, { headers: { authorization: `Bearer ${key}`, ...more } });
    this.#socket.on("message", (data: Buffer) => this.told.push(JSON.parse(data.toString("utf8")) as Told));
    this.#socket.on("error", () => undefined);
    this.status = new Promise((resolve) => {
      this.#socket.on("open", () => resolve(101));
      this.#socket.on("unexpected-response", (_, response) => resolve(response.statusCode ?? 0));
    });
    this.closed = new Promise((resolve) => this.#socket.on("close", (code) => resolve(code)));
  }

  get story(): readonly string[] {
    return this.told.map(({ type, text }) => (text === undefined ? type : `${type}: ${text}`));
  }

  get said(): readonly string[] {
    return this.told.filter(({ type }) => type === "said").map(({ text = "" }) => text);
  }

  tell(message: object): void {
    this.#socket.send(JSON.stringify(message));
  }

  send(sound: Uint8Array): void {
    this.#socket.send(sound);
  }

  async play(sound: Uint8Array, speed = 4): Promise<void> {
    for (let at = 0; at < sound.byteLength; at += PIECE_BYTES) {
      this.send(sound.subarray(at, at + PIECE_BYTES));
      await pause(PIECE_MILLIS / speed);
    }
  }

  hangUp(): void {
    this.#socket.close(1000);
  }

  vanish(): void {
    this.#socket.terminate();
  }
}
