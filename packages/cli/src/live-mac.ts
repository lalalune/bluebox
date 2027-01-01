// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { Call, toErrorMessage } from "@bluebox/core";
import type { BlueboxStoreHandle } from "@bluebox/phone";
import { Duration, Effect } from "effect";
import { createLineNote } from "./call-note.ts";
import type { DiscoveredBrain } from "./commands/brain.ts";
import { FREE_CALL_OVER_OUTCOME, recordCallTrouble } from "./context.ts";
import { sayOnlyWhoItIs, taskAlone, taskForAnAgent, type FirstWords } from "./first-words.ts";
import { holdTheMacLine, isPassing, type MacHold } from "./hold/attach.ts";
import { KEEPER_RATE, createLineReader, type LineEvent } from "./hold/line-sound.ts";
import { hasWords, isSurelyRecorded, passesTheCallOn, whoSaid } from "./hold/words.ts";
import { SORRY_GOODBYE, SOUND_RATE, createTroubleCounter, type HostedCall } from "./hosted-call.ts";
import { createBridgeVoice, type BridgeEvent } from "./hosted-mac.ts";
import { FREE_CALL_GOODBYE, whyItEnded } from "./free-call.ts";
import { isLiveSpeech, startLiveCall } from "./live-call.ts";
import type { LiveEars, LiveNews } from "./live-ears.ts";
import { askConnectedAgent, type CallerRelay } from "./relay.ts";
import type { CliContext } from "./runner.ts";

const PASSED_ON_AFTER_QUIET_MS = 4000;
const LOOK_FOR_AN_AGENT_MS = 2000;
const SPEAKING_IS_OVER: ReadonlySet<string | undefined> = new Set(["spoke", "unsaid", "error"]);
const OPENING_FAILED = "the AI sentence could not be spoken";

export interface LiveConversation {
  readonly store: BlueboxStoreHandle;
  readonly options: { readonly objective: string; readonly holdMinutes?: number; readonly outputDevice: string };
  readonly ctx: CliContext;
  readonly callId: string;
  readonly brain: DiscoveredBrain;
  readonly hosted: HostedCall;
  readonly relayHub: CallerRelay;
  readonly first: FirstWords;
  readonly speech: {
    readonly goodbye: { readonly isSaid: () => boolean; readonly say: () => void; readonly spoken: () => void };
    readonly recordTurn: (speaker: "TurnAgent" | "TurnCaller", text: string) => void;
    readonly speak: (text: string) => string;
  };
  readonly isOver: () => boolean;
  readonly send: (message: Readonly<Record<string, unknown>>) => void;
  readonly onEnding: (outcome: string) => void;
  readonly stopNow: (why: string) => void;
}

export interface LiveLineEvent extends BridgeEvent, LineEvent {
  readonly type?: string;
  readonly stage?: string;
  readonly detail?: string;
  readonly inputSource?: string;
  readonly outputDevice?: string;
}

function wordsBehind(taken: readonly string[], whole: string): string {
  const count = taken.join(" ").split(/\s+/).filter(Boolean).length;
  return whole.split(/\s+/).filter(Boolean).slice(count).join(" ");
}

export function holdLiveConversation(call: LiveConversation) {
  const { store, options, ctx, callId, first, hosted } = call;
  const { goodbye, recordTurn, speak } = call.speech;
  const showLine = createLineNote(store, callId);
  const beginTurn = createTroubleCounter();
  let turn = beginTurn();
  let failure = "";
  let ears: LiveEars | undefined;
  let isSounding = false;
  let isHeld = false;
  let wasThere = false;
  let isAccepted = false;
  let taken: readonly string[] = [];
  let mayBePassedOnSince: number | undefined;
  let hasAnAgent = false;
  let theyWait = false;
  let pickedUpAt: number | undefined;

  const progress = (text: string) => (ctx.json ? ctx.io.writeErr : ctx.io.writeOut)(`${text}\n`);
  const note = (text: string) => void Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnSystem", text })).catch(() => undefined);

  const wordsAfterTrouble = (cause: unknown): "nothing" | "ask-again" | "goodbye" => {
    if (call.isOver() || goodbye.isSaid()) return "nothing";
    const why = toErrorMessage(cause);
    ctx.io.writeErr(`[bluebox] ${why}\n`);
    const next = isHeld ? "goodbye" : turn.wordsAfter(cause);
    if (next === "nothing") return next;
    void recordCallTrouble(store, callId, cause);
    if (next === "goodbye") {
      failure = `The call ended early. ${why}`;
      call.onEnding(`${whyItEnded(cause)}: ${why}`);
    }
    return next;
  };

  const talk = startLiveCall({
    hosted,
    first,
    task: taskAlone(options.objective),
    lineRate: KEEPER_RATE,
    send: call.send,
    hasAnAgent: () => hasAnAgent,
    askAgent: async (heard) =>
      hasAnAgent ? askConnectedAgent({ relayHub: call.relayHub, brain: call.brain, callId, heard, objective: taskForAnAgent(first, options.objective) }) : undefined,
    theySaid: (words) => {
      progress(`[CALLER] ${words}`);
      recordTurn("TurnCaller", words);
      turn = beginTurn();
      theyWait = true;
    },
    weSaid: (words) => {
      progress(`[AI] ${words}`);
      recordTurn("TurnAgent", words);
    },
    wordsAfterTrouble,
    answered: () => turn.done(),
    hangUp: () => {
      if (!goodbye.isSaid()) goodbye.say();
    },
    tell: (what) => {
      if (what !== "sounds" || !theyWait) return;
      theyWait = false;
      progress(`[bluebox] First sound ${String(talk.theirQuietMs())} ms after their last word`);
    },
  });

  const lookForAnAgent = async (): Promise<void> => {
    while (!talk.isOver() && !call.isOver()) {
      hasAnAgent = (await Effect.runPromise(call.relayHub.activeAgentCount(callId).pipe(Effect.catch(() => Effect.succeed(0))))) > 0;
      await Effect.runPromise(Effect.sleep(Duration.millis(LOOK_FOR_AN_AGENT_MS)));
    }
  };
  void lookForAnAgent();

  const sayInstead = (words: string) => {
    const mayBeSaid = talk.isOpen();
    talk.close();
    if (mayBeSaid && words !== "") speak(words);
  };

  const sayTheLastWords = (words: string) => {
    sayInstead(words);
    goodbye.say();
  };

  const hold = () => {
    if (isHeld || !talk.isOpen()) return;
    isHeld = true;
    wasThere = false;
    talk.hold();
  };

  const somebodyIsThere = (heard: string, sayFirst: string) => {
    isHeld = false;
    taken = [];
    talk.somebodyNew(heard, sayFirst);
  };

  const isTheirAnswer = (words: string): boolean => {
    if (isHeld || !talk.isOpen()) return false;
    if (mayBePassedOnSince !== undefined && performance.now() - mayBePassedOnSince >= PASSED_ON_AFTER_QUIET_MS) return false;
    const by = whoSaid(words);
    return isAccepted || (line.isWaiting() && !isSurelyRecorded(words) && (by === "person" || by === "unclear"));
  };

  const takeLive = (words: string) => {
    taken = [...taken, words];
    mayBePassedOnSince = passesTheCallOn(words) ? performance.now() : undefined;
    talk.said(words);
  };

  // spec/call/hold.md, "Story: Wait on hold and get through a menu"
  const hearLive = (open: NonNullable<HostedCall["hearLive"]>) => (rate: number, keeper: LiveNews): LiveEars => {
    const forTheTalk = (tell: () => void) => {
      if (!isHeld) tell();
    };
    const news: LiveNews & { readonly onWords: (words: string) => void } = {
      onBegan: () => {
        keeper.onBegan();
        forTheTalk(talk.began);
      },
      onWords: (words) => forTheTalk(() => talk.words(words)),
      onDraft: (words) => {
        keeper.onDraft(words);
        forTheTalk(() => talk.draft(words));
      },
      onDraftOff: () => {
        keeper.onDraftOff();
        talk.draftOff();
      },
      onSaid: (words) => {
        isAccepted = taken.length > 0;
        keeper.onSaid(words);
        if (isTheirAnswer(words)) takeLive(words);
        else talk.nothing();
      },
      onNothing: () => {
        keeper.onNothing();
        talk.nothing();
      },
      onTimeIsUp: () => {
        if (call.isOver() || goodbye.isSaid()) return;
        call.onEnding(FREE_CALL_OVER_OUTCOME);
        talk.timeIsUp(FREE_CALL_GOODBYE);
      },
      onGone: (trouble, notSaidYet) => {
        ears = undefined;
        talk.earsAreGone();
        keeper.onGone(trouble, notSaidYet);
      },
    };
    const opened = open(rate, news);
    ears = opened;
    return opened;
  };

  const line: MacHold = holdTheMacLine({
    hosted: { ...hosted, ...(hosted.hearLive === undefined ? {} : { hearLive: hearLive(hosted.hearLive) }) },
    objective: options.objective,
    holdMinutes: options.holdMinutes ?? 0,
    soundRate: SOUND_RATE,
    isOver: () => call.isOver() || goodbye.isSaid(),
    say: speak,
    show: (shown) => {
      progress(`[LINE] ${shown}`);
      showLine(shown);
      if (isPassing(shown) || shown === "On hold") hold();
    },
    note,
    greet: (heard) => {
      if (talk.isOpen()) somebodyIsThere(heard, sayOnlyWhoItIs(first.callerName).words);
      else talk.open(heard);
    },
    introduce: () => {
      wasThere = true;
      if (talk.isOpen()) speak(first.words);
      else talk.open("");
    },
    theyStopped: () => {
      isAccepted = true;
    },
    heardNothing: () => {
      taken = [];
    },
    answer: (heard) => {
      const rest = wordsBehind(taken, heard);
      taken = [];
      if (isHeld) somebodyIsThere(heard, "");
      else if (rest !== "") talk.said(rest);
    },
    finish: (outcome, words) => {
      call.onEnding(outcome);
      sayTheLastWords(words);
    },
    trouble: (cause) => {
      if (wordsAfterTrouble(cause) === "goodbye") sayTheLastWords(SORRY_GOODBYE);
    },
  });

  const watchTheHold = () => {
    if (!line.isWaiting()) wasThere = true;
    else if (wasThere) hold();
  };

  const bridge = createBridgeVoice({
    hosted: line.voice,
    send: call.send,
    onHeard: ({ text }) => {
      if (!hasWords(text)) talk.nothing();
      else if (talk.isOpen()) talk.said(text);
      else talk.open(text);
    },
    onTrouble: (cause) => {
      if (wordsAfterTrouble(cause) === "goodbye") sayTheLastWords(SORRY_GOODBYE);
    },
    onFirstSound: () => undefined,
  });

  const readForTheTalk = createLineReader((sound) => {
    talk.lineSound(sound);
    if (isSounding) ears?.hear(sound);
  });

  return {
    bridge,
    failure: () => failure,
    hasBegun: talk.isOpen,
    say: sayInstead,
    pickedUp: () => {
      pickedUpAt = performance.now();
      line.pickedUp();
    },
    move: () => {
      if (line.isKept() || pickedUpAt === undefined) return;
      const quietSeconds = Call.quietSecondsAtFirst("MacContinuity") + Math.floor((performance.now() - pickedUpAt) / 1000);
      if (Call.firstMove(true, false, false, quietSeconds) === "SayTheOpening") talk.open("");
    },
    take: (event: LiveLineEvent) => {
      if (event.type === "ready") {
        progress(`[bluebox] Duplex ready (in=${event.inputSource ?? "tap"}, out=${event.outputDevice ?? options.outputDevice})`);
        return;
      }
      if (event.type === "sounding") isSounding = true;
      if (SPEAKING_IS_OVER.has(event.type)) isSounding = false;
      readForTheTalk(event);
      const isLineSound = line.take(event);
      watchTheHold();
      if (isLineSound) return;
      if (event.type === "pause" || event.type === "utterance") {
        if (!line.isKept()) bridge.take(event);
        return;
      }
      if (!isLiveSpeech(event.id)) {
        if (SPEAKING_IS_OVER.has(event.type)) goodbye.spoken();
        return;
      }
      if (event.type === "error" && !talk.isOpen()) {
        failure = `The AI sentence could not be spoken: ${event.detail ?? "unknown error"}`;
        call.stopNow(OPENING_FAILED);
        return;
      }
      talk.take(event);
    },
  };
}
