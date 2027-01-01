// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { Call } from "@bluebox/core";
import { Duration, Effect } from "effect";
import { afterYesItIsAnAi, onlyTrueText, taskAlone, type FirstWords } from "../first-words.ts";
import type { HostedCall } from "../hosted-call.ts";
import { thinkWhole, type HostedEngines } from "../hosted.ts";
import { withKeyTones, withoutMarks } from "./keys.ts";
import type { Listen } from "./ears.ts";
import { createHoldKeeper, type HoldHost, type HoldKeeper } from "./keeper.ts";
import { KEEPER_RATE, createLineReader, type LineEvent } from "./line-sound.ts";
import { recordingInWords } from "./prompts.ts";

export const MAC_TONE_LOUDNESS = 0.35;
export const CARRIER_TONE_LOUDNESS = 0.8;
export const SOMEBODY_NEW =
  "Somebody new may be on the line. If they do not know yet what it is about, say it in one short sentence. If they go on from before, answer them.";

const nothing = () => undefined;
const TICK_MS = 100;
const MOST_TOKENS = 600;
const CALM = 0.2;
const ONLY_FOR_NOW: ReadonlySet<string> = new Set(["It rings", "A recording is talking", "A menu is talking"]);
const SPEAKING_IS_OVER: ReadonlySet<string | undefined> = new Set(["spoke", "unsaid", "error"]);

type Talk = Pick<HoldHost, "greet" | "introduce" | "answer" | "say" | "finish" | "trouble" | "openAfterMs"> & Partial<Pick<HoldHost, "theyStopped" | "heardNothing" | "sayGoodbye">>;

export interface HoldLine extends Talk {
  readonly hosted: HostedCall;
  readonly objective: string;
  readonly holdMinutes: number;
  readonly soundRate: number;
  readonly toneLoudness: number;
  readonly rate: HoldHost["rate"];
  readonly show: (line: string) => void;
  readonly note: (text: string) => void;
  readonly isSpeaking: () => boolean;
  readonly isOver: () => boolean;
}

export interface HeldLine {
  readonly voice: HostedCall;
  readonly keeper: HoldKeeper;
}

export function isPassing(line: string): boolean {
  return line.startsWith("On hold for ") || ONLY_FOR_NOW.has(line);
}

export function onlyWords(sentence: string): string {
  return withoutMarks(sentence);
}

export function promptAfter(prompt: string, justSaid: string, isSomebodyNew: boolean): string {
  return [prompt, afterYesItIsAnAi(justSaid), isSomebodyNew ? SOMEBODY_NEW : ""].filter(Boolean).join("\n");
}

export function talkWhileTheyListen(mayTalk: () => boolean, speak: (words: string) => void) {
  const said: string[] = [];
  let isCutOff = false;
  return {
    say: (sentence: string) => {
      const words = onlyWords(sentence);
      isCutOff ||= !mayTalk();
      if (words === "" || isCutOff) return;
      said.push(words);
      speak(words);
    },
    over: (endCall: boolean) => ({ spoken: said.join(" "), endCall: endCall && !isCutOff }),
  };
}

async function keepTime(keeper: HoldKeeper, line: Pick<HoldLine, "isOver">): Promise<void> {
  while (!line.isOver()) {
    keeper.tick();
    await Effect.runPromise(Effect.sleep(Duration.millis(TICK_MS)));
  }
  keeper.close();
}

function neverThrows(keeper: HoldKeeper, { isSpeaking, trouble }: Pick<HoldLine, "isSpeaking" | "trouble">): HoldKeeper {
  const safely = (work: () => void) => {
    try {
      keeper.speaking(isSpeaking());
      work();
    } catch (cause: unknown) {
      trouble(cause);
    }
  };
  return {
    ...keeper,
    pickedUp: () => safely(keeper.pickedUp),
    tick: () => safely(keeper.tick),
    sound: (pcm) => safely(() => keeper.sound(pcm)),
  };
}

export function thinkForAMenu(engines: Pick<HostedEngines, "think">, prompt: string, said: string): Promise<string> {
  return thinkWhole(engines, prompt, said, MOST_TOKENS, CALM);
}

function listenThrough(hearLive: NonNullable<HostedCall["hearLive"]>, rate: number): Listen {
  return (tell) => {
    const ears = hearLive(rate, {
      onBegan: () => tell({ kind: "began" }),
      onDraft: (words) => tell({ kind: "draft", words }),
      onDraftOff: () => undefined,
      onSaid: (words) => tell({ kind: "said", words }),
      onNothing: () => tell({ kind: "nothing" }),
      onGone: (cause) => tell({ kind: "gone", cause }),
    });
    return { play: ears.hear, rest: ears.rest, close: ears.close };
  };
}

export function holdTheLine(line: HoldLine): HeldLine {
  const { hosted } = line;
  const first: Pick<FirstWords, "callerName"> = hosted.first;
  const { voice, keysLine } = withKeyTones(hosted, line.soundRate, line.toneLoudness);
  const keeper = createHoldKeeper({
    errand: taskAlone(line.objective),
    holdMinutes: line.holdMinutes,
    openAfterMs: line.openAfterMs,
    rate: line.rate,
    greet: line.greet,
    introduce: line.introduce,
    answer: line.answer,
    theyStopped: line.theyStopped ?? nothing,
    heardNothing: line.heardNothing ?? nothing,
    say: line.say,
    sayGoodbye: line.sayGoodbye ?? line.say,
    finish: line.finish,
    trouble: line.trouble,
    now: () => performance.now(),
    ...(hosted.hearLive === undefined ? {} : { listen: listenThrough(hosted.hearLive, line.rate) }),
    hear: (wav) => hosted.hear(wav),
    isTrue: (words) => onlyTrueText(first, words) === words,
    think: (prompt, said) => thinkForAMenu(hosted, prompt, said),
    press: (keys) => line.say(keysLine(keys)),
    recorded: (words) => line.note(recordingInWords(words)),
    show: (shown) => {
      line.show(shown);
      if (!isPassing(shown)) line.note(shown);
    },
  });
  const kept = neverThrows(keeper, line);
  void keepTime(kept, line);
  return { voice, keeper: kept };
}

export interface MacHold {
  readonly voice: HostedCall;
  readonly pickedUp: () => void;
  readonly isKept: () => boolean;
  readonly isWaiting: () => boolean;
  readonly isQuiet: () => boolean;
  readonly mayTalk: () => boolean;
  readonly take: (event: LineEvent) => boolean;
}

export type MacTalk = Omit<Talk, "openAfterMs" | "say">;

export function holdTheMacLine(line: Omit<HoldLine, "openAfterMs" | "rate" | "toneLoudness" | "isSpeaking">): MacHold {
  let isSounding = false;
  let isKept = false;
  let isPickedUp = false;
  const { voice, keeper } = holdTheLine({
    ...line,
    openAfterMs: (Call.quietSecondsBeforeTheOpening - Call.quietSecondsAtFirst("MacContinuity")) * 1000,
    rate: KEEPER_RATE,
    toneLoudness: MAC_TONE_LOUDNESS,
    isSpeaking: () => isSounding,
  });
  const start = () => {
    if (isKept && isPickedUp) keeper.pickedUp();
  };
  const read = createLineReader(keeper.sound);
  return {
    voice,
    pickedUp: () => {
      isPickedUp = true;
      start();
    },
    isKept: () => isKept,
    isWaiting: () => isKept && !keeper.personIsThere(),
    isQuiet: () => isKept && keeper.line() === "QuietLine",
    mayTalk: () => !isKept || keeper.mayTalk(),
    take: (event) => {
      if (event.type === "line") {
        isKept = true;
        start();
        return read(event);
      }
      if (event.type === "sounding") isSounding = true;
      if (SPEAKING_IS_OVER.has(event.type)) isSounding = false;
      return false;
    },
  };
}
