// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { encodePcm16ToWav, resamplePcm16 } from "@bluebox/voice";
import { isOutOfMoney } from "../hosted.ts";
import { Hold } from "./rules.ts";
import { MS_A_STEP } from "./sound.ts";
import type { Piece } from "./watch.ts";

const PIECE_RATE = 16_000;
const KEPT_SECONDS = 12;
const BEFORE_THE_WAKING_MS = 1200;
const THEY_BEGAN_BEFORE_STEPS = 25;
const LOUD_ENOUGH = 16_000;
const MOST_GAIN = 60;

export type LiveHeard =
  | { readonly kind: "began" }
  | { readonly kind: "draft"; readonly words: string }
  | { readonly kind: "said"; readonly words: string }
  | { readonly kind: "nothing" }
  | { readonly kind: "gone"; readonly cause: unknown };

export interface LiveLine {
  readonly play: (sound: Int16Array) => void;
  readonly rest: () => void;
  readonly close: () => void;
}

export type Listen = (tell: (heard: LiveHeard) => void) => LiveLine;
export type Hear = (wav: Uint8Array, span: { readonly fromMs: number; readonly toMs: number }) => Promise<string>;

interface Span {
  readonly fromStep: number;
  readonly toStep: number;
}

export interface Turn extends Span {
  readonly words: string;
}

function wavForEars(sound: Int16Array, rate: number): Uint8Array {
  const peak = sound.reduce((most, sample) => Math.max(most, Math.abs(sample)), 1);
  const gain = Math.min(MOST_GAIN, Math.max(1, LOUD_ENOUGH / peak));
  const raised = gain === 1 ? sound : sound.map((sample) => Math.round(sample * gain));
  return encodePcm16ToWav(resamplePcm16(raised, rate, PIECE_RATE), PIECE_RATE, 1);
}

function createRing(size: number) {
  const ring = new Int16Array(size);
  let written = 0;
  return {
    written: () => written,
    add: (pcm: Int16Array) => {
      for (const sample of pcm) {
        ring[written % size] = sample;
        written += 1;
      }
    },
    between: (from: number, to: number): Int16Array => {
      const first = Math.max(0, from, written - size);
      return Int16Array.from({ length: Math.max(0, Math.min(to, written) - first) }, (_, i) => ring[(first + i) % size] ?? 0);
    },
  };
}

interface Draft {
  readonly words: string;
  readonly atStep: number;
}

export function createEars(options: {
  readonly rate: number;
  readonly listen: Listen | undefined;
  readonly hear: Hear;
  readonly steps: () => number;
  readonly voiceSince: () => number | undefined;
  readonly onTurn: (turn: Turn) => void;
  readonly onTrouble: (cause: unknown) => void;
}) {
  const { rate, steps } = options;
  const kept = createRing(rate * KEPT_SECONDS);
  let live: LiveLine | undefined;
  let mayBeLive = options.listen !== undefined;
  let isAwake = false;
  let listenedForAReasonAt = 0;
  let played = 0;
  let heardSamples = 0;
  let openSince: number | undefined;
  let draft: Draft | undefined;
  let taken = "";
  let endedAt = 0;
  let inTheEars = 0;
  let turnsBefore: Promise<void> = Promise.resolve();

  const hearPiece = async ({ fromStep, toStep }: Span, earlier: Promise<void>): Promise<void> => {
    const samples = (rate * MS_A_STEP) / 1000;
    const sound = kept.between(fromStep * samples, toStep * samples);
    heardSamples += sound.length;
    inTheEars += 1;
    try {
      const words = await options.hear(wavForEars(sound, rate), { fromMs: fromStep * MS_A_STEP, toMs: toStep * MS_A_STEP });
      await earlier;
      endedAt = steps();
      options.onTurn({ words: words.trim(), fromStep, toStep });
    } catch (cause: unknown) {
      await earlier;
      options.onTrouble(cause);
    } finally {
      inTheEars -= 1;
    }
  };

  const hearInPieces = (span: Span) => {
    turnsBefore = hearPiece(span, turnsBefore);
  };

  const take = (heard: LiveHeard) => {
    if (heard.kind === "gone") {
      const since = openSince;
      live = undefined;
      mayBeLive = false;
      openSince = undefined;
      draft = undefined;
      if (isOutOfMoney(heard.cause)) options.onTrouble(heard.cause);
      else if (since !== undefined) hearInPieces({ fromStep: since, toStep: steps() });
      return;
    }
    if (heard.kind === "began") {
      openSince = Math.max(0, steps() - THEY_BEGAN_BEFORE_STEPS);
      taken = "";
      return;
    }
    const words = heard.kind === "nothing" ? "" : heard.words.slice(heard.words.startsWith(taken) ? taken.length : 0).trim();
    if (heard.kind === "draft") {
      draft = words === "" ? undefined : { words, atStep: steps() };
      return;
    }
    const fromStep = openSince ?? steps();
    openSince = undefined;
    draft = undefined;
    taken = "";
    endedAt = steps();
    if (words !== "") options.onTurn({ words, fromStep, toStep: endedAt });
  };

  const playOn = () => {
    const upTo = kept.written();
    const from = Math.max(played, upTo - (rate * BEFORE_THE_WAKING_MS) / 1000);
    live ??= options.listen?.(take);
    live?.play(kept.between(from, upTo));
    heardSamples += upTo - from;
    played = upTo;
  };

  return {
    keep: kept.add,
    follow: (personIsThere: boolean, soundIsNew: boolean) => {
      if (!mayBeLive) return;
      if (soundIsNew || openSince !== undefined) listenedForAReasonAt = steps();
      const seconds = (since: number) => Math.floor(((steps() - since) * MS_A_STEP) / 1000);
      if (Hold.earsHaveRestedEnough(seconds(listenedForAReasonAt))) listenedForAReasonAt = steps();
      const listens = Hold.earsListen(personIsThere, seconds(listenedForAReasonAt), seconds(endedAt));
      if (listens) playOn();
      else if (isAwake) live?.rest();
      isAwake = listens;
    },
    take: (piece: Piece) => {
      if (mayBeLive || piece.isMusic) return;
      hearInPieces(piece);
    },
    draft: () => (openSince === undefined ? undefined : draft),
    takeTheDraft: () => {
      if (draft === undefined || openSince === undefined) return;
      const { words, atStep } = draft;
      const fromStep = openSince;
      taken = `${taken} ${words}`.trim();
      draft = undefined;
      openSince = atStep;
      endedAt = steps();
      options.onTurn({ words, fromStep, toStep: atStep });
    },
    hasTakenWords: () => taken !== "",
    openSince: () => (mayBeLive ? openSince : options.voiceSince()),
    isBusy: () => inTheEars > 0 || (mayBeLive ? openSince : options.voiceSince()) !== undefined,
    quietMs: () => (steps() - endedAt) * MS_A_STEP,
    heardSeconds: () => heardSamples / rate,
    close: () => {
      live?.close();
      live = undefined;
      mayBeLive = false;
    },
  };
}
