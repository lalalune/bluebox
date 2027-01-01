// spec/cloud/watch.md, "Story: Know when something is wrong without looking"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { R2Bucket } from "@cloudflare/workers-types";
import type { DeskView } from "@bluebox/core";
import type { Env } from "../src/env.vibe";
import { finish, hold, recordPayment, release, type Job } from "../src/money/wallet.vibe";
import { whatIsMissing } from "../src/watch/needs.ts";
import { countFailure } from "../src/watch/parts.vibe";
import { whyItFails } from "../src/watch/reasons.ts";
import { look } from "../src/watch/watch.vibe";
import { OWNER_EMAIL, addAccount, run, startCloud, type RunningCloud } from "./cloud.ts";
import { cartesiaVars, startCartesia } from "./fake-cartesia.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { openShop, visitor } from "./shop.ts";

const DAY = 86_400;
const MINUTE = 60;
const NOON = 25_000 * DAY + 12 * 3_600;
const TABLES = ["sessions", "wallet_lines", "wallets", "payments", "accounts", "attention", "tries", "day_totals"];

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let env: Env;

beforeAll(async () => {
  [mail, speech] = await Promise.all([startMail(), startSpeech()]);
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech) });
  ({ env } = cloud);
}, 60_000);

const todayIsDone = (now: number) =>
  env.DB.prepare("UPDATE watch SET looked_at = 0, mailed_at = 0, report_day = ?1, books_day = ?1, backup_day = ?1, backup_at = 0")
    .bind(Math.floor(now / DAY))
    .run();

beforeEach(async () => {
  await env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  await env.DB.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1, stopped = 0, day = 0, day_total = 0, day_limit = 200000000").run();
  await todayIsDone(NOON);
  mail.refuse(false);
});

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close()]);
});

const lettersSince = (count: number) => mail.letters.slice(count);
const notes = async () =>
  (await env.DB.prepare("SELECT id, what FROM attention WHERE seen_at IS NULL ORDER BY id").all<{ readonly id: string; readonly what: string }>()).results;

async function customer(name: string, now: number): Promise<string> {
  const id = `acc_${name}`;
  await addAccount(env, id, `${name}@example.com`);
  await run(recordPayment(env.DB, id, { id: `pi_${name}`, item: "TopUp25", charged: 2500, returned: 0, disputed: false, readAt: 1 }, now));
  return id;
}

async function job(accountId: string, now: number, works: boolean, kind: Pick<Job, "service" | "meter"> = { service: "Speaking", meter: "SpokenLetters" }) {
  const held = await run(hold(env.DB, { accountId, projectId: null, mostUnits: 100, ...kind }, now));
  await run(works ? finish(env.DB, held, 100, now) : release(env.DB, held, now));
}

async function jobs(accountId: string, now: number, worked: number, failed: number): Promise<void> {
  for (let one = 0; one < worked; one += 1) await job(accountId, now, true);
  for (let one = 0; one < failed; one += 1) await job(accountId, now, false);
}

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / A part is called down only when most of its work fails, and a quiet hour changes nothing"
describe("A part that stops working", () => {
  test("wakes nobody for one bad job, tells the owner once when most fail, and says when it works again", async () => {
    const ann = await customer("ann", NOON);
    const before = mail.letters.length;
    await jobs(ann, NOON, 1, 2);
    await look(env, NOON + MINUTE);
    expect(await notes()).toEqual([]);

    await jobs(ann, NOON + 2 * MINUTE, 0, 1);
    await look(env, NOON + 3 * MINUTE);
    expect(await notes()).toEqual([{ id: "part:Voice", what: expect.stringContaining("The voice is down. 3 of 4 jobs failed in the last 15 minutes.") as string }]);
    await look(env, NOON + 8 * MINUTE);
    await look(env, NOON + 40 * MINUTE);
    const [letter, ...more] = lettersSince(before);
    expect(more).toEqual([]);
    expect(letter).toMatchObject({ to: OWNER_EMAIL, from: "codes@example.com", subject: "Bluebox: The voice is down" });
    expect(letter?.text).toContain("Your own voice server answers, but does not do the work.");
    expect(letter?.text).toContain("/desk");
    expect((await notes()).map(({ id }) => id)).toEqual(["part:Voice"]);

    await jobs(ann, NOON + 50 * MINUTE, 2, 0);
    await look(env, NOON + 51 * MINUTE);
    expect(await notes()).toEqual([]);
    expect(lettersSince(before + 1).map(({ subject, text }) => [subject, text.includes("This solved itself:")])).toEqual([["Bluebox: solved by itself", true]]);
  });

  test("counts the ears and the brain by themselves, and a job without room as failed", async () => {
    const ben = await customer("ben", NOON);
    for (let one = 0; one < 3; one += 1) {
      await job(ben, NOON, false, { service: "Listening", meter: "HeardSeconds" });
      const held = await run(hold(env.DB, { accountId: ben, projectId: null, service: "Speaking", meter: "ThoughtTokens", mostUnits: 100 }, NOON));
      await run(finish(env.DB, held, 0, NOON));
    }
    await jobs(ben, NOON, 5, 3);
    await look(env, NOON + MINUTE);
    expect((await notes()).map(({ id }) => id)).toEqual(["part:Brain", "part:Ears"]);
    expect(mail.letters.at(-1)?.subject).toBe("Bluebox: 2 things need you");
  });

  test("counts copies that fail and a Stripe that does not answer, which are in no wallet", async () => {
    for (let one = 0; one < 3; one += 1) await run(countFailure(env.DB, "Voice", NOON));
    await look(env, NOON + MINUTE);
    expect((await notes()).map(({ id }) => id)).toEqual(["part:Voice"]);

    const shop = await openShop();
    const now = Math.floor(Date.now() / 1000);
    const cat = await visitor(shop.cloud, "cat");
    await shop.stripe.stop();
    expect([await cat.refusal("POST /api/cloud/checkout", { item: "Studio" }), await cat.refusal("POST /api/cloud/checkout", { item: "Starter" })]).toEqual([
      "STRIPE_SILENT",
      "STRIPE_SILENT",
    ]);
    await cat.refusal("POST /api/cloud/checkout", { item: "Creator" });
    const failed = () => shop.cloud.env.DB.prepare("SELECT SUM(count) AS count FROM tries WHERE what = 'failed:Buying'").first("count");
    await expect.poll(failed).toBe(3);
    await look(shop.cloud.env, now + 1);
    const note = await shop.cloud.env.DB.prepare("SELECT what FROM attention WHERE id = 'part:Buying'").first<string>("what");
    expect(note).toContain("Buying is down. 3 of 3 jobs failed");
    expect(note).toContain("https://status.stripe.com");
    await shop.cloud.close();
  }, 60_000);

  test("says what the company behind it answered", async () => {
    const cartesia = await startCartesia();
    const at = { ...env, ...cartesiaVars(cartesia) };
    expect(await whyItFails(at, "Voice")).toContain("Cartesia answers, but does not do the work. Most often the plan there is used up");
    expect(await whyItFails({ ...at, CLOUD_VOICE_KEY: "an-old-key" }, "Voice")).toBe("Cartesia does not take our key any more. Put a new one in as CLOUD_VOICE_KEY.");
    cartesia.feel("refuses");
    expect(await whyItFails(at, "Voice")).toBe("Cartesia does not answer. Look at https://status.cartesia.ai.");
    await cartesia.close();
    expect(await whyItFails(at, "Voice")).toBe("Cartesia does not answer. Look at https://status.cartesia.ai.");
    expect(await whyItFails(env, "Ears")).toContain("https://www.cloudflarestatus.com");
  });

  test("keeps the rest of the tidy-up going when one part breaks, and tells the owner when it stays broken", async () => {
    await env.DB.prepare("ALTER TABLE voice_sentences RENAME TO hidden_sentences").run();
    try {
      for (let turn = 0; turn < 3; turn += 1) {
        await expect(look(env, NOON + turn * 5 * MINUTE)).rejects.toThrow("These parts of the tidy-up broke: voices");
        expect((await notes()).length).toBe(turn < 2 ? 0 : 1);
      }
      expect(await notes()).toMatchObject([{ id: "job:voices" }]);
      expect(await env.DB.prepare("SELECT looked_at AS at FROM watch").first("at")).toBe(NOON + 10 * MINUTE);
    } finally {
      await env.DB.prepare("ALTER TABLE hidden_sentences RENAME TO voice_sentences").run();
    }
    await look(env, NOON + 15 * MINUTE);
    expect(await notes()).toEqual([]);
  });
});

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / Money that runs strange is told before it is gone"
describe("Money that runs strange", () => {
  const used = (total: number, limit = 50_000_000, now = NOON) =>
    env.DB.prepare("UPDATE desk SET day = ?, day_total = ?, day_limit = ?").bind(Math.floor(now / DAY), total, limit).run();

  test("tells when the day's limit is nearly used up, when it is, and nothing more once it is raised", async () => {
    await used(39_999_999);
    await env.DB.prepare("INSERT INTO day_totals (day, total) VALUES (?, 30000000)").bind(NOON / DAY - 1.5).run();
    await look(env, NOON);
    expect(await notes()).toEqual([]);
    await used(40_000_000);
    await look(env, NOON + 5 * MINUTE);
    expect(await notes()).toMatchObject([{ id: "money:nearly", what: expect.stringContaining("It is $40.00 of $50.00") as string }]);
    await used(49_900_000);
    await look(env, NOON + 10 * MINUTE);
    expect(await notes()).toMatchObject([{ id: "money:used-up" }]);
    await used(49_900_000, 100_000_000);
    await look(env, NOON + 15 * MINUTE);
    expect(await notes()).toEqual([]);
  });

  test("tells when a day uses three times the busiest day of the week before", async () => {
    const today = Math.floor(NOON / DAY);
    await env.DB.prepare("INSERT INTO day_totals (day, total) VALUES (?, 8000000), (?, 90000000)").bind(today - 3, today - 8).run();
    await used(24_000_000, 200_000_000);
    await look(env, NOON);
    expect(await notes()).toEqual([]);
    await used(24_100_000, 200_000_000);
    await look(env, NOON + 5 * MINUTE);
    expect(await notes()).toMatchObject([{ id: "money:strange", what: expect.stringContaining("the busiest day of the week before had $8.00") as string }]);
  });

  test("adds up the books once a day, and finds a wallet and a payment that do not fit", async () => {
    const dan = await customer("dan", NOON);
    await jobs(dan, NOON, 2, 1);
    const books = () => env.DB.prepare("UPDATE watch SET books_day = 0").run();
    await books();
    await look(env, NOON);
    expect(await notes()).toEqual([]);
    await env.DB.prepare("UPDATE wallets SET state = json_set(state, '$.used', 5) WHERE account_id = ?").bind(dan).run();
    await env.DB.prepare("INSERT INTO payments (id, account_id, item, charged, currency, as_of) VALUES ('pi_lost', ?, 'TopUp10', 1000, 'usd', 1)").bind(dan).run();
    await look(env, NOON + 5 * MINUTE);
    expect(await notes()).toEqual([]);
    await books();
    await look(env, NOON + 10 * MINUTE);
    expect(await notes()).toMatchObject([{ id: "money:books", what: expect.stringContaining("Wallets that do not match their charges: 1. Payments that are in no wallet: 1.") as string }]);
  });
});

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / The owner gets one mail for all new notes, never more than one in half an hour, and one each morning"
describe("The mail to the owner", () => {
  const note = (id: string, what: string, at: number) => env.DB.prepare("INSERT INTO attention (id, at, what) VALUES (?, ?, ?)").bind(id, at, what).run();

  test("puts notes together, waits half an hour, and is sent again when it could not be sent", async () => {
    const before = mail.letters.length;
    await note("pi_1:unclear", "Payment pi_1 is not one whole price. Look at it in Stripe.", NOON);
    mail.refuse(true);
    await look(env, NOON);
    expect(lettersSince(before)).toEqual([]);
    mail.refuse(false);
    await look(env, NOON + 5 * MINUTE);
    expect(lettersSince(before).map(({ subject }) => subject)).toEqual(["Bluebox: Payment pi_1 is not one whole price"]);
    await note("pi_2:closed", "Payment pi_2 came from a closed account.", NOON + 6 * MINUTE);
    await note("pi_3:closed", "Payment pi_3 came from a closed account.", NOON + 7 * MINUTE);
    await look(env, NOON + 10 * MINUTE);
    await look(env, NOON + 34 * MINUTE);
    expect(lettersSince(before)).toHaveLength(1);
    await look(env, NOON + 35 * MINUTE);
    expect(lettersSince(before + 1).map(({ subject }) => subject)).toEqual(["Bluebox: 2 things need you"]);
    await env.DB.prepare("UPDATE attention SET seen_at = ?").bind(NOON + 40 * MINUTE).run();
    await look(env, NOON + 90 * MINUTE);
    expect(lettersSince(before)).toHaveLength(2);
  });

  test("comes once each morning, also after a day without anything, and names no customer", async () => {
    const morning = NOON + 3 * 3_600;
    const before = mail.letters.length;
    const eve = await customer("eve", NOON);
    await jobs(eve, NOON, 4, 1);
    await env.DB.prepare("UPDATE watch SET report_day = ?").bind(Math.floor(NOON / DAY) - 1).run();
    await look(env, morning - 5 * MINUTE);
    expect(lettersSince(before)).toEqual([]);
    await look(env, morning);
    await look(env, morning + 5 * MINUTE);
    const [report, ...more] = lettersSince(before);
    expect(more).toEqual([]);
    expect(report?.subject).toBe("Bluebox today: one job failed");
    for (const line of ["Voice: 4 worked, 1 failed", "Money added by customers: $25.00", "Money used by customers: $0.04", "Open now: speaking, listening", "Needs you: nothing"]) {
      expect(report?.text).toContain(line);
    }
    expect(report?.text).not.toMatch(/eve@|acc_|pi_/);
    await look(env, morning + DAY);
    expect(lettersSince(before + 1).map(({ subject }) => subject)).toEqual(["Bluebox today: all well"]);
  });
});

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / Every day the whole database is copied to another store, and the last whole copy is never deleted"
describe("The daily copy", () => {
  const store = () => env.BACKUP as R2Bucket;
  const read = async (key: string) => (await store().get(key))?.text();
  const folders = async () => JSON.parse((await read("backups.json")) ?? "[]") as readonly string[];
  const isDue = () => env.DB.prepare("UPDATE watch SET backup_day = 0").run();

  beforeEach(async () => {
    const { objects } = await store().list();
    await store().delete(objects.map(({ key }) => key));
  });

  test("is written once a day, leaves out what lives only for a short time, and says when it is whole", async () => {
    const fay = await customer("fay", NOON);
    await jobs(fay, NOON, 1, 0);
    await env.DB.prepare("INSERT INTO sessions (hash, account_id, created_at, expires_at) VALUES ('secret-session', ?, 1, 4000000000)").bind(fay).run();
    await isDue();
    await look(env, NOON);
    await look(env, NOON + 5 * MINUTE);
    const [folder = "", ...more] = await folders();
    expect(more).toEqual([]);
    expect(folder).toBe(new Date(NOON * 1000).toISOString().slice(0, 16).replace(":", ""));
    const list = JSON.parse((await read(`${folder}/list.json`)) ?? "{}") as { readonly rows: Record<string, number>; readonly pieces: readonly string[] };
    expect(list.rows).toMatchObject({ accounts: 1, wallets: 1, wallet_lines: 3, desk: 1 });
    const whole = (await Promise.all(list.pieces.map((piece) => read(`${folder}/${piece}`)))).join("\n");
    expect(whole).toContain("fay@example.com");
    expect(whole).toContain("CREATE TABLE sessions");
    expect(whole).not.toContain("secret-session");
    expect(await env.DB.prepare("SELECT backup_at AS at FROM watch").first("at")).toBe(NOON);
    await env.DB.prepare("DELETE FROM sessions").run();
  });

  test("goes away after thirty days, but never the newest one, and half a copy does not count", async () => {
    await store().put("2038-01-01T0900/000-tables.sql", "half");
    await isDue();
    await look(env, NOON);
    await isDue();
    await look(env, NOON + 30 * DAY);
    expect(await folders()).toHaveLength(2);
    expect(await read("2038-01-01T0900/000-tables.sql")).toBeUndefined();
    await isDue();
    await look(env, NOON + 31 * DAY);
    expect(await folders()).toEqual([30, 31].map((days) => new Date((NOON + days * DAY) * 1000).toISOString().slice(0, 16).replace(":", "")));
    await env.DB.prepare("UPDATE watch SET backup_day = 0").run();
    await look(env, NOON + 400 * DAY);
    expect(await folders()).toHaveLength(1);
  });

  test("is tried again when it does not work, and the owner hears about it", async () => {
    const broken = { ...env, BACKUP: { put: () => Promise.reject(new Error("The store is gone")) } as unknown as R2Bucket };
    const days = 500 * DAY;
    await isDue();
    for (let turn = 0; turn < 3; turn += 1) {
      await expect(look(broken, NOON + days + turn * 5 * MINUTE)).rejects.toThrow("broke: backup");
    }
    expect(await notes()).toMatchObject([{ id: "job:backup", what: expect.stringContaining("The daily backup does not work.") as string }]);
    await look(env, NOON + days + 15 * MINUTE);
    expect(await notes()).toEqual([]);
    expect(await env.DB.prepare("SELECT backup_at AS at FROM watch").first("at")).toBe(NOON + days + 15 * MINUTE);
  });
});

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / Anybody can ask whether the service is awake, and learns nothing else"
describe("From outside and on the owner page", () => {
  test("says that it is awake only after a look, and the owner page shows the same and what is missing", async () => {
    const asked = async () => {
      const answer = await cloud.fetch("/api/cloud/health");
      return [answer.status, await answer.json()];
    };
    expect(await asked()).toEqual([503, { ok: false }]);
    const now = Math.floor(Date.now() / 1000);
    await todayIsDone(now);
    await look(env, now);
    expect(await asked()).toEqual([200, { ok: true }]);
    const boss = await visitor(cloud, "boss", OWNER_EMAIL);
    const { health }: DeskView = await boss.ask("GET /api/cloud/desk");
    expect(health).toMatchObject({ awake: true, lookedAt: now, backupAt: 0 });
    expect(health.parts.map(({ name }) => name)).toEqual(["Voice", "Ears", "Brain", "Buying"]);
    expect(health.missing.find(({ door }) => door === "Selling")?.names).toContain("STRIPE_WEBHOOK_SECRET");
  });

  test("names each missing setting, and nothing when all are there", () => {
    const all = {
      ...Object.fromEntries(
        ["CLOUD_PUBLIC_URL", "CLOUD_OWNER_EMAIL", "CLOUD_MAIL_FROM", "CLOUD_VOICE_KIND", "CLOUD_VOICE_API", "CLOUD_VOICE_KEY", "AI", "BACKUP", "PLACES", "CLOUD_SUPPORT_EMAIL", "CLOUD_NEVER_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_STARTER_MONTHLY", "STRIPE_PRICE_CREATOR_MONTHLY", "STRIPE_PRICE_STUDIO_MONTHLY", "STRIPE_PRICE_TOPUP_10", "STRIPE_PRICE_TOPUP_25"].map((name) => [name, "set"]),
      ),
      CLOUD_BRAIN_KIND: "cloudflare",
      CLOUD_FIND_KIND: "overture",
    };
    expect(whatIsMissing(all)).toEqual([]);
    expect(whatIsMissing({ ...all, CLOUD_VOICE_KEY: "", STRIPE_WEBHOOK_SECRET: undefined })).toEqual([
      { door: "Speaking", names: ["CLOUD_VOICE_KEY"] },
      { door: "Selling", names: ["STRIPE_WEBHOOK_SECRET"] },
    ]);
    expect(whatIsMissing({ ...all, CLOUD_BRAIN_KIND: "cerebras", CLOUD_FIND_KIND: "" })).toEqual([
      { door: "Thinking", names: ["CLOUD_BRAIN_API", "CLOUD_BRAIN_KEY"] },
      { door: "Finding a number", names: ["CLOUD_FIND_KIND"] },
    ]);
  });
});
