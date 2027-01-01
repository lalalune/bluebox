import type { Listen, LiveHeard } from "../src/hold/ears.ts";

const SAMPLES_A_STEP = 160;
const STARTS_AFTER = 22;
const DRAFT_AFTER = 5;
const ENDS_AFTER = 10;
const MISSES_NOTHING = 15;

interface Part {
  readonly words: string;
  readonly fromStep: number;
  readonly toStep: number;
}

interface Sentence extends Part {
  readonly part: Part;
}

function sentencesOf(part: Part): readonly Sentence[] {
  const texts = part.words.split(/(?<=[.?!])\s+/);
  const letters = texts.reduce((sum, text) => sum + text.length, 0);
  let at = 0;
  return texts.map((words) => {
    const stepAt = (letter: number) => Math.round(part.fromStep + ((part.toStep - part.fromStep) * letter) / letters);
    const fromStep = stepAt(at);
    at += words.length;
    return { words, part, fromStep, toStep: stepAt(at) };
  });
}

export function createPretendEars(line: { readonly step: () => number; readonly parts: () => readonly Part[]; readonly change: ((words: string) => string) | undefined }) {
  const known = new Map<Part, readonly Sentence[]>();
  const played = new Set<number>();
  const heard: string[] = [];
  let tell: ((heard: LiveHeard) => void) | undefined;
  let isOpen = false;
  let words: readonly string[] = [];
  let since = 0;

  const endTheTurn = () => {
    if (!isOpen) return;
    isOpen = false;
    const said = words.join(" ");
    words = [];
    try {
      const text = line.change?.(said) ?? said;
      heard.push(text);
      tell?.(text === "" ? { kind: "nothing" } : { kind: "said", words: text });
    } catch (cause: unknown) {
      tell?.({ kind: "gone", cause });
    }
  };

  const heardOf = ({ words: text, fromStep, toStep }: Sentence): string => {
    const steps = Array.from({ length: toStep - fromStep }, (_, i) => fromStep + i);
    const first = steps.findIndex((step) => played.has(step));
    if (first < 0) return "";
    const tokens = text.split(" ");
    return first <= MISSES_NOTHING ? text : tokens.slice(Math.ceil((first / steps.length) * tokens.length)).join(" ");
  };

  const listen: Listen = (onHeard) => {
    tell = onHeard;
    return {
      play: (sound) => {
        const now = line.step();
        for (let back = Math.round(sound.length / SAMPLES_A_STEP) - 1; back >= 0; back -= 1) played.add(now - back);
      },
      rest: endTheTurn,
      close: () => {
        tell = undefined;
      },
    };
  };

  return {
    listen,
    heard,
    breakOff: () => {
      isOpen = false;
      words = [];
      tell?.({ kind: "gone", cause: new Error("The line broke off.") });
      tell = undefined;
    },
    hear: () => {
      const now = line.step();
      if (!played.has(now)) return;
      for (const part of line.parts()) if (part.words !== "" && !known.has(part)) known.set(part, sentencesOf(part));
      const sentences = [...known.values()].flat();
      for (const sentence of sentences) {
        const { fromStep, toStep } = sentence;
        if (now === Math.min(fromStep + STARTS_AFTER, toStep + DRAFT_AFTER) && !isOpen && heardOf(sentence) !== "") {
          isOpen = true;
          since = now;
          tell?.({ kind: "began" });
        }
        if (now === toStep + DRAFT_AFTER) {
          const text = heardOf(sentence);
          if (text === "") continue;
          words = [...words, text];
          tell?.({ kind: "draft", words: words.join(" ") });
        }
        const isAnotherTalking = sentences.some((other) => other.part !== sentence.part && other.fromStep <= now && now < other.toStep);
        if (now === toStep + ENDS_AFTER && !isAnotherTalking && since < now) endTheTurn();
      }
    },
  };
}
