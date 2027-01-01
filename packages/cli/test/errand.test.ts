// spec/call/errand.md, "Story: Say who, what and go, and read one answer"; spec/policy/index.md, "Story: Press Go, and Bluebox calls / One Go covers one wish: the places that were shown, each called once, and nothing else"
import fs from "node:fs";
import path from "node:path";
import type { ErrandView } from "@bluebox/core";
import { describe, expect, test, vi } from "vitest";
import { onOwnPage as openOwnPage, type OwnPage } from "./page-rig.ts";
import type { PersonPrompt } from "@bluebox/phone";
import { person, spokenOn, until, withFakeMac, type FakeMac } from "./call-rig.ts";
import { READY_VOICES } from "./cloud-rig.ts";
import { later, pause } from "./harness.ts";
import type { PastCallPage } from "../src/past-calls.ts";
import { withDates } from "../src/errand.ts";
import { READ_IT, inOrder } from "./wish-rig.ts";

const onMac = describe.skipIf(process.platform !== "darwin");
const HOTELS = ["Hotel Vera", "Oak Inn", "Harbor House"] as const;
const NUMBERS = ["+14155550131", "+14155550142", "+14155550157"] as const;
const ROOM = "Do you have a room tonight under $150?";
const FIRST = `Hi, I'm an AI, calling for Dave. ${ROOM}`;
const WHO = HOTELS.map((name, at) => `${name} ${NUMBERS[at]?.slice(2) ?? ""}`);

const dialed = (mac: FakeMac) => mac.steps().filter((step) => step.startsWith("dial")).map((step) => step.replace("dial tel:", ""));

function thinks(mac: FakeMac, notes: Readonly<Record<string, string>> = {}): void {
  mac.cloud.reply = (heard) => {
    if (heard !== READ_IT) return "Thank you. Goodbye. [END_CALL]";
    const prompt = mac.cloud.prompts.at(-1) ?? "";
    const named = HOTELS.filter((name) => prompt.includes(name));
    return inOrder({ CALL: named.map((name, at) => `${name} [number ${String(at + 1)}]`).join(" | "), TASK: ROOM, FIRST: ROOM });
  };
  mac.cloud.note = (talk) => Object.entries(notes).find(([said]) => talk.includes(said))?.[1] ?? "ENDING: nobody could say\nSENTENCE: They did not know.\nPROOF:";
}

const NOTES = {
  "We are full": "ENDING: they said no\nSENTENCE: They are full.\nPROOF: We are full",
  "One left for 129": "ENDING: got it\nSENTENCE: One room left for $129.\nPROOF: One left for 129",
  "We have one for 119": "ENDING: got it\nSENTENCE: One room for $119.\nPROOF: We have one for 119",
};

async function wish(page: OwnPage, places: number, what = "a room tonight, under $150"): Promise<string> {
  const { status, body } = await page.ask("POST", "wish", { who: WHO.slice(0, places).join("\n"), what });
  expect({ status, state: body.state }).toEqual({ status: 200, state: "ready" });
  return String(body.wishId);
}

const onOwnPage = (mac: FakeMac, ask: PersonPrompt, run: (page: OwnPage) => Promise<void>) =>
  openOwnPage(mac.dir, ask, async (page) => {
    try {
      await run(page);
    } finally {
      mac.hangUpFarSide();
    }
  });

const newest = async (page: OwnPage): Promise<ErrandView | undefined> => (await page.look()).metadata.errands?.[0];

async function theySay(mac: FakeMac, call: number, words: string): Promise<void> {
  await until(() => dialed(mac).length === call && mac.onCall(), 25_000);
  expect(dialed(mac)).toHaveLength(call);
  const before = spokenOn(mac).length;
  mac.set("caller-says", "Hello");
  await until(() => spokenOn(mac).length > before, 20_000);
  expect(spokenOn(mac).at(-1)).toBe(FIRST);
  await pause(900);
  mac.set("caller-says", words);
  await until(() => !mac.onCall(), 25_000);
}

const over = (page: OwnPage) => vi.waitFor(async () => expect((await newest(page))?.ending).not.toBeNull(), { timeout: 30_000, interval: 100 });

// spec/call/errand.md, "Story: Say who, what and go, and read one answer / A day in the answer has its date, so it can be read a week later"
test.each([
  ["Friday at 7:30, table for 4.", "Friday, January 1, at 7:30, table for 4."],
  ["No table on Friday. They have Saturday at 7.", "No table on Friday, January 1. They have Saturday, January 2, at 7."],
  ["It ends on Friday.", "It ends on Friday, January 1."],
  ["Moved to Tuesday.", "Moved to Tuesday, January 5."],
  ["They are back Thursday at 3.", "They are back Thursday at 3."],
  ["Open Monday to Friday.", "Open Monday to Friday."],
  ["Friday, January 9, at 10.", "Friday, January 9, at 10."],
  ["Closed on Sundays, open next Monday.", "Closed on Sundays, open next Monday."],
])("a day in an answer has its date when it is clear which one is meant (%s)", (said, read) => {
  expect(withDates(said, new Date(2026, 11, 31, 15).getTime())).toBe(read);
});

onMac("one Go for a whole wish on this Mac", () => {
  test("one Go calls the places one after the other without any question, says exactly the shown words, and stops at the first good answer", async () => {
    await withFakeMac(async (mac) => {
      const asked = person(false);
      thinks(mac, NOTES);
      await onOwnPage(mac, asked.ask, async (page) => {
        const wishId = await wish(page, 3);
        expect([asked.questions, dialed(mac)]).toEqual([[], []]);
        const gone = page.ask("POST", "go", { wishId });
        expect(await page.ask("POST", "go", { wishId })).toMatchObject({ status: 409, body: { error: "audio_lease_busy" } });
        const { status, body } = await gone;
        expect(status).toBe(200);
        expect(body).toMatchObject({ state: "calling", task: ROOM, says: FIRST, calledFor: "Dave", places: HOTELS.map((name, at) => ({ name, number: NUMBERS[at] })) });
        expect(await newest(page)).toMatchObject({ errandId: body.errandId, ending: null, places: [{ state: "calling" }, { state: "waiting" }, { state: "waiting" }] });

        await theySay(mac, 1, "We are full");
        await theySay(mac, 2, "One left for 129");
        await over(page);
        const errand = await newest(page);
        expect(errand).toMatchObject({
          errandId: body.errandId,
          task: ROOM,
          ending: "GotIt",
          answer: "Oak Inn: One room left for $129.",
          isWritingAnswer: false,
          places: [
            { name: "Hotel Vera", number: NUMBERS[0], state: "done", ending: "TheySaidNo", answer: "They are full." },
            { name: "Oak Inn", number: NUMBERS[1], state: "done", ending: "GotIt" },
            { name: "Harbor House", number: NUMBERS[2], state: "skipped", callId: null, ending: null, answer: null },
          ],
        });
        expect(errand?.proof).toContain("One left for 129");
        expect(dialed(mac)).toEqual(NUMBERS.slice(0, 2));
        expect(asked.questions).toEqual([]);
        expect(mac.microphone()).toBe("Room Mic");
        const { metadata, policy } = await page.look();
        expect(metadata.names).toEqual(Object.fromEntries(NUMBERS.slice(0, 2).map((number, at) => [number, HOTELS[at]])));
        expect(policy.addressBook).toEqual(NUMBERS.slice(0, 2));
        expect(await page.ask("POST", "go", { wishId })).toMatchObject({ status: 409, body: { error: "wish_changed" } });

        const { calls } = (await page.ask("GET", "calls")).body as unknown as PastCallPage;
        expect(calls.map(({ errandId, name, ending, answer }) => [errandId, name, ending, answer])).toEqual([
          [body.errandId, "Oak Inn", "GotIt", errand?.places[1]?.answer],
          [body.errandId, "Hotel Vera", "TheySaidNo", "They are full."],
        ]);
        const callId = errand?.places[0]?.callId ?? "";
        expect((await page.act("forgetCall", { callId })).status).toBe(200);
        expect((await page.look()).metadata.errands).toEqual([]);
        expect(fs.readFileSync(path.join(mac.dir, "errands.json"), "utf8")).toBe("[]\n");
      });
    });
  }, 120_000);

  // spec/cloud/free.md, "Story: Try one real call before I pay / A free call speaks with a ready voice, to one place, and shows its price only after the answer"
  test("the free call is for the first place that somebody reached, and the others are named as not called", async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      thinks(mac, NOTES);
      Object.assign(mac.cloud, { plan: null, left: 0, freeCall: { answer: "ItIsThere", tries_left: 3 }, voices: READY_VOICES });
      await onOwnPage(mac, asked.ask, async (page) => {
        const wishId = await wish(page, 3);
        expect((await page.ask("POST", "go", { wishId })).status).toBe(200);
        await theySay(mac, 1, "We are full");
        await over(page);
        expect(await newest(page)).toMatchObject({
          answer: "1 said no, 2 were not called. Your free call was for one place.",
          free: { wasUsed: true, triesLeft: 0 },
          places: [{ state: "done", ending: "TheySaidNo" }, { state: "skipped" }, { state: "skipped" }],
        });
        expect([mac.cloud.reports, dialed(mac)]).toEqual([[true], [NUMBERS[0]]]);
        const again = await page.ask("POST", "go", { wishId: await wish(page, 1) });
        expect(again).toMatchObject({ body: { error: "NO_PLAN" } });
        expect(dialed(mac)).toHaveLength(1);
      });
    });
  }, 120_000);

  test("for the cheapest all places are asked, and the price they said decides", async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      thinks(mac, NOTES);
      await onOwnPage(mac, asked.ask, async (page) => {
        expect((await page.ask("POST", "go", { wishId: await wish(page, 2, "the cheapest room tonight, under $150") })).status).toBe(200);
        await theySay(mac, 1, "One left for 129");
        await theySay(mac, 2, "We have one for 119");
        await over(page);
        expect(await newest(page)).toMatchObject({ ending: "GotIt", answer: "The cheapest is Oak Inn: One room for $119." });
      });
      await onOwnPage(mac, asked.ask, async (page) => {
        expect(await newest(page)).toMatchObject({ ending: "GotIt", answer: "The cheapest is Oak Inn: One room for $119." });
      });
    });
  }, 120_000);

  test("hanging up stops the rest, between two calls as well, so does stop, and the next Go goes out at once", async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      thinks(mac, NOTES);
      await onOwnPage(mac, asked.ask, async (page) => {
        expect((await page.ask("POST", "go", { wishId: await wish(page, 3) })).status).toBe(200);
        await until(() => mac.onCall(), 10_000);
        const callId = (await newest(page))?.places[0]?.callId ?? "";
        expect((await page.act("killCall", { callId, byHand: false })).status).toBe(200);
        expect(mac.onCall()).toBe(false);
        await over(page);
        expect(await newest(page)).toMatchObject({ ending: "NobodyCouldSay", places: [{ state: "done", answer: "You hung up." }, { state: "skipped" }, { state: "skipped" }] });
        expect(dialed(mac)).toHaveLength(1);

        expect((await page.ask("POST", "go", { wishId: await wish(page, 3) })).status).toBe(200);
        mac.cloud.delays = { ears: 0, brain: 1_500, brainWord: 0, voice: 0 };
        await theySay(mac, 2, "We are full");
        const second = (await newest(page))?.places[0]?.callId ?? "";
        await vi.waitFor(async () => expect((await newest(page))?.isWritingAnswer).toBe(true), { timeout: 10_000, interval: 50 });
        expect((await page.act("killCall", { callId: second, byHand: false })).status).toBe(200);
        await over(page);
        expect(await newest(page)).toMatchObject({ ending: "TheySaidNo", answer: "1 said no, 2 were not called." });
        expect(dialed(mac)).toHaveLength(2);

        mac.cloud.delays = { ears: 0, brain: 0, brainWord: 0, voice: 0 };
        expect((await page.ask("POST", "go", { wishId: await wish(page, 3) })).status).toBe(200);
        await until(() => mac.onCall(), 10_000);
        const stopped = (await newest(page))?.errandId;
        const nextWish = await wish(page, 1);
        mac.cloud.delays = { ears: 0, brain: 4_000, brainWord: 0, voice: 0 };
        expect((await page.act("stopEverything")).status).toBe(200);
        expect(mac.onCall()).toBe(false);
        await pause(300);
        mac.cloud.delays = { ears: 0, brain: 0, brainWord: 0, voice: 0 };
        expect((await page.ask("POST", "go", { wishId: nextWish })).status).toBe(200);
        await until(() => mac.onCall(), 10_000);
        expect(dialed(mac)).toHaveLength(4);
        await vi.waitFor(async () => {
          const before = (await page.look()).metadata.errands?.find(({ errandId }) => errandId === stopped);
          expect(before).toMatchObject({ ending: "NobodyCouldSay", places: [{ state: "done" }, { state: "skipped" }, { state: "skipped" }] });
        }, { timeout: 15_000 });

        const early = page.ask("POST", "go", { wishId: await wish(page, 1) });
        expect(await early).toMatchObject({ status: 409, body: { error: "audio_lease_busy" } });
        expect((await page.act("stopEverything")).status).toBe(200);
        mac.set("doctor-delay", "1.0");
        const going = page.ask("POST", "go", { wishId: await wish(page, 2) });
        await pause(400);
        expect((await page.act("stopEverything")).status).toBe(200);
        expect(await going).toMatchObject({ status: 409, body: { error: "stopped" } });
        mac.set("doctor-delay", undefined);
        expect(dialed(mac)).toHaveLength(4);
      });
    });
  }, 150_000);

  test("with the switch on a no calls nobody and saves nothing, a changed wish starts nothing, and what stands in the way is said before the window opens", async () => {
    await withFakeMac(async (mac) => {
      thinks(mac, NOTES);
      let answer = Promise.resolve({ approved: false, detail: "the window was cancelled" });
      const questions: string[] = [];
      const ask = (question: string) => {
        questions.push(question);
        return answer;
      };
      await onOwnPage(mac, ask, async (page) => {
        await page.act("setAsksFirst", { asks: true });
        const wishId = await wish(page, 2);
        expect(await page.ask("POST", "go", { wishId })).toMatchObject({ status: 409, body: { error: "person_required" } });
        const { metadata, policy } = await page.look();
        expect([metadata.errands, metadata.names, policy.addressBook.includes(NUMBERS[0])]).toEqual([[], {}, false]);

        const answered = later<{ approved: boolean; detail: string }>();
        answer = answered.promise;
        const going = page.ask("POST", "go", { wishId });
        await until(() => questions.length === 2, 10_000);
        const changed = await wish(page, 1);
        answered.resolve({ approved: true, detail: "yes" });
        expect(await going).toMatchObject({ status: 409, body: { error: "wish_changed" } });
        expect(await page.ask("POST", "go", { wishId })).toMatchObject({ status: 409, body: { error: "wish_changed" } });

        for (const [why, set, unset] of [
          ["NO_MONEY", () => (mac.cloud.left = 0), () => (mac.cloud.left = 9_000_000)],
          ["cannot_hang_up", () => mac.set("blind", "yes"), () => mac.set("blind", undefined)],
        ] as const) {
          set();
          const refused = await page.ask("POST", "go", { wishId: changed });
          expect(refused).toMatchObject({ status: 409, body: { error: why } });
          expect(String(refused.body.message)).not.toMatch(/pnpm|bash|policy/);
          unset();
        }
        await page.act("setCallerName", { name: "Rose" });
        expect(await page.ask("POST", "go", { wishId: changed })).toMatchObject({ status: 409, body: { error: "wish_changed" } });
        await page.act("setCallerName", { name: "Dave" });
        expect(questions).toHaveLength(2);
        mac.set("no-phone", "yes");
        for (const again of [3, 4]) {
          expect(await page.ask("POST", "go", { wishId: changed })).toMatchObject({ status: 409, body: { error: "no_phone" } });
          expect(questions).toHaveLength(again);
        }
        expect((await page.look()).metadata.errands).toEqual([]);
        expect(dialed(mac)).toEqual([]);
      });
    });
  }, 90_000);

  // spec/policy/index.md, "Story: Press Go, and Bluebox calls / Go is the only yes: a call that the person or an AI app they connected started goes out, and nothing else is asked"
  test("a connected AI app starts a call with who and what alone, follows it, and hangs up with everything behind it", async () => {
    await withFakeMac(async (mac) => {
      const asked = person(false);
      thinks(mac, NOTES);
      await onOwnPage(mac, asked.ask, async (page) => {
        const { status, body } = await page.ask("POST", "call", { app: "Claude", who: WHO.join("\n"), what: "a room tonight, under $150" });
        expect({ status, body }).toMatchObject({ status: 200, body: { state: "calling", task: ROOM, says: FIRST } });
        const list = async () => (await page.ask("GET", "errands")).body.errands as readonly ErrandView[];
        expect((await list())[0]).toMatchObject({ errandId: body.errandId, startedBy: "Claude", places: [{ state: "calling", callId: body.callId }, { state: "waiting" }, { state: "waiting" }] });
        await until(() => mac.onCall(), 10_000);
        expect((await page.ask("POST", "stop-errand", { errandId: "errand-other" })).body).toMatchObject({ error: "not_found" });
        expect((await page.ask("POST", "stop-errand", { errandId: body.errandId })).status).toBe(200);
        expect(mac.onCall()).toBe(false);
        await over(page);
        expect((await list())[0]).toMatchObject({ ending: "NobodyCouldSay", places: [{ state: "done", answer: "You hung up." }, { state: "skipped" }, { state: "skipped" }] });
        expect(dialed(mac)).toHaveLength(1);
        expect(asked.questions).toEqual([]);
        expect((await page.ask("POST", "call", { app: "Claude", who: WHO[0], what: "" })).body).toMatchObject({ state: "ask", question: "What should Bluebox ask them?" });
      });
    });
  }, 60_000);

  test("when Bluebox closes in the middle, the call ends, nobody else is called, and the list says so afterwards", async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      thinks(mac, NOTES);
      await onOwnPage(mac, asked.ask, async (page) => {
        expect((await page.ask("POST", "go", { wishId: await wish(page, 3) })).status).toBe(200);
        await until(() => mac.onCall(), 10_000);
        const before = process.listeners("SIGTERM");
        for (const listener of before) if (listener.name === "onSignal") listener("SIGTERM");
        await page.close();
        expect(mac.onCall()).toBe(false);
      });
      expect(dialed(mac)).toHaveLength(1);
      await onOwnPage(mac, asked.ask, async (page) => {
        expect(await newest(page)).toMatchObject({ ending: "NobodyCouldSay", isWritingAnswer: false, places: [{ state: "done" }, { state: "skipped" }, { state: "skipped" }] });
      });
    });
  }, 90_000);
});
