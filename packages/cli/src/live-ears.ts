// spec/cloud/ears.md, "Story: Be heard right and at once"
import { CLOUD_REFUSALS, tryParseJsonRecord, type RefusalCode } from "@bluebox/core";
import { WebSocket } from "ws";
import { isSafeCloudAddress } from "./cloud-address.ts";
import { HostedTrouble, NOT_SAFE_MESSAGE, signsOf, type HostedAccess } from "./hosted.ts";

const OPENING_MS = 3_000;
const SILENT_LINE_MS = 3_000;
const LOOK_EVERY_MS = 1_000;
const MOST_WAITING_SECONDS = 10;
const KEPT_IN_A_TURN_SECONDS = 15;
const KEPT_BETWEEN_TURNS_SECONDS = 8;
const LONGEST_MESSAGE = 100_000;
const EARS_ARE_GONE = "The live ears do not answer. Bluebox listens to one sentence at a time now.";

export interface LiveWish {
  readonly rate: number;
  readonly names: readonly string[];
}

export interface LiveNews {
  readonly onBegan: () => void;
  readonly onDraft: (words: string) => void;
  readonly onDraftOff: () => void;
  readonly onSaid: (words: string) => void;
  readonly onNothing: () => void;
  readonly onGone: (trouble: HostedTrouble, notSaidYet: Int16Array) => void;
  readonly onTimeIsUp?: () => void;
}

export interface LiveEars {
  readonly hear: (sound: Int16Array) => void;
  readonly rest: () => void;
  readonly close: () => void;
}

function troubleIn(body: string): HostedTrouble {
  const { error, message } = tryParseJsonRecord(body) ?? {};
  const isKnown = typeof error === "string" && Object.hasOwn(CLOUD_REFUSALS, error);
  const code = isKnown ? (error as RefusalCode) : "NO_ANSWER";
  return new HostedTrouble(code, isKnown && typeof message === "string" ? message : EARS_ARE_GONE);
}

export function openLiveEars(access: HostedAccess, { rate, names }: LiveWish, news: LiveNews): LiveEars {
  if (!isSafeCloudAddress(access.address)) throw new HostedTrouble("NO_KEY", NOT_SAFE_MESSAGE);
  const address = `${access.address.replace(/^http/, "ws")}/v1/audio/live?sample_rate=${String(rate)}`;
  const socket = new WebSocket(address, {
    headers: { ...signsOf(access) },
    handshakeTimeout: OPENING_MS,
    maxPayload: LONGEST_MESSAGE,
    perMessageDeflate: false,
  });
  let waiting: Uint8Array[] = [];
  let waitingBytes = 0;
  let isOver = false;
  let isResting = true;
  let askedAt = 0;
  let answeredAt = 0;
  let kept: Uint8Array[] = [];
  let keptWhenMaybeOver: number | undefined;
  let isInTurn = false;

  const keep = (sound: Uint8Array) => {
    kept.push(sound);
    let tooMany = kept.reduce((sum, { byteLength }) => sum + byteLength, 0) - (isInTurn ? KEPT_IN_A_TURN_SECONDS : KEPT_BETWEEN_TURNS_SECONDS) * rate * 2;
    for (let first = kept[0]; first !== undefined && first.byteLength <= tooMany; first = kept[0]) {
      tooMany -= first.byteLength;
      kept.shift();
      if (keptWhenMaybeOver !== undefined) keptWhenMaybeOver = Math.max(0, keptWhenMaybeOver - 1);
    }
  };
  const turnIsOver = () => {
    isInTurn = false;
    kept = kept.slice(keptWhenMaybeOver ?? kept.length);
    keptWhenMaybeOver = undefined;
  };

  // spec/cloud/ears.md, "Story: Be heard right and at once / A line that breaks comes back, and no word is lost"
  const goAway = (trouble: HostedTrouble) => {
    if (isOver) return;
    isOver = true;
    waiting = [];
    socket.terminate();
    const sound = Buffer.concat(kept);
    news.onGone(trouble, new Int16Array(new Uint8Array(sound).buffer));
  };
  const lose = () => goAway(new HostedTrouble("NO_ANSWER", EARS_ARE_GONE));

  const tell: Readonly<Record<string, (words: string, raw: string) => void>> = {
    began: () => {
      isInTurn = true;
      news.onBegan();
    },
    draft: (words) => {
      keptWhenMaybeOver = kept.length;
      news.onDraft(words);
    },
    draft_off: () => {
      keptWhenMaybeOver = undefined;
      news.onDraftOff();
    },
    said: (words) => {
      turnIsOver();
      news.onSaid(words);
    },
    nothing: () => {
      turnIsOver();
      news.onNothing();
    },
    time: () => news.onTimeIsUp?.(),
    gone: lose,
    refused: (_, raw) => goAway(troubleIn(raw)),
  };

  socket.on("open", () => {
    if (isOver) {
      socket.terminate();
      return;
    }
    if (names.length > 0) socket.send(JSON.stringify({ type: "names", names }));
    for (const sound of waiting) socket.send(sound);
    waiting = [];
  });
  socket.on("message", (data: Buffer) => {
    answeredAt = Date.now();
    const raw = data.toString("utf8");
    const { type, text } = tryParseJsonRecord(raw) ?? {};
    if (isOver || typeof type !== "string" || !Object.hasOwn(tell, type)) return;
    tell[type]?.(typeof text === "string" ? text : "", raw);
  });
  socket.on("pong", () => {
    answeredAt = Date.now();
  });
  socket.on("unexpected-response", (_, response) => {
    let body = "";
    response.on("data", (part: Buffer) => {
      body = `${body}${part.toString("utf8")}`.slice(0, LONGEST_MESSAGE);
    });
    response.on("end", () => goAway(troubleIn(body)));
  });
  socket.on("error", lose);
  socket.on("close", lose);

  return {
    hear: (sound) => {
      if (isOver) return;
      const bytes = new Uint8Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + sound.byteLength) as ArrayBuffer);
      keep(bytes);
      if (socket.readyState !== WebSocket.OPEN) {
        waiting.push(bytes);
        waitingBytes += bytes.byteLength;
        if (waitingBytes > MOST_WAITING_SECONDS * rate * 2) lose();
        return;
      }
      const now = Date.now();
      if (isResting) answeredAt = now;
      isResting = false;
      if (now - answeredAt > SILENT_LINE_MS) {
        lose();
        return;
      }
      if (now - askedAt >= LOOK_EVERY_MS) {
        askedAt = now;
        socket.ping();
      }
      socket.send(bytes);
    },
    rest: () => {
      isResting = true;
      if (!isOver && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "pause" }));
    },
    close: () => {
      isOver = true;
      socket.close(1000);
    },
  };
}
