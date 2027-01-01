import type { WebSocket as Socket } from "@cloudflare/workers-types";

const MOST_WAITING_BYTES = 4_000_000;
const MOST_NAMES = 100;
const MOST_NAME_LETTERS = 1_200;

const NOT_UNDERSTOOD = 'Send sound as bytes, or {"type":"names","names":["Dr. Okafor"]}, {"type":"pause"} or {"type":"end"}.';
const TOO_MANY_NAMES = `"names" can be up to ${String(MOST_NAMES)} names with ${String(MOST_NAME_LETTERS)} letters in all.`;
export const TOO_FAST = "Send the sound as it is spoken, not faster.";

export type FromThem =
  | { readonly kind: "sound"; readonly sound: Uint8Array }
  | { readonly kind: "names"; readonly names: readonly string[] }
  | { readonly kind: "wrong"; readonly why: string }
  | { readonly kind: "gone"; readonly forOwner: string | undefined }
  | { readonly kind: "pause" | "end" | "left" };

export interface LiveMessage {
  readonly type: "began" | "words" | "draft" | "draft_off" | "said" | "nothing" | "gone" | "refused" | "time";
  readonly text?: string;
  readonly error?: string;
  readonly message?: string;
}

export interface Door {
  readonly answer: Response;
  /** @throws {never} */
  readonly next: () => FromThem | undefined;
  /** @throws {never} */
  readonly arrived: () => Promise<void>;
  /** @throws {never} */
  readonly tell: (message: LiveMessage) => void;
  /** @throws {never} */
  readonly gone: (forOwner: string | undefined) => void;
  /** @throws {never} */
  readonly close: (code: number) => void;
}

const workerd = globalThis as unknown as { readonly WebSocketPair: new () => { readonly 0: Socket; readonly 1: Socket } };

/** @throws {never} */
function readNames(value: unknown): FromThem {
  const names = Array.isArray(value) ? value.filter((name): name is string => typeof name === "string" && name.trim() !== "") : undefined;
  if (names === undefined || names.length > MOST_NAMES || names.join("").length > MOST_NAME_LETTERS) {
    return { kind: "wrong", why: TOO_MANY_NAMES };
  }
  return { kind: "names", names: [...new Set(names.map((name) => name.trim()))] };
}

/** @throws {never} */
function readMessage(data: unknown): FromThem {
  if (data instanceof ArrayBuffer) {
    return data.byteLength % 2 === 0 ? { kind: "sound", sound: new Uint8Array(data) } : { kind: "wrong", why: NOT_UNDERSTOOD };
  }
  let message: unknown;
  try {
    message = JSON.parse(String(data));
  } catch {
    return { kind: "wrong", why: NOT_UNDERSTOOD };
  }
  const { type, names } = (typeof message === "object" && message !== null ? message : {}) as { readonly type?: unknown; readonly names?: unknown };
  if (type === "names") return readNames(names);
  return type === "pause" || type === "end" ? { kind: type } : { kind: "wrong", why: NOT_UNDERSTOOD };
}

/** @throws {never} */
export function openDoor(): Door {
  const { 0: theirs, 1: ours } = new workerd.WebSocketPair();
  const waiting: FromThem[] = [];
  let waitingBytes = 0;
  let bell = Promise.withResolvers<void>();
  const put = (word: FromThem) => {
    waiting.push(word);
    bell.resolve();
  };
  ours.binaryType = "arraybuffer";
  ours.addEventListener("message", ({ data }) => {
    const word = readMessage(data);
    if (word.kind === "sound") {
      waitingBytes += word.sound.byteLength;
      if (waitingBytes > MOST_WAITING_BYTES) {
        put({ kind: "wrong", why: TOO_FAST });
        return;
      }
    }
    put(word);
  });
  ours.addEventListener("close", () => put({ kind: "left" }));
  ours.addEventListener("error", () => put({ kind: "left" }));
  ours.accept();
  return {
    answer: new Response(null, { status: 101, webSocket: theirs } as unknown as ResponseInit),
    next: () => {
      const word = waiting.shift();
      if (word?.kind === "sound") waitingBytes -= word.sound.byteLength;
      return word;
    },
    arrived: () => {
      if (waiting.length > 0) return Promise.resolve();
      bell = Promise.withResolvers<void>();
      return bell.promise;
    },
    tell: (message) => {
      try {
        ours.send(JSON.stringify(message));
      } catch {
        return;
      }
    },
    gone: (forOwner) => {
      waiting.unshift({ kind: "gone", forOwner });
      bell.resolve();
    },
    close: (code) => {
      try {
        ours.close(code);
      } catch {
        return;
      }
    },
  };
}
