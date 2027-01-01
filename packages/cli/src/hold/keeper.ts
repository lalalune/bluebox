// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { concatPcm16 } from "@bluebox/voice";
import { isRefusal } from "../hosted.ts";
import type { Hear, Listen, Turn } from "./ears.ts";
import { keysInWords } from "./keys.ts";
import { createListener } from "./listener.ts";
import { createMenuDesk, type MenuStep } from "./menu.ts";
import { minutesInWords, waitedInVain } from "./prompts.ts";
import { Hold } from "./rules.ts";
import { LINE_RATE } from "./sound.ts";
import type { Heard } from "./watch.ts";
import { asksToWait, hasWords, isOftenInvented, isOnlyAHello, isSameLine, isShort, isSurelyRecorded, namesABeep, onlyAsksToWait, passesTheCallOn, waitsForAnAnswer, whoSaid, type Speaker } from "./words.ts";

export const HOLD_GOODBYE = "I have waited for a while now, so I have to hang up. I will try again another time. Thank you, and goodbye.";
export const MESSAGE_GOODBYE = "That was all. Thank you, and goodbye.";
export const MESSAGE_LEFT_OUTCOME = "Left a message, nobody picked up";
export const LINE_DEAD_OUTCOME = "The line went dead, nobody came";
export const MENU_ENDED_OUTCOME = "The phone menu ended the call, nobody came";
export const BOX_IS_FULL_OUTCOME = "The mailbox takes no message, nobody picked up";

export const SOMEBODY_IS_THERE = "Somebody is there";
const OPEN_AFTER_A_SOUND_MS = 4000;
const OPEN_AT_LAST_MS = 10_000;
const SURELY_MUSIC_MS = 4000;
const FIRST_WORDS_ARE_OVER_MS = 650;
const MORE_MAY_COME_MS = 1100;
const UNCLEAR_WAITS_MS = 900;
const HELLO_AT_THE_START_MS = 1300;
const ASK_ABOUT_A_MENU_MS = 1200;
const THEY_ARE_DONE_MS = 550;
const RINGS_SURELY_MS = 2500;
const TIMES_NOBODY_SAYS_IT = 3;
const MOST_WORDS_PEOPLE_REPEAT = 3;
const MOST_LINES_COMPARED = 60;
const SOON_AFTER_A_KEY_MS = 15_000;
const STILL_THERE_MS = 1600;
const NO_BEEP_COMES_MS = 4000;
const STEPS_BEFORE_THE_WORDS_CAME = 40;
const STEPS_OF_ONE_RECORDING = 75;
const AFTER_THE_BEEP_MS = 400;
const LONGEST_BEEP_MS = 4500;
const MACHINE_IS_READY_MS = 900;
const BOX_IS_FULL_MS = 2500;
const THEY_MAY_HOLD_NOW_MS = 2000;
const SHORT_WORDS_WAIT_MS = 3000;
const SOMEBODY_JUST_PICKED_UP_MS = 1500;
const PICKED_UP_WITHIN_MS = 8000;
const MOST_WORDS_OF_NO_MENU = 7;
const PASSED_ON_AFTER_QUIET_MS = 4000;
const MESSAGE_IS_LEFT_MS = 1500;
const MUSIC_TAKES_OVER_MS = 1500;
const LONG_AFTER_A_VOICE_MS = 10_000;
const DEAD_FOR_MS = 2000;
const GRACE_MS = 15_000;
const SOMEBODY_MAY_COME_NOW_MS = 3000;
const FIND_OUT_WHO_MS = 1500;
const NO_SOUND_MS = 200;
const BEFORE_THE_PICK_UP_MS = 1000;
const MISSED_BEFORE_TROUBLE = 3;
const MOST_LETTERS_OF_A_MENU = 1500;

export interface HoldHost {
  readonly now: () => number;
  readonly errand: string;
  readonly holdMinutes: number;
  readonly openAfterMs: number;
  readonly rate: 8000 | 16_000;
  readonly isTrue: (words: string) => boolean;
  readonly listen?: Listen;
  readonly hear: Hear;
  readonly think: (prompt: string, said: string) => Promise<string>;
  readonly greet: (heard: string) => void;
  readonly introduce: () => void;
  readonly answer: (heard: string) => void;
  readonly theyStopped: () => void;
  readonly heardNothing: () => void;
  readonly say: (words: string) => void;
  readonly sayGoodbye: (words: string) => void;
  readonly press: (keys: string) => void;
  readonly show: (line: string) => void;
  readonly recorded: (words: string) => void;
  readonly finish: (outcome: string, goodbye: string) => void;
  readonly trouble: (cause: unknown) => void;
}

export interface HoldTally {
  readonly heardSeconds: number;
  readonly asks: number;
  readonly waitedSeconds: number;
}

export interface HoldKeeper {
  readonly pickedUp: () => void;
  readonly sound: (pcm: Int16Array) => void;
  readonly speaking: (isSpeaking: boolean) => void;
  readonly tick: () => void;
  readonly personIsThere: () => boolean;
  readonly mayTalk: () => boolean;
  readonly line: () => Hold.OnTheLine;
  readonly tally: () => HoldTally;
  readonly close: () => void;
}

interface Heeded {
  readonly words: string;
  readonly by: "nobody" | Exclude<Speaker, "recording">;
  readonly turns: readonly Turn[];
}

interface Decided {
  readonly asked: Heeded;
  readonly isOver: boolean;
  readonly step: MenuStep;
}

const MOST_RECORDINGS_NOTED = 12;
const NOTHING: Heeded = { words: "", by: "nobody", turns: [] };

function halve(pcm: Int16Array, last: number): Int16Array {
  return Int16Array.from({ length: Math.floor(pcm.length / 2) }, (_, i) => {
    const middle = pcm[i * 2] ?? 0;
    return Math.round(((pcm[i * 2 - 1] ?? last) + 2 * middle + (pcm[i * 2 + 1] ?? middle)) / 4);
  });
}

function createStay(host: HoldHost) {
  let clock = 0;
  let waitedMs = 0;
  let since: number | undefined;
  let person = false;
  let talkedBefore = false;
  let wasOnHold = false;
  let wasPassedOn = false;
  let willPassOn = false;
  let lastVoiceMs = 0;
  let ringsSince: number | undefined;
  let lastRangAt = Number.NEGATIVE_INFINITY;
  let shown = "";

  const show = (line: string) => {
    if (line === shown) return;
    shown = line;
    host.show(line);
  };

  return {
    show,
    start: (now: number) => {
      clock = now;
      lastVoiceMs = now;
    },
    moveTo: (now: number) => {
      if (!person) waitedMs += now - clock;
      clock = now;
    },
    now: () => clock,
    waitedMs: () => waitedMs,
    waitedSeconds: () => Math.floor(waitedMs / 1000),
    personIsThere: () => person,
    talkedBefore: () => talkedBefore,
    isOnHold: () => since !== undefined,
    voiceCame: () => {
      lastVoiceMs = clock;
    },
    opened: () => {
      talkedBefore = true;
    },
    hold: () => {
      if (person) since = clock;
      since ??= clock;
      person = false;
      wasOnHold = true;
      wasPassedOn ||= willPassOn;
      willPassOn = false;
    },
    pressed: () => {
      wasOnHold = true;
    },
    heardThem: (words: string) => {
      lastVoiceMs = clock;
      willPassOn = passesTheCallOn(words);
    },
    wasPassedOn: () => wasPassedOn,
    lastRangAt: () => lastRangAt,
    noteQuiet: (quietMs: number) => {
      if (willPassOn && quietMs >= PASSED_ON_AFTER_QUIET_MS) {
        wasPassedOn = true;
        willPassOn = false;
      }
    },
    personCame: (words: string, line: string) => {
      const quietSeconds = Math.floor((clock - lastVoiceMs) / 1000);
      const isNew = Hold.isSomebodyNew(talkedBefore, wasOnHold, wasPassedOn, quietSeconds);
      person = true;
      talkedBefore = true;
      wasOnHold = false;
      wasPassedOn = false;
      willPassOn = passesTheCallOn(words);
      since = undefined;
      lastVoiceMs = clock;
      if (shown !== "" || line !== SOMEBODY_IS_THERE) show(line);
      if (isNew) host.greet(words);
      else host.answer(words);
    },
    showTheWait: (heard: Heard) => {
      ringsSince = heard === "ringing" ? (ringsSince ?? clock) : undefined;
      if (heard === "ringing") lastRangAt = clock;
      if (person || since === undefined || heard === "voice") return;
      if (ringsSince !== undefined && clock - ringsSince >= RINGS_SURELY_MS) show("It rings");
      else if (ringsSince !== undefined) return;
      else if (heard === "music" || shown.startsWith("On hold") || clock - lastVoiceMs > LONG_AFTER_A_VOICE_MS) {
        show(minutesInWords(Math.floor((clock - since) / 1000)));
      }
    },
  };
}

function createNotes(recorded: HoldHost["recorded"]) {
  const noted = new Set<string>();
  let saidBefore: readonly string[] = [];
  return {
    noteTheRecording: (words: string) => {
      if (words === "" || noted.has(words) || noted.size >= MOST_RECORDINGS_NOTED) return;
      noted.add(words);
      recorded(words);
    },
    comesAgainAndAgain: (words: string): boolean => {
      if (isShort(words, MOST_WORDS_PEOPLE_REPEAT)) return false;
      saidBefore = [...saidBefore, words].slice(-MOST_LINES_COMPARED);
      return saidBefore.filter((line) => isSameLine(line, words)).length >= TIMES_NOBODY_SAYS_IT;
    },
  };
}

function whoTalks(words: string, whole: string, wasSaidBefore: boolean): Speaker {
  const by = whoSaid(whole);
  return (by === "person" || by === "unclear") && (wasSaidBefore || onlyAsksToWait(words)) ? "recording" : by;
}

function quietUntilTheAnswer(words: string, isTheStart: boolean): number {
  if (asksToWait(words)) return THEY_MAY_HOLD_NOW_MS;
  if (isTheStart && isOnlyAHello(words)) return HELLO_AT_THE_START_MS;
  return waitsForAnAnswer(words) ? FIRST_WORDS_ARE_OVER_MS : MORE_MAY_COME_MS;
}

function createTalk(host: HoldHost, stay: ReturnType<typeof createStay>, mayAct: () => boolean) {
  const desk = createMenuDesk(host);
  const { noteTheRecording, comesAgainAndAgain } = createNotes(host.recorded);
  let heeded = NOTHING;
  let decided: Decided | undefined;
  let hasBegunAgain = false;
  let pressedAtMs = Number.NEGATIVE_INFINITY;
  let mayBeOnHoldNow = "";
  let isAsking = false;
  let missed = 0;
  let hasHeardAnybody = false;
  let leavesAMessage = false;
  let boxIsFull = false;
  let unclearAsks = 0;
  let notAnswered = "";
  let heededAtStep = 0;
  let heededSince = 0;
  let recordedUntilStep = -STEPS_OF_ONE_RECORDING;
  let goesOnFromARecording = false;

  const noteTrouble = (cause: unknown) => {
    missed += 1;
    if (stay.personIsThere() || isRefusal(cause) || missed >= MISSED_BEFORE_TROUBLE) host.trouble(cause);
  };

  const listener = createListener({
    rate: host.rate,
    listen: host.listen,
    hear: host.hear,
    personIsThere: stay.personIsThere,
    onTurn: (turn) => takeTurn(turn),
    onTrouble: noteTrouble,
  });
  const { watch, isAnybodyTalking, quietMs } = listener;

  const personCame = (words: string, line = SOMEBODY_IS_THERE) => {
    heeded = NOTHING;
    decided = undefined;
    stay.personCame(words, line);
  };

  const wasRecording = () => {
    noteTheRecording(heeded.words);
    heeded = NOTHING;
    decided = undefined;
    hasHeardAnybody = true;
    listener.forgetTheirVoice();
    stay.hold();
  };

  const tellTheMachineWhoCalls = () => {
    noteTheRecording(heeded.words);
    heeded = NOTHING;
    stay.opened();
    stay.show("A machine asks who is calling");
    stay.hold();
    host.introduce();
  };

  const forgetWhatWasNotAnswered = () => {
    if (notAnswered !== "") host.heardNothing();
    notAnswered = "";
  };

  const startHold = () => {
    mayBeOnHoldNow = "";
    forgetWhatWasNotAnswered();
    stay.hold();
  };

  const answerThem = (words: string) => {
    if (stay.wasPassedOn()) {
      personCame(words);
      return;
    }
    stay.heardThem(words);
    const whole = `${mayBeOnHoldNow} ${words}`.trim();
    mayBeOnHoldNow = asksToWait(words) ? whole : "";
    if (mayBeOnHoldNow === "") host.answer(whole);
    else host.heardNothing();
  };

  const takeTurn = (turn: Turn) => {
    const { words, fromStep, toStep } = turn;
    missed = 0;
    const isAPerson = stay.personIsThere() || heeded.by === "person";
    if (!hasWords(words) || (isAPerson && listener.isSomebodyElse(turn)) || HOLD_GOODBYE.includes(words)) return;
    const wasSaidBefore = comesAgainAndAgain(words);
    leavesAMessage = false;
    if (stay.personIsThere()) {
      if (!wasSaidBefore && !isSurelyRecorded(words)) {
        listener.noteTheirVoice(turn);
        if (notAnswered === "") host.theyStopped();
        notAnswered = `${notAnswered} ${words}`.trim();
        return;
      }
      startHold();
    }
    if (isOftenInvented(words)) return;
    hasHeardAnybody = true;
    stay.voiceCame();
    if (heeded.by === "menu" && heeded.turns.some((earlier) => isSameLine(earlier.words, words))) {
      hasBegunAgain = true;
      return;
    }
    if (heeded.by === "nobody") {
      heededSince = stay.now();
      hasBegunAgain = false;
      goesOnFromARecording = fromStep - recordedUntilStep < STEPS_OF_ONE_RECORDING;
    }
    const whole = `${heeded.words} ${words}`.trim().slice(0, MOST_LETTERS_OF_A_MENU);
    const by = whoTalks(words, whole, wasSaidBefore);
    heeded = { words: whole, by: by === "recording" ? "nobody" : by, turns: [...heeded.turns, turn] };
    decided = undefined;
    heededAtStep = watch.steps();
    if (by === "recording") {
      recordedUntilStep = toStep;
      if (!stay.isOnHold()) stay.show("A recording is talking");
      wasRecording();
      return;
    }
    if (by === "unclear") listener.noteLoudness(turn);
    else listener.noteTheirVoice(turn);
    if (by === "menu") {
      stay.show("A menu is talking");
      startHold();
    }
  };

  const doWhatWasDecided = ({ asked, step }: Decided) => {
    decided = undefined;
    if (step.kind === "person") {
      personCame(asked.words);
      return;
    }
    if (step.kind === "wait") {
      desk.neverAgain(asked.words);
      wasRecording();
      return;
    }
    noteTheRecording(asked.words);
    heeded = NOTHING;
    listener.forgetTheirLoudness();
    stay.pressed();
    if (step.kind === "press") {
      desk.wasPressed(step.keys, asked.words);
      pressedAtMs = stay.now();
      stay.show(keysInWords(step.keys));
      host.press(step.keys);
      return;
    }
    if (asked.by === "menu") stay.show(`A menu: said "${step.words}"`);
    host.say(step.words);
  };

  const ask = (isOver: boolean) => {
    const asked = heeded;
    if (desk.isWornOut(asked.words) || (asked.by === "unclear" && !Hold.mayAskTheBrain(unclearAsks, stay.waitedSeconds()))) {
      wasRecording();
      return;
    }
    if (asked.by === "unclear") unclearAsks += 1;
    isAsking = true;
    void desk
      .ask({ said: asked.words, isOver, mayBeAMenu: asked.by === "menu" || !isShort(asked.words, MOST_WORDS_OF_NO_MENU) })
      .then((step) => {
        missed = 0;
        if (asked === heeded) decided = { asked, isOver, step };
      })
      .catch(noteTrouble)
      .finally(() => {
        isAsking = false;
      });
  };

  const getThroughTheMenu = (quiet: number, maySpeakNow: boolean) => {
    const nothingMoreComes = Hold.nothingMoreComes(quiet, hasBegunAgain);
    if (isAsking) return;
    if (decided === undefined) {
      if (hasBegunAgain || quiet >= ASK_ABOUT_A_MENU_MS) ask(nothingMoreComes);
      return;
    }
    const { step, isOver } = decided;
    if (step.kind === "press" ? Hold.keyMayGoOut(quiet, hasBegunAgain, isAnybodyTalking()) : isOver && nothingMoreComes && (step.kind === "wait" || (maySpeakNow && quiet > 0))) {
      doWhatWasDecided(decided);
    } else if (step.kind !== "press" && !isOver && nothingMoreComes) {
      ask(true);
    }
  };

  const findOutWho = (quiet: number) => {
    const { words, by } = heeded;
    if (isAsking || quiet < UNCLEAR_WAITS_MS) return;
    if (decided === undefined) {
      ask(false);
      return;
    }
    const mayBeSomebody = by === "unclear" && isShort(words) && !goesOnFromARecording;
    if (decided.step.kind !== "wait" || !mayBeSomebody) doWhatWasDecided(decided);
    else if (quiet >= (heededSince - stay.lastRangAt() < PICKED_UP_WITHIN_MS ? SOMEBODY_JUST_PICKED_UP_MS : SHORT_WORDS_WAIT_MS)) personCame(words);
  };

  const isTheirTurnOver = (quiet: number, atLastMs: number): boolean => {
    const hasBeeped = namesABeep(heeded.words) || heeded.by === "message-box" ? watch.beepedAtStep() > heededAtStep - STEPS_BEFORE_THE_WORDS_CAME : false;
    return quiet >= (hasBeeped ? AFTER_THE_BEEP_MS : atLastMs);
  };

  return {
    listener,
    asks: desk.asks,
    quietMs,
    heededBy: () => heeded.by,
    hasHeardAnybody: () => hasHeardAnybody,
    isAsking: () => isAsking,
    leavesAMessage: () => leavesAMessage,
    boxIsFull: () => boxIsFull,
    startHold,
    hasJustPressed: () => stay.now() - pressedAtMs < SOON_AFTER_A_KEY_MS,
    musicTookOver: () => {
      if (heeded.by === "menu") return;
      if (stay.personIsThere() || heeded.by !== "nobody") listener.forgetTheirVoice();
      if (heeded.by !== "nobody" && !isAsking) wasRecording();
      startHold();
    },
    answerWhoWaits: (isFree: boolean) => {
      listener.goOn();
      const quiet = quietMs();
      const { words, by } = heeded;
      if (by === "menu" && !stay.personIsThere()) {
        if (isFree) getThroughTheMenu(quiet, mayAct());
        return;
      }
      if (!isFree || !mayAct() || isAnybodyTalking()) return;
      if (stay.personIsThere() && notAnswered !== "") {
        if (quiet < THEY_ARE_DONE_MS) return;
        const whole = notAnswered;
        notAnswered = "";
        answerThem(whole);
        return;
      }
      if (stay.personIsThere()) {
        if (mayBeOnHoldNow === "" || quiet < STILL_THERE_MS) return;
        const waiting = mayBeOnHoldNow;
        mayBeOnHoldNow = "";
        host.answer(waiting);
        return;
      }
      if (by === "person") {
        if (quiet >= quietUntilTheAnswer(words, !stay.isOnHold() && !stay.talkedBefore())) personCame(words);
      } else if (by === "full-box") {
        if (quiet < BOX_IS_FULL_MS) return;
        noteTheRecording(words);
        boxIsFull = true;
      } else if (by === "message-box") {
        if (!isTheirTurnOver(quiet, NO_BEEP_COMES_MS)) return;
        personCame(words, "A mailbox answers");
        leavesAMessage = true;
      } else if (by === "asks-who") {
        if (isTheirTurnOver(quiet, namesABeep(words) ? NO_BEEP_COMES_MS : MACHINE_IS_READY_MS)) tellTheMachineWhoCalls();
      } else if (by === "unclear") {
        findOutWho(quiet);
      }
    },
  };
}

export function createHoldKeeper(host: HoldHost): HoldKeeper {
  const stay = createStay(host);
  let isPickedUp = false;
  let isOver = false;
  let isLeaving = false;
  let isSpeaking = false;
  let hasOpened = false;
  let pickedUpAt = 0;
  let spokeUntil = 0;
  let saidGoodbyeAt = 0;
  let soundUntil = 0;
  let lastSample = 0;
  let musicMs = 0;
  let lookedForAt = Number.NEGATIVE_INFINITY;
  let musicSince: number | undefined;
  let deadSince: number | undefined;
  let beforePickUp: Int16Array = new Int16Array(0);

  const lineNow = (): Hold.OnTheLine => {
    const heard = watch.heard();
    if (heard === "music") return "HoldMusic";
    if (heard === "ringing") return "LineRings";
    if (heard === "gone") return "LineDead";
    if (heard === "quiet" || talk.quietMs() > 0) return "QuietLine";
    if (stay.personIsThere()) return "PersonTalks";
    const by = talk.heededBy();
    return by === "menu" || by === "message-box" ? "RecordingTalks" : "SomebodyTalks";
  };

  const isQuietNow = () => !isOver && !isSpeaking && Hold.maySpeak(lineNow(), stay.personIsThere(), talk.heededBy() !== "nobody");
  const talk = createTalk(host, stay, isQuietNow);
  const { watch, ears } = talk.listener;

  const feed = (pcm: Int16Array) => {
    talk.listener.hear(pcm, host.rate === LINE_RATE ? pcm : halve(pcm, lastSample));
    lastSample = pcm.at(-1) ?? 0;
  };

  const followTheLine = (passedMs: number) => {
    const now = stay.now();
    const heard = watch.heard();
    musicSince = heard === "music" || heard === "ringing" ? (musicSince ?? now) : undefined;
    deadSince = heard === "gone" ? (deadSince ?? now) : undefined;
    const machineIsReady = talk.heededBy() === "message-box" || talk.heededBy() === "asks-who";
    if (musicSince !== undefined && now - musicSince >= (machineIsReady ? LONGEST_BEEP_MS : MUSIC_TAKES_OVER_MS)) {
      musicMs += passedMs;
      talk.musicTookOver();
    }
    if (!stay.personIsThere()) return;
    const quiet = talk.quietMs();
    stay.noteQuiet(quiet);
    if (quiet >= Hold.quietSecondsOfANewPerson * 1000) talk.startHold();
  };

  const openIfNobodyTalks = () => {
    if (hasOpened || talk.hasHeardAnybody() || stay.talkedBefore() || musicMs >= SURELY_MUSIC_MS || ears.isBusy()) return;
    if (isSpeaking || watch.heard() !== "quiet") return;
    const silent = Math.min(watch.silentMs(), stay.now() - pickedUpAt);
    const wasAlwaysSilent = silent >= stay.now() - pickedUpAt - NO_SOUND_MS;
    const nobodyBegins = watch.quietMs() >= OPEN_AT_LAST_MS && !watch.hasBeat();
    if (silent < (wasAlwaysSilent ? host.openAfterMs : OPEN_AFTER_A_SOUND_MS) && !nobodyBegins) return;
    hasOpened = true;
    stay.opened();
    host.greet("");
  };

  const leave = (outcome: string, goodbye: string) => {
    isOver = true;
    stay.show(outcome);
    host.finish(outcome, goodbye);
  };

  const lookAtTheClock = () => {
    if (deadSince !== undefined && stay.now() - deadSince >= DEAD_FOR_MS) {
      leave(talk.hasJustPressed() ? MENU_ENDED_OUTCOME : LINE_DEAD_OUTCOME, "");
      return;
    }
    if (talk.boxIsFull()) {
      leave(BOX_IS_FULL_OUTCOME, "");
      return;
    }
    if (talk.leavesAMessage() && spokeUntil > pickedUpAt && stay.now() - spokeUntil >= MESSAGE_IS_LEFT_MS && !ears.isBusy()) {
      leave(MESSAGE_LEFT_OUTCOME, MESSAGE_GOODBYE);
      return;
    }
    if (stay.personIsThere() || !Hold.waitedLongEnough(stay.waitedSeconds(), host.holdMinutes)) {
      isLeaving = false;
      return;
    }
    const minutes = Hold.holdMinutes(host.holdMinutes);
    const by = talk.heededBy();
    const withoutMusicMs = watch.withoutMusicMs();
    const musicHasJustStopped = musicMs > 0 && withoutMusicMs >= NO_SOUND_MS && withoutMusicMs < SOMEBODY_MAY_COME_NOW_MS;
    const somebodyMayBeThere = musicHasJustStopped || watch.heard() === "voice" || ears.isBusy() || talk.isAsking() || by === "person" || by === "unclear";
    if (somebodyMayBeThere) lookedForAt = stay.now();
    const isLookingForThem = stay.now() - lookedForAt < FIND_OUT_WHO_MS && stay.waitedMs() - minutes * 60_000 < GRACE_MS;
    if (isLookingForThem && !isLeaving) return;
    if (!stay.talkedBefore()) {
      leave(waitedInVain(minutes), "");
      return;
    }
    if (!isLeaving) {
      isLeaving = true;
      saidGoodbyeAt = stay.now();
      host.sayGoodbye(HOLD_GOODBYE);
      return;
    }
    if (isSpeaking || !Hold.mayHangUp(Math.floor(stay.now() - Math.max(saidGoodbyeAt, spokeUntil)), isLookingForThem)) return;
    leave(waitedInVain(minutes), "");
  };

  const tick = () => {
    if (isOver || !isPickedUp) return;
    const now = host.now();
    const passedMs = now - stay.now();
    stay.moveTo(now);
    if (isSpeaking && !isLeaving) {
      soundUntil = now;
    } else if (now - soundUntil > NO_SOUND_MS) {
      feed(new Int16Array(Math.floor(((now - soundUntil) * host.rate) / 2000) * 2));
      soundUntil = now;
    }
    followTheLine(passedMs);
    talk.answerWhoWaits(!isSpeaking);
    openIfNobodyTalks();
    if (talk.heededBy() === "nobody") stay.showTheWait(watch.heard());
    lookAtTheClock();
  };

  return {
    pickedUp: () => {
      if (isPickedUp) return;
      isPickedUp = true;
      pickedUpAt = host.now();
      soundUntil = pickedUpAt;
      stay.start(pickedUpAt);
      if (beforePickUp.length > 0) feed(beforePickUp);
      beforePickUp = new Int16Array(0);
    },
    sound: (pcm) => {
      if (isOver || (isSpeaking && !isLeaving) || pcm.length === 0) return;
      if (!isPickedUp) {
        beforePickUp = concatPcm16([beforePickUp, pcm]).slice(-(host.rate * BEFORE_THE_PICK_UP_MS) / 1000);
        return;
      }
      soundUntil = host.now();
      feed(pcm);
      tick();
    },
    speaking: (now) => {
      if (now === isSpeaking) return;
      isSpeaking = now;
      soundUntil = host.now();
      spokeUntil = now ? Number.POSITIVE_INFINITY : soundUntil;
      if (now && !isLeaving) watch.forget();
    },
    tick,
    personIsThere: stay.personIsThere,
    mayTalk: () => stay.personIsThere() && (watch.heard() === "quiet" || watch.heard() === "voice"),
    line: lineNow,
    tally: () => ({ heardSeconds: ears.heardSeconds(), asks: talk.asks(), waitedSeconds: stay.waitedSeconds() }),
    close: () => {
      isOver = true;
      ears.close();
    },
  };
}
