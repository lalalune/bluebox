// spec/core/home.md, "Story: Look back at my calls"
import { Call, HomeRules, formatPhoneDisplay, isCallId, tryParseJsonRecord, type ErrandView } from "@bluebox/core";
import type { BlueboxStoreHandle, CallRecord } from "@bluebox/phone";
import { Effect } from "effect";
import { describeCallNotes } from "./call-note.ts";
import { whatCameOut } from "./errand.ts";
import { readNames, type HomeAnswer } from "./home-calls.ts";

export interface PastCall {
  readonly callId: string;
  readonly errandId: string | null;
  readonly name: string;
  readonly number: string;
  readonly startedAt: number;
  readonly seconds: number;
  readonly ending: Call.CallEnding | null;
  readonly answer: string | null;
  readonly proof: string | null;
}

export interface SpokenTurn {
  readonly who: "bluebox" | "them";
  readonly text: string;
  readonly at: number;
}

export interface FoundCall extends PastCall {
  readonly found: SpokenTurn | null;
}

export interface PastCallPage {
  readonly calls: readonly (PastCall | FoundCall)[];
  readonly next: string | null;
}

export interface WholePastCall extends PastCall {
  readonly task: string;
  readonly turns: readonly SpokenTurn[];
}

interface Kept {
  readonly record: CallRecord;
  readonly startedAt: number;
}

const MOST_SEARCHED_LETTERS = 200;
const LEAST_DIGITS = 3;
const CURSOR = /^(\d{1,16})\.(.+)$/;
const ONE_CALL = /^calls\/([^/]{1,128})$/;
const NOT_THERE = { ok: false, error: "not_found", message: "This call is not there any more." } as const;
const WRONG_PAGE = { ok: false, error: "invalid_payload", message: "This page of calls does not exist. Start again at the newest one." } as const;
const STILL_CALLING = { ok: false, error: "still_on_the_line", message: "Nothing was deleted. A call is still running or may still be on the line. End it first." } as const;
const NOT_ALL = { ok: false, error: "not_deleted", message: "Some calls could not be deleted. Try it once more." } as const;

function plain(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\p{M}'’ʼ`]/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function wordsIn(search: string): readonly string[] {
  return plain(search).split(" ").filter((word) => word !== "");
}

function turnWithMost(search: string, turns: readonly SpokenTurn[]): SpokenTurn | null {
  const words = wordsIn(search);
  const countIn = ({ text }: SpokenTurn) => (words.length === 0 ? Number(text.includes(search)) : words.filter((word) => plain(text).includes(word)).length);
  const counts = turns.map(countIn);
  const most = Math.max(0, ...counts);
  return most === 0 ? null : (turns[counts.indexOf(most)] ?? null);
}

function finder(search: string): (texts: readonly string[], number: string) => boolean {
  const words = wordsIn(search);
  const digits = /\p{L}/u.test(search) ? "" : search.replace(/\D/g, "");
  return (texts, number) => {
    if (digits.length >= LEAST_DIGITS && number.replace(/\D/g, "").includes(digits)) return true;
    if (words.length === 0) return texts.some((text) => text.includes(search));
    const all = plain(texts.join("\n"));
    return words.every((word) => all.includes(word));
  };
}

function newestFirst(one: Kept, other: Kept): number {
  return other.startedAt - one.startedAt || (one.record.callId < other.record.callId ? 1 : -1);
}

export function createPastCalls(options: {
  readonly store: BlueboxStoreHandle;
  readonly errands: () => readonly ErrandView[];
  readonly end: (callId: string) => Promise<unknown>;
  readonly forgotten: (callId: string) => void;
  readonly allForgotten: () => void;
}) {
  const { store, errands } = options;

  const readPast = async (records: readonly CallRecord[]): Promise<readonly Kept[]> => {
    const stranded = new Set((await Effect.runPromise(store.listStrandedCalls())).map(({ callId }) => callId));
    const notes = describeCallNotes(records);
    return records.flatMap((record) => {
      const note = notes[record.callId];
      const wasDialed = record.turnCount > 0 || typeof tryParseJsonRecord(record.metadataJson)?.startedAt === "number";
      const hasEnded = Call.isTerminalCall(record.status) && record.endedAt !== undefined;
      return HomeRules.isPast(record.mode === "Rehearsal", wasDialed, hasEnded, stranded.has(record.callId)) ? { record, startedAt: note?.startedAt ?? record.createdAt } : [];
    });
  };

  const spokenIn = async (callId: string): Promise<readonly SpokenTurn[]> =>
    (await Effect.runPromise(store.listCallTurns(callId)))
      .filter(({ speaker }) => speaker !== "TurnSystem")
      .map(({ speaker, text, createdAt }) => ({ who: speaker === "TurnAgent" ? "bluebox" : "them", text, at: createdAt }));

  const describe = () => {
    const names = readNames(store.dataDir);
    const places = new Map(errands().flatMap(({ errandId, places: all }) => all.flatMap((place) => (place.callId === null ? [] : [[place.callId, { errandId, name: place.name }] as const]))));
    return ({ record, startedAt }: Kept): PastCall => {
      const { callId, destination } = record;
      const { errandId } = tryParseJsonRecord(record.metadataJson) ?? {};
      const place = places.get(callId);
      const isBeingWritten = describeCallNotes([record])[callId]?.isWritingAnswer === true;
      const { ending, answer, proof } = isBeingWritten ? { ending: null, answer: null, proof: null } : whatCameOut(record);
      return {
        callId,
        errandId: place?.errandId ?? (typeof errandId === "string" ? errandId : null),
        name: names[destination] ?? place?.name ?? formatPhoneDisplay(destination),
        number: destination,
        startedAt,
        seconds: Math.max(0, Math.round(((record.endedAt ?? startedAt) - startedAt) / 1000)),
        ending,
        answer,
        proof,
      };
    };
  };

  const list = async (given: string, before: string): Promise<HomeAnswer<PastCallPage>> => {
    const search = given.trim().slice(0, MOST_SEARCHED_LETTERS);
    const [, at = "", id = ""] = CURSOR.exec(before) ?? [];
    if (before !== "" && id === "") return WRONG_PAGE;
    const from = Number(at);
    const isOlder = ({ record, startedAt }: Kept) => before === "" || startedAt < from || (startedAt === from && record.callId < id);
    const kept = (await readPast(await Effect.runPromise(store.listAllCalls()))).filter(isOlder).sort(newestFirst);
    const describeOne = describe();
    const words = search === "" ? new Map<string, string>() : await Effect.runPromise(store.spokenWords());
    const isFound = finder(search);
    const found: PastCall[] = [];
    for (const one of kept) {
      const { record } = one;
      const call = describeOne(one);
      const texts = [call.name, record.destination, formatPhoneDisplay(record.destination), record.objective, call.answer ?? "", call.proof ?? "", words.get(record.callId) ?? ""];
      if (search === "" || isFound(texts, record.destination)) found.push(call);
      if (found.length > HomeRules.callsOnAPage) break;
    }
    const shown = found.slice(0, HomeRules.callsOnAPage);
    const last = shown.at(-1);
    const calls = search === "" ? shown : await Promise.all(shown.map(async (call) => ({ ...call, found: turnWithMost(search, await spokenIn(call.callId)) })));
    return { ok: true, gives: { calls, next: last === undefined || found.length === calls.length ? null : `${String(last.startedAt)}.${last.callId}` } };
  };

  const open = async (callId: string): Promise<HomeAnswer<WholePastCall>> => {
    const record = isCallId(callId) ? await Effect.runPromise(store.getCallRecord(callId)) : undefined;
    const [kept] = record === undefined ? [] : await readPast([record]);
    if (kept === undefined) return NOT_THERE;
    return { ok: true, gives: { ...describe()(kept), task: kept.record.objective, turns: await spokenIn(callId) } };
  };

  const forgetAll = async (): Promise<HomeAnswer<{ readonly deleted: number }>> => {
    const records = await Effect.runPromise(store.listAllCalls());
    const isOpen = ({ status, endedAt }: CallRecord) => endedAt === undefined && status !== "CallPrepared";
    const isReal = ({ mode }: CallRecord) => mode !== "Rehearsal";
    const someMayBeOnTheLine = (await Effect.runPromise(store.listStrandedCalls())).length > 0;
    if (!HomeRules.mayDeleteAll(records.some((record) => isReal(record) && isOpen(record)), someMayBeOnTheLine, errands().some(({ ending }) => ending === null))) return STILL_CALLING;
    const { callIds } = await Effect.runPromise(store.callMachine.get());
    let deleted = 0;
    let isWhole = true;
    for (const callId of new Set([...records.map((record) => record.callId), ...callIds])) {
      if (records.find((record) => record.callId === callId)?.endedAt === undefined) await options.end(callId);
      const isGone = await Effect.runPromise(store.forgetCall(callId).pipe(Effect.catch(() => Effect.succeed(false))));
      if (isGone) {
        deleted += 1;
        options.forgotten(callId);
      } else isWhole = false;
    }
    options.allForgotten();
    return isWhole ? { ok: true, gives: { deleted } } : NOT_ALL;
  };

  return {
    answer: (method: string, route: string, asked: Readonly<Record<string, string>>): Promise<HomeAnswer<unknown>> | undefined => {
      if (method === "POST") return route === "forget-all" ? forgetAll() : undefined;
      if (method !== "GET") return undefined;
      if (route === "calls") return list(asked.search ?? "", asked.before ?? "");
      const [, callId] = ONE_CALL.exec(route) ?? [];
      return callId === undefined ? undefined : open(callId);
    },
  };
}
