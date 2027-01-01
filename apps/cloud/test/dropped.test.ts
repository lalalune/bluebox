// spec/cloud/money.md, "Story: Pay first, then use / Work that is dropped costs little, and a pause is short"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { left, wasteBeforeAPause, wasteCoveredByAMinute } from "../gen/cloud__money.ts";
import { finish, hold, readWallet } from "../src/money/wallet.vibe";
import { noteWaste } from "../src/money/waste.vibe";
import { OWNER_EMAIL, codeOf, run, startCloud, type RunningCloud } from "./cloud.ts";
import { brainVars, startCerebras, type FakeCerebras } from "./fake-cerebras.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { SOUND_BYTES, startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { Visitor } from "./people.ts";
import { giveMoney, givePlan, makeVoice, sayDirectly, wasted } from "./voice.ts";

const LETTER = 100;
const COST = 45;

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let brain: FakeCerebras;
let accountId = "";
let voiceId = "";
let key = "";

beforeAll(async () => {
  [mail, speech, brain] = await Promise.all([startMail(), startSpeech(), startCerebras()]);
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech), ...brainVars(brain) });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1").run();
  const owner = new Visitor(cloud);
  const account = await owner.enter(mail, OWNER_EMAIL);
  accountId = account.id;
  key = (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "Mac" }, { id: account.projects[0]?.id ?? "" })).body.key;
  await givePlan(cloud, accountId, "Studio");
  await giveMoney(cloud, accountId);
  voiceId = await makeVoice(owner, speech);
}, 60_000);

beforeEach(async () => {
  speech.feel("well");
  brain.feel("well");
  await cloud.env.DB.batch(["DELETE FROM waste", "DELETE FROM tries", "UPDATE desk SET day_limit = 200000000"].map((text) => cloud.env.DB.prepare(text)));
});

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), brain.close()]);
});

const now = () => Math.floor(Date.now() / 1000);
const wallet = () => run(readWallet(cloud.env.DB, accountId));
const moneyLeft = async () => left(await wallet());
const settled = () => expect.poll(async () => (await wallet()).holds.length, { timeout: 5_000 }).toBe(0);
const houseDay = async () => (await cloud.env.DB.prepare("SELECT day_total AS total FROM desk").first<{ readonly total: number }>())?.total ?? 0;
const think = (more: object = {}) =>
  cloud.fetch("/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: "bluebox-brain", messages: [{ role: "user", content: "a".repeat(63_000) }], ...more }),
  });

async function listens(seconds: number, at = now()): Promise<void> {
  const held = await run(hold(cloud.env.DB, { accountId, projectId: null, service: "Listening", meter: "HeardSeconds", mostUnits: 60 }, at));
  await run(finish(cloud.env.DB, held, seconds, at));
}

async function leavesEarly(format: "wav" | "pcm", text: string): Promise<void> {
  const leave = new AbortController();
  const asked = speech.asked.length;
  const waiting = sayDirectly(cloud, accountId, voiceId, format, text, leave.signal).then(
    async (answer) => void (await answer.arrayBuffer().catch(() => undefined)),
    () => undefined,
  );
  await expect.poll(() => speech.asked.length).toBeGreaterThan(asked);
  leave.abort();
  await waiting;
  await settled();
}

describe("Work that is dropped", () => {
  test("never fills the day of everybody: a hundred long questions with an own stop sign leave only what they cost", async () => {
    brain.feel("stops before a word");
    const [money, house] = [await moneyLeft(), await houseDay()];
    const answers: number[] = [];
    for (let turn = 0; turn < 100; turn += 1) answers.push((await think({ stop: ["e"] })).status);
    expect([await moneyLeft(), answers.at(-1), answers.includes(502)]).toEqual([money, 429, true]);
    const cost = (await houseDay()) - house;
    expect([cost > 0, cost < 2 * wasteBeforeAPause], String(cost)).toEqual([true, true]);
    const pause = await think();
    expect([pause.status, ((await pause.json()) as { readonly message: string }).message]).toEqual([429, expect.stringMatching(/New work goes on in 1[45] minutes/)]);
  }, 60_000);

  test("makes each pause longer than the one before, from 15 minutes on, and starts again on the next day", async () => {
    const pauses = [];
    const day = Math.floor(now() / 86_400) * 86_400;
    for (let turn = 0; turn < 6; turn += 1) {
      await run(noteWaste(cloud.env.DB, accountId, wasteBeforeAPause, day));
      const row = await cloud.env.DB.prepare("SELECT paused_until AS until FROM waste").first<{ readonly until: number }>();
      pauses.push(((row?.until ?? 0) - day) / 60);
    }
    expect(pauses).toEqual([15, 30, 60, 120, 240, 240]);
    await run(noteWaste(cloud.env.DB, accountId, wasteBeforeAPause, day + 86_400));
    expect(await cloud.env.DB.prepare("SELECT pauses, today, (paused_until - ?) / 60 AS minutes FROM waste").bind(day + 86_400).first()).toEqual({
      pauses: 1,
      today: wasteBeforeAPause,
      minutes: 15,
    });
  });

  test("stops nobody in the middle of a call, until one account has dropped a whole dollar", async () => {
    await run(noteWaste(cloud.env.DB, accountId, wasteBeforeAPause, now()));
    expect((await think()).status).toBe(429);
    await listens(1);
    expect((await think()).status).toBe(200);
    await cloud.env.DB.prepare("UPDATE wallet_lines SET at = at - 1800 WHERE meter = 'HeardSeconds'").run();
    expect((await think()).status).toBe(429);
    await listens(1);
    await cloud.env.DB.prepare("UPDATE waste SET today = 1000000").run();
    expect((await think()).status).toBe(429);
  });

  test("is paid by whoever leaves a sound outside a call, for the pieces that were already asked for, also of a whole file", async () => {
    await cloud.env.DB.prepare("UPDATE wallet_lines SET at = at - 3600 WHERE meter = 'HeardSeconds'").run();
    for (const format of ["wav", "pcm"] as const) {
      speech.feel("is slow");
      const before = await moneyLeft();
      await leavesEarly(format, "b".repeat(900));
      expect([before - (await moneyLeft()), await wasted(cloud, accountId)], format).toEqual([300 * LETTER, 0]);
    }
  }, 30_000);

  test("is free for a draft that a call throws away before its sound was sent, and listening pays it back", async () => {
    await listens(60);
    speech.feel("is slow");
    const before = await moneyLeft();
    await leavesEarly("wav", "c".repeat(200));
    expect([before - (await moneyLeft()), await wasted(cloud, accountId)]).toEqual([0, 200 * COST]);
    const last = await cloud.env.DB.prepare("SELECT kind, dropped FROM wallet_lines ORDER BY seq DESC LIMIT 1").first();
    expect(last).toEqual({ kind: "release", dropped: 1 });
    await cloud.env.DB.prepare("UPDATE waste SET today = 25000, since_pause = 25000").run();
    expect(wasteCoveredByAMinute).toBe(10_000);
  }, 30_000);

  test("counts to the daily limit of the account with what it cost us", async () => {
    brain.feel("stops before a word");
    const before = (await wallet()).dayTotal;
    expect((await think({ stop: ["e"] })).status).toBe(502);
    const cost = (await wallet()).dayTotal - before;
    expect([cost > 0, cost < 63_000]).toEqual([true, true]);
  });

  test("whole sounds are charged once as before", async () => {
    const before = await moneyLeft();
    const answer = await sayDirectly(cloud, accountId, voiceId, "pcm", "Hello");
    expect((await answer.arrayBuffer()).byteLength).toBe(SOUND_BYTES);
    await settled();
    expect(before - (await moneyLeft())).toBe(5 * LETTER);
    expect(await codeOf(hold(cloud.env.DB, { accountId, projectId: null, service: "Speaking", meter: "SpokenLetters", mostUnits: 1 }, now()))).toBe("done");
  });
});
