import { concatPcm16, decodeMulaw, encodeMulaw, resamplePcm16 } from "@bluebox/voice";
import { onlyTrueText } from "../src/first-words.ts";
import { keyTones } from "../src/hold/keys.ts";
import { createHoldKeeper, type HoldKeeper } from "../src/hold/keeper.ts";
import { createPretendEars } from "./hold-ears.ts";
import { RATE, chance } from "./hold-sounds.ts";

export const FIRST_WORDS = "Hi, I'm an AI, calling for Dave.";

const STEP_MS = 20;
const STEP = (RATE * STEP_MS) / 1000;
const MS_A_LETTER = 55;
const EARS_MS = 300;
const BRAIN_MS = 250;
const VOICE_MS = 100;
const SHORTEST_KEY_MS = 100;
const TURNS_TO_SETTLE = 40;
const LOWS = [697, 770, 852, 941] as const;
const HIGHS = [1209, 1336, 1477] as const;
const KEYS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["*", "0", "#"],
] as const;

export type Truth = "person" | "recording" | "music" | "ringing" | "tone";

interface Playing {
  readonly sound: Int16Array;
  readonly truth: Truth;
  readonly words: string;
  readonly fromStep: number;
  readonly toStep: number;
  readonly loops: boolean;
}

export interface Uttered {
  readonly atMs: number;
  readonly what: "opening" | "greeting" | "introduction" | "errand" | "answer" | "words" | "keys" | "goodbye";
  readonly text: string;
  readonly over: readonly Truth[];
}

export interface CallReport {
  readonly uttered: readonly Uttered[];
  readonly shown: readonly { readonly atMs: number; readonly line: string }[];
  readonly keysHeard: string;
  readonly outcome: string;
  readonly endedAtMs: number;
  readonly tally: ReturnType<HoldKeeper["tally"]>;
  readonly voices: readonly { readonly words: string; readonly fromMs: number; readonly toMs: number; readonly truth: Truth }[];
  readonly noticedMs: readonly number[];
  readonly earsSent: readonly string[];
  readonly prompts: readonly { readonly prompt: string; readonly said: string }[];
  readonly troubles: readonly unknown[];
  readonly recorded: readonly string[];
  readonly lines: readonly { readonly atMs: number; readonly line: string }[];
}

export interface OtherSide {
  readonly play: (sound: Int16Array, truth: Truth, words?: string) => Promise<void>;
  readonly loop: (sound: Int16Array, truth: Truth) => () => void;
  readonly wait: (ms: number) => Promise<void>;
  readonly waitForWords: (ms: number) => Promise<string | undefined>;
  readonly waitForKeys: (ms: number) => Promise<string | undefined>;
  readonly hasSaid: (what: Uttered["what"]) => boolean;
  readonly isOver: () => boolean;
  readonly hangUp: () => void;
}

function strength(sound: Int16Array, hertz: number): number {
  let one = 0;
  let two = 0;
  const turn = 2 * Math.cos((2 * Math.PI * hertz) / RATE);
  for (const sample of sound) {
    const next = sample + turn * one - two;
    two = one;
    one = next;
  }
  return (one * one + two * two - turn * one * two) / (sound.length * sound.length);
}

export function createOldKeyReader(onKey: (key: string, ms: number) => void) {
  let last = "";
  let since = 0;
  const block = (RATE * 10) / 1000;
  let waiting: Int16Array = new Int16Array(0);
  const read = (sound: Int16Array): string => {
    const pick = (all: readonly number[]) => all.map((hertz) => strength(sound, hertz)).reduce((best, value, i, list) => (value > (list[best] ?? 0) ? i : best), 0);
    const low = pick(LOWS);
    const high = pick(HIGHS);
    const whole = sound.reduce((sum, sample) => sum + sample * sample, 0) / sound.length;
    const a = strength(sound, LOWS[low] ?? 0);
    const b = strength(sound, HIGHS[high] ?? 0);
    const isLoud = whole > (32_768 * 10 ** (-30 / 20)) ** 2;
    return isLoud && (a + b) * 2 > whole * 0.55 && a / b < 6 && b / a < 6 ? (KEYS[low]?.[high] ?? "") : "";
  };
  return (sound: Int16Array) => {
    waiting = concatPcm16([waiting, sound]);
    while (waiting.length >= block * 2) {
      const key = read(waiting.slice(0, block * 2));
      waiting = waiting.slice(block);
      if (key === last) {
        since += 10;
        continue;
      }
      if (last !== "" && since + 10 >= SHORTEST_KEY_MS) onKey(last, since + 10);
      last = key;
      since = 0;
    }
  };
}

export interface PretendCall {
  readonly errand: string;
  readonly holdMinutes?: number;
  readonly longestMs?: number;
  readonly noise?: Int16Array;
  readonly isWide?: boolean;
  readonly answersWith?: (heard: string) => string;
  readonly menuAnswer?: (said: string, prompt: string) => string;
  readonly ears?: (words: string) => string;
  readonly hearsLive?: boolean;
  readonly liveEarsBreakAtMs?: number;
  readonly otherSide: (line: OtherSide) => Promise<void>;
}

export async function pretendCall(call: PretendCall): Promise<CallReport> {
  let step = 0;
  let playing: Playing[] = [];
  const all: Playing[] = [];
  const timers: { readonly at: number; readonly run: () => void }[] = [];
  const uttered: Uttered[] = [];
  const shown: { readonly atMs: number; readonly line: string }[] = [];
  const earsSent: string[] = [];
  const prompts: { readonly prompt: string; readonly said: string }[] = [];
  const troubles: unknown[] = [];
  const recorded: string[] = [];
  const lines: { readonly atMs: number; readonly line: string }[] = [];
  const noticed: number[] = [];
  const crackle = chance(7);
  let keysHeard = "";
  let keysAt = 0;
  let keysTaken = 0;
  let outcome = "";
  let over = false;
  let busyUntil = 0;
  let speakingUntil = 0;
  let voicedAt: number | undefined;
  const now = () => step * STEP_MS;
  const after = (ms: number) =>
    new Promise<void>((resolve) => {
      timers.push({ at: now() + ms, run: resolve });
    });

  const truthNow = (): readonly Truth[] => playing.filter(({ fromStep, toStep }) => step >= fromStep && step < toStep).map(({ truth }) => truth);
  const reader = createOldKeyReader((key) => {
    keysHeard += key;
    keysAt = now();
  });

  const utter = (what: Uttered["what"], text: string, ms: number, voiceMs = VOICE_MS) => {
    const start = Math.max(now() + voiceMs, busyUntil);
    busyUntil = start + ms;
    timers.push({
      at: start,
      run: () => {
        if (over) return;
        uttered.push({ atMs: now(), what, text, over: truthNow() });
        speakingUntil = Math.max(speakingUntil, start + ms);
        keeper.speaking(true);
      },
    });
    timers.push({
      at: start + ms,
      run: () => {
        if (now() < speakingUntil) return;
        keeper.speaking(false);
      },
    });
  };
  const say = (what: Uttered["what"], text: string, voiceMs?: number) => utter(what, text, text.length * MS_A_LETTER, voiceMs);

  const hear = async (_wav: Uint8Array, span: { readonly fromMs: number; readonly toMs: number }): Promise<string> => {
    const drift = heardStepsBehind * STEP_MS;
    const words = all
      .filter(({ fromStep, toStep, words: text }) => text !== "" && Math.min(toStep * STEP_MS, span.toMs + drift) - Math.max(fromStep * STEP_MS, span.fromMs + drift) > 150)
      .map((part) => {
        const length = part.toStep - part.fromStep;
        const tokens = part.words.split(" ");
        const share = (ms: number) => Math.min(1, Math.max(0, (ms + drift) / STEP_MS / length - part.fromStep / length));
        return tokens.slice(Math.floor(share(span.fromMs + 120) * tokens.length), Math.ceil(share(span.toMs - 60) * tokens.length)).join(" ");
      })
      .join(" ");
    await after(EARS_MS);
    const heard = call.ears?.(words) ?? words;
    earsSent.push(heard);
    return heard;
  };

  let heardStepsBehind = 0;
  const live = createPretendEars({ step: () => step, parts: () => all, change: call.ears });
  const keeper = createHoldKeeper({
    now,
    ...(call.hearsLive === false ? {} : { listen: live.listen }),
    errand: call.errand,
    holdMinutes: call.holdMinutes ?? 0,
    openAfterMs: 2000,
    rate: call.isWide === true ? 16_000 : RATE,
    hear,
    isTrue: (words) => onlyTrueText({ callerName: "Dave" }, words) === words,
    think: async (prompt, said) => {
      prompts.push({ prompt, said });
      await after(BRAIN_MS);
      return call.menuAnswer?.(said, prompt) ?? "[WAIT]";
    },
    greet: (heard) => {
      say(heard === "" ? "opening" : "greeting", FIRST_WORDS, 0);
      say("errand", call.errand, 0);
    },
    introduce: () => {
      say("introduction", `${FIRST_WORDS} ${call.errand}`, 0);
    },
    answer: (words) => {
      void after(BRAIN_MS).then(() => {
        if (keeper.mayTalk()) say("answer", call.answersWith?.(words) ?? "Yes, exactly.");
      });
    },
    say: (words) => say("words", words),
    sayGoodbye: (words) => say("goodbye", words, 0),
    press: (keys) => {
      const tones = keyTones(keys, RATE, 0.35);
      utter("keys", keys, (tones.length / RATE) * 1000);
      void after(VOICE_MS).then(() => {
        const line = decodeMulaw(encodeMulaw(tones)).map((sample) => Math.round(sample * 0.5 + (crackle() - 0.5) * 200));
        reader(concatPcm16([line, new Int16Array(RATE / 10)]));
      });
    },
    show: (line) => shown.push({ atMs: now(), line }),
    recorded: (words) => recorded.push(words),
    theyStopped: () => undefined,
    heardNothing: () => undefined,
    finish: (how, goodbye) => {
      outcome = how;
      if (goodbye !== "") say("goodbye", goodbye, 0);
      void after(goodbye === "" ? 0 : goodbye.length * MS_A_LETTER + 700).then(() => {
        over = true;
      });
    },
    trouble: (cause) => troubles.push(cause),
  });

  const otherSide: OtherSide = {
    play: async (sound, truth, words = "") => {
      const part = { sound, truth, words, fromStep: step, toStep: step + Math.ceil(sound.length / STEP), loops: false };
      playing.push(part);
      all.push(part);
      if (truth === "person") voicedAt ??= now();
      await after((sound.length / RATE) * 1000);
    },
    loop: (sound, truth) => {
      const part = { sound, truth, words: "", fromStep: step, toStep: Number.MAX_SAFE_INTEGER, loops: true };
      playing.push(part);
      return () => {
        playing = playing.filter((each) => each !== part);
      };
    },
    wait: after,
    waitForWords: async (ms) => {
      const spokenWords = () => uttered.filter(({ what }) => what !== "keys");
      const before = speakingUntil > now() ? spokenWords().length - 1 : spokenWords().length;
      const until = now() + ms;
      while (spokenWords().length <= before && now() < until && !over) await after(STEP_MS);
      if (spokenWords().length <= before) return undefined;
      while (busyUntil > now() && !over) await after(STEP_MS);
      return spokenWords().at(-1)?.text;
    },
    waitForKeys: async (ms) => {
      const until = now() + ms;
      while (now() < until && !over) {
        if (keysHeard.length > keysTaken && now() - keysAt > 600) {
          const keys = keysHeard.slice(keysTaken);
          keysTaken = keysHeard.length;
          return keys;
        }
        await after(STEP_MS * 5);
      }
      return undefined;
    },
    hasSaid: (what) => uttered.some((each) => each.what === what),
    isOver: () => over,
    hangUp: () => {
      over = true;
    },
  };

  let failure: unknown;
  keeper.pickedUp();
  void call.otherSide(otherSide).catch((cause: unknown) => {
    failure = cause;
    over = true;
  });
  const settle = async () => {
    for (let turn = 0; turn < TURNS_TO_SETTLE; turn += 1) await Promise.resolve();
  };
  await settle();
  const longest = call.longestMs ?? 30 * 60_000;
  while (!over && now() < longest) {
    const mixed = new Int16Array(STEP);
    playing = playing.filter(({ toStep }) => toStep > step);
    for (const part of playing) {
      for (let i = 0; i < STEP; i += 1) {
        const at = (step - part.fromStep) * STEP + i;
        mixed[i] = (mixed[i] ?? 0) + (part.sound[part.loops ? at % part.sound.length : at] ?? 0);
      }
    }
    for (let i = 0; i < STEP; i += 1) {
      const noise = call.noise === undefined ? (crackle() - 0.5) * 24 : (call.noise[(step * STEP + i) % call.noise.length] ?? 0);
      mixed[i] = Math.max(-32_768, Math.min(32_767, Math.round((mixed[i] ?? 0) + noise)));
    }
    if (now() < speakingUntil) heardStepsBehind += 1;
    const heard = decodeMulaw(encodeMulaw(mixed));
    keeper.sound(call.isWide === true ? resamplePcm16(heard, RATE, 16_000) : heard);
    live.hear();
    if (now() === call.liveEarsBreakAtMs) live.breakOff();
    keeper.tick();
    if (voicedAt !== undefined && (keeper.line() === "SomebodyTalks" || keeper.line() === "PersonTalks")) {
      noticed.push(now() - voicedAt);
      voicedAt = undefined;
    }
    if (lines.at(-1)?.line !== keeper.line()) lines.push({ atMs: now(), line: keeper.line() });
    step += 1;
    const due = timers.filter(({ at }) => at <= now());
    if (due.length > 0) {
      for (const timer of due) timers.splice(timers.indexOf(timer), 1);
      for (const { run } of due) run();
      await settle();
    } else if (step % 10 === 0) {
      await settle();
    }
  }
  keeper.close();
  if (failure !== undefined) throw new Error("The other side of the pretend call broke.", { cause: failure });
  return {
    uttered,
    shown,
    keysHeard,
    outcome,
    endedAtMs: now(),
    tally: keeper.tally(),
    voices: all.filter(({ words }) => words !== "").map(({ words, fromStep, toStep, truth }) => ({ words, truth, fromMs: fromStep * STEP_MS, toMs: toStep * STEP_MS })),
    noticedMs: noticed,
    earsSent: [...earsSent, ...live.heard],
    prompts,
    troubles,
    recorded,
    lines,
  };
}
