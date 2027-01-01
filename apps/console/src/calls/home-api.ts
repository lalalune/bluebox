// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Get Bluebox ready to call"
import { Policy, isRecord, type FreeCallNote, type Plans } from "@bluebox/core";
import { consoleHeaders } from "../consoleKey.ts";
import { withTimeout } from "../timeout.ts";
import type { AnswerWord } from "../../gen/console__calls.ts";

export type CallEnd = "NobodyCame" | "TheyHungUp" | "YouHungUp" | "SaidGoodbye" | "TooLong" | "NoMoney" | "FreeCallOver" | "NoAnswer" | "NoPhone" | "Failed";

export interface Person {
  readonly number: string;
  readonly name: string;
}

export interface Turn {
  readonly id: string;
  readonly who: "bluebox" | "them" | "note";
  readonly text: string;
  readonly at: number;
}

export interface HomeCall {
  readonly id: string;
  readonly number: string;
  readonly task: string;
  readonly step: "prepared" | "running" | "ended";
  readonly turns: readonly Turn[];
  readonly startedAt: number | null;
  readonly line: string;
  readonly end: CallEnd | null;
  readonly unproved: boolean;
}

export interface CalledPlace {
  readonly name: string;
  readonly number: string;
  readonly state: "waiting" | "calling" | "done" | "skipped";
  readonly callId: string;
  readonly ending: AnswerWord | null;
  readonly answer: string;
}

export interface Errand {
  readonly id: string;
  readonly startedAt: number | null;
  readonly task: string;
  readonly places: readonly CalledPlace[];
  readonly ending: AnswerWord | null;
  readonly answer: string;
  readonly proof: string;
  readonly isWriting: boolean;
  readonly startedBy: string;
  readonly free: FreeCallNote | null;
}

export interface WishPlace {
  readonly name: string;
  readonly number: string;
  readonly street: string;
}

export interface FoundPlace extends WishPlace {
  readonly town: string;
}

export type Wish =
  | {
      readonly state: "ready";
      readonly wishId: string;
      readonly places: readonly WishPlace[];
      readonly task: string;
      readonly says: string;
      readonly mayTell: readonly string[];
      readonly calledFor: string;
      readonly asksAll: boolean;
      readonly there: string;
      readonly secondsToStop: number;
    }
  | { readonly state: "choose"; readonly wishId: string; readonly found: readonly FoundPlace[] }
  | { readonly state: "ask"; readonly wishId: string; readonly question: string; readonly kind: "number" | "name" | "text"; readonly lookUp: string }
  | { readonly state: "no"; readonly reason: string; readonly instead: string };

export type WishAsk =
  | { readonly who: string; readonly what: string }
  | { readonly wishId: string; readonly pick: readonly number[] }
  | { readonly wishId: string; readonly answer: string };

export interface SavedWish {
  readonly savedId: string;
  readonly name: string;
  readonly who: string;
  readonly what: string;
}

export interface Home {
  readonly iPhoneIsSet: boolean;
  readonly asksFirst: boolean;
  readonly callsFor: string;
  readonly people: readonly Person[];
  readonly neverAgain: readonly Person[];
  readonly calls: readonly HomeCall[];
  readonly errands: readonly Errand[];
  readonly seenAt: number;
}

export interface Account {
  readonly lastFour: string | null;
  readonly voice: string | null;
  readonly left: number | null;
  readonly problem: string | null;
  readonly freeCall: Plans.FreeCallAnswer | null;
}

export interface PhoneSetUp {
  readonly mayHangUp: boolean;
  readonly hasSoundTool: boolean;
  readonly isWhole: boolean;
  readonly helper: string;
}

export interface SignIn {
  readonly address: string;
  readonly word: string;
}

export interface TestCall {
  readonly said: string;
  readonly sound: string;
}

export type Answer<T> = { readonly ok: true; readonly gives: T } | { readonly ok: false; readonly error: string; readonly message: string };

export type HomeAsk =
  | { readonly action: "saveNumber"; readonly payload: { readonly destination: string; readonly name: string } }
  | { readonly action: "forgetNumber"; readonly payload: { readonly destination: string } }
  | { readonly action: "allowCallsAgain"; readonly payload: { readonly destination: string } }
  | { readonly action: "forgetCall"; readonly payload: { readonly callId: string } }
  | { readonly action: "iphoneIsReady" }
  | { readonly action: "setAsksFirst"; readonly payload: { readonly asks: boolean } }
  | { readonly action: "setCallerName"; readonly payload: { readonly name: string } }
  | { readonly action: "stopEverything" }
  | { readonly action: "killCall"; readonly payload: { readonly callId: string; readonly byHand: boolean } };

const LOOK_TIMEOUT_MS = 8_000;
const PERSON_TIMEOUT_MS = 90_000;
const WORK_TIMEOUT_MS = 30_000;
const WISH_TIMEOUT_MS = 60_000;
const MOST_PLACES = 5;
const CALL_ENDS: ReadonlySet<string> = new Set(["NobodyCame", "TheyHungUp", "YouHungUp", "SaidGoodbye", "TooLong", "NoMoney", "FreeCallOver", "NoAnswer", "NoPhone", "Failed"]);
const ENDED: ReadonlySet<string> = new Set(["CallCompleted", "CallEnded", "CallFailed", "CallKilled"]);
const ANSWER_WORDS: ReadonlySet<unknown> = new Set<AnswerWord>(["GotIt", "TheySaidNo", "NobodyCouldSay", "NobodyPickedUp"]);
const PLACE_STATES: ReadonlySet<unknown> = new Set<CalledPlace["state"]>(["waiting", "calling", "done", "skipped"]);
const SPEAKERS: Readonly<Record<string, Turn["who"]>> = { TurnAgent: "bluebox", TurnCaller: "them" };

const FREE_ANSWERS: readonly Plans.FreeCallAnswer[] = ["ItIsThere", "ItIsUsedUp", "UsedUpForToday", "TooManyAtOnce", "NoFreeCalls"];

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown): Fields {
  return isRecord(value) ? value : {};
}

function wordsOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function rowsOf(value: unknown): readonly Fields[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function endOf(status: string, how: string): CallEnd | null {
  if (!ENDED.has(status)) return null;
  if (CALL_ENDS.has(how)) return how as CallEnd;
  if (status === "CallFailed") return "Failed";
  return status === "CallCompleted" ? "SaidGoodbye" : "YouHungUp";
}

function noteOf(metadata: Fields, callId: string): Fields {
  return fieldsOf(fieldsOf(metadata.callNotes)[callId]);
}

function readCall(row: Fields, metadata: Fields): HomeCall {
  const id = wordsOf(row.callId);
  const status = wordsOf(row.status);
  const how = wordsOf(fieldsOf(metadata.callEnds)[id]);
  const note = noteOf(metadata, id);
  const turns = rowsOf(fieldsOf(metadata.transcripts)[id]).map((turn) => ({
    id: wordsOf(turn.turnId),
    who: SPEAKERS[wordsOf(turn.speaker)] ?? "note",
    text: wordsOf(turn.text),
    at: Date.parse(wordsOf(turn.timestamp)),
  }));
  return {
    id,
    number: wordsOf(row.destination),
    task: wordsOf(fieldsOf(fieldsOf(metadata.preparedCalls)[id]).task) || wordsOf(note.task),
    step: status === "CallPrepared" ? "prepared" : ENDED.has(status) ? "ended" : "running",
    turns,
    startedAt: typeof note.startedAt === "number" ? note.startedAt : (turns[0]?.at ?? null),
    line: wordsOf(fieldsOf(metadata.callLines)[id]).trim(),
    end: endOf(status, how),
    unproved: how === "MaybeOnTheLine",
  };
}

function readAnswer(row: Fields): Pick<Errand, "ending" | "answer" | "proof" | "isWriting"> {
  return {
    ending: ANSWER_WORDS.has(row.ending) ? (row.ending as AnswerWord) : null,
    answer: (wordsOf(row.answer) || wordsOf(row.result)).trim(),
    proof: wordsOf(row.proof).trim(),
    isWriting: row.isWritingAnswer === true || row.isWritingResult === true,
  };
}

function readFree(value: unknown): FreeCallNote | null {
  return isRecord(value) && typeof value.wasUsed === "boolean" && typeof value.triesLeft === "number" ? { wasUsed: value.wasUsed, triesLeft: value.triesLeft } : null;
}

function readErrand(row: Fields): Errand {
  return {
    free: readFree(row.free),
    startedBy: wordsOf(row.startedBy),
    id: wordsOf(row.errandId),
    startedAt: typeof row.startedAt === "number" ? row.startedAt : null,
    task: wordsOf(row.task),
    places: rowsOf(row.places).map((place) => {
      const { ending, answer } = readAnswer(place);
      const state = PLACE_STATES.has(place.state) ? (place.state as CalledPlace["state"]) : "done";
      return { name: wordsOf(place.name), number: wordsOf(place.number), state, callId: wordsOf(place.callId), ending, answer };
    }),
    ...readAnswer(row),
  };
}

function errandOfACall({ id, number, task, step, startedAt }: HomeCall, names: Fields, metadata: Fields): Errand {
  const note = readAnswer(noteOf(metadata, id));
  const place = { name: wordsOf(names[number]), number, state: step === "ended" ? ("done" as const) : ("calling" as const), callId: id, ending: note.ending, answer: note.answer };
  return { id, startedAt, task, places: [place], startedBy: "", free: null, ...note };
}

function readErrands(metadata: Fields, calls: readonly HomeCall[]): readonly Errand[] {
  const ours = rowsOf(metadata.errands).map(readErrand);
  const known = new Set(ours.flatMap(({ places }) => places.map(({ callId }) => callId)));
  const others = calls.filter(({ id, step }) => step !== "prepared" && !known.has(id)).map((call) => errandOfACall(call, fieldsOf(metadata.names), metadata));
  return [...ours, ...others.reverse()].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
}

export function readHome(value: unknown): Home | null {
  if (!isRecord(value) || value.mode !== "live") return null;
  const [policy, call, metadata] = [fieldsOf(value.policy), fieldsOf(value.call), fieldsOf(value.metadata)];
  if (typeof policy.asksFirst !== "boolean" || !Array.isArray(policy.addressBook) || !Array.isArray(call.calls)) return null;
  const names = fieldsOf(metadata.names);
  const people = (numbers: unknown): readonly Person[] => (Array.isArray(numbers) ? numbers.map(wordsOf).map((number) => ({ number, name: wordsOf(names[number]) })) : []);
  const calls = rowsOf(call.calls)
    .filter((row) => row.mode !== "Rehearsal")
    .map((row) => readCall(row, metadata));
  return {
    iPhoneIsSet: metadata.iphoneIsReady === true,
    asksFirst: policy.asksFirst,
    callsFor: wordsOf(metadata.callerName),
    people: people(policy.addressBook),
    neverAgain: people(policy.neverAgain),
    calls,
    errands: readErrands(metadata, calls),
    seenAt: Date.now(),
  };
}

function readAccount(value: unknown): Account | null {
  if (!isRecord(value) || !("lastFour" in value)) return null;
  return {
    lastFour: typeof value.lastFour === "string" ? value.lastFour : null,
    voice: typeof value.voice === "string" ? value.voice : null,
    left: typeof value.left === "number" ? value.left : null,
    problem: typeof value.problem === "string" ? value.problem : null,
    freeCall: FREE_ANSWERS.find((answer) => answer === fieldsOf(value.freeCall).answer) ?? null,
  };
}

function readPhone(value: unknown): PhoneSetUp | null {
  const report = isRecord(value) && isRecord(value.report) ? value.report : value;
  if (!isRecord(report) || typeof report.accessibilityTrusted !== "boolean" || typeof report.blackHoleReady !== "boolean") return null;
  return {
    mayHangUp: report.accessibilityTrusted,
    hasSoundTool: report.blackHoleReady,
    isWhole: rowsOf(report.items).every(({ id, status }) => id !== "sound-bridge" || status === "ready"),
    helper: /([^/]+)\.app$/.exec(wordsOf(report.helperAppPath))?.[1] ?? "BlueboxHelper",
  };
}

function readSignIn(value: unknown): SignIn | null {
  const [address, word] = [wordsOf(fieldsOf(value).address), wordsOf(fieldsOf(value).word)];
  return /^https?:/.test(address) && URL.canParse(address) && word !== "" ? { address, word } : null;
}

function readTest(value: unknown): TestCall | null {
  return isRecord(value) && typeof value.said === "string" && typeof value.sound === "string" ? { said: value.said, sound: value.sound } : null;
}

function readPlace(row: Fields): FoundPlace {
  return { name: wordsOf(row.name), number: wordsOf(row.number), street: wordsOf(row.street), town: wordsOf(row.town) };
}

function readKind(kind: unknown): "number" | "name" | "text" {
  return kind === "number" || kind === "name" ? kind : "text";
}

export function readWish(value: unknown): Wish | null {
  if (!isRecord(value)) return null;
  const { state } = value;
  if (state === "no") return { state, reason: wordsOf(value.reason), instead: wordsOf(value.instead) };
  const wishId = wordsOf(value.wishId);
  if (wishId === "") return null;
  if (state === "ask") return { state, wishId, question: wordsOf(value.question), kind: readKind(value.kind), lookUp: wordsOf(value.lookUp) };
  if (state === "choose") {
    const found = rowsOf(value.found).slice(0, MOST_PLACES).map(readPlace);
    return found.length === 0 ? null : { state, wishId, found };
  }
  if (state !== "ready") return null;
  const mayTell = Array.isArray(value.mayTell) ? value.mayTell.map(wordsOf).filter((words) => words !== "") : [];
  const secondsToStop = typeof value.secondsToStop === "number" && value.secondsToStop >= Policy.secondsToStopByDay ? value.secondsToStop : Policy.secondsToStopByDay;
  return { state, wishId, places: rowsOf(value.places).map(readPlace), task: wordsOf(value.task), says: wordsOf(value.says), mayTell, calledFor: wordsOf(value.calledFor), asksAll: value.asksAll === true, there: wordsOf(value.there), secondsToStop };
}

function readStarted(value: unknown): string | null {
  return isRecord(value) ? wordsOf(value.errandId) || null : null;
}

export function readSaved(value: unknown): readonly SavedWish[] | null {
  const rows = isRecord(value) ? value.saved : value;
  if (!Array.isArray(rows)) return null;
  return rowsOf(rows).map((row) => ({ savedId: wordsOf(row.savedId), name: wordsOf(row.name), who: wordsOf(row.who), what: wordsOf(row.what) }));
}

async function ask<T>(
  path: string,
  read: (value: unknown) => T | null,
  { method = "GET", body, timeoutMs = LOOK_TIMEOUT_MS, signal }: { readonly method?: string; readonly body?: unknown; readonly timeoutMs?: number; readonly signal?: AbortSignal | undefined },
): Promise<Answer<T>> {
  try {
    const response = await fetch(path, {
      method,
      headers: { accept: "application/json", ...consoleHeaders(), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: withTimeout(signal, timeoutMs) ?? null,
    });
    if (response.status === 404 || response.headers.get("content-type")?.startsWith("text/html") === true) return { ok: false, error: "too_old", message: "" };
    const given = (await response.json()) as unknown;
    if (response.status === 401) return { ok: false, error: "locked", message: "" };
    if (!response.ok) return { ok: false, error: wordsOf(fieldsOf(given).error) || "failed", message: wordsOf(fieldsOf(given).message) };
    const gives = read(given);
    return gives === null ? { ok: false, error: "no_answer", message: "" } : { ok: true, gives };
  } catch {
    return { ok: false, error: "no_answer", message: "" };
  }
}

const NEEDS_A_PERSON: ReadonlySet<HomeAsk["action"]> = new Set(["setAsksFirst", "stopEverything", "killCall"]);

export function lookHome(signal?: AbortSignal): Promise<Answer<Home>> {
  return ask("/api/console/snapshot", readHome, { signal });
}

export function askHome(asked: HomeAsk): Promise<Answer<Home>> {
  return ask("/api/console/action", readHome, { method: "POST", body: asked, timeoutMs: NEEDS_A_PERSON.has(asked.action) ? PERSON_TIMEOUT_MS : WORK_TIMEOUT_MS });
}

export function lookAtAccount(signal?: AbortSignal): Promise<Answer<Account>> {
  return ask("/api/console/key", readAccount, { signal, timeoutMs: WORK_TIMEOUT_MS });
}

export function startSignIn(): Promise<Answer<SignIn>> {
  return ask("/api/console/key/start", readSignIn, { method: "POST", body: {} });
}

export function saveKey(key: string): Promise<Answer<Account>> {
  return ask("/api/console/key", readAccount, { method: "POST", body: { key }, timeoutMs: WORK_TIMEOUT_MS });
}

export function forgetKey(): Promise<Answer<Account>> {
  return ask("/api/console/key", readAccount, { method: "DELETE" });
}

export function lookAtPhone(signal?: AbortSignal): Promise<Answer<PhoneSetUp>> {
  return ask("/api/console/setup", readPhone, { signal, timeoutMs: WORK_TIMEOUT_MS });
}

export function openMacSetting(pane: "accessibility" | "reveal-helper"): Promise<Answer<PhoneSetUp>> {
  return ask("/api/console/setup/open", readPhone, { method: "POST", body: { pane }, timeoutMs: WORK_TIMEOUT_MS });
}

export function makeTest(): Promise<Answer<TestCall>> {
  return ask("/api/console/test-call", readTest, { method: "POST", body: {}, timeoutMs: WORK_TIMEOUT_MS });
}

export function sendWish(asked: WishAsk): Promise<Answer<Wish>> {
  return ask("/api/console/wish", readWish, { method: "POST", body: asked, timeoutMs: WISH_TIMEOUT_MS });
}

export function sendGo(wishId: string): Promise<Answer<string>> {
  return ask("/api/console/go", readStarted, { method: "POST", body: { wishId }, timeoutMs: PERSON_TIMEOUT_MS });
}

export function lookAtSaved(signal?: AbortSignal): Promise<Answer<readonly SavedWish[]>> {
  return ask("/api/console/saved", readSaved, { signal });
}

export function saveWish(asked: Omit<SavedWish, "savedId">): Promise<Answer<unknown>> {
  return ask("/api/console/saved", (value) => value, { method: "POST", body: asked });
}

export function forgetSaved(savedId: string): Promise<Answer<unknown>> {
  return ask("/api/console/saved", (value) => value, { method: "DELETE", body: { savedId } });
}
