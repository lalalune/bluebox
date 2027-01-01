// spec/cloud/money.md, "Story: Pay first, then use"; spec/cloud/desk.md, "Story: Stop everything with one switch"
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { left } from "../gen/cloud__money.ts";
import { linksAllowed } from "../src/money/gate.vibe";
import { tidyMoney } from "../src/money/tidy.vibe";
import { finish, hold, readWallet, recordPayment, release, type Job, type PaymentFacts } from "../src/money/wallet.vibe";
import { addAccount, codeOf, run, startCloud, type RunningCloud } from "./cloud.ts";

const NOON = 1_800_000_000;

let cloud: RunningCloud;

beforeAll(async () => {
  cloud = await startCloud();
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1").run();
}, 60_000);

afterAll(() => cloud.close());

function speak(accountId: string, letters: number): Job {
  return { accountId, projectId: "prj_1", service: "Speaking", meter: "SpokenLetters", mostUnits: letters };
}

function paid(facts: Partial<PaymentFacts>): PaymentFacts {
  return { id: "pi_1", item: "TopUp10", charged: 1000, returned: 0, disputed: false, readAt: 1, ...facts };
}

async function moneyLeft(accountId: string): Promise<number> {
  return left(await run(readWallet(cloud.env.DB, accountId)));
}

describe("A wallet in a real local database", () => {
  test("charges exact amounts below a cent, once, and only for finished work", async () => {
    const db = cloud.env.DB;
    await addAccount(cloud.env, "acc_exact", "exact@example.com");
    expect(await codeOf(hold(db, speak("acc_exact", 100), NOON))).toBe("NO_MONEY");

    await run(recordPayment(db, "acc_exact", paid({}), NOON));
    await run(recordPayment(db, "acc_exact", paid({ readAt: 2 }), NOON));
    expect(await moneyLeft("acc_exact")).toBe(10_000_000);

    const sentence = await run(hold(db, speak("acc_exact", 100), NOON));
    expect(sentence.amount).toBe(10_000);
    await run(finish(db, sentence, 99, NOON));
    expect(await codeOf(finish(db, sentence, 99, NOON))).toBe("BAD_REQUEST");

    const failed = await run(hold(db, speak("acc_exact", 2_000), NOON));
    await run(release(db, failed, NOON));
    expect(await moneyLeft("acc_exact")).toBe(10_000_000 - 9_900);
  });

  test("gives a job left open for ten minutes back once, and charges nothing for it afterwards", async () => {
    const db = cloud.env.DB;
    await addAccount(cloud.env, "acc_lost", "lost@example.com");
    await run(recordPayment(db, "acc_lost", paid({ id: "pi_lost" }), NOON));
    const lost = await run(hold(db, speak("acc_lost", 1_000), NOON));
    const running = await run(hold(db, speak("acc_lost", 1_000), NOON + 300));
    await run(tidyMoney(cloud.env, NOON + 599));
    expect(await moneyLeft("acc_lost")).toBe(10_000_000 - 200_000);
    const [first, second] = [tidyMoney(cloud.env, NOON + 600), tidyMoney(cloud.env, NOON + 600)];
    await Promise.all([run(first), run(second)]);
    expect(await moneyLeft("acc_lost")).toBe(10_000_000 - 100_000);
    expect(await codeOf(finish(db, lost, 1_000, NOON + 601))).toBe("BAD_REQUEST");
    await run(finish(db, running, 1_000, NOON + 601));
    await run(tidyMoney(cloud.env, NOON + 9_000));
    expect(await moneyLeft("acc_lost")).toBe(10_000_000 - 100_000);
    const ended = await db
      .prepare("SELECT kind, amount FROM wallet_lines WHERE account_id = 'acc_lost' AND kind IN ('finish', 'release') ORDER BY hold_id")
      .all();
    expect(ended.results).toEqual([
      { kind: "release", amount: 0 },
      { kind: "finish", amount: 100_000 },
    ]);
  });

  // spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
  test("saves the charge of a finished job also when smaller jobs change the wallet 40 times in between", async () => {
    const db = cloud.env.DB;
    await addAccount(cloud.env, "acc_crowd", "crowd@example.com");
    await run(recordPayment(db, "acc_crowd", paid({ id: "pi_crowd" }), NOON));
    const large = await run(hold(db, speak("acc_crowd", 2_000), NOON));
    let pushed = 0;
    const crowded = {
      prepare: (text: string) => db.prepare(text),
      batch: async (work: D1PreparedStatement[]) => {
        if (pushed < 40) {
          pushed += 1;
          await run(finish(db, await run(hold(db, speak("acc_crowd", 1), NOON)), 1, NOON));
        }
        return db.batch(work);
      },
    } as unknown as D1Database;
    await run(finish(crowded, large, 2_000, NOON));
    expect([pushed, await moneyLeft("acc_crowd")]).toEqual([40, 10_000_000 - 200_000 - 40 * 100]);
  });

  test("lets exactly the paid jobs through when many arrive at once", async () => {
    const db = cloud.env.DB;
    await addAccount(cloud.env, "acc_rush", "rush@example.com");
    await run(recordPayment(db, "acc_rush", paid({ id: "pi_rush" }), NOON));
    const answers = await Promise.all(
      Array.from({ length: 20 }, () => codeOf(hold(db, speak("acc_rush", 90_000), NOON))),
    );
    expect(answers.filter((answer) => answer === "done")).toHaveLength(1);
    expect(await moneyLeft("acc_rush")).toBe(1_000_000);
  });

  test("takes refunds and disputes back out in any order, and never spends another account's money", async () => {
    const db = cloud.env.DB;
    await addAccount(cloud.env, "acc_back", "back@example.com");
    await addAccount(cloud.env, "acc_none", "none@example.com");
    const pro = paid({ id: "pi_back", item: "Creator", charged: 1900 });
    await run(recordPayment(db, "acc_back", { ...pro, returned: 950, readAt: 5 }, NOON));
    expect(await moneyLeft("acc_back")).toBe(9_500_000);
    expect(await codeOf(recordPayment(db, "acc_back", { ...pro, returned: 500, readAt: 4 }, NOON))).toBe("BAD_REQUEST");
    expect(await moneyLeft("acc_back")).toBe(9_500_000);
    await run(recordPayment(db, "acc_back", { ...pro, returned: 950, disputed: true, readAt: 6 }, NOON));
    expect(await moneyLeft("acc_back")).toBe(0);
    expect(await codeOf(hold(db, speak("acc_back", 10), NOON))).toBe("FROZEN");
    expect(await codeOf(hold(db, speak("acc_none", 10), NOON))).toBe("NO_MONEY");
  });

  test("refuses the very next job once the owner stops everything, and keeps one day's limit for all customers", async () => {
    const db = cloud.env.DB;
    const day = NOON + 86_400 * 30;
    await addAccount(cloud.env, "acc_stop", "stop@example.com");
    await run(recordPayment(db, "acc_stop", paid({ id: "pi_stop" }), day));
    await db.prepare("UPDATE desk SET stopped = 1").run();
    expect(await codeOf(hold(db, speak("acc_stop", 10), day))).toBe("STOPPED");
    await db.prepare("UPDATE desk SET stopped = 0, speaking_open = 0").run();
    expect(await codeOf(hold(db, speak("acc_stop", 10), day))).toBe("NOT_OPEN");
    await db.prepare("UPDATE desk SET speaking_open = 1, day_limit = 3400").run();
    expect(await codeOf(hold(db, speak("acc_stop", 100), day))).toBe("HOUSE_LIMIT");

    const last = await run(hold(db, speak("acc_stop", 30), day));
    expect(await codeOf(hold(db, speak("acc_stop", 10), day))).toBe("HOUSE_LIMIT");
    await run(finish(db, last, 20, day));
    const failed = await run(hold(db, speak("acc_stop", 10), day));
    expect(await codeOf(hold(db, speak("acc_stop", 10), day))).toBe("HOUSE_LIMIT");
    const before = await moneyLeft("acc_stop");
    await run(release(db, failed, day));
    expect((await moneyLeft("acc_stop")) - before).toBe(1_000);
    const dear = await run(hold(db, speak("acc_stop", 10), day));
    await run(release(db, dear, day, { lost: 450 }));
    expect(await codeOf(hold(db, speak("acc_stop", 10), day))).toBe("HOUSE_LIMIT");
    expect(await codeOf(hold(db, speak("acc_stop", 5), day))).toBe("done");
    expect(await codeOf(hold(db, speak("acc_stop", 10), day + 86_400))).toBe("done");
  });

  test("opens links only with links switched on, a paid plan and no dispute", async () => {
    const db = cloud.env.DB;
    await addAccount(cloud.env, "acc_link", "link@example.com");
    expect(await codeOf(linksAllowed(cloud.env, "acc_link", NOON))).toBe("NOT_OPEN");
    await db.prepare("UPDATE desk SET links_open = 1, stopped = 0").run();
    expect(await codeOf(linksAllowed(cloud.env, "acc_link", NOON))).toBe("NO_PLAN");
    await db
      .prepare("INSERT INTO plans (account_id, item, subscription_id, paid_until, as_of) VALUES ('acc_link', 'Studio', 'sub_1', ?, 1)")
      .bind(NOON)
      .run();
    expect(await run(linksAllowed(cloud.env, "acc_link", NOON))).toBe(1);
    expect(await codeOf(linksAllowed(cloud.env, "acc_link", NOON + 3 * 86_400))).toBe("NO_PLAN");
    await run(recordPayment(db, "acc_link", paid({ id: "pi_link", item: "Studio", charged: 3900, disputed: true }), NOON));
    expect(await codeOf(linksAllowed(cloud.env, "acc_link", NOON))).toBe("FROZEN");
    await db.prepare("UPDATE desk SET stopped = 1").run();
    expect(await codeOf(linksAllowed(cloud.env, "acc_link", NOON))).toBe("STOPPED");
  });
});
