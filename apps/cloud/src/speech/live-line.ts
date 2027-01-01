import type { WebSocket as Socket } from "@cloudflare/workers-types";
import { Duration, Effect } from "effect";
import { earsRate, earsTrouble, isTriedAgain, keptMillis, mostAwayMillis, nextTryMillis, tells, type Told } from "../../gen/cloud__ears.ts";
import type { Env } from "../env.vibe";
import { EarsRefused, readHeard, type LiveService, type Wish } from "./live-service.ts";

const PIECE_MS = 80;
const CATCH_UP_MS = 20;
const LAST_WORDS_MS = 3_000;
const MOST_CLOSINGS = 3;
const QUIET_END_PIECES = 20;
const MOST_WAITING_PIECES = 375;
const SAMPLE_BYTES = 2;
const ALL_WELL = 1000;
const IT_PASSES = 0;

interface Ears {
  readonly socket: Socket;
  readonly closed: Promise<boolean>;
  readonly openedAt: number;
  hasSpoken: boolean;
}

export interface LiveLine {
  /** @throws {never} */
  readonly play: (sound: Uint8Array) => boolean;
  /** @throws {never} */
  readonly rest: () => Promise<void>;
  /** @throws {never} */
  readonly isGone: () => boolean;
  /** @throws {never} */
  readonly cut: () => void;
}

/** @throws {never} */
function sleep(millis: number): Promise<void> {
  return Effect.runPromise(Effect.sleep(Duration.millis(millis)));
}

/** @throws {never} */
function hangUp(socket: Socket): void {
  try {
    socket.close(ALL_WELL);
  } catch {
    return;
  }
}

/** @throws {never} */
function turnAway(socket: Socket): void {
  socket.accept();
  hangUp(socket);
}

async function openWithin(millis: number, open: (signal: AbortSignal) => Promise<Socket>): Promise<Socket> {
  const opening = new AbortController();
  const opened = open(opening.signal);
  const socket = await Promise.race([opened, sleep(millis).then(() => undefined)]);
  if (socket !== undefined) return socket;
  opening.abort();
  opened.then(turnAway).catch(() => undefined);
  throw new Error("The live ears did not open in time");
}

// spec/cloud/ears.md, "Story: Be heard right and at once / A line that breaks comes back, and no word is lost"
/** @throws {never} */
export function openLiveLine(
  env: Env,
  service: LiveService,
  wish: () => Wish,
  tell: (told: Told, words: string) => void,
  onGone: (forOwner: string | undefined) => void,
): LiveLine {
  const { rate } = wish();
  const rateThere = earsRate(rate);
  const pieceBytes = Math.round((rateThere * PIECE_MS) / 1_000) * SAMPLE_BYTES;
  let lastSample = 0;
  let begun = new Uint8Array(0);
  let kept: Uint8Array[] = [];
  let sent = 0;
  let sentWhenMaybeOver: number | undefined;
  let ears: Ears | undefined;
  let working = Promise.resolve();
  let isWorking = false;
  let isOver = false;
  let isClosing = false;
  let heardAt = 0;
  let isInTurn = false;
  let hasDraft = false;
  let lastWords = "";
  let emptyLines = 0;

  // spec/cloud/ears.md, "Story: Be heard right and at once / Phone sound is doubled on its way to the live ears, because they answer sooner then"
  const doubled = (sound: Uint8Array): Uint8Array => {
    const from = new DataView(sound.buffer, sound.byteOffset, sound.byteLength);
    const made = new DataView(new ArrayBuffer(sound.byteLength * 2));
    for (let at = 0; at < sound.byteLength; at += SAMPLE_BYTES) {
      const sample = from.getInt16(at, true);
      made.setInt16(at * 2, (lastSample + sample) >> 1, true);
      made.setInt16(at * 2 + SAMPLE_BYTES, sample, true);
      lastSample = sample;
    }
    return new Uint8Array(made.buffer);
  };

  const goAway = (status = IT_PASSES) => {
    if (isOver) return;
    isOver = true;
    onGone(earsTrouble(status) === "TheOwnerIsNeeded" ? service.forOwner(status) : undefined);
  };

  const breakOff = (from: Ears, status = IT_PASSES) => {
    if (from !== ears || isOver || isClosing) return;
    ears = undefined;
    hangUp(from.socket);
    sent = 0;
    sentWhenMaybeOver = undefined;
    if (hasDraft) tell("DraftIsOff", "");
    hasDraft = false;
    lastWords = "";
    emptyLines = from.hasSpoken || Date.now() - from.openedAt >= mostAwayMillis ? 0 : emptyLines + 1;
    if (isTriedAgain(status, 0, emptyLines)) keepGoing();
    else goAway(status);
  };

  const hear = (from: Ears, raw: unknown) => {
    const heard = readHeard(service, raw);
    if (heard === undefined || isOver) return;
    heardAt = Date.now();
    if ("status" in heard) {
      breakOff(from, heard.status);
      return;
    }
    from.hasSpoken = true;
    const { says, words } = heard;
    const told = tells(says, words !== "");
    if (told === "WordsSoFar" && (words === "" || words === lastWords)) return;
    lastWords = says === "TurnOver" ? "" : words;
    hasDraft = told === "Draft" || (hasDraft && told === "WordsSoFar");
    if (says === "TheyStarted") isInTurn = true;
    if (says === "MaybeOver") sentWhenMaybeOver = sent;
    if (says === "TheyGoOn") sentWhenMaybeOver = undefined;
    if (says === "TurnOver") {
      isInTurn = false;
      const old = sentWhenMaybeOver ?? sent;
      sentWhenMaybeOver = undefined;
      kept = kept.slice(old);
      sent -= old;
    }
    tell(told, words);
  };

  const listenTo = (socket: Socket): Ears => {
    const closed = Promise.withResolvers<boolean>();
    const mine: Ears = { socket, closed: closed.promise, openedAt: Date.now(), hasSpoken: false };
    const over = (wasPolite: boolean) => {
      closed.resolve(wasPolite);
      breakOff(mine);
    };
    socket.addEventListener("message", ({ data }) => hear(mine, data));
    socket.addEventListener("close", ({ code }) => over(code === ALL_WELL));
    socket.addEventListener("error", () => over(false));
    ears = mine;
    socket.accept();
    return mine;
  };

  const connect = async (): Promise<Ears | undefined> => {
    const since = Date.now();
    for (let wait = 0; !isOver; ) {
      const left = mostAwayMillis - (Date.now() - since);
      const opened = await openWithin(left, (signal) => service.open(env, { ...wish(), rate: rateThere }, signal)).catch((cause: unknown) =>
        cause instanceof EarsRefused ? cause.status : IT_PASSES,
      );
      if (typeof opened !== "number" && !isOver) return listenTo(opened);
      if (typeof opened !== "number") {
        turnAway(opened);
        return undefined;
      }
      const awayFor = Date.now() - since;
      wait = nextTryMillis(wait, awayFor);
      if (wait === 0 || !isTriedAgain(opened, awayFor, 0)) {
        goAway(opened);
        return undefined;
      }
      await sleep(wait);
    }
    return undefined;
  };

  const work = async (): Promise<void> => {
    try {
      while (sent < kept.length && !isOver) {
        const now = ears ?? (await connect());
        if (now === undefined) return;
        const piece = kept[sent];
        if (piece === undefined || now !== ears) continue;
        try {
          now.socket.send(piece);
          sent += 1;
        } catch {
          breakOff(now);
          continue;
        }
        while (sent > 0 && kept.length * PIECE_MS > keptMillis(isInTurn)) {
          kept.shift();
          sent -= 1;
          if (sentWhenMaybeOver !== undefined) sentWhenMaybeOver = Math.max(0, sentWhenMaybeOver - 1);
        }
        if (sent < kept.length) await sleep(CATCH_UP_MS);
      }
    } finally {
      isWorking = false;
    }
  };

  const keepGoing = () => {
    if (isWorking || isOver) return;
    isWorking = true;
    working = work();
  };

  const put = (piece: Uint8Array) => {
    kept.push(piece);
    keepGoing();
  };

  const untilAllIsSent = async () => {
    while (isWorking) await working;
  };

  const untilTheTurnIsOver = async () => {
    for (let looks = LAST_WORDS_MS / PIECE_MS; looks > 0 && isInTurn && !isOver; looks -= 1) await sleep(PIECE_MS);
  };

  const closePolitely = async (last: Ears): Promise<boolean> => {
    try {
      last.socket.send(service.close);
    } catch {
      return false;
    }
    heardAt = Date.now();
    for (let rest = LAST_WORDS_MS; rest > 0; rest = heardAt + LAST_WORDS_MS - Date.now()) {
      const wasPolite = await Promise.race([last.closed, sleep(rest).then(() => undefined)]);
      if (wasPolite !== undefined) return wasPolite;
    }
    return false;
  };

  return {
    play: (theirs) => {
      if (isOver) return true;
      const sound = rateThere === rate ? theirs : doubled(theirs);
      const whole = new Uint8Array(begun.byteLength + sound.byteLength);
      whole.set(begun);
      whole.set(sound, begun.byteLength);
      let at = 0;
      for (; at + pieceBytes <= whole.byteLength; at += pieceBytes) put(whole.slice(at, at + pieceBytes));
      begun = whole.slice(at);
      return kept.length - sent <= MOST_WAITING_PIECES;
    },
    rest: async () => {
      if (begun.byteLength > 0) put(begun);
      begun = new Uint8Array(0);
      for (let closings = 1; ; closings += 1) {
        await untilAllIsSent();
        if (isInTurn && !service.endsTurnWhenClosed) {
          for (let piece = 0; piece < QUIET_END_PIECES; piece += 1) put(new Uint8Array(pieceBytes));
          await untilAllIsSent();
          await untilTheTurnIsOver();
        }
        const last = ears;
        if (last === undefined || isOver) return;
        isClosing = true;
        const wasPolite = await closePolitely(last);
        isClosing = false;
        if (wasPolite || !isInTurn) {
          ears = undefined;
          hangUp(last.socket);
          break;
        }
        if (closings === MOST_CLOSINGS) {
          goAway();
          return;
        }
        breakOff(last);
      }
      if (isInTurn) tell("NothingSaid", "");
      isInTurn = false;
      kept = [];
      sent = 0;
      sentWhenMaybeOver = undefined;
    },
    isGone: () => isOver,
    cut: () => {
      isOver = true;
      if (ears !== undefined) hangUp(ears.socket);
      ears = undefined;
    },
  };
}
