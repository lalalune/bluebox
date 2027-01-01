// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Get Bluebox ready to call"
import { CLOUD_ADDRESS, Policy, STARTS_AT, formatPhoneDisplay, kindOfNumber, normalizePhoneNumber, type FreeCallNote, type Plans } from "@bluebox/core";
import { afterHangingUp, answerWord, fitsOneWish, mostTaskLetters, quietLine, whatGoDoes, type AfterHangingUp, type AnswerWord, type GoDoes } from "../../gen/console__calls.ts";
import { STARTS_FROM, counted } from "../cloud/words.ts";
import type { CallEnd, CalledPlace, Errand, Home, HomeCall, Person, Wish } from "./home-api.ts";

export const SITE = new URL(CLOUD_ADDRESS).host;
export const KEY_PAGE = `${CLOUD_ADDRESS}/calls?to=key`;
export const START_PAGE = `${CLOUD_ADDRESS}/calls?to=start`;
export const MORE_MINUTES = `${CLOUD_ADDRESS}/plans#more`;
export const LOOK_AT_THE_MAC =
  "A small window opened on your Mac. Put your finger on the fingerprint key, or type the password you use to unlock your Mac.";
export const NOBODY_YET = "Nobody is called yet.";
export const NOBODY_NOW = "Nobody is being called right now.";

export function clock(milliseconds: number): string {
  const whole = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, "0")}`;
}

function howLong(milliseconds: number): string {
  const minutes = Math.round(milliseconds / 60_000);
  return minutes < 1 ? "less than a minute" : `about ${counted(minutes, "minute")}`;
}

export function lengthWords(calls: readonly HomeCall[]): string {
  const lengths = calls.flatMap(({ turns }) => {
    const said = turns.filter(({ who }) => who !== "note");
    const [first] = said;
    const last = said.at(-1);
    return first === undefined || last === undefined || first === last ? [] : [last.at - first.at];
  });
  return lengths.length === 0 ? "" : howLong(lengths.reduce((sum, each) => sum + each, 0));
}

const HOUR = new Intl.DateTimeFormat("en", { timeStyle: "short" });
const DAY = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const DAY_MS = 86_400_000;

export function whenWords(at: number | null, now: number): string {
  if (at === null) return "";
  const day = (time: number) => new Date(time).toDateString();
  const name = day(at) === day(now) ? "Today" : day(at) === day(now - DAY_MS) ? "Yesterday" : DAY.format(at);
  return `${name}, ${HOUR.format(at)}`;
}

function asTheyRead(name: string): string {
  return name.replace(/^my\b/i, "Your");
}

export function placeName({ name, number }: Pick<CalledPlace, "name" | "number">): string {
  return name === "" || normalizePhoneNumber(name) === number ? formatPhoneDisplay(number) : asTheyRead(name);
}

export function nameOf(people: readonly Person[], number: string): string {
  return placeName({ name: people.find((person) => person.number === number)?.name ?? "", number });
}

export function numberUnder(place: Pick<CalledPlace, "name" | "number">): string {
  const number = formatPhoneDisplay(place.number);
  return number === placeName(place) ? "" : number;
}

export function whoWords(places: readonly Pick<CalledPlace, "name" | "number" | "state">[]): string {
  const [first] = places;
  if (first === undefined) return "";
  if (places.length === 1) return placeName(first);
  const called = places.filter(({ state }) => state !== "skipped").length;
  return called === places.length ? `${String(called)} places called` : `${String(called)} of ${String(places.length)} places called`;
}

export function taskWithoutName(task: string): string {
  return task.replace(/\nThis call is for [^\n]+\.$/, "");
}

export const MOST_SAVED_NAME_LETTERS = 40;

export type ReadyWish = Extract<Wish, { readonly state: "ready" }>;

export interface Lines {
  readonly who: string;
  readonly what: string;
}

export interface Wrong {
  readonly line: "who" | "what";
  readonly words: string;
}

const ONLY_DIGITS = /^[+\d\s().-]*\d[\d\s().-]*$/;
const LETTERS_IN_WHO = 200;
export const WHO_IS_MISSING: Wrong = { line: "who", words: "Who should it call? Write the name and the town, or the phone number." };

export function isNoWholeNumber(written: string): boolean {
  return normalizePhoneNumber(written) === undefined && kindOfNumber(written) === "NotANumber";
}

export function whatIsWrongWith({ who, what }: Lines, people: readonly Person[]): Wrong | null {
  const [whom, wish] = [who.trim(), what.trim()];
  if (whom === "" && wish === "") return { line: "who", words: "Write who to call, and what for." };
  if (ONLY_DIGITS.test(whom) && isNoWholeNumber(whom)) return { line: "who", words: "Some digits are missing. Write the area code, too, like 615 555 0142." };
  const isOnlySomebody = ONLY_DIGITS.test(whom) || people.some(({ name }) => name.toLowerCase() === whom.toLowerCase());
  if (wish === "" && isOnlySomebody) return { line: "what", words: "And what should Bluebox ask them?" };
  if (wish !== "" && whom.length > LETTERS_IN_WHO) return { line: "who", words: `That's a bit long. Take out about ${counted(whom.length - LETTERS_IN_WHO, "letter")}.` };
  const letters = (wish || whom).length;
  return fitsOneWish(letters) ? null : { line: wish === "" ? "who" : "what", words: `That's a bit long. Take out about ${counted(letters - mostTaskLetters, "letter")}.` };
}

const SOMEBODY = [
  /\b(?:call|ring|phone|at|from|with)\s+(?!(?:noon|midnight|least|once|night|home|them|him|her|it|back|about|around)\b)\p{L}/iu,
  /\b(?:ask|tell)\s+(?!(?:what|if|when|where|whether|how|who|why|for|about|them|him|her|they)\b)\p{L}/iu,
  /\b(?:find|near|nearest|closest|cheapest)\b/iu,
  /\d{3}[\s.)-]*\d{3}/u,
];

export function namesNobody({ who, what }: Lines, people: readonly Person[]): boolean {
  if (who.trim() !== "" || SOMEBODY.some((words) => words.test(what))) return false;
  return !people.some(({ name }) => name !== "" && what.toLowerCase().includes(name.toLowerCase()));
}

export function goDoes({ places, says }: ReadyWish, madeFor: Lines, written: Lines, starting: boolean, asksFirst: boolean): GoDoes {
  const isWhatWasWritten = madeFor.who === written.who && madeFor.what === written.what;
  return whatGoDoes(places.length, isWhatWasWritten, /\bAI\b/.test(says), starting, asksFirst);
}

const A_TIME = String.raw`(?:at|around|by|before|after) \d{1,2}(?::\d{2})?(?: ?[ap]\.?m\b\.?)?`;
const A_DAY = String.raw`(?:(?:this|next|on) )?(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day(?:, (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2},?)?|weekend|week|month)(?: (?:morning|afternoon|evening|night))?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}`;
const CHANGES = new RegExp(String.raw`\b(?:(?:${A_DAY})(?:,? ${A_TIME})?|${A_TIME}(?: (?:${A_DAY}))?)(?![\p{L}\d])`, "iu");

export function partThatChanges(what: string): readonly [from: number, to: number] | null {
  const found = CHANGES.exec(what);
  return found === null ? null : [found.index, found.index + found[0].length];
}

export function linesFor(places: readonly Pick<CalledPlace, "name" | "number">[], lines: Lines, people: readonly Person[]): Lines {
  const [first] = places;
  if (first === undefined || places.length > 1) return lines;
  const number = formatPhoneDisplay(first.number);
  const known = people.find((person) => person.number === first.number)?.name ?? "";
  const isPlain = first.name === "" || normalizePhoneNumber(first.name) === first.number;
  return { who: known !== "" ? known : isPlain ? number : `${first.name}, ${number}`, what: lines.what };
}

export function linesOf({ id, places, task }: Errand, called: Lines & { readonly id: string }, people: readonly Person[]): Lines | null {
  if (id === called.id) return linesFor(places, called, people);
  return places.length === 1 ? linesFor(places, { who: "", what: taskWithoutName(task) }, people) : null;
}

export function nameToSave({ who, what }: Lines): string {
  const name = who.replace(/[\s,]*\+?[\d\s().-]{7,}$/, "").trim() || what.trim();
  return asTheyRead(name).slice(0, MOST_SAVED_NAME_LETTERS).trim();
}

const AGREED = /\b(?:tables?|book\w*|reserv\w*|appointments?|rooms?|orders?|cancel\w*|move|moved|pick(?:ed)? up|keep|kept)\b/i;

export function isAnAgreement({ ending, answer, task }: Errand): boolean {
  return ending === "GotIt" && answer !== "" && AGREED.test(task);
}

export function linesToCancel({ answer }: Errand, { who }: Lines): Lines {
  return { who, what: `Cancel this: ${answer}` };
}

const OFFERS = /\b(?:have|has|offers?|free|open|could|can|works?|instead|only)\b/i;
const SAYS_NO = /\b(?:no|not|none|nothing|full|never|closed|can't|cannot)\b/i;

export function offerIn(answer: string): string {
  const said = answer.split(/(?<=[.!?])\s+/).findLast((sentence) => OFFERS.test(sentence) && !SAYS_NO.test(sentence)) ?? "";
  return said.match(new RegExp(CHANGES, "giu"))?.at(-1) ?? "";
}

export function linesWithTheOffer({ who, what }: Lines, offer: string): Lines {
  const part = partThatChanges(what);
  return { who, what: part === null ? `${what.replace(/[.\s]+$/, "")}, ${offer}` : `${what.slice(0, part[0])}${offer}${what.slice(part[1])}` };
}

export function callsOf({ calls }: Home, { places }: Errand): readonly HomeCall[] {
  return places.flatMap(({ callId }) => calls.filter(({ id }) => id !== "" && id === callId));
}

export function lastCallOf(home: Home, errand: Errand): HomeCall | undefined {
  return callsOf(home, errand).at(-1);
}

export const ANSWER_WORDS: Readonly<Record<AnswerWord, string>> = {
  GotIt: "Got it",
  TheySaidNo: "They said no",
  NobodyCouldSay: "Nobody could say",
  NobodyPickedUp: "Nobody picked up",
};

interface AnswerWords {
  readonly word: AnswerWord | null;
  readonly title: string;
  readonly more: string;
  readonly again: "big" | "small" | "no";
  readonly showsTheTalk: boolean;
}

type Because = Pick<AnswerWords, "title" | "more" | "again">;

const NO_ANSWER_BECAUSE: Readonly<Record<Exclude<CallEnd, "YouHungUp">, Because>> = {
  TheyHungUp: { title: "The short answer is missing", more: "The other side ended the call. This is what they said until then.", again: "big" },
  SaidGoodbye: { title: "The short answer is missing", more: "The call is over. Here is what was said.", again: "no" },
  TooLong: { title: "The call took too long", more: "It reached 30 minutes, the longest a call can last. Bluebox said goodbye.", again: "big" },
  NoMoney: { title: "Your minutes ran out", more: "Bluebox said goodbye and hung up.", again: "no" },
  FreeCallOver: { title: "The 3 free minutes were over", more: "Bluebox said goodbye and hung up.", again: "no" },
  NoAnswer: { title: "Nobody picked up", more: "This is not a no. Try again a little later.", again: "big" },
  NobodyCame: { title: "Nobody came to the phone", more: "Bluebox waited as long as it may, then it hung up.", again: "big" },
  NoPhone: { title: "Your Mac can't reach your iPhone", more: "Nobody was called.", again: "big" },
  Failed: { title: "The call broke off", more: "The line is closed. You can try again.", again: "big" },
};
const BROKE_OFF: ReadonlySet<CallEnd> = new Set(["NoMoney", "FreeCallOver", "NoPhone", "Failed"]);
const NOBODY_WAS_CALLED: Because = { title: "Nobody was called", more: "Everything you wrote is still here.", again: "big" };

function wordsAfterHangingUp(errand: Errand, last: HomeCall): AnswerWords {
  const { ending, answer, proof, places } = errand;
  const word = answerWord(ending ?? "NobodyCouldSay", proof !== "");
  const others = places.some(({ state }) => state === "skipped") ? " Nobody else is called." : "";
  const all: Readonly<Record<AfterHangingUp, AnswerWords>> = {
    AgreedAlready: {
      word,
      title: answer,
      more: isAnAgreement(errand) ? `You hung up, but they had agreed already. It stays agreed.${others}` : `You hung up, but the answer was there already.${others}`,
      again: "no",
      showsTheTalk: false,
    },
    SaidNoAlready: { word, title: answer, more: `You hung up after that.${others}`, again: "small", showsTheTalk: false },
    NothingAgreed: { word: null, title: "You hung up", more: `They said nothing yet, so nothing is agreed.${others}`, again: "small", showsTheTalk: false },
    NobodyKnows: { word: null, title: "You hung up", more: `${AGREED.test(errand.task) ? "We don't know if they agreed to something." : "The answer was not there yet."} Read below what they said.${others}`, again: "small", showsTheTalk: true },
  };
  return all[
    afterHangingUp(
      last.turns.some(({ who }) => who === "them"),
      word,
    )
  ];
}

export function answerWords(errand: Errand, last: HomeCall | undefined): AnswerWords {
  const { ending, answer, proof } = errand;
  const end = last?.end ?? null;
  const showsTheTalk = answer === "";
  if (last !== undefined && end === "YouHungUp") return wordsAfterHangingUp(errand, last);
  const word = ending === null ? null : answerWord(ending, proof !== "");
  const because = end === null || end === "YouHungUp" ? NOBODY_WAS_CALLED : NO_ANSWER_BECAUSE[end];
  if (proof === "" && end !== null && BROKE_OFF.has(end)) return { word: null, ...because, showsTheTalk };
  if (word !== null && word !== ending) return { word, title: "It is not clear what came out", more: "Read below what they said.", again: "big", showsTheTalk: true };
  if (word === "NobodyPickedUp") {
    const isSaidAlready = answer.replace(/\.$/, "") === ANSWER_WORDS[word];
    return { word: null, title: ANSWER_WORDS[word], more: answer === "" || isSaidAlready ? NO_ANSWER_BECAUSE.NoAnswer.more : answer, again: "big", showsTheTalk };
  }
  if (word !== null && answer !== "") return { word, title: answer, more: "", again: word === "GotIt" ? "no" : "big", showsTheTalk };
  return { word: null, ...because, ...(answer === "" ? {} : { title: answer }), showsTheTalk };
}

export function nextOnes(places: readonly CalledPlace[]): string {
  const [next, ...others] = places.filter(({ state }) => state === "waiting").map(placeName);
  if (next === undefined) return "";
  return others.length === 0 ? `Then ${next}` : `Then ${next} and ${String(others.length)} more`;
}

export function placeWords({ state, ending, answer }: CalledPlace, isWriting = false): string {
  if (state === "calling") return "On the phone";
  if (state === "waiting") return "Not called yet";
  if (state === "skipped") return "Not called";
  if (answer !== "") return answer;
  return ending !== null ? ANSWER_WORDS[ending] : isWriting ? "Writing it down…" : "No short answer";
}

export interface AccountTrouble {
  readonly title: string;
  readonly words: string;
  readonly still: string;
  readonly go: { readonly name: string; readonly href: string } | null;
}

const LATER: AccountTrouble = {
  title: "Calls are closed for a moment",
  words: "This is on our side. Your minutes are safe. Look again a little later.",
  still: "Still closed. Try again in a few minutes.",
  go: null,
};

const NO_VOICE: AccountTrouble = {
  title: "There is no voice to speak with",
  words: "The ready voices are away for a moment. A copy of your own voice works, too: you read a few lines out loud once, and that is it.",
  still: "We still see no voice in your account. Did you finish the last step there?",
  go: { name: "Make my voice", href: `${CLOUD_ADDRESS}/voice` },
};

const ACCOUNT_TROUBLES: Readonly<Record<string, AccountTrouble>> = {
  NO_MONEY: {
    title: "You have no minutes left",
    words: "Add some in your account, then come back here.",
    still: "We still see no minutes. After paying it can take a moment. Wait a little and press again.",
    go: { name: "Add minutes", href: MORE_MINUTES },
  },
  NO_PLAN: {
    title: "You need a plan to call",
    words: "Pick one in your account, then come back here.",
    still: "We still see no plan. After paying it can take a moment. Wait a little and press again.",
    go: { name: "Pick a plan", href: `${CLOUD_ADDRESS}/plans` },
  },
  FREE_LIMIT: {
    title: "Free calls are used up for today",
    words: `Try tomorrow, or start for ${STARTS_AT}.`,
    still: "They are still used up. Try again tomorrow.",
    go: { name: "See the plans", href: `${CLOUD_ADDRESS}/plans` },
  },
  FREE_BUSY: {
    title: "Many free calls are running right now",
    words: `Try again in ten minutes, or start for ${STARTS_AT}.`,
    still: "There are still many. Try again in a few minutes.",
    go: { name: "See the plans", href: `${CLOUD_ADDRESS}/plans` },
  },
  NO_VOICE,
  NOT_FOUND: NO_VOICE,
  FROZEN: {
    title: "Your account is on hold",
    words: "No calls can go out. Your account page says why.",
    still: "Your account is still on hold.",
    go: { name: "Open my account", href: `${CLOUD_ADDRESS}/account` },
  },
  DAY_LIMIT: {
    title: "You reached your limit for today",
    words: "You can call again tomorrow, or raise the limit in your account.",
    still: "The limit is still reached.",
    go: { name: "Change my limit", href: `${CLOUD_ADDRESS}/billing` },
  },
  NO_ANSWER: {
    title: "We can't reach your account",
    words: "Is this Mac online? Check the Wi-Fi, then try again.",
    still: "Still no answer. Check that this Mac is online.",
    go: null,
  },
};

export function isAccountTrouble(code: string): boolean {
  return /^[A-Z_]+$/.test(code);
}

const FREE_CALL_USED: AccountTrouble = {
  title: "Your free call is used",
  words: `Calls go on ${STARTS_FROM.toLowerCase()}. Your wish waits here.`,
  still: "We still see no plan. After paying it can take a moment. Wait a little and press again.",
  go: { name: "Pick a plan", href: `${CLOUD_ADDRESS}/plans` },
};

// spec/console/calls.md, "Story: Call somebody from my own phone / The first call is free, and its price stands only below the answer"
export function quietWords(free: FreeCallNote | null): string {
  const left = free?.triesLeft ?? 0;
  return {
    NoQuietLine: "",
    ThatWasTheFreeCall: `That was your free call. ${STARTS_FROM}.`,
    TheFreeCallIsStillThere: `That did not use up your free call. You have ${String(left)} ${left === 1 ? "try" : "tries"} left.`,
    TheTriesAreUsedUp: `Your three free tries are used. ${STARTS_FROM}.`,
  }[quietLine(free !== null, free?.wasUsed === true, left)];
}

export function accountTrouble(code: string, freeCall: Plans.FreeCallAnswer | null = null): AccountTrouble {
  if (code === "NO_PLAN" && freeCall === "ItIsUsedUp") return FREE_CALL_USED;
  return ACCOUNT_TROUBLES[code] ?? LATER;
}

const NOT_STARTED: Readonly<Record<string, string>> = {
  person_required: "No yes, so nobody was called. Everything is still here.",
  audio_lease_busy: "Your phone line is busy, so nobody was called. Another call is still on it. End that one first.",
  no_phone: "Your Mac can't reach your iPhone, so nobody was called. Is it on, close to the Mac and on the same Wi-Fi?",
  cannot_hang_up: "Your Mac took back one OK, so nobody was called. Bluebox calls nobody when it can't hang up.",
  wish_changed: "This stood here for a while, so nobody was called. Press Go again.",
  stopped: "",
  too_often: `Nobody was called. Bluebox called this number ${String(Policy.mostCallsADay)} times in the last day, and that is the most. Call them yourself, or try again tomorrow.`,
  never_again: "Nobody was called, because somebody there said never to call again.",
  refused_task: "Nobody was called, because Bluebox does not do this one. Write it another way.",
  no_name: "Nobody was called. Write your name first, so Bluebox can say who the call is for.",
  no_answer: "Bluebox did not answer, so we do not know if the call went out. Look at your iPhone before you try again.",
};

export function whyNotStarted(error: string): string {
  return NOT_STARTED[error] ?? "That did not work. Nobody was called.";
}

const NOT_UNDERSTOOD: Readonly<Record<string, string>> = {
  no_answer: "Bluebox did not answer. Nobody was called. Press Go again.",
  failed: "Bluebox did not understand this. Nobody was called. Write it in other words.",
  wish_changed: "That was open for too long. Nobody was called. Press Go again.",
  invalid_name: "Bluebox can't say this name. Use letters, like Rose or Dr. Lee.",
};

export function whyNoCheck(error: string): string {
  return NOT_UNDERSTOOD[error] ?? "That did not work. Nobody was called. Press Go again.";
}

export function whyNotSaved(error: string): string {
  if (error === "person_required") return "Nobody said yes in the small window on your Mac, so nothing was changed.";
  if (error === "invalid_phone") return "Bluebox never calls this number, so it is not saved.";
  return error === "no_answer" ? "Bluebox did not answer. Look at this page again in a moment." : "That did not work. Nothing was changed.";
}
