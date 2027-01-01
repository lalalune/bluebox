// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Get Bluebox ready to call"
import fs from "node:fs";
import path from "node:path";
import { aiSentence, type ConsoleSnapshot } from "@bluebox/core";
import { createChatRelayHub, createTestApprovalDesk, type BlueboxStoreHandle, type PersonPrompt } from "@bluebox/phone";
import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createCliTransports } from "../src/context.ts";
import { createHomeCalls } from "../src/home-calls.ts";
import { createCliVoiceClient, createLiveConsoleApiHandler, withBlueboxStore } from "../src/index.ts";
import { FREE_TABLE, NUMBER, consoleRequest, person, spokenOn, until, withDataDir, withFakeMac, type FakeMac } from "./call-rig.ts";
import { KEY, withCloud } from "./cloud-rig.ts";
import { REPO_ROOT, later, pause } from "./harness.ts";

const onMac = describe.skipIf(process.platform !== "darwin");
const OTHER = "+14155550123";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function pageOf(store: BlueboxStoreHandle, ask: PersonPrompt) {
  const said: string[] = [];
  const approvals = createTestApprovalDesk(ask, store);
  const voiceClient = createCliVoiceClient({ dataDir: store.dataDir });
  const say = (line: string) => said.push(line);
  const home = createHomeCalls({
    store,
    approvals,
    ctx: { rootDir: REPO_ROOT, cwd: REPO_ROOT, json: false, io: { writeOut: say, writeErr: say } },
    say,
  });
  const api = createLiveConsoleApiHandler({
    store,
    voiceClient,
    home,
    approvals,
    relayHub: await Effect.runPromise(createChatRelayHub()),
    transports: createCliTransports(store.dataDir, voiceClient),
    getBaseUrl: () => "http://127.0.0.1:4290",
  });
  const ask1 = async (method: string, route: string, body?: unknown) => {
    const response = await api({
      ...consoleRequest(store.dataDir),
      method,
      pathname: `/api/console/${route}`,
      rawBody: body === undefined ? "" : JSON.stringify(body),
    });
    return { status: response?.status, body: JSON.parse(String(response?.body)) as Record<string, unknown> };
  };
  return {
    home,
    said,
    ask: ask1,
    act: (action: string, payload?: Record<string, unknown>) => ask1("POST", "action", { action, payload }),
    look: async () => (await ask1("GET", "snapshot")).body as unknown as ConsoleSnapshot,
  };
}

const onPage = (mac: Pick<FakeMac, "dir">, ask: PersonPrompt, run: (page: Awaited<ReturnType<typeof pageOf>>, store: BlueboxStoreHandle) => Promise<void>) =>
  withBlueboxStore(mac.dir, async (store) => {
    const page = await pageOf(store, ask);
    await run(page, store);
    await page.home.close();
  });

async function prepare(page: Awaited<ReturnType<typeof pageOf>>, objective = "Ask when the shop opens"): Promise<string> {
  const { status, body } = await page.act("prepareCall", { destination: NUMBER, voiceId: "", mode: "MacContinuity", objective });
  expect(status).toBe(200);
  return (body as unknown as ConsoleSnapshot).call.calls.findLast(({ status: step }) => step === "CallPrepared")?.callId ?? "";
}

describe('the page on my own Mac gets a key and a test (spec/console/calls.md, "Story: Get Bluebox ready to call")', () => {
  test('a pasted key is tried, kept and shown only by its last four letters, and the test plays the first words of a call (spec/console/calls.md, "Story: Get Bluebox ready to call")', async () => {
    await withCloud((cloud) =>
      withDataDir(async (dir) => {
        vi.stubEnv("BLUEBOX_CLOUD", cloud.url);
        await onPage({ dir }, person(true).ask, async (page) => {
          const nothing = { lastFour: null, voice: null, left: null, problem: null, freeCall: null };
          expect((await page.ask("GET", "key")).body).toEqual(nothing);
          expect((await page.ask("POST", "test-call", {})).body).toMatchObject({ ok: false, error: "NO_KEY" });
          for (const wrong of ["hello", KEY.replace("test_only", "gone_away")]) {
            expect(await page.ask("POST", "key", { key: wrong })).toMatchObject({ status: 400, body: { error: "SIGN_IN" } });
          }
          vi.stubEnv("BLUEBOX_CLOUD", "http://192.0.2.7");
          expect(await page.ask("POST", "key", { key: KEY })).toMatchObject({ status: 400, body: { message: expect.stringContaining("must start with https://") as string } });
          vi.stubEnv("BLUEBOX_CLOUD", cloud.url);
          expect(fs.existsSync(path.join(dir, "cloud-key.json"))).toBe(false);

          const saved = await page.ask("POST", "key", { key: ` ${KEY}\n` });
          expect(saved).toEqual({ status: 200, body: { lastFour: KEY.slice(-4), voice: "Me", left: 9_000_000, problem: null, freeCall: null } });
          expect((await page.ask("GET", "key")).body).toEqual(saved.body);
          const { body } = await page.ask("POST", "test-call", {});
          expect(body.said).toBe(aiSentence("Dave"));
          expect(Buffer.from(String(body.sound), "base64").subarray(0, 4).toString("latin1")).toBe("RIFF");

          cloud.left = 0;
          cloud.plan = null;
          expect((await page.ask("GET", "key")).body).toMatchObject({ voice: "Me", left: 0, problem: "NO_PLAN" });
          cloud.refuse = (route) => (route === "/v1/left" ? "NOT_FOUND" : undefined);
          expect((await page.ask("GET", "key")).body).toMatchObject({ voice: "Me", left: null, problem: null });
          cloud.voices = [];
          expect((await page.ask("GET", "key")).body).toMatchObject({ voice: null, problem: "NO_VOICE" });
          cloud.refuse = () => "FROZEN";
          expect((await page.ask("GET", "key")).body).toMatchObject({ problem: "FROZEN" });
          const all = JSON.stringify([await page.look(), page.said, saved.body]);
          expect(all).not.toContain(KEY);
          expect((await page.ask("DELETE", "key")).body).toEqual(nothing);
          expect(fs.existsSync(path.join(dir, "voice-lines"))).toBe(false);
        });
      }),
    );
  }, 60_000);

  test('a number is saved under its name without a window, and the iPhone step stays done once it was done (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withDataDir(async (dir) => {
      const asked = person(false);
      await onPage({ dir }, asked.ask, async (page) => {
        expect((await page.look()).metadata).toMatchObject({ names: {}, iphoneIsReady: false });
        expect((await page.act("saveNumber", { destination: OTHER, name: "Mom" })).status).toBe(200);
        expect((await page.look()).metadata.names).toEqual({ [OTHER]: "Mom" });
        expect(fs.statSync(path.join(dir, "names.json")).mode & 0o777).toBe(0o600);
        expect(await page.act("saveNumber", { destination: "911", name: "Help" })).toMatchObject({ status: 400, body: { error: "invalid_phone" } });
        expect((await page.act("iphoneIsReady")).status).toBe(200);
        await page.act("forgetNumber", { destination: OTHER });
        expect((await page.look()).metadata).toMatchObject({ names: {}, iphoneIsReady: true });
        expect(asked.questions).toEqual([]);
      });
    });
  }, 30_000);
});

onMac('the call button places the call like the command does (spec/console/calls.md, "Story: Call somebody from my own phone")', () => {
  test('Go is the only yes, both sides are shown while they are said, and the page learns how it ended (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      await onPage(mac, asked.ask, async (page) => {
        const callId = await prepare(page);
        const dialed = await page.act("approveAndDial", { callId });
        expect(dialed.status).toBe(200);
        expect(asked.questions).toEqual([]);
        expect(await page.act("approveAndDial", { callId })).toMatchObject({ status: 409, body: { error: "audio_lease_busy" } });
        await mac.greet();
        mac.set("caller-says", "Hello who is this");
        await until(() => spokenOn(mac).length === 2, 15_000);
        expect(spokenOn(mac)[0]).toBe(FREE_TABLE);
        await vi.waitFor(async () => {
          const turns = (await page.look()).metadata.transcripts[callId] ?? [];
          expect(turns.map(({ speaker }) => speaker).sort()).toEqual(["TurnAgent", "TurnAgent", "TurnCaller", "TurnCaller"]);
        });
        mac.hangUpFarSide();
        await vi.waitFor(async () => expect((await page.look()).metadata.callEnds?.[callId]).toBe("TheyHungUp"), { timeout: 15_000 });
        expect((await page.look()).metadata.transcripts[callId]).toHaveLength(4);
        expect(mac.steps().at(-1)).toBe("mic Room Mic");
        expect(page.said.join("")).not.toContain("Hello who is this");
      });
    });
  }, 60_000);

  test('hanging up on the page ends the call for real, and with the switch on and no yes, or without money, nobody is called (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withFakeMac(async (mac) => {
      let yes = false;
      await onPage(mac, () => Promise.resolve({ approved: yes, detail: "the window was cancelled" }), async (page) => {
        await page.act("setAsksFirst", { asks: true });
        expect(await page.act("approveAndDial", { callId: await prepare(page, "One") })).toMatchObject({ status: 409, body: { error: "person_required" } });
        yes = true;
        await page.act("setAsksFirst", { asks: false });
        mac.cloud.refuse = (route) => (route === "/v1/chat/completions" ? "NO_MONEY" : undefined);
        expect(await page.act("approveAndDial", { callId: await prepare(page, "Two") })).toMatchObject({ status: 409, body: { error: "NO_MONEY" } });
        mac.cloud.refuse = () => undefined;
        expect(mac.steps()).toEqual([]);

        const callId = await prepare(page, "Three");
        expect((await page.act("approveAndDial", { callId })).status).toBe(200);
        await mac.live();
        expect((await page.act("killCall", { callId, byHand: false })).status).toBe(200);
        expect(mac.onCall()).toBe(false);
        expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
        expect((await page.look()).metadata.callEnds?.[callId]).toBe("YouHungUp");
      });
    });
  }, 60_000);

  test('the note about what came out comes after the line is closed, holds up neither the hang-up nor the next call, and can be deleted with the call (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withFakeMac(async (mac) => {
      await onPage(mac, person(true).ask, async (page) => {
        const lineWhenAsked: unknown[] = [];
        mac.cloud.note = () => {
          lineWhenAsked.push([mac.onCall(), mac.microphone()]);
          return "ENDING: got it\nSENTENCE: They open at nine.\nPROOF: we open at nine";
        };
        const callId = await prepare(page);
        expect((await page.act("approveAndDial", { callId })).status).toBe(200);
        await mac.greet();
        mac.set("caller-says", "We open at nine");
        await until(() => spokenOn(mac).length === 2, 15_000);
        mac.cloud.delays = { ears: 0, brain: 4000, brainWord: 0, voice: 0 };
        mac.hangUpFarSide();
        await vi.waitFor(async () => expect((await page.look()).metadata.callEnds?.[callId]).toBe("TheyHungUp"), { timeout: 15_000 });
        expect((await page.look()).metadata.callNotes?.[callId]).toMatchObject({ task: "Ask when the shop opens", answer: null, isWritingAnswer: true });
        expect(mac.microphone()).toBe("Room Mic");
        const next = page.act("approveAndDial", { callId: await prepare(page, "Another one") });
        await vi.waitFor(async () => expect((await page.look()).metadata.callNotes?.[callId]).toMatchObject({ answer: "They open at nine.", proof: "We open at nine", ending: "GotIt", isWritingAnswer: false }), { timeout: 15_000 });
        expect(lineWhenAsked).toEqual([[false, "Room Mic"]]);
        expect((await next).status).toBe(200);
        await pause(1500);
        mac.hangUpFarSide();
        expect((await page.act("forgetCall", { callId })).status).toBe(200);
        const { call, metadata } = await page.look();
        expect(JSON.stringify([call.calls, metadata.callNotes, metadata.transcripts])).not.toContain(callId);
      });
    });
  }, 60_000);

  test('each reason why nobody was called has its own word and a sentence without a command (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      await onPage(mac, asked.ask, async (page) => {
        const refusedWith = async (error: string, words: string) => {
          const refused = await page.act("approveAndDial", { callId: await prepare(page) });
          expect(refused).toMatchObject({ status: 409, body: { error, message: expect.stringContaining(words) as string } });
          expect(String(refused.body.message)).not.toMatch(/pnpm|bluebox setup|bash/);
        };
        mac.set("blind", "yes");
        await refusedWith("cannot_hang_up", "your Mac does not let Bluebox hang up");
        mac.set("blind", undefined);
        mac.set("old-helper", "yes");
        await refusedWith("cannot_hang_up", "too old to hang up");
        mac.set("old-helper", undefined);
        fs.rmSync(path.join(mac.dir, "caller-name"));
        await refusedWith("no_name", "First tell Bluebox your name");
        expect([asked.questions, mac.steps()]).toEqual([[], []]);
        await page.act("setCallerName", { name: "Dave" });
        mac.set("no-phone", "yes");
        await refusedWith("no_phone", "could not reach your iPhone");
        const { call, metadata } = await page.look();
        expect(metadata.callEnds?.[call.calls.at(-1)?.callId ?? ""]).toBe("NoPhone");
        expect(mac.microphone()).toBe("Room Mic");
      });
    });
  }, 60_000);

  test('stopping Bluebox ends the call it is making, and calls nobody when the yes comes after the stop (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withFakeMac(async (mac) => {
      const answered = later<{ approved: boolean; detail: string }>();
      const questions: string[] = [];
      let waits = false;
      const ask: PersonPrompt = (question) => {
        questions.push(question);
        return waits ? answered.promise : Promise.resolve({ approved: true, detail: "yes" });
      };
      await onPage(mac, ask, async (page) => {
        const before = process.listeners("SIGTERM");
        expect((await page.act("approveAndDial", { callId: await prepare(page, "One") })).status).toBe(200);
        await mac.live();
        for (const listener of process.listeners("SIGTERM")) if (!before.includes(listener)) listener("SIGTERM");
        await page.home.close();
        expect(mac.onCall()).toBe(false);
        expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
      });
      const stepsBefore = mac.steps().length;
      await onPage(mac, ask, async (page) => {
        await page.act("setAsksFirst", { asks: true });
        waits = true;
        const callId = await prepare(page, "Two");
        const dialing = page.act("approveAndDial", { callId });
        await until(() => questions.length === 1, 15_000);
        const closed = page.home.close();
        answered.resolve({ approved: true, detail: "yes" });
        expect((await dialing).status).toBe(409);
        await closed;
        expect(mac.steps().slice(stepsBefore).filter((step) => step.startsWith("dial"))).toEqual([]);
        expect(mac.onCall()).toBe(false);
        expect(mac.microphone()).toBe("Room Mic");
      });
    });
  }, 60_000);

  test('when the line cannot be seen, the person says on the page that the call is over, in one press, and with the switch on in the own window of the Mac (spec/console/calls.md, "Story: Call somebody from my own phone")', async () => {
    await withFakeMac(async (mac) => {
      let yes = true;
      const questions: string[] = [];
      const ask: PersonPrompt = (question) => {
        questions.push(question);
        return Promise.resolve({ approved: yes, detail: "the window was cancelled" });
      };
      await onPage(mac, ask, async (page) => {
        const callId = await prepare(page);
        expect((await page.act("approveAndDial", { callId })).status).toBe(200);
        await mac.live();
        mac.set("blind", "yes");
        expect(await page.act("killCall", { callId, byHand: false })).toMatchObject({ status: 409, body: { error: "not_ended" } });
        await page.act("setAsksFirst", { asks: true });
        yes = false;
        expect(await page.act("killCall", { callId, byHand: true })).toMatchObject({ status: 409, body: { error: "person_required" } });
        expect(questions.at(-1)).toContain("give your microphone back");
        expect(mac.microphone()).toBe("BlackHole 2ch");
        yes = true;
        await page.act("setAsksFirst", { asks: false });
        const before = questions.length;
        expect((await page.act("killCall", { callId, byHand: true })).status).toBe(200);
        expect(questions).toHaveLength(before);
        mac.set("blind", undefined);
        mac.hangUpFarSide();
      });
      expect(mac.microphone()).toBe("Room Mic");
    });
  }, 60_000);
});
