// spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out"; spec/console/calls.md, "Story: Call somebody from my own phone"
import fs from "node:fs";
import path from "node:path";
import type { ConsoleSnapshot } from "@bluebox/core";
import type { BlueboxStoreHandle } from "@bluebox/phone";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { NOTHING_IS_CLEAR, announceNote, createLineNote, describeCallNotes, readNote, writeCallNote } from "../src/call-note.ts";
import { NOBODY_PICKED_UP_OUTCOME, THEY_HUNG_UP_OUTCOME, ensureLiveCallRecord } from "../src/context.ts";
import { withBlueboxStore } from "../src/index.ts";
import { describeCallEnds } from "../src/home-calls.ts";
import { NUMBER, consoleFor, withHostedDir } from "./call-rig.ts";
import { KEY, type FakeCloud } from "./cloud-rig.ts";

const TASK = "Table for 4 at Luigi's, Friday at 7.\nThis call is for Rose.";
const SAID = ["Luigi's, hello?", "Seven is full. I have 7:30.", "Okay, see you Friday."];
const HAVE = { proof: "I have 7:30." };
const paper = (ending: string, sentence: string, proof: string) => `ENDING: ${ending}\nSENTENCE: ${sentence}\nPROOF: ${proof}`;
const GOOD = paper("got it", "Friday at 7:30, table for 4.", "I have 7:30");

async function callOf(store: BlueboxStoreHandle, callId: string, theirs: readonly string[], ended = true, outcome = "completed", objective = TASK) {
  const call = { callId, destination: NUMBER, voiceId: "voice", mode: "MacContinuity", objective, transport: "mac-continuity" } as const;
  await ensureLiveCallRecord(store, { ...call, status: "CallLive" });
  for (const text of theirs) {
    await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnCaller", text }));
    await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnAgent", text: "Do you have 8 instead?" }));
  }
  if (ended) await ensureLiveCallRecord(store, { ...call, status: "CallCompleted", outcome, ended: true });
}

const notesOf = async (store: BlueboxStoreHandle) => describeCallNotes(await Effect.runPromise(store.listCalls(50)));
const write = (store: BlueboxStoreHandle, cloud: FakeCloud, callId: string, signal?: AbortSignal) =>
  writeCallNote({ store, callId, access: () => ({ address: cloud.url, key: KEY }), ...(signal ? { signal } : {}) });

describe('one sentence says what came out (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
  test('got it and they said no need words that the other side really said, and no number may be invented (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
    const read = (answer: string) => readNote(answer, TASK, SAID).note;
    expect(read(GOOD)).toEqual({ ending: "GotIt", answer: "Friday at 7:30, table for 4.", ...HAVE });
    expect(read(`**ending:** Got it.\n**sentence:** "Friday at 7:30."\n**proof:** “I have 7:30.”`)).toEqual({ ending: "GotIt", answer: "Friday at 7:30.", ...HAVE });
    expect(read(paper("they said no", "Friday at seven is full.", "Seven is full"))).toEqual({ ending: "TheySaidNo", answer: "Friday at seven is full.", proof: "Seven is full." });
    expect(read(paper("got it", "Friday at 8, table for 4.", "See you at 8"))).toEqual({ ending: "NobodyCouldSay", answer: NOTHING_IS_CLEAR, proof: null });
    expect(read(paper("got it", "Friday at 8, table for 4.", "Do you have 8 instead?"))).toEqual({ ending: "NobodyCouldSay", answer: NOTHING_IS_CLEAR, proof: null });
    expect(read(paper("got it", "Friday at 8, table for 4.", "I have 7:30"))).toEqual({ ending: "GotIt", answer: "They said: “I have 7:30.”", ...HAVE });
    expect(read(paper("got it", "x ".repeat(80), "I have 7:30"))).toEqual({ ending: "GotIt", answer: "They said: “I have 7:30.”", ...HAVE });
    expect(read(paper("nobody picked up", "Only their voicemail answered.", ""))).toEqual({ ending: "NobodyPickedUp", answer: "Only their voicemail answered.", proof: null });
    for (const nonsense of ["", "Sure! They have a table.", "ENDING: completed\nSENTENCE: All good.\nPROOF: hello"]) {
      expect(read(nonsense), nonsense).toMatchObject({ ending: "NobodyCouldSay" });
    }
  });

  test('the note is written after the line is closed and never before, from what was said, and is asked for again once when it does not fit (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', async () => {
    await withHostedDir((dir, cloud) =>
      withBlueboxStore(dir, async (store) => {
        const talks: string[] = [];
        cloud.note = (talk) => {
          talks.push(talk);
          return talks.length === 1 ? "I think it went well." : GOOD;
        };
        await callOf(store, "call-1", SAID, false);
        expect(await write(store, cloud, "call-1")).toBeUndefined();
        expect(talks).toEqual([]);
        expect((await notesOf(store))["call-1"]).toMatchObject({ answer: null, proof: null, ending: null, isWritingAnswer: false });

        await callOf(store, "call-1", []);
        await announceNote(store, "call-1");
        const during = (await notesOf(store))["call-1"];
        expect(during).toMatchObject({ task: TASK, answer: null, isWritingAnswer: true, result: null, isWritingResult: true });
        expect(Date.now() - (during?.startedAt ?? 0)).toBeLessThan(10_000);
        expect(await write(store, cloud, "call-1")).toEqual({ ending: "GotIt", answer: "Friday at 7:30, table for 4.", ...HAVE });
        expect(talks).toHaveLength(2);
        expect(talks[0]).toBe(SAID.flatMap((text) => [`They: ${text}`, "AI: Do you have 8 instead?"]).join("\n"));
        expect(cloud.prompts.at(-1)).toContain("Rose wanted: Table for 4 at Luigi's, Friday at 7.");
        expect((await notesOf(store))["call-1"]).toMatchObject({
          ending: "GotIt",
          answer: "Friday at 7:30, table for 4.",
          ...HAVE,
          isWritingAnswer: false,
          result: "Friday at 7:30, table for 4.",
          isWritingResult: false,
        });
      }),
    );
  }, 30_000);

  test('nobody said a word, so the brain is not asked, and a service that does not answer leaves no note (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', async () => {
    await withHostedDir((dir, cloud) =>
      withBlueboxStore(dir, async (store) => {
        for (const [callId, outcome, note] of [
          ["nobody", NOBODY_PICKED_UP_OUTCOME, { ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null }],
          ["in-vain", "Waited 20 minutes, nobody came", { ending: "NobodyPickedUp", answer: "Waited 20 minutes, nobody came.", proof: null }],
          ["no-word", THEY_HUNG_UP_OUTCOME, { ending: "NobodyCouldSay", answer: "They hung up without a word.", proof: null }],
          ["stopped", "stopped: stop button", undefined],
        ] as const) {
          await callOf(store, callId, [], true, outcome);
          expect(await write(store, cloud, callId), callId).toEqual(note);
        }
        await callOf(store, "machine", ["You have reached the Millers. Please leave a message."], true, "Left a message, nobody picked up");
        expect(await write(store, cloud, "machine")).toEqual({ ending: "NobodyPickedUp", answer: "Left a message, nobody picked up.", proof: null });
        expect(cloud.asks).toEqual([]);
        expect(describeCallEnds(await Effect.runPromise(store.listCalls(9)), [])).toMatchObject({ nobody: "NoAnswer", "in-vain": "NobodyCame", "no-word": "TheyHungUp", machine: "NoAnswer" });

        await callOf(store, "broke", SAID);
        await announceNote(store, "broke");
        cloud.refuse = () => "NO_MONEY";
        expect(await write(store, cloud, "broke")).toBeUndefined();
        expect((await notesOf(store)).broke).toMatchObject({ ending: null, answer: null, isWritingAnswer: false });
        const stop = new AbortController();
        cloud.refuse = () => "SILENT";
        const writing = write(store, cloud, "broke", stop.signal);
        const startedAt = performance.now();
        stop.abort();
        expect(await writing).toBeUndefined();
        expect(performance.now() - startedAt).toBeLessThan(2000);
      }),
    );
  }, 30_000);
});

describe('the page on my own Mac reads and deletes earlier calls (spec/console/calls.md, "Story: Call somebody from my own phone")', () => {
  test('what is on the line is shown while the call runs, and deleting an ended call takes every word of it (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withHostedDir((dir, cloud) =>
      withBlueboxStore(dir, async (store) => {
        const page = await consoleFor(store);
        const look = async () => (await page()).body as unknown as ConsoleSnapshot;
        const { status, body } = await page("prepareCall", { destination: NUMBER, voiceId: "", mode: "MacContinuity", objective: TASK });
        expect(status).toBe(200);
        const callId = (body as unknown as ConsoleSnapshot).call.calls.at(-1)?.callId ?? "";
        for (const type of ["armCall", "markArmed", "startLive"] as const) await Effect.runPromise(store.callMachine.send({ type, callId }));
        await callOf(store, callId, ["My secret word is walrus."], false);
        createLineNote(store, callId)("On hold for 6 minutes");
        await expect.poll(async () => (await look()).metadata.callLines).toEqual({ [callId]: "On hold for 6 minutes" });
        expect(await page("forgetCall", { callId })).toMatchObject({ status: 409, body: { error: "action_rejected" } });
        expect((await look()).metadata.transcripts[callId]).toHaveLength(2);

        await Effect.runPromise(store.markCallUnconfirmed(callId, "STILL ON THE LINE"));
        expect((await page("forgetCall", { callId })).status).toBe(409);
        await Effect.runPromise(store.callMachine.send({ type: "completeCall", callId, hangupConfirmed: true }));
        expect((await page("forgetCall", { callId })).status).toBe(409);
        await callOf(store, callId, []);
        cloud.note = () => paper("got it", "Their word is walrus.", "secret word is walrus");
        await write(store, cloud, callId);
        await callOf(store, "other", ["Stay here."]);
        expect((await look()).metadata).toMatchObject({ callLines: {}, callNotes: { [callId]: { answer: "Their word is walrus.", proof: "My secret word is walrus.", ending: "GotIt" } } });

        const after = await page("forgetCall", { callId });
        expect(after.status).toBe(200);
        expect(JSON.stringify(after.body)).not.toContain("walrus");
        expect(JSON.stringify((after.body as unknown as ConsoleSnapshot).call)).not.toContain(callId);
        expect(Object.keys((after.body as unknown as ConsoleSnapshot).metadata.callNotes ?? {})).toEqual(["other"]);
        for (const file of fs.readdirSync(dir).filter((name) => name.startsWith("bluebox.db"))) {
          expect(fs.readFileSync(path.join(dir, file)).includes("walrus"), file).toBe(false);
        }
        expect(await page("forgetCall", { callId })).toMatchObject({ status: 409 });
        expect(await page("forgetCall", {})).toMatchObject({ status: 400 });
      }),
    );
  }, 30_000);

  test('the name is asked once: the page saves it, a task that carries it fills it in, and a wrong one is refused (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', async () => {
    await withHostedDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        fs.rmSync(path.join(dir, "caller-name"));
        const page = await consoleFor(store);
        expect(((await page()).body as unknown as ConsoleSnapshot).metadata.callerName).toBe("");
        expect(await page("setCallerName", { name: " " })).toMatchObject({ status: 400, body: { error: "invalid_name" } });
        await page("prepareCall", { destination: NUMBER, voiceId: "", mode: "MacContinuity", objective: TASK });
        expect(((await page()).body as unknown as ConsoleSnapshot).metadata.callerName).toBe("Rose");
        await page("setCallerName", { name: "Dave" });
        expect(((await page()).body as unknown as ConsoleSnapshot).metadata.callerName).toBe("Dave");
      }),
    );
  }, 30_000);
});
