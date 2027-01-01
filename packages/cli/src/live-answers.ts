// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { QuickRules, toErrorMessage } from "@bluebox/core";
import { makeSpeech, type Speech } from "./live-speaker.ts";
import { endsWithAQuestion, hasWords, saysBye, whatTheySaid, withoutGoodbye, type TheirTurn } from "./live-words.ts";

export interface TalkTurn {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface LiveAsk {
  readonly heard: string;
  readonly hello: string;
  readonly history: readonly TalkTurn[];
  readonly say: (sentence: string) => void;
  readonly isDropped: () => boolean;
  readonly signal: AbortSignal;
}

export interface Answer {
  readonly turn: TheirTurn;
  readonly heard: readonly string[];
  readonly brain: AbortController;
  readonly said: string[];
  readonly startedAt: number;
  speeches: Speech<Answer>[];
  guess: string | undefined;
  isMade: boolean;
  isDropped: boolean;
  leftOutAGoodbye: boolean;
  endCall: boolean;
}

export interface AnswerHost {
  readonly now: () => number;
  readonly lines: { readonly goodbye: string; readonly isItSettled: string };
  readonly think: (ask: LiveAsk) => Promise<{ readonly endCall: boolean }>;
  readonly tell: (what: string, detail: string) => void;
  readonly onSentence: (mine: Answer, speech: Speech<Answer>) => void;
  readonly onMade: (mine: Answer) => void;
  readonly onFailed: (mine: Answer, cause: unknown) => void;
}

export interface AnswerMaker {
  readonly begin: (ask: Pick<LiveAsk, "hello" | "history">, unanswered: readonly string[], guess: string | undefined) => Answer;
  readonly excuse: (words: string) => Answer;
  readonly finish: (mine: Answer, wantsToEnd: boolean) => void;
}

export function forget(gone: Answer): void {
  gone.isDropped = true;
  gone.brain.abort();
  for (const speech of gone.speeches) speech.voice.abort();
}

export function createAnswerMaker(host: AnswerHost): AnswerMaker {
  const { lines, now } = host;

  const make = (heard: readonly string[], guess: string | undefined): Answer => ({
    turn: whatTheySaid(heard.at(-1) ?? ""),
    heard,
    brain: new AbortController(),
    said: [],
    startedAt: now(),
    speeches: [],
    guess,
    isMade: false,
    isDropped: false,
    leftOutAGoodbye: false,
    endCall: false,
  });

  const add = (mine: Answer, words: string) => {
    const speech = makeSpeech("answer", words, mine);
    mine.speeches.push(speech);
    host.onSentence(mine, speech);
  };

  // spec/call/quick.md, "Story: Answer at once, and only when they are done / A goodbye comes only after they settled it, and then Bluebox hangs up"
  const addSentence = (mine: Answer, sentence: string) => {
    if (mine.isDropped) return;
    const words = QuickRules.settlesIt(mine.turn) ? sentence : withoutGoodbye(sentence);
    mine.leftOutAGoodbye ||= words !== sentence;
    if (hasWords(words)) add(mine, words);
  };

  const finish = (mine: Answer, wantsToEnd: boolean) => {
    if (mine.isDropped) return;
    const whole = mine.speeches.map(({ words }) => words).join(" ");
    mine.endCall = QuickRules.hangsUp(mine.turn, wantsToEnd || saysBye(whole), endsWithAQuestion(whole));
    if (mine.endCall && !saysBye(whole)) add(mine, lines.goodbye);
    if (mine.speeches.length === 0 && mine.leftOutAGoodbye) add(mine, lines.isItSettled);
    mine.isMade = true;
    host.onMade(mine);
  };

  return {
    finish,
    begin: ({ hello, history }, unanswered, guess) => {
      const heard = [...unanswered, ...(guess === undefined ? [] : [guess])];
      const mine = make(heard, guess);
      const made = host.think({
        heard: heard.join(" "),
        hello,
        history,
        say: (sentence) => addSentence(mine, sentence),
        isDropped: () => mine.isDropped,
        signal: mine.brain.signal,
      });
      made.then(
        ({ endCall }) => finish(mine, endCall),
        (cause: unknown) => {
          if (mine.isDropped) return;
          host.tell("brain-failed", toErrorMessage(cause));
          host.onFailed(mine, cause);
        },
      );
      return mine;
    },
    excuse: (words) => {
      const mine = make([], undefined);
      mine.speeches.push(makeSpeech("answer", words, mine));
      mine.isMade = true;
      return mine;
    },
  };
}
