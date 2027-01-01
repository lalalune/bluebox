// spec/core/home.md, "Story: Look back at my calls"
import fs from "node:fs";
import path from "node:path";
import type { Call } from "@bluebox/core";
import type { BlueboxStoreHandle, CallRecord } from "@bluebox/phone";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { nameNumber } from "../src/home-calls.ts";
import type { FoundCall, PastCall, PastCallPage, WholePastCall } from "../src/past-calls.ts";
import { person, withDataDir, withHostedDir } from "./call-rig.ts";
import { onOwnPage, type OwnPage } from "./page-rig.ts";

const START = Date.UTC(2026, 11, 1, 9);
const MINUTE = 60_000;
const LUIGI = "+19375550111";
const DENTIST = "+14155550142";

interface Said {
  readonly by: Call.TurnSpeaker;
  readonly text: string;
}

const them = (text: string): Said => ({ by: "TurnCaller", text });
const bluebox = (text: string): Said => ({ by: "TurnAgent", text });

async function keep(
  store: BlueboxStoreHandle,
  callId: string,
  { minute = 0, seconds = 60, said = [], note = {}, ...change }: Partial<CallRecord> & { readonly minute?: number; readonly seconds?: number; readonly said?: readonly Said[]; readonly note?: Record<string, string | number | null> } = {},
): Promise<void> {
  const startedAt = START + minute * MINUTE;
  await Effect.runPromise(
    store.upsertCallRecord({
      callId,
      idempotencyKey: callId,
      destination: LUIGI,
      voiceId: "",
      mode: "MacContinuity",
      status: "CallCompleted",
      objective: "Do you have a table for two tonight?",
      systemPrompt: "",
      transport: "mac-continuity",
      remoteCallId: "",
      recordRequested: false,
      recordingConsent: "ConsentNone",
      recordingSaved: false,
      recordingPath: "",
      audioRouteLeased: false,
      needsHangup: false,
      turnCount: 0,
      outcome: "",
      metadataJson: JSON.stringify({ startedAt }),
      createdAt: startedAt - 5_000,
      updatedAt: startedAt,
      endedAt: startedAt + seconds * 1000,
      ...change,
    }),
  );
  for (const { by, text } of said) await Effect.runPromise(store.recordCallTurn({ callId, speaker: by, text }));
  if (Object.keys(note).length > 0) await Effect.runPromise(store.noteOnCall(callId, note));
}

const list = async (page: OwnPage, query: Record<string, string> = {}): Promise<PastCallPage> => {
  const { status, body } = await page.ask("GET", `calls?${new URLSearchParams(query).toString()}`);
  expect(status).toBe(200);
  return body as unknown as PastCallPage;
};
const idsOf = (calls: readonly PastCall[]) => calls.map(({ callId }) => callId);
const find = async (page: OwnPage, search: string) => idsOf((await list(page, { search })).calls);
const withPage = (run: (page: OwnPage, dir: string) => Promise<void>) => withDataDir((dir) => onOwnPage(dir, person(true).ask, (page) => run(page, dir)));

describe("Every past call", () => {
  // spec/core/home.md, "Story: Look back at my calls / Every call that is over stays on this Mac until the person deletes it"
  test("comes newest first, fifty at a time, none twice and none left out, also in the same moment and when one is deleted in between", async () => {
    await withPage(async (page) => {
      const all = Array.from({ length: 123 }, (_, at) => `call-${String(at).padStart(3, "0")}`);
      for (const [at, callId] of all.entries()) await keep(page.store, callId, { minute: Math.floor(at / 4) });
      const newestFirst = [...all].reverse();
      const first = await list(page);
      expect(idsOf(first.calls)).toEqual(newestFirst.slice(0, 50));
      expect((await page.act("forgetCall", { callId: newestFirst[49] ?? "" })).status).toBe(200);
      expect((await page.act("forgetCall", { callId: newestFirst[60] ?? "" })).status).toBe(200);
      const second = await list(page, { before: first.next ?? "" });
      const third = await list(page, { before: second.next ?? "" });
      const later = newestFirst.slice(50).filter((_, at) => at !== 10);
      expect([...idsOf(second.calls), ...idsOf(third.calls)]).toEqual(later);
      expect([second.calls.length, third.calls.length, third.next]).toEqual([50, 22, null]);
      expect((await page.ask("GET", "calls?before=yesterday")).body).toMatchObject({ ok: false, error: "invalid_payload" });
    });
  }, 60_000);

  test("shows who, when, how long, the answer and its proof, and leaves out what was no real call or is not over", async () => {
    await withPage(async (page, dir) => {
      nameNumber(dir, LUIGI, "Luigi's");
      await keep(page.store, "call-good", { minute: 9, seconds: 222, note: { ending: "GotIt", answer: "A table at 7:30.", proof: "We have one at 7:30." }, said: [them("We have one at 7:30.")] });
      await keep(page.store, "call-of-a-wish", { minute: 10, note: { errandId: "errand-7", ending: "TheySaidNo", answer: "They are full." } });
      await keep(page.store, "call-quiet", { minute: 8, destination: DENTIST, outcome: "nobody picked up", status: "CallCompleted" });
      await keep(page.store, "call-writing", { minute: 7, said: [them("Yes")], note: { noteUntil: Date.now() + 60_000 } });
      await keep(page.store, "call-practice", { minute: 6, mode: "Rehearsal" });
      await keep(page.store, "call-prepared", { minute: 5, status: "CallPrepared", endedAt: undefined, metadataJson: "{}" });
      await keep(page.store, "call-never-dialed", { minute: 4, status: "CallKilled", metadataJson: "{}" });
      await keep(page.store, "call-running", { minute: 3, status: "CallLive", endedAt: undefined, metadataJson: JSON.stringify({ startedAt: START, ownerPid: process.pid }) });
      await keep(page.store, "call-maybe", { minute: 2, status: "CallLive", endedAt: undefined, metadataJson: JSON.stringify({ startedAt: START, unconfirmed: true }) });
      const { calls, next } = await list(page);
      expect(next).toBeNull();
      expect(calls).toEqual([
        { callId: "call-of-a-wish", errandId: "errand-7", name: "Luigi's", number: LUIGI, startedAt: START + 10 * MINUTE, seconds: 60, ending: "TheySaidNo", answer: "They are full.", proof: null },
        { callId: "call-good", errandId: null, name: "Luigi's", number: LUIGI, startedAt: START + 9 * MINUTE, seconds: 222, ending: "GotIt", answer: "A table at 7:30.", proof: "We have one at 7:30." },
        { callId: "call-quiet", errandId: null, name: "+1 (415) 555-0142", number: DENTIST, startedAt: START + 8 * MINUTE, seconds: 60, ending: expect.any(String) as string, answer: expect.any(String) as string, proof: null },
        { callId: "call-writing", errandId: null, name: "Luigi's", number: LUIGI, startedAt: START + 7 * MINUTE, seconds: 60, ending: null, answer: null, proof: null },
      ]);
      for (const hidden of ["call-practice", "call-prepared", "call-running", "call-maybe", "call-nowhere", "%2e%2e%2fconsole-key"]) {
        expect((await page.ask("GET", `calls/${hidden}`)).status, hidden).toBe(404);
      }
    });
  }, 30_000);

  test("opens with its task and every word of both sides in order", async () => {
    await withPage(async (page) => {
      const said = [{ by: "TurnSystem", text: "Bluebox could not answer: x" } as const, them("Hello?"), bluebox("Hi, I'm an AI, calling for Dave."), them("Sí, <b>claro</b>.")];
      await keep(page.store, "call-1", { said });
      const { status, body } = await page.ask("GET", "calls/call-1");
      expect(status).toBe(200);
      const whole = body as unknown as WholePastCall;
      expect(whole.task).toBe("Do you have a table for two tonight?");
      expect(whole.turns.map(({ who, text }) => [who, text])).toEqual([["them", "Hello?"], ["bluebox", "Hi, I'm an AI, calling for Dave."], ["them", "Sí, <b>claro</b>."]]);
      expect(whole.turns.every(({ at }) => at > START)).toBe(true);
    });
  }, 30_000);

  test("is found by a name, a number however it is written, the task and any word that was said, and the search stays on this Mac", async () => {
    await withHostedDir((dir, cloud) =>
      onOwnPage(dir, person(true).ask, async (page) => {
        nameNumber(dir, DENTIST, "Dr. Müller");
        await keep(page.store, "call-luigi", { minute: 1, said: [them("The café is closed, but we've got a TABLE at 7:30.")], note: { ending: "GotIt", answer: "A table at half past seven.", proof: "a TABLE at 7:30." } });
        await keep(page.store, "call-dentist", { minute: 2, destination: DENTIST, objective: "Can I move my appointment? 100% sure_", said: [them("नमस्ते, Straße 5"), bluebox("Thank you 🎂")] });
        const both = ["call-dentist", "call-luigi"];
        for (const [search, found] of [
          ["", both],
          ["  ", both],
          ["CAFE", ["call-luigi"]],
          ["café table", ["call-luigi"]],
          ["weve got", ["call-luigi"]],
          ["half seven", ["call-luigi"]],
          ["muller", ["call-dentist"]],
          ["(415) 555-0142", ["call-dentist"]],
          ["4155550142", ["call-dentist"]],
          ["555", both],
          ["appointment", ["call-dentist"]],
          ["नमस्ते", ["call-dentist"]],
          ["🎂", ["call-dentist"]],
          ["100%", ["call-dentist"]],
          ["sure_", ["call-dentist"]],
          ["table appointment", []],
          [".*", []],
          ["%", ["call-dentist"]],
          ["'; DROP TABLE calls; --", []],
          ["a".repeat(5_000), []],
        ] as const) {
          expect(await find(page, search), search).toEqual(found);
        }
        const where = async (search: string) => ((await list(page, { search })).calls as readonly FoundCall[]).map(({ found }) => found && [found.who, found.text]);
        expect(await where("seven table")).toEqual([["them", "The café is closed, but we've got a TABLE at 7:30."]]);
        expect(await where("thank you 5")).toEqual([["bluebox", "Thank you 🎂"]]);
        expect([await where("🎂"), await where("muller"), await where("4155550142")]).toEqual([[["bluebox", "Thank you 🎂"]], [null], [null]]);
        expect((await list(page)).calls[0]).not.toHaveProperty("found");
        expect(cloud.asks).toEqual([]);
        expect((await page.visit("calls", {})).status).toBe(401);
        expect((await page.visit("calls/call-luigi", {}, { "sec-fetch-site": "cross-site" })).status).toBe(403);
      }),
    );
  }, 30_000);
});

describe("Deleting all calls", () => {
  const SECRET = "a very private sentence about my knee";

  // spec/core/home.md, "Story: Look back at my calls / Deleting takes every word of a call, and all calls go only when none is running"
  test("takes every word, also of practice and prepared calls, and leaves names and saved wishes", async () => {
    await withPage(async (page, dir) => {
      nameNumber(dir, LUIGI, "Luigi's");
      await page.ask("POST", "saved", { name: "Table", who: "Luigi's", what: "a table" });
      await keep(page.store, "call-1", { said: [them(SECRET)], note: { ending: "GotIt", answer: SECRET, proof: SECRET } });
      await page.act("prepareCall", { destination: LUIGI, voiceId: "", mode: "MacContinuity", objective: SECRET });
      await page.act("prepareCall", { destination: "", voiceId: "", mode: "Rehearsal", objective: SECRET });
      expect((await page.look()).call.calls).toHaveLength(2);
      expect(await page.ask("POST", "forget-all")).toEqual({ status: 200, body: { deleted: 3 } });
      const seen = await page.look();
      expect([(await list(page)).calls, seen.call.calls, seen.metadata.callNotes, seen.metadata.errands]).toEqual([[], [], {}, []]);
      expect(JSON.stringify(seen)).not.toContain("knee");
      expect(seen.metadata.names).toEqual({ [LUIGI]: "Luigi's" });
      expect((await page.ask("GET", "saved")).body.saved).toHaveLength(1);
      for (const file of fs.readdirSync(dir).filter((name) => fs.statSync(path.join(dir, name)).isFile())) {
        expect(fs.readFileSync(path.join(dir, file)).includes("about my knee"), file).toBe(false);
      }
      expect(await page.ask("POST", "forget-all")).toEqual({ status: 200, body: { deleted: 0 } });
    });
  }, 30_000);

  test("does nothing at all while a call runs or may still be on the line", async () => {
    await withPage(async (page) => {
      await keep(page.store, "call-old", { said: [them("Hello")] });
      for (const metadata of [{ startedAt: START, ownerPid: process.pid }, { startedAt: START, unconfirmed: true }]) {
        await keep(page.store, "call-now", { status: "CallLive", endedAt: undefined, metadataJson: JSON.stringify(metadata) });
        expect(await page.ask("POST", "forget-all")).toMatchObject({ status: 409, body: { error: "still_on_the_line", message: expect.stringContaining("Nothing was deleted") as string } });
        expect(idsOf((await list(page)).calls)).toEqual(["call-old"]);
      }
    });
  }, 30_000);
});
