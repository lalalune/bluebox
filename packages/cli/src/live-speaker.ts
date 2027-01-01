// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { toErrorMessage } from "@bluebox/core";
import { pauseBefore } from "./live-loudness.ts";
import { heardPart } from "./live-words.ts";

const TRIES = 2;
const HEARD_NOTHING_OF_IT_MS = 250;
const BACK_TO_A_PAUSE_MS = 1200;

export interface Mouth {
  readonly announce: (words: string) => string;
  readonly sound: (id: string, pcm: Uint8Array) => void;
  readonly end: (id: string) => void;
  readonly hush: () => void;
}

export interface MouthEvent {
  readonly type?: string;
  readonly id?: string;
}

export interface Speech<Of> {
  readonly kind: "opening" | "answer" | "line" | "last";
  readonly words: string;
  readonly answer: Of | undefined;
  readonly voice: AbortController;
  parts: Uint8Array[];
  state: "waits" | "given" | "sounds" | "over";
  id: string;
  tries: number;
  isAsked: boolean;
  isWhole: boolean;
  fromByte: number;
  soundsSince: number;
}

export interface SpeakerHost<Of> {
  readonly now: () => number;
  readonly voiceRate: number;
  readonly mouth: Mouth;
  readonly fetchSound: (words: string, onSound: (pcm: Uint8Array) => void, signal: AbortSignal) => Promise<void>;
  readonly tell: (what: string, detail: string) => void;
  readonly isADraft: (speech: Speech<Of>) => boolean;
  readonly mayBegin: (speech: Speech<Of>) => boolean;
  readonly begins: (speech: Speech<Of>) => boolean;
  readonly isDone: (speech: Speech<Of>) => void;
  readonly cannotBeSaid: (speech: Speech<Of>, cause: unknown) => void;
}

export interface Speaker<Of> {
  readonly line: () => readonly Speech<Of>[];
  readonly sounding: () => Speech<Of> | undefined;
  readonly fetch: (speech: Speech<Of>) => void;
  readonly add: (...speeches: readonly Speech<Of>[]) => void;
  readonly addFirst: (speech: Speech<Of>) => void;
  readonly remove: (isGone: (speech: Speech<Of>) => boolean) => void;
  readonly goOn: () => void;
  readonly stop: () => string;
  readonly take: (event: MouthEvent) => void;
}

export function makeSpeech<Of>(kind: Speech<Of>["kind"], words: string, answer?: Of): Speech<Of> {
  return {
    kind,
    words,
    answer,
    voice: new AbortController(),
    parts: [],
    state: "waits",
    id: "",
    tries: 0,
    isAsked: false,
    isWhole: false,
    fromByte: 0,
    soundsSince: 0,
  };
}

export function createSpeaker<Of>(host: SpeakerHost<Of>): Speaker<Of> {
  const { mouth, now, tell } = host;
  let line: readonly Speech<Of>[] = [];

  const msOf = (bytes: number) => (bytes / 2 / host.voiceRate) * 1000;
  const sounding = () => line.find(({ state }) => state === "sounds");

  const giveToTheMouth = (speech: Speech<Of>) => {
    speech.id = mouth.announce(speech.words);
    speech.state = "given";
    const parts = speech.fromByte === 0 ? speech.parts : [Buffer.concat(speech.parts).subarray(speech.fromByte)];
    for (const part of parts) mouth.sound(speech.id, part);
    if (speech.isWhole) mouth.end(speech.id);
  };

  const goOn = () => {
    for (const [at, speech] of line.entries()) {
      fetch(speech);
      if (speech.state !== "waits") continue;
      const isNext = at > 0 && speech.answer !== undefined && line[at - 1]?.answer === speech.answer;
      if (speech.parts.length === 0 || (!isNext && !host.mayBegin(speech))) return;
      giveToTheMouth(speech);
    }
  };

  const fetch = (speech: Speech<Of>) => {
    if (speech.isAsked) return;
    speech.isAsked = true;
    speech.tries += 1;
    const isGone = () => speech.voice.signal.aborted;
    const onSound = (pcm: Uint8Array) => {
      if (isGone()) return;
      speech.parts.push(pcm);
      if (speech.state === "waits") goOn();
      else mouth.sound(speech.id, pcm);
    };
    const onEnd = (cause: unknown) => {
      if (isGone()) return;
      if (cause !== undefined) tell("voice-failed", toErrorMessage(cause));
      if (speech.parts.length === 0) {
        hasNoSound(speech, cause ?? new Error("No sound came for this sentence."));
        return;
      }
      speech.isWhole = true;
      if (speech.state !== "waits") mouth.end(speech.id);
    };
    void host.fetchSound(speech.words, onSound, speech.voice.signal).then(() => onEnd(undefined), onEnd);
  };

  const hasNoSound = (speech: Speech<Of>, cause: unknown) => {
    speech.isAsked = false;
    if (host.isADraft(speech)) return;
    if (speech.tries < TRIES) fetch(speech);
    else cannotBeSaid(speech, cause);
  };

  const cannotBeSaid = (speech: Speech<Of>, cause: unknown) => {
    line = line.filter((one) => one !== speech);
    host.cannotBeSaid(speech, cause);
  };

  const isDone = (speech: Speech<Of>) => {
    if (speech.state === "over") return;
    speech.state = "over";
    line = line.filter((one) => one !== speech);
    host.isDone(speech);
  };

  const startsToSound = (speech: Speech<Of>) => {
    if (speech.state !== "given") return;
    for (const earlier of line.slice(0, line.indexOf(speech))) isDone(earlier);
    if (!host.begins(speech)) {
      tell("taken-back", speech.words);
      mouth.hush();
      for (const one of line) Object.assign(one, { state: "waits", id: "" });
      return;
    }
    speech.state = "sounds";
    speech.soundsSince = now();
    tell("sounds", speech.words);
  };

  return {
    line: () => line,
    sounding,
    fetch,
    goOn,
    add: (...speeches) => {
      line = [...line, ...speeches];
      goOn();
    },
    addFirst: (speech) => {
      line = [speech, ...line];
      goOn();
    },
    remove: (isGone) => {
      line = line.filter((speech) => !isGone(speech));
    },
    stop: () => {
      const speech = sounding();
      mouth.hush();
      for (const one of line) Object.assign(one, { state: "waits", id: "" });
      line = [];
      if (speech === undefined) return "";
      const played = msOf(speech.fromByte) + now() - speech.soundsSince;
      const pcm = new Uint8Array(Buffer.concat(speech.parts));
      speech.fromByte = pauseBefore(new Int16Array(pcm.buffer, 0, Math.floor(pcm.byteLength / 2)), host.voiceRate, played, BACK_TO_A_PAUSE_MS) * 2;
      return played < HEARD_NOTHING_OF_IT_MS ? "" : heardPart(speech.words, played, speech.isWhole ? msOf(pcm.byteLength) : 0);
    },
    take: ({ type, id }) => {
      const speech = line.find((one) => one.id !== "" && one.id === id);
      if (speech === undefined) return;
      if (type === "sounding" || type === "spoke") startsToSound(speech);
      if (type === "spoke" && speech.state === "sounds") isDone(speech);
      if (type === "unsaid") Object.assign(speech, { state: "waits", id: "" });
      if (type === "error") cannotBeSaid(speech, new Error("This sentence could not be spoken."));
      goOn();
    },
  };
}
