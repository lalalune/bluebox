// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Get Bluebox ready to call"
import { tryParseJsonRecord } from "@bluebox/core";
import { Effect } from "effect";
import { createResource, useResource } from "../resource.ts";
import { createStore, useStore } from "../voice/store.ts";
import { callScreen, savedPress, wishMoment, type CallScreen, type WishMoment } from "../../gen/console__calls.ts";
import { ring } from "./chime.ts";
import {
  askHome,
  forgetSaved,
  lookAtAccount,
  lookAtPhone,
  lookAtSaved,
  lookHome,
  saveWish,
  sendGo,
  sendWish,
  type Account,
  type Answer,
  type Errand,
  type Home,
  type HomeAsk,
  type HomeCall,
  type PhoneSetUp,
  type SavedWish,
  type Wish,
  type WishAsk,
} from "./home-api.ts";
import { hasKey, isPhoneReady } from "./steps.ts";
import {
  WHO_IS_MISSING,
  accountTrouble,
  goDoes,
  isAccountTrouble,
  lastCallOf,
  linesFor,
  namesNobody,
  partThatChanges,
  whatIsWrongWith,
  whyNoCheck,
  whyNotSaved,
  whyNotStarted,
  type Lines,
  type ReadyWish,
  type Wrong,
} from "./words.ts";

export interface HomeNow {
  readonly at: "looking" | "here" | "locked" | "gone";
  readonly misses: number;
  readonly tooOld: boolean;
  readonly home: Home | null;
  readonly account: Account | null;
  readonly phone: PhoneSetUp | null;
  readonly saved: readonly SavedWish[];
  readonly watching: string;
  readonly fromList: boolean;
  readonly notEnded: string;
  readonly lines: Lines;
  readonly marked: number;
  readonly marksWhatChanges: boolean;
  readonly wrongLine: Wrong["line"] | "";
  readonly waits: boolean;
  readonly pressed: boolean;
  readonly wish: Wish | null;
  readonly wishFor: Lines;
  readonly isAsking: boolean;
  readonly dialsIn: number;
  readonly isStarting: boolean;
  readonly problem: string;
  readonly called: Lines & { readonly id: string };
}

const NO_LINES: Lines = { who: "", what: "" };
const NOTHING_YET: HomeNow = {
  at: "looking",
  misses: 0,
  tooOld: false,
  home: null,
  account: null,
  phone: null,
  saved: [],
  watching: "",
  fromList: false,
  notEnded: "",
  lines: NO_LINES,
  marked: 0,
  marksWhatChanges: false,
  wrongLine: "",
  waits: false,
  pressed: false,
  wish: null,
  wishFor: NO_LINES,
  isAsking: false,
  dialsIn: 0,
  isStarting: false,
  problem: "",
  called: { ...NO_LINES, id: "" },
};
const WAITING_WISH = "bluebox-waiting-wish";
const CALLED_WISH = "bluebox-called-wish";
const MISSES_UNTIL_GONE = 3;
const QUIET_SECONDS = 4;
const UNREACHED: Account = { lastFour: "", voice: null, left: null, problem: "NO_ANSWER", freeCall: null };

let asks = 0;

const now = createStore<HomeNow>(NOTHING_YET, () => {
  asks += 1;
  now.show(NOTHING_YET);
});

function show(some: Partial<HomeNow>): void {
  now.show({ ...now.get(), ...some });
}

function readKept(name: string): { readonly lines: Lines; readonly id: string; readonly waits: boolean } {
  const kept = tryParseJsonRecord(window.localStorage.getItem(name) ?? "") ?? {};
  const words = (key: string) => (typeof kept[key] === "string" ? kept[key] : "");
  return { lines: { who: words("who"), what: words("what") }, id: words("id"), waits: kept.waits === true };
}

function keptWishes(): Pick<HomeNow, "lines" | "waits" | "called"> {
  const [{ lines, waits }, called] = [readKept(WAITING_WISH), readKept(CALLED_WISH)];
  return { lines, waits, called: { ...called.lines, id: called.id } };
}

function keepWish(lines: Lines, waits: boolean): void {
  window.localStorage.setItem(WAITING_WISH, JSON.stringify({ ...lines, waits }));
}

export function runningCall(home: Home | null): HomeCall | undefined {
  return home?.calls.findLast(({ step }) => step === "running");
}

export function problemOf({ problem, left }: Account): string {
  return problem ?? (left !== null && left <= 0 ? "NO_MONEY" : "");
}

export function momentOf({ places, isWriting }: Errand): WishMoment {
  return wishMoment(
    places.some(({ state }) => state === "calling"),
    places.filter(({ state }) => state === "waiting").length,
    isWriting,
  );
}

export function runningErrand(home: Home | null): Errand | undefined {
  return home?.errands.find((errand) => ["CallingMoment", "NextOneMoment"].includes(momentOf(errand)));
}

export function screenOf({ home, account, phone, tooOld, waits, pressed, notEnded }: HomeNow): CallScreen | undefined {
  const call = runningCall(home);
  const isRunning = call !== undefined || runningErrand(home) !== undefined;
  if (home === null) return undefined;
  const hasLooked = account !== null && phone !== null;
  return callScreen(
    call !== undefined && (call.unproved || notEnded === call.id),
    isRunning,
    tooOld,
    waits && hasLooked,
    account !== null && hasKey(account),
    phone !== null && isPhoneReady(home, phone),
    account !== null && problemOf(account) === "",
    pressed,
  );
}

function howFar(home: Home | null, errandId: string): "runs" | "over" | "stopped" | undefined {
  const errand = home?.errands.find(({ id }) => id === errandId);
  if (home === null || errand === undefined) return undefined;
  if (momentOf(errand) !== "AnsweredMoment") return "runs";
  return lastCallOf(home, errand)?.end === "YouHungUp" ? "stopped" : "over";
}

function showHome(home: Home): void {
  const call = runningCall(home);
  const running = home.errands.find((errand) => momentOf(errand) !== "AnsweredMoment");
  const { home: before, watching, fromList, notEnded } = now.get();
  if (howFar(before, watching) === "runs" && howFar(home, watching) === "over") void ring();
  show({
    at: "here",
    misses: 0,
    home,
    watching: running?.id ?? watching,
    fromList: running === undefined && fromList,
    notEnded: call?.id === notEnded ? notEnded : "",
  });
  settle();
}

function showMiss(error: string): void {
  const { at, misses } = now.get();
  if (error === "locked") show({ at: "locked" });
  else show({ misses: misses + 1, at: at === "looking" || misses + 1 >= MISSES_UNTIL_GONE ? "gone" : at });
}

export function showAccount(answer: Answer<Account>): void {
  show({ account: answer.ok ? answer.gives : UNREACHED, tooOld: now.get().tooOld || (!answer.ok && answer.error === "too_old") });
  settle();
}

export function showPhone(answer: Answer<PhoneSetUp>): void {
  show({ phone: answer.ok ? answer.gives : (now.get().phone ?? { mayHangUp: false, hasSoundTool: false, isWhole: true, helper: "BlueboxHelper" }) });
  settle();
}

let changes = 0;

async function act(asked: HomeAsk): Promise<Answer<Home>> {
  changes += 1;
  const answer = await askHome(asked);
  changes += 1;
  if (answer.ok) showHome(answer.gives);
  return answer;
}

function secondsUntilTheNextLook(): number {
  const { home, isStarting } = now.get();
  const isBusy = isStarting || runningCall(home) !== undefined || home?.errands.some((errand) => momentOf(errand) !== "AnsweredMoment") === true;
  return isBusy ? 1 : QUIET_SECONDS;
}

const look = Effect.gen(function* () {
  let wasRunning = false;
  while (true) {
    const changesBefore = changes;
    const seen = yield* Effect.promise((signal) => lookHome(signal));
    if (!seen.ok) showMiss(seen.error);
    else if (changes === changesBefore) showHome(seen.gives);
    const isRunning = runningCall(now.get().home) !== undefined;
    if (wasRunning && !isRunning) showAccount(yield* Effect.promise((signal) => lookAtAccount(signal)));
    wasRunning = isRunning;
    for (let waited = 0; waited < secondsUntilTheNextLook(); waited += 1) yield* Effect.sleep("1 second");
  }
});

async function showSaved(signal?: AbortSignal): Promise<void> {
  const answer = await lookAtSaved(signal);
  if (answer.ok && signal?.aborted !== true) show({ saved: answer.gives });
}

const watch = createResource<null>(null, async (signal) => {
  now.show({ ...NOTHING_YET, ...keptWishes() });
  void lookAtAccount(signal).then((answer) => signal.aborted || showAccount(answer));
  void lookAtPhone(signal).then((answer) => signal.aborted || showPhone(answer));
  void showSaved(signal);
  await Effect.runPromiseExit(look, { signal });
  return null;
});

const lookAtThePhone = Effect.gen(function* () {
  while (true) {
    yield* Effect.sleep("3 seconds");
    showPhone(yield* Effect.promise((signal) => lookAtPhone(signal)));
    const { account } = now.get();
    if (account !== null && !hasKey(account)) showAccount(yield* Effect.promise((signal) => lookAtAccount(signal)));
  }
});

const phoneWatch = createResource<null>(null, async (signal) => {
  await Effect.runPromiseExit(lookAtThePhone, { signal });
  return null;
});

export function useHome(): HomeNow {
  useResource(watch);
  return useStore(now);
}

export function useFreshPhone(): void {
  useResource(phoneWatch);
}

function showLines(lines: Lines, waits = false): void {
  asks += 1;
  keepWish(lines, waits);
  show({ lines, waits, pressed: false, marksWhatChanges: false, wrongLine: "", wish: null, isAsking: false, dialsIn: 0, problem: "" });
}

function showWrong({ line, words }: Wrong): void {
  show({ problem: words, wrongLine: line, marked: now.get().marked + 1 });
}

export function writeLine(some: Partial<Lines>): void {
  showLines({ ...now.get().lines, ...some });
}

export function writeLines(lines: Lines, marksWhatChanges = true): void {
  showLines(lines);
  show({ marked: now.get().marked + 1, marksWhatChanges, watching: "", fromList: false });
}

export function changeSomething(): void {
  showLines(now.get().lines);
}

// spec/console/calls.md, "Story: Call somebody from my own phone / Go is the yes: the page shows whom it calls, waits a few seconds with a button to stop, and calls"
export function goOn(): void {
  const { lines, waits, home } = now.get();
  const wrong = whatIsWrongWith(lines, home?.people ?? []);
  showLines(lines, wrong === null && waits);
  if (wrong !== null) {
    showWrong(wrong);
    return;
  }
  show({ pressed: true });
  void askForTheWish({ who: lines.who.trim(), what: lines.what.trim() });
}

export function goWith(lines: Lines): void {
  writeLines(lines, false);
  goOn();
}

export function pressSaved({ who, what }: Lines): void {
  writeLines({ who, what });
  if (savedPress(partThatChanges(what) !== null) === "IsTheGo") goOn();
}

async function askForTheWish(asked: WishAsk): Promise<void> {
  asks += 1;
  const mine = asks;
  const { lines, home } = now.get();
  show({ isAsking: true, problem: "" });
  const answer = await sendWish(asked);
  if (mine !== asks) return;
  show({ isAsking: false });
  if (answer.ok) {
    const wish = answer.gives;
    const same = wish.state === "ready" ? linesFor(wish.places, lines, home?.people ?? []) : lines;
    keepWish(same, false);
    show({ wish, lines: same, wishFor: same, waits: wish.state !== "no" });
    settle();
  } else if (answer.error === "too_old") {
    show({ tooOld: true });
  } else if (isAccountTrouble(answer.error)) {
    showAccountTrouble(answer.error);
    const isUnfinished = answer.error === "NO_KEY" && namesNobody(lines, home?.people ?? []);
    showLines(lines, !isUnfinished);
    if (isUnfinished) showWrong(WHO_IS_MISSING);
  } else {
    showLines(lines);
    show({ problem: whyNoCheck(answer.error) });
  }
}

function settle(): void {
  const { pressed, wish, wishFor, lines, account, phone, home, isAsking, isStarting, dialsIn } = now.get();
  if (!pressed || wish === null || wish.state === "no" || isAsking || isStarting || dialsIn > 0 || account === null || phone === null) return;
  if (screenOf(now.get()) !== "GoingOutScreen") {
    showLines(lines, true);
    return;
  }
  if (wish.state === "ready" && goDoes(wish, wishFor, lines, isStarting, home?.asksFirst === true) === "CountsDownAndCalls") void countDown(wish);
}

async function countDown({ wishId, secondsToStop }: ReadyWish): Promise<void> {
  asks += 1;
  const mine = asks;
  for (let left = secondsToStop; left > 0; left -= 1) {
    show({ dialsIn: left });
    await Effect.runPromise(Effect.sleep("1 second"));
    if (mine !== asks) return;
  }
  await go(wishId);
}

export async function stopBeforeTheCall(): Promise<string> {
  const { lines, isStarting } = now.get();
  if (isStarting) return hangUp("");
  showLines(lines);
  return "";
}

export function waitWithTheCall(): void {
  asks += 1;
  show({ dialsIn: 0, pressed: false });
}

export function pickFound(wishId: string, pick: readonly number[]): void {
  void askForTheWish({ wishId, pick });
}

export function answerTheQuestion(wishId: string, answer: string): void {
  void askForTheWish({ wishId, answer });
}

function showAccountTrouble(code: string): void {
  const { account } = now.get();
  if (account !== null) show({ account: { ...account, problem: code } });
}

export async function go(wishId: string): Promise<void> {
  const { lines, isStarting } = now.get();
  if (isStarting) return;
  asks += 1;
  show({ isStarting: true, dialsIn: 0, problem: "" });
  changes += 1;
  const answer = await sendGo(wishId);
  const seen = await lookHome();
  changes += 1;
  show({ isStarting: false });
  if (answer.ok) {
    const called = { ...lines, id: answer.gives };
    window.localStorage.setItem(CALLED_WISH, JSON.stringify(called));
    showLines(NO_LINES);
    show({ watching: answer.gives, fromList: false, called });
  } else if (isAccountTrouble(answer.error) || answer.error === "cannot_hang_up") {
    if (answer.error !== "cannot_hang_up") showAccountTrouble(answer.error);
    showLines(lines, true);
    if (answer.error === "cannot_hang_up") showPhone(await lookAtPhone());
  } else {
    if (answer.error !== "person_required") showLines(lines);
    show({ problem: whyNotStarted(answer.error) });
  }
  if (seen.ok) showHome(seen.gives);
}

export function openAnswer(errandId: string): void {
  show({ watching: errandId, fromList: true });
}

export function closeAnswer(): void {
  show({ watching: "", fromList: false });
}

export async function keepSaved(name: string, { who, what }: Lines): Promise<string> {
  const answer = await saveWish({ name, who, what });
  if (!answer.ok) return answer.error === "too_many" ? "50 are saved already. Take one away on the first page." : "That did not work. It is not saved yet.";
  await showSaved();
  return "";
}

export async function takeSavedAway(savedId: string): Promise<string> {
  const answer = await forgetSaved(savedId);
  await showSaved();
  return answer.ok ? "" : "That did not work. It is still there.";
}

export async function lookAtAccountAgain(before: string): Promise<string> {
  const answer = await lookAtAccount();
  showAccount(answer);
  const problem = answer.ok ? problemOf(answer.gives) : "NO_ANSWER";
  return problem === before ? accountTrouble(problem).still : "";
}

export async function tell(asked: HomeAsk, why: (error: string) => string): Promise<string> {
  const answer = await act(asked);
  return answer.ok ? "" : why(answer.error);
}

export async function deleteAnswer({ places }: Errand): Promise<string> {
  for (const { callId } of places) {
    if (callId === "") continue;
    const problem = await tell({ action: "forgetCall", payload: { callId } }, (error) =>
      error === "no_answer" ? "Bluebox did not answer. Look at this page again in a moment." : "That did not work. The call is still here.",
    );
    if (problem !== "") return problem;
  }
  closeAnswer();
  return "";
}

export async function changeMyName(name: string): Promise<string> {
  return tell({ action: "setCallerName", payload: { name } }, (error) => (error === "invalid_name" ? whyNoCheck(error) : whyNotSaved(error)));
}

const NOT_ENDED: ReadonlySet<string> = new Set(["not_ended", "still_on_the_line"]);

export async function hangUp(callId: string, byHand = false): Promise<string> {
  const before = now.get().notEnded;
  const answer = await act(callId === "" ? { action: "stopEverything" } : { action: "killCall", payload: { callId, byHand } });
  if (answer.ok || answer.error === "action_rejected") return "";
  if (answer.error === "person_required") return "Nobody said yes in the small window on your Mac, so this stays open.";
  if (!NOT_ENDED.has(answer.error)) return "That did not work. End the call on your iPhone now.";
  show({ notEnded: callId === "" ? (runningCall(now.get().home)?.id ?? "") : callId });
  return before === callId ? "Bluebox still can't see that the call has ended. Look at your iPhone." : "";
}
