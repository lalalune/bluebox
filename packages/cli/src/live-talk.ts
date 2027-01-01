// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { QuickRules, toErrorMessage } from "@bluebox/core";
import { isOnlyAHello } from "./hold/words.ts";
import { createAnswerMaker, forget, type Answer, type LiveAsk, type TalkTurn } from "./live-answers.ts";
import { createTheirVoice } from "./live-loudness.ts";
import { createQuiet } from "./live-quiet.ts";
import { createSpeaker, makeSpeech, type Mouth, type MouthEvent, type Speech } from "./live-speaker.ts";
import { endsWithAQuestion, hasWords, isFarewell, isOnlyAMhm, isPartOf, isSame, saysBye, whatTheySaid } from "./live-words.ts";

const MOST_DRAFTS_A_TURN = 3;
const QUICK_FAILURE_MS = 1500;
const VOICE_IS_ON_MS = 160;
const LONGEST_NOISE_MS = 1600;
const NOISE_IS_OVER_MS = 900;
const EARS_FORGOT_MS = 6500;
const ECHO_COMES_WITHIN_MS = 1500;
const LEAST_WORDS_OF_AN_ECHO = 3;
const STOPS_FOR_NOTHING = 2;
const MOST_TURNS = 24;

export type ShortLines = Readonly<Record<"moment" | "stillThere" | "isItSettled" | "goodbye" | "sayAgain" | "sorryGoodbye", string>>;

export interface LiveTalkHost {
  readonly now: () => number;
  readonly opening: { readonly words: string; readonly answersThem: boolean };
  readonly lines: ShortLines;
  readonly lineRate: number;
  readonly voiceRate: number;
  readonly makesDrafts: () => boolean;
  readonly mouth: Mouth;
  readonly think: (ask: LiveAsk) => Promise<{ readonly endCall: boolean }>;
  readonly fetchSound: (words: string, onSound: (pcm: Uint8Array) => void, signal: AbortSignal) => Promise<void>;
  readonly theySaid: (words: string) => void;
  readonly weSaid: (words: string) => void;
  readonly wordsAfterTrouble: (cause: unknown) => "nothing" | "ask-again" | "goodbye";
  readonly answered: () => void;
  readonly hangUp: () => void;
  readonly tell: (what: string, detail: string) => void;
}

export interface LiveTalk {
  readonly open: (heard: string) => void;
  readonly began: () => void;
  readonly words: (words: string) => void;
  readonly draft: (words: string) => void;
  readonly draftOff: () => void;
  readonly said: (words: string) => void;
  readonly nothing: () => void;
  readonly earsAreGone: () => void;
  readonly lineSound: (sound: Int16Array) => void;
  readonly hold: () => void;
  readonly somebodyNew: (heard: string, sayFirst: string) => void;
  readonly leave: (words: string) => void;
  readonly timeIsUp: (words: string) => void;
  readonly take: (event: MouthEvent) => void;
  readonly tick: () => void;
  readonly theirQuietMs: () => number;
  readonly isOpen: () => boolean;
  readonly isOver: () => boolean;
  readonly close: () => void;
}

interface CutOff {
  readonly answer: Answer;
  readonly speech: Speech<Answer> | undefined;
  readonly partHeard: string;
  readonly theyWereNotDone: boolean;
}

interface State {
  turns: typeof QuickRules.initial;
  history: readonly TalkTurn[];
  unanswered: readonly string[];
  answer: Answer | undefined;
  saying: Answer | undefined;
  cutOff: CutOff | undefined;
  nod: { readonly words: string; readonly over: Speech<Answer> | undefined } | undefined;
  sayFirst: string;
  isOnHold: boolean;
  isClosed: boolean;
  timeIsUp: { readonly words: string; readonly since: number } | undefined;
  hasFailed: boolean;
  hasGoneOn: boolean;
  drafts: number;
  stopsForNothing: number;
  releasedAt: number;
  earsSpokeAt: number;
}

function withTurn(turns: readonly TalkTurn[], role: TalkTurn["role"], content: string): readonly TalkTurn[] {
  const last = turns.at(-1);
  if (last?.role !== role) return [...turns, { role, content }].slice(-MOST_TURNS);
  return [...turns.slice(0, -1), { role, content: `${last.content} ${content}` }];
}

function newState(at: number): State {
  return {
    turns: QuickRules.initial,
    history: [],
    unanswered: [],
    answer: undefined,
    saying: undefined,
    cutOff: undefined,
    nod: undefined,
    sayFirst: "",
    isOnHold: false,
    isClosed: false,
    timeIsUp: undefined,
    hasFailed: false,
    hasGoneOn: false,
    drafts: 0,
    stopsForNothing: 0,
    releasedAt: at,
    earsSpokeAt: at,
  };
}

function createOurSide(host: LiveTalkHost, is: State) {
  const { lines, now, tell } = host;
  const voice = createTheirVoice(host.lineRate);
  const quiet = createQuiet(now);

  const move = (event: Parameters<typeof QuickRules.step>[1]): boolean => {
    if (!QuickRules.enabled(is.turns, event)) return false;
    is.turns = QuickRules.step(is.turns, event);
    return true;
  };
  const isOver = () => is.isClosed || is.turns.hungUp;
  const wrote = (words: string, isPartOfTheTalk: boolean) => {
    if (words === "") return;
    host.weSaid(words);
    if (isPartOfTheTalk) is.history = withTurn(is.history, "assistant", words);
  };

  const drop = (gone: Answer) => {
    forget(gone);
    speaker.remove((speech) => speech.answer === gone);
    if (is.answer === gone) is.answer = undefined;
    if (is.saying === gone) is.saying = undefined;
  };

  const throwTheAnswerAway = () => {
    const { answer } = is;
    if (answer === undefined || answer === is.saying) return;
    tell("thrown-away", answer.guess ?? "");
    if (speaker.line().some((speech) => speech.answer === answer && speech.state === "given")) host.mouth.hush();
    drop(answer);
    move({ type: "throwTheDraftAway" });
  };

  const dropEverything = () => {
    if (is.answer !== undefined) drop(is.answer);
    for (const speech of speaker.line()) speech.voice.abort();
    speaker.remove(() => true);
    is.cutOff = undefined;
  };

  const hangUp = () => {
    if (!move({ type: "hangUp" })) return;
    dropEverything();
    host.mouth.hush();
    tell("hang-up", "");
    host.hangUp();
  };

  const mayBegin = ({ kind, answer }: Speech<Answer>): boolean => {
    if (isOver()) return false;
    const silent = { ...is.turns, mouth: "Silent" } as const;
    if (kind === "opening") return QuickRules.canStartTheOpening(is.turns, host.opening.answersThem);
    if (kind === "last") return QuickRules.canSayTheLastWords(silent);
    const theyMakeNoise = voice.voicedMs() >= VOICE_IS_ON_MS && now() - is.releasedAt < LONGEST_NOISE_MS;
    if (is.isOnHold || theyMakeNoise) return false;
    if (kind === "line") return QuickRules.canSayAShortLine(silent);
    if (answer === is.saying) return !is.turns.theyTalk;
    return is.turns.isCutOff ? QuickRules.canGoOn(silent) : QuickRules.canSayTheAnswer(silent);
  };

  const answerBegins = (mine: Answer, words: string): boolean => {
    if (mine !== is.saying) {
      if (!move({ type: is.turns.isCutOff ? "goOn" : "sayTheAnswer" })) return false;
      Object.assign(is, { saying: mine, unanswered: [], sayFirst: "", hasFailed: false });
      quiet.answerBegins();
    }
    if (saysBye(words)) move({ type: "sayGoodbye" });
    return true;
  };

  const begins = ({ kind, answer, words }: Speech<Answer>): boolean => {
    if (answer !== undefined) return answerBegins(answer, words);
    if (kind === "last") return move({ type: "sayTheLastWords" });
    if (kind === "line") return move({ type: "sayAShortLine" });
    const { answersThem } = host.opening;
    if (!QuickRules.canStartTheOpening(is.turns, answersThem)) return false;
    if (answersThem) {
      throwTheAnswerAway();
      is.unanswered = [];
    }
    return move({ type: "startTheOpening", answersThem });
  };

  const conclude = (mine: Answer) => {
    if (mine.isDropped || !mine.isMade || mine.guess !== undefined || mine.speeches.some(({ state }) => state !== "over")) return;
    if (is.answer === mine) is.answer = undefined;
    if (is.saying === mine) {
      is.saying = undefined;
      move({ type: "fallSilent" });
    }
    if (mine.speeches.length === 0) {
      is.unanswered = [];
      move({ type: "throwTheDraftAway" });
    }
    wrote(mine.said.splice(0).join(" "), true);
    host.answered();
    if (mine.endCall) quiet.saidGoodbye();
  };

  const isDone = (speech: Speech<Answer>) => {
    quiet.weAreDone();
    if (speech.answer !== undefined) {
      speech.answer.said.push(speech.words);
      conclude(speech.answer);
      return;
    }
    move({ type: speech.kind === "opening" ? "finishTheOpening" : "fallSilent" });
    if (speech.kind === "last") quiet.saidGoodbye();
    wrote(speech.words, speech.words !== lines.moment);
  };

  const leave = (words: string) => {
    if (quiet.isLeaving() || isOver()) return;
    quiet.leaves();
    const last = speaker.sounding();
    const mine = last?.answer;
    if (last === undefined) host.mouth.hush();
    if (is.answer !== undefined && is.answer !== mine) drop(is.answer);
    mine?.brain.abort();
    if (mine !== undefined) Object.assign(mine, { isMade: true, endCall: false, speeches: mine.speeches.filter(({ state }) => state === "over" || state === "sounds") });
    speaker.remove((speech) => speech !== last);
    Object.assign(is, { cutOff: undefined, unanswered: [] });
    move({ type: "throwTheDraftAway" });
    if (words === "" || is.turns.opening === "OpeningWaits") hangUp();
    else speaker.add(makeSpeech<Answer>("last", words));
  };

  const trouble = (cause: unknown) => {
    if (isOver() || quiet.isLeaving()) return;
    const next = host.wordsAfterTrouble(cause);
    tell("trouble", `${next}: ${toErrorMessage(cause)}`);
    if (next === "goodbye") leave(lines.sorryGoodbye);
    if (next !== "ask-again" || is.unanswered.length === 0) return;
    if (is.answer !== undefined) drop(is.answer);
    move({ type: "throwTheDraftAway" });
    if (!move({ type: "prepareAnAnswer" })) return;
    is.answer = maker.excuse(lines.sayAgain);
    speaker.add(...is.answer.speeches);
  };

  const speaker = createSpeaker<Answer>({
    ...host,
    isADraft: ({ answer }) => answer?.guess !== undefined,
    mayBegin,
    begins,
    isDone,
    cannotBeSaid: (speech, cause) => {
      const mine = speech.answer;
      if (mine === undefined) {
        if (speech.kind !== "line") hangUp();
        return;
      }
      mine.speeches = mine.speeches.filter((one) => one !== speech);
      if (mine === is.saying) conclude(mine);
      else trouble(cause);
    },
  });

  const maker = createAnswerMaker({
    ...host,
    onSentence: (mine, speech) => {
      if (mine.guess === undefined) speaker.add(speech);
      else if (mine.speeches.length === 1) speaker.fetch(speech);
    },
    onMade: conclude,
    onFailed: (mine, cause) => {
      if (mine === is.saying) {
        maker.finish(mine, false);
        return;
      }
      drop(mine);
      move({ type: "throwTheDraftAway" });
      if (mine.guess !== undefined) return;
      if (is.hasFailed || now() - mine.startedAt >= QUICK_FAILURE_MS) {
        trouble(cause);
        return;
      }
      is.hasFailed = true;
      answerThem();
    },
  });

  const answerThem = () => {
    const openingAnswers = is.turns.opening === "OpeningWaits" && host.opening.answersThem;
    if (is.answer !== undefined || is.unanswered.length === 0 || is.isOnHold || openingAnswers || quiet.isLeaving() || isOver()) return;
    if (!move({ type: "prepareAnAnswer" })) return;
    is.releasedAt = now();
    is.answer = maker.begin({ hello: is.sayFirst, history: is.history }, is.unanswered, undefined);
  };

  const makeADraft = (words: string) => {
    throwTheAnswerAway();
    if (is.drafts >= MOST_DRAFTS_A_TURN || !move({ type: "makeADraft" })) return;
    is.drafts += 1;
    tell("draft", words);
    is.answer = maker.begin({ hello: is.sayFirst, history: withTurn(is.history, "user", words) }, is.unanswered, words);
  };

  const useTheDraft = (mine: Answer) => {
    mine.guess = undefined;
    is.releasedAt = now();
    speaker.add(...mine.speeches);
    conclude(mine);
  };

  return { voice, quiet, speaker, move, isOver, wrote, drop, throwTheAnswerAway, dropEverything, hangUp, leave, answerThem, makeADraft, useTheDraft };
}

export function createLiveTalk(host: LiveTalkHost): LiveTalk {
  const { lines, now, tell } = host;
  const is = newState(now());
  const { voice, quiet, speaker, move, isOver, wrote, drop, throwTheAnswerAway, dropEverything, hangUp, leave, answerThem, makeADraft, useTheDraft } = createOurSide(host, is);

  const saidOver = () => speaker.sounding() ?? is.cutOff?.speech;

  // spec/call/quick.md, "Story: Answer at once, and only when they are done / They get through when they talk over Bluebox, and a short mhm does not stop it"
  const answerPlaysFor = () => (is.saying === undefined || is.saying.said.length > 0 || is.hasGoneOn ? Number.POSITIVE_INFINITY : now() - (speaker.sounding()?.soundsSince ?? Number.NEGATIVE_INFINITY));

  const letThemThrough = () => {
    const theyWereNotDone = QuickRules.theyWereNotDone(true, answerPlaysFor());
    if (quiet.isLeaving() || !move({ type: "letThemThrough" })) return;
    const speech = speaker.sounding();
    const mine = is.saying;
    const partHeard = speaker.stop();
    tell("stopped", partHeard);
    quiet.weAreDone();
    is.saying = undefined;
    if (mine === undefined) wrote(partHeard, false);
    else is.cutOff = { answer: mine, speech: speech ?? mine.speeches.find(({ state }) => state === "waits"), partHeard, theyWereNotDone };
  };

  const lookWhetherTheyBeginAgain = () => {
    const isAllowed = is.turns.mouth !== "SaysGoodbye" && is.stopsForNothing < STOPS_FOR_NOTHING;
    const speech = speaker.sounding();
    if (speech === undefined || !isAllowed) return;
    const voicedMs = Math.floor(Math.min(voice.voicedMs(), now() - speech.soundsSince));
    const theyBeginAgain = is.turns.theyTalk || voice.voicedMs() >= VOICE_IS_ON_MS;
    if (QuickRules.letsThemThrough("NoWordsYet", voicedMs, theyBeginAgain, answerPlaysFor())) letThemThrough();
  };

  const goOn = () => {
    if (is.cutOff === undefined || is.isOnHold) return;
    is.hasGoneOn = true;
    const { answer } = is.cutOff;
    is.cutOff = undefined;
    is.stopsForNothing += 1;
    is.releasedAt = now();
    tell("goes-on", "");
    speaker.add(...answer.speeches.filter(({ state }) => state === "waits"));
  };

  const giveUpTheOldAnswer = () => {
    if (is.cutOff === undefined) return;
    const { answer, partHeard, theyWereNotDone } = is.cutOff;
    is.cutOff = undefined;
    is.stopsForNothing = 0;
    drop(answer);
    if (theyWereNotDone) is.unanswered = [...answer.heard, ...is.unanswered];
    wrote([...answer.said, partHeard].filter(Boolean).join(" "), !theyWereNotDone);
  };

  const isEcho = (words: string): boolean => {
    const isRecent = saidOver() !== undefined || quiet.sinceOurs() < ECHO_COMES_WITHIN_MS;
    const ours = [is.history.findLast(({ role }) => role === "assistant")?.content, saidOver()?.words, ...speaker.line().map((speech) => speech.words)];
    return isRecent && isPartOf(words, ours.join(" "), LEAST_WORDS_OF_AN_ECHO);
  };

  const isNoTurn = (words: string): boolean => {
    const over = saidOver();
    if (over === undefined) return false;
    return isOnlyAMhm(words) || (over.kind === "opening" && isOnlyAHello(words)) || (is.turns.mouth === "SaysGoodbye" && isFarewell(words));
  };

  const began = () => {
    is.earsSpokeAt = now();
    if (!move({ type: "theyBegin" })) return;
    is.drafts = 0;
    const isTooLate = ({ kind, state }: Speech<Answer>) => kind === "line" && state === "waits";
    if (speaker.line().some(isTooLate)) quiet.wasNotSaid();
    speaker.remove(isTooLate);
    lookWhetherTheyBeginAgain();
  };

  const nothing = () => {
    is.earsSpokeAt = now();
    if (is.answer?.guess !== undefined) throwTheAnswerAway();
    move({ type: "itWasOnlyASound" });
    goOn();
    answerThem();
    speaker.goOn();
  };

  const takeTurn = (words: string) => {
    began();
    const draft = is.answer?.guess !== undefined && isSame(is.answer.guess, words) ? is.answer : undefined;
    if (draft === undefined) throwTheAnswerAway();
    is.history = withTurn(is.history, "user", words);
    is.unanswered = [...is.unanswered, words];
    is.hasFailed = false;
    is.hasGoneOn = false;
    const turn = whatTheySaid(words);
    quiet.theyAreDone(turn);
    move({ type: "theyAreDone", isTheSame: draft !== undefined, settlesIt: QuickRules.settlesIt(turn) });
    tell(draft === undefined ? "done" : "done-with-a-draft", words);
    if (draft === undefined) answerThem();
    else useTheDraft(draft);
  };

  const said = (words: string) => {
    if (!hasWords(words) || isEcho(words)) {
      nothing();
      return;
    }
    host.theySaid(words);
    if (isOver()) return;
    if (quiet.isLeaving() || (quiet.hasSaidGoodbye() && isFarewell(words))) {
      move({ type: "itWasOnlyASound" });
      if (quiet.hasSaidGoodbye()) hangUp();
      return;
    }
    quiet.takesGoodbyeBack();
    if (isNoTurn(words)) {
      is.nod = { words, over: saidOver() };
      nothing();
      return;
    }
    letThemThrough();
    giveUpTheOldAnswer();
    takeTurn(words);
  };

  const hearWords = (words: string): boolean => {
    began();
    if (!hasWords(words) || isEcho(words) || isOver() || quiet.isLeaving() || isNoTurn(words)) return false;
    letThemThrough();
    giveUpTheOldAnswer();
    if (is.answer?.guess === undefined) throwTheAnswerAway();
    return true;
  };

  const draft = (words: string) => {
    if (!hearWords(words)) return;
    const isTooEarly = !host.makesDrafts() || is.turns.opening === "OpeningWaits" || is.isOnHold || quiet.hasSaidGoodbye();
    if (isTooEarly || (is.answer?.guess !== undefined && isSame(is.answer.guess, words))) return;
    makeADraft(words);
  };

  const open = (heard: string) => {
    if (hasWords(heard)) said(heard);
    if (is.turns.opening !== "OpeningWaits" || isOver() || speaker.line().some(({ kind }) => kind === "opening")) return;
    speaker.addFirst(makeSpeech<Answer>("opening", host.opening.words));
  };

  const hold = () => {
    if (is.isOnHold || isOver()) return;
    is.isOnHold = true;
    tell("on-hold", "");
    letThemThrough();
    giveUpTheOldAnswer();
    throwTheAnswerAway();
    move({ type: "itWasOnlyASound" });
    is.unanswered = [];
  };

  const lookAtOurQuestion = () => {
    const { nod } = is;
    if (nod?.over === undefined || nod.over.state !== "over") return;
    is.nod = undefined;
    const wasTheLast = is.saying === undefined && nod.over.answer?.speeches.at(-1) === nod.over;
    if (wasTheLast && endsWithAQuestion(nod.over.words) && !quiet.hasSaidGoodbye() && !is.turns.theyTalk) takeTurn(nod.words);
  };

  const lookAtTheSilence = (theyTalk: boolean) => {
    const isBusy = is.turns.opening !== "OpeningIsOver" || quiet.hasSaidGoodbye() || quiet.isLeaving() || is.cutOff !== undefined;
    if (isBusy || speaker.line().some(({ state }) => state === "given" || state === "sounds")) return;
    const next = quiet.next(is.isOnHold, theyTalk, is.unanswered.length > 0 || is.saying !== undefined, voice.quietMs());
    if (next !== "KeepQuiet") speaker.addFirst(makeSpeech<Answer>("line", next === "AskForAMoment" ? lines.moment : lines.stillThere));
  };

  // spec/call/quick.md, "Story: Answer at once, and only when they are done / When the time is up, both sides finish their sentence first"
  const lookAtTheTime = (theyTalk: boolean) => {
    if (is.timeIsUp === undefined || quiet.isLeaving()) return;
    const { words, since } = is.timeIsUp;
    const isThere = is.turns.opening === "OpeningIsOver" && !is.isOnHold;
    const next = QuickRules.whenTimeIsUp(isThere, theyTalk, Math.floor(now() - since));
    if (next !== "LetThemFinish") leave(next === "SayTheShortGoodbye" ? words : "");
  };

  return {
    open,
    began,
    words: hearWords,
    draft,
    draftOff: () => {
      is.earsSpokeAt = now();
      if (is.answer?.guess !== undefined) throwTheAnswerAway();
    },
    said,
    nothing,
    earsAreGone: () => {
      tell("ears-gone", "");
      nothing();
    },
    lineSound: (sound) => {
      voice.push(sound, speaker.sounding() === undefined);
      lookWhetherTheyBeginAgain();
    },
    hold,
    somebodyNew: (heard, sayFirst) => {
      is.isOnHold = false;
      quiet.somebodyNew();
      if (is.turns.opening !== "OpeningIsOver") {
        open(heard);
        return;
      }
      if (sayFirst !== "") throwTheAnswerAway();
      is.sayFirst = sayFirst;
      if (hasWords(heard)) said(heard);
    },
    leave,
    timeIsUp: (words) => {
      if (isOver()) return;
      tell("time-is-up", "");
      is.timeIsUp ??= { words, since: now() };
    },
    take: (event) => {
      if (isOver()) return;
      speaker.take(event);
      lookAtOurQuestion();
      answerThem();
    },
    tick: () => {
      if (isOver()) return;
      const theyTalk = is.turns.theyTalk || voice.voicedMs() >= VOICE_IS_ON_MS;
      const isForgotten = is.turns.theyTalk && now() - is.earsSpokeAt > EARS_FORGOT_MS && voice.quietMs() > EARS_FORGOT_MS;
      if (isForgotten || (is.cutOff !== undefined && !is.turns.theyTalk && voice.quietMs() > NOISE_IS_OVER_MS)) nothing();
      if (quiet.isTimeToHangUp(theyTalk)) {
        hangUp();
        return;
      }
      lookAtTheTime(theyTalk);
      lookAtTheSilence(theyTalk);
      speaker.goOn();
    },
    theirQuietMs: voice.quietMs,
    isOpen: () => is.turns.opening === "OpeningIsOver",
    isOver,
    close: () => {
      if (speaker.line().some(({ state }) => state === "given" || state === "sounds")) host.mouth.hush();
      is.isClosed = true;
      dropEverything();
    },
  };
}
