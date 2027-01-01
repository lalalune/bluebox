// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import type { LiveAsk } from "../src/live-answers.ts";
import { LINES_OF_A_TALK } from "../src/live-call.ts";
import type { Mouth } from "../src/live-speaker.ts";
import { createLiveTalk, type LiveTalk } from "../src/live-talk.ts";

const VOICE_RATE = 24_000;
export const LINE_RATE = 8000;
export const OPENING = "Hi, I'm an AI, calling for Rose. Do you have a table for four on Friday at seven?";
const STEP_MS = 10;
const TICK_MS = 50;
const PIECE_MS = 100;
const MS_A_LETTER = 60;
const BEGAN_AFTER_MS = 300;
const DRAFT_AFTER_MS = 350;
const SAID_AFTER_MS = 450;

export interface Heard {
  readonly words: string;
  readonly from: number;
  to: number;
  isWhole: boolean;
}

export interface Reply {
  readonly afterMs?: number;
  readonly sentences?: readonly string[];
  readonly endCall?: boolean;
  readonly breaks?: Error;
}

export interface TheySay {
  readonly ms?: number;
  readonly draft?: string;
  readonly isDrafted?: boolean;
  readonly saidAfterMs?: number;
  readonly saysPartAfterMs?: number;
}

export function createClock() {
  let time = 0;
  let count = 0;
  let waiting: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  return {
    now: () => time,
    after: (ms: number, run: () => void) => {
      count += 1;
      waiting.push({ at: time + ms, order: count, run });
    },
    step: async () => {
      time += STEP_MS;
      const due = waiting.filter(({ at }) => at <= time).sort((a, b) => a.at - b.at || a.order - b.order);
      waiting = waiting.filter(({ at }) => at > time);
      for (const { run } of due) {
        run();
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      }
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    },
  };
}

type Clock = ReturnType<typeof createClock>;

function pretendMouth(clock: Clock, talk: () => LiveTalk) {
  const heard: Heard[] = [];
  let line: { id: string; words: string; ms: number; isEnded: boolean; since: number | undefined }[] = [];
  let count = 0;
  let playing: Heard | undefined;
  const mouth: Mouth = {
    announce: (words) => {
      count += 1;
      line.push({ id: String(count), words, ms: 0, isEnded: false, since: undefined });
      return String(count);
    },
    sound: (id, pcm) => {
      const speech = line.find((one) => one.id === id);
      if (speech !== undefined) speech.ms += (pcm.byteLength / 2 / VOICE_RATE) * 1000;
    },
    end: (id) => {
      const speech = line.find((one) => one.id === id);
      if (speech !== undefined) speech.isEnded = true;
    },
    hush: () => {
      if (playing !== undefined) playing.to = clock.now();
      playing = undefined;
      line = [];
    },
  };
  return {
    mouth,
    heard,
    isPlaying: () => playing !== undefined,
    step: () => {
      const [speech] = line;
      if (speech === undefined) return;
      if (speech.since === undefined && speech.ms > 0) {
        speech.since = clock.now();
        const now: Heard = { words: speech.words, from: clock.now(), to: Number.POSITIVE_INFINITY, isWhole: false };
        playing = now;
        heard.push(now);
        talk().take({ type: "sounding", id: speech.id });
        return;
      }
      if (speech.since === undefined || !speech.isEnded || clock.now() - speech.since < speech.ms) return;
      if (playing !== undefined) Object.assign(playing, { to: clock.now(), isWhole: true });
      playing = undefined;
      line = line.slice(1);
      talk().take({ type: "spoke", id: speech.id });
    },
  };
}

export function pretendCall(
  given: {
    readonly brain?: (ask: LiveAsk, asked: number) => Reply;
    readonly voice?: (words: string, asked: number) => { readonly afterMs?: number; readonly breaks?: Error; readonly partMs?: number };
    readonly afterTrouble?: (failed: number) => "nothing" | "ask-again" | "goodbye";
    readonly answersThem?: boolean;
    readonly brainMs?: number;
    readonly voiceMs?: number;
  } = {},
) {
  const clock = createClock();
  const asks: { readonly heard: string; readonly at: number; readonly history: LiveAsk["history"]; readonly ask: LiveAsk }[] = [];
  const fetched: string[] = [];
  const written: string[] = [];
  const troubles: string[] = [];
  let hungUpAt: number | undefined;
  let noise = { from: 0, to: 0 };
  let failed = 0;
  const talk: LiveTalk = createLiveTalk({
    now: clock.now,
    opening: { words: OPENING, answersThem: given.answersThem ?? true },
    lines: LINES_OF_A_TALK,
    lineRate: LINE_RATE,
    voiceRate: VOICE_RATE,
    makesDrafts: () => true,
    mouth: {
      announce: (words) => mouth.mouth.announce(words),
      sound: (id, pcm) => mouth.mouth.sound(id, pcm),
      end: (id) => mouth.mouth.end(id),
      hush: () => mouth.mouth.hush(),
    },
    think: (ask) =>
      new Promise((resolve, reject) => {
        asks.push({ heard: ask.heard, at: clock.now(), history: ask.history, ask });
        const reply = given.brain?.(ask, asks.length) ?? {};
        const { afterMs = given.brainMs ?? 240, sentences = ["Seven thirty works.", "Could you book it for Rose?"], endCall = false, breaks } = reply;
        clock.after(afterMs, () => {
          if (breaks !== undefined) {
            reject(breaks);
            return;
          }
          for (const [at, sentence] of sentences.entries()) clock.after(at * 40, () => ask.say(sentence));
          clock.after(sentences.length * 40, () => resolve({ endCall }));
        });
      }),
    fetchSound: (words, onSound) =>
      new Promise((resolve, reject) => {
        fetched.push(words);
        const isReady = words === OPENING || Object.values(LINES_OF_A_TALK).includes(words);
        const { afterMs = isReady ? 0 : (given.voiceMs ?? 100), breaks, partMs } = given.voice?.(words, fetched.length) ?? {};
        const wholeMs = words.length * MS_A_LETTER;
        const soundOf = (ms: number) => new Uint8Array(Math.round((ms * VOICE_RATE) / 1000) * 2).fill(40);
        if (isReady && afterMs === 0) {
          onSound(soundOf(wholeMs));
          resolve();
          return;
        }
        clock.after(afterMs, () => {
          if (breaks !== undefined && partMs === undefined) {
            reject(breaks);
            return;
          }
          onSound(soundOf(partMs ?? wholeMs / 2));
          clock.after(60, () => {
            if (breaks !== undefined) {
              reject(breaks);
              return;
            }
            onSound(soundOf(wholeMs / 2));
            resolve();
          });
        });
      }),
    theySaid: (words) => written.push(`They: ${words}`),
    weSaid: (words) => written.push(`We: ${words}`),
    wordsAfterTrouble: () => {
      failed += 1;
      return given.afterTrouble?.(failed) ?? (failed > 1 ? "goodbye" : "ask-again");
    },
    answered: () => undefined,
    hangUp: () => {
      hungUpAt = clock.now();
    },
    tell: (what, detail) => troubles.push(`${what}: ${detail}`),
  });
  const mouth = pretendMouth(clock, () => talk);

  const lineBefore = (end: number) =>
    Int16Array.from({ length: (LINE_RATE * PIECE_MS) / 1000 }, (_, i) => {
      const at = end - PIECE_MS + (i * 1000) / LINE_RATE;
      return at >= noise.from && at < noise.to ? (i % 2) * 6000 - 3000 : i % 3;
    });

  const run = async (ms: number) => {
    const until = clock.now() + ms;
    while (clock.now() < until) {
      await clock.step();
      mouth.step();
      if (clock.now() % PIECE_MS === 0) talk.lineSound(lineBefore(clock.now()));
      if (clock.now() % TICK_MS === 0) talk.tick();
    }
  };

  const makeNoise = (ms: number) => {
    noise = { from: clock.now(), to: clock.now() + ms };
  };

  const theySay = (words: string, { ms = words.length * MS_A_LETTER, draft = words, isDrafted = true, saidAfterMs = SAID_AFTER_MS, saysPartAfterMs }: TheySay = {}) => {
    makeNoise(ms);
    clock.after(Math.min(BEGAN_AFTER_MS, ms), talk.began);
    if (saysPartAfterMs !== undefined) clock.after(saysPartAfterMs, () => talk.words(words.split(" ").slice(0, 2).join(" ")));
    if (isDrafted) clock.after(ms + DRAFT_AFTER_MS, () => talk.draft(draft));
    clock.after(ms + saidAfterMs, () => talk.said(words));
    return ms + saidAfterMs;
  };

  return {
    talk,
    clock,
    asks,
    fetched,
    written,
    troubles,
    heard: mouth.heard,
    isPlaying: mouth.isPlaying,
    hungUpAt: () => hungUpAt,
    run,
    makeNoise,
    theySay,
    wordsHeard: () => mouth.heard.map(({ words }) => words),
    openIt: async () => {
      talk.open("");
      await run(OPENING.length * MS_A_LETTER + 100);
    },
  };
}
