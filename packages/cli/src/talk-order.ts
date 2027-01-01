// spec/call/talk.md, "Story: Talk in a call like somebody who listens"
import { TalkRules } from "@bluebox/core";

const MOST_PIECES_TO_WAIT_FOR = 2;

export type WhenToBegin = "now" | "only-if-quiet" | "wait-for-quiet";

export interface SpeechEvent {
  readonly type?: string;
  readonly id?: string;
}

export interface AnswerAsk {
  readonly heard: string;
  readonly hello: string;
  readonly say: (sentence: string) => void;
  readonly isDropped: () => boolean;
}

export interface TalkHost {
  readonly opening: { readonly words: string; readonly answersThem: boolean };
  readonly speak: (words: string, when: WhenToBegin) => string;
  readonly drop: (id: string) => void;
  readonly answer: (ask: AnswerAsk) => Promise<{ readonly endCall: boolean }>;
  readonly theySaid: (words: string) => void;
  readonly weSaid: (words: string, isAnswer: boolean) => void;
  readonly hangUp: () => void;
}

export interface TalkOrder {
  readonly opening: () => "waits" | "is-given" | "is-over";
  readonly open: (evenIfTheyTalk: boolean) => void;
  readonly say: (words: string) => void;
  readonly sayInstead: (words: string, isTheLast: boolean) => void;
  readonly theyStopped: () => void;
  readonly heard: (words: string, hello?: string) => void;
  readonly heardBefore: (words: string) => void;
  readonly heardNothing: () => void;
  readonly earsFailed: () => void;
  readonly take: (event: SpeechEvent) => void;
}

interface Answer {
  readonly said: string[];
  parts: number;
  begun: number;
  isMade: boolean;
  isDropped: boolean;
  endCall: boolean;
}

interface Speech {
  readonly id: string;
  readonly words: string;
  readonly answer: Answer | undefined;
  readonly isTheOpening: boolean;
  hasBegun: boolean;
}

export function createTalkOrder(host: TalkHost): TalkOrder {
  const { words: openingWords, answersThem } = host.opening;
  let talk = TalkRules.initial;
  let isOpeningGiven = false;
  let given: readonly Speech[] = [];
  const afterTheOpening: string[] = [];
  let unanswered: { readonly words: string; readonly hello: string }[] = [];
  let current: Answer | undefined;
  let inTheEars = 0;
  let waitedFor = 0;
  let wasTalkedOver = false;

  const move = (event: Parameters<typeof TalkRules.step>[1]): boolean => {
    if (!TalkRules.enabled(talk, event)) return false;
    talk = TalkRules.step(talk, event);
    return true;
  };

  const give = (words: string, when: WhenToBegin, answer?: Answer, isTheOpening = false) => {
    given = [...given, { id: host.speak(words, when), words, answer, isTheOpening, hasBegun: false }];
  };

  const writeDown = ({ said }: Answer) => {
    const words = said.splice(0).join(" ");
    if (words !== "") host.weSaid(words, true);
  };

  const settle = (answer: Answer) => {
    if (!answer.isDropped && (!answer.isMade || answer.begun < answer.parts)) return;
    writeDown(answer);
    if (answer.isDropped) return;
    if (current === answer) current = undefined;
    if (answer.endCall) host.hangUp();
  };

  const throwAway = () => {
    const answer = current;
    current = undefined;
    move({ type: "throwTheAnswerAway" });
    if (answer === undefined) return;
    answer.isDropped = true;
    for (const speech of given) if (speech.answer === answer && !speech.hasBegun) host.drop(speech.id);
    settle(answer);
  };

  const begin = (): Answer => {
    current = { said: [], parts: 0, begun: 0, isMade: false, isDropped: false, endCall: false };
    return current;
  };

  const open = (evenIfTheyTalk: boolean) => {
    if (isOpeningGiven || talk.opening !== "OpeningWaits") return;
    isOpeningGiven = true;
    give(openingWords, evenIfTheyTalk ? "now" : "only-if-quiet", undefined, true);
  };

  const say = (words: string) => {
    if (talk.opening === "OpeningIsOver") {
      give(words, "now");
      return;
    }
    afterTheOpening.push(words);
    open(true);
  };

  const answerThem = () => {
    if (talk.opening !== "OpeningIsOver" || current !== undefined || unanswered.length === 0) return;
    if (inTheEars > 0 && waitedFor < MOST_PIECES_TO_WAIT_FOR) {
      waitedFor += 1;
      return;
    }
    if (!move({ type: "makeAnAnswer" })) return;
    waitedFor = 0;
    const answer = begin();
    const isSaidAnyway = wasTalkedOver;
    void host
      .answer({
        heard: unanswered.map(({ words }) => words).join(" "),
        hello: unanswered.find(({ hello }) => hello !== "")?.hello ?? "",
        isDropped: () => answer.isDropped,
        say: (sentence) => {
          if (answer.isDropped) return;
          answer.parts += 1;
          give(sentence, answer.parts === 1 && !isSaidAnyway ? "wait-for-quiet" : "now", answer);
        },
      })
      .then(({ endCall }) => {
        answer.isMade = true;
        answer.endCall = endCall;
        if (!answer.isDropped) settle(answer);
      });
  };

  const hasBegun = (speech: Speech) => {
    if (speech.hasBegun) return;
    speech.hasBegun = true;
    if (speech.isTheOpening) {
      move({ type: "startTheOpening" });
      return;
    }
    const { answer } = speech;
    if (answer === undefined || answer.isDropped || !move({ type: "sayTheAnswer" })) move({ type: "saySomethingElse" });
    else {
      unanswered = [];
      wasTalkedOver = false;
    }
    if (answer === undefined) {
      host.weSaid(speech.words, false);
      return;
    }
    answer.begun += 1;
    answer.said.push(speech.words);
    settle(answer);
  };

  const earsAreDone = () => {
    inTheEars = Math.max(0, inTheEars - 1);
  };

  const openingIsOver = () => {
    move({ type: "finishTheOpening", answersThem });
    if (answersThem) unanswered = [];
    host.weSaid(openingWords, true);
    for (const words of afterTheOpening.splice(0)) say(words);
    answerThem();
  };

  const wasNotSaid = (speech: Speech) => {
    if (speech.isTheOpening) {
      isOpeningGiven = false;
      if (afterTheOpening.length > 0) open(true);
      return;
    }
    if (speech.answer === undefined || speech.answer.isDropped) return;
    wasTalkedOver = true;
    throwAway();
    answerThem();
  };

  return {
    opening: () => (talk.opening === "OpeningIsOver" ? "is-over" : isOpeningGiven ? "is-given" : "waits"),
    open,
    say,
    sayInstead: (words, isTheLast) => {
      throwAway();
      if (isTheLast || talk.opening !== "OpeningIsOver" || !move({ type: "makeAnAnswer" })) {
        say(words);
        return;
      }
      const answer = begin();
      Object.assign(answer, { parts: 1, isMade: true });
      give(words, "now", answer);
    },
    theyStopped: () => {
      inTheEars += 1;
    },
    heard: (words, hello = "") => {
      earsAreDone();
      throwAway();
      host.theySaid(words);
      move({ type: "hearMore" });
      unanswered.push({ words, hello });
      answerThem();
    },
    heardBefore: (words) => {
      earsAreDone();
      host.theySaid(words);
      answerThem();
    },
    heardNothing: () => {
      earsAreDone();
      answerThem();
    },
    earsFailed: earsAreDone,
    take: ({ type, id }) => {
      const isAbout = (speech: Speech) => (id === undefined ? type !== "sounding" || !speech.hasBegun : speech.id === id);
      const speech = given.find(isAbout);
      if (speech === undefined) return;
      if (type === "sounding") {
        hasBegun(speech);
        return;
      }
      given = given.filter((one) => one !== speech);
      if (type === "spoke") hasBegun(speech);
      if (type === "spoke" && speech.isTheOpening) openingIsOver();
      if (type === "unsaid") wasNotSaid(speech);
    },
  };
}

export function oneAfterTheOther<Role extends string>(
  history: readonly { readonly role: Role; readonly content: string }[],
): readonly { readonly role: Role; readonly content: string }[] {
  const turns: { role: Role; content: string }[] = [];
  for (const { role, content } of history) {
    const last = turns.at(-1);
    if (last?.role === role) last.content = `${last.content} ${content}`;
    else turns.push({ role, content });
  }
  return turns;
}
