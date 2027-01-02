// spec/cloud/desk.md, "Story: Stop everything with one switch"
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeskSwitch, OfferView } from "@bluebox/core";
import { linksAllowed } from "../src/money/gate.vibe";
import { finish, hold, type Job } from "../src/money/wallet.vibe";
import { OWNER_EMAIL, codeOf, run } from "./cloud.ts";
import { openShop, sessionOf, tellAll, visitor, wallet, whileOnAPlan, type Shop, type Visitor } from "./shop.ts";

let shop: Shop;
let owner: Visitor;
let ann: Visitor;

beforeAll(async () => {
  shop = await openShop();
  await shop.cloud.env.DB.prepare("UPDATE desk SET links_open = 0, speaking_open = 0, listening_open = 0").run();
  owner = await visitor(shop.cloud, "owner", OWNER_EMAIL);
  ann = await visitor(shop.cloud, "ann");
}, 60_000);

afterAll(() => shop.close());

const now = () => Math.floor(Date.now() / 1000);

const turn = (name: DeskSwitch, on: boolean) => owner.ask("POST /api/cloud/desk/switch", { name, on });

async function onSale(): Promise<readonly string[]> {
  const offer: OfferView = await ann.ask("GET /api/cloud/offer");
  return offer.items.filter((entry) => entry.offered).map((entry) => entry.item);
}

function job(units = 100): Job {
  return { accountId: ann.id, projectId: "prj_1", service: "Speaking", meter: "SpokenLetters", mostUnits: units };
}

const work = () => codeOf(hold(shop.cloud.env.DB, job(), now()));

describe("The owner's desk", () => {
  test("opens each service by itself, and sells only what can be used", async () => {
    expect(await onSale()).toEqual([]);
    expect(await ann.refusal("POST /api/cloud/checkout", { item: "Link" })).toBe("NOT_OPEN");
    await turn("linksOpen", true);
    expect(await onSale()).toEqual(["Link"]);
    expect(await ann.refusal("POST /api/cloud/checkout", { item: "Starter" })).toBe("NOT_OPEN");
    expect(await turn("speakingOpen", true)).toMatchObject({ linksOpen: true, speakingOpen: true, listeningOpen: false });
    expect(await onSale()).toEqual(["Link", "Starter", "Creator", "Studio", "TopUp10", "TopUp25"]);
    expect((await ann.ask("GET /api/cloud/offer")).prices).toEqual([
      { meter: "SpokenLetters", unitPriceMicros: 100, open: true },
      { meter: "HeardSeconds", unitPriceMicros: 180, open: false },
      { meter: "ThoughtTokens", unitPriceMicros: 2, open: false },
      { meter: "CallSeconds", unitPriceMicros: 1500, open: false },
    ]);
    for (const item of ["TopUp100"]) {
      expect(await ann.refusal("POST /api/cloud/checkout", { item })).toBe("NOT_OPEN");
    }
    for (const item of ["Everything", "toString", null]) {
      expect(await ann.refusal("POST /api/cloud/checkout", { item })).toBe("BAD_REQUEST");
    }
    expect((await ann.ask("GET /api/cloud/offer")).signupsOpen).toBe(false);
    await turn("signupsOpen", true);
    expect((await ann.ask("GET /api/cloud/offer")).signupsOpen).toBe(true);
  });

  test("stops every job, link and sale on the very next request, and opens again what was open", async () => {
    const { url } = await ann.ask("POST /api/cloud/checkout", { item: "Studio" });
    await tellAll(shop, shop.stripe.pay(sessionOf(url)).messages);
    expect(await work()).toBe("done");
    expect(await codeOf(linksAllowed(shop.cloud.env, ann.id, now()))).toBe("done");

    expect(await turn("stopped", true)).toMatchObject({ stopped: true, linksOpen: true, speakingOpen: true, signupsOpen: true });
    expect(await work()).toBe("STOPPED");
    expect(await codeOf(linksAllowed(shop.cloud.env, ann.id, now()))).toBe("STOPPED");
    expect(await onSale()).toEqual([]);
    expect(await ann.refusal("POST /api/cloud/checkout", { item: "TopUp10" })).toBe("NOT_OPEN");
    expect(await ann.refusal("POST /api/cloud/portal")).toBe("done");

    await turn("stopped", true);
    await turn("stopped", false);
    expect(await onSale()).toEqual(["Link", "Starter", "Creator", "Studio", "TopUp10", "TopUp25"]);
    expect([await work(), await work(), await work()]).toEqual(["done", "done", "done"]);
    expect(await work()).toBe("BUSY");
  });

  test("shows what came in, went back and was used, and keeps one limit for the whole day", async () => {
    const ben = await visitor(shop.cloud, "ben");
    const { url } = await whileOnAPlan(shop.cloud, ben.id, "TopUp10", () => ben.ask("POST /api/cloud/checkout", { item: "TopUp10" }));
    const { payment, messages } = shop.stripe.pay(sessionOf(url));
    await tellAll(shop, [...messages, ...shop.stripe.refund(payment.id, 250)]);
    const held = await run(hold(shop.cloud.env.DB, { ...job(1_000), accountId: ben.id }, now()));
    await run(finish(shop.cloud.env.DB, held, 900, now()));
    expect(await owner.ask("GET /api/cloud/desk")).toMatchObject({
      accounts: 3,
      paidIn: 49_000_000,
      takenOut: 2_500_000,
      used: 90_000,
      dayTotal: 130_000,
      dayLimit: 200_000_000,
    });
    expect((await owner.ask("POST /api/cloud/desk/day-limit", { micros: 130_000 })).dayLimit).toBe(130_000);
    expect(await codeOf(hold(shop.cloud.env.DB, { ...job(1), accountId: ben.id }, now()))).toBe("HOUSE_LIMIT");
    for (const micros of [-1, 0.5, "5", null, 2 ** 60]) {
      expect(await owner.refusal("POST /api/cloud/desk/day-limit", { micros })).toBe("BAD_REQUEST");
    }
    expect((await owner.ask("POST /api/cloud/desk/day-limit", { micros: 200_000_000 })).dayLimit).toBe(200_000_000);
  });

  test("holds one account and nobody else, and only the owner can touch the desk", async () => {
    const cat = await visitor(shop.cloud, "cat");
    await owner.ask("POST /api/cloud/desk/freeze", { email: " Cat@Example.com ", frozen: true });
    await owner.ask("POST /api/cloud/desk/freeze", { email: "cat@example.com", frozen: true });
    expect(await wallet(cat)).toMatchObject({ frozen: true });
    expect(await cat.refusal("POST /api/cloud/checkout", { item: "TopUp10" })).toBe("FROZEN");
    expect(await wallet(ann)).toMatchObject({ frozen: false });
    await owner.ask("POST /api/cloud/desk/freeze", { email: "cat@example.com", frozen: false });
    expect(await cat.refusal("POST /api/cloud/checkout", { item: "Starter" })).toBe("done");
    expect(await owner.refusal("POST /api/cloud/desk/freeze", { email: "nobody@example.com", frozen: true })).toBe("NOT_FOUND");
    expect(await owner.refusal("POST /api/cloud/desk/freeze", { email: "cat@example.com", frozen: "yes" })).toBe("BAD_REQUEST");
    expect(await owner.refusal("POST /api/cloud/desk/switch", { name: "constructor", on: true })).toBe("BAD_REQUEST");
    for (const call of [
      "GET /api/cloud/desk",
      "POST /api/cloud/desk/switch",
      "POST /api/cloud/desk/day-limit",
      "POST /api/cloud/desk/freeze",
      "POST /api/cloud/desk/done",
    ] as const) {
      const asks = { name: "stopped", on: true, micros: 0, email: "ann@example.com", frozen: true, id: "mail-1" };
      expect(await cat.refusal(call, asks)).toBe("NOT_FOUND");
    }
    expect(await owner.ask("GET /api/cloud/desk")).toMatchObject({ stopped: false, dayLimit: 200_000_000 });
  });
});

// spec/cloud/money.md, "Story: Pay first, then use / Daily limits, the customer's stop and the owner's freeze refuse new work at once"
describe("A customer's own stop and limit", () => {
  test("refuses the next job, takes no money, and never allows more than $25 a day", async () => {
    const dan = await visitor(shop.cloud, "dan");
    const { url } = await whileOnAPlan(shop.cloud, dan.id, "TopUp25", () => dan.ask("POST /api/cloud/checkout", { item: "TopUp25" }));
    await tellAll(shop, shop.stripe.pay(sessionOf(url)).messages);
    const mine = (units: number) => codeOf(hold(shop.cloud.env.DB, { ...job(units), accountId: dan.id }, now()));

    expect(await dan.ask("POST /api/cloud/wallet/stopped", { stopped: true })).toMatchObject({ stopped: true, left: 25_000_000 });
    expect(await dan.ask("POST /api/cloud/wallet/stopped", { stopped: true })).toMatchObject({ stopped: true });
    expect(await mine(1)).toBe("STOPPED");
    expect(await dan.ask("POST /api/cloud/wallet/stopped", { stopped: false })).toMatchObject({ stopped: false });

    expect(await dan.ask("POST /api/cloud/wallet/day-limit", { micros: 10_000 })).toMatchObject({ dayLimit: 10_000, dayLimitToday: 10_000 });
    expect(await mine(101)).toBe("DAY_LIMIT");
    expect(await mine(100)).toBe("done");
    expect(await mine(1)).toBe("DAY_LIMIT");
    for (const micros of [25_000_001, -1, 0.5, "3000", null]) {
      expect(await dan.refusal("POST /api/cloud/wallet/day-limit", { micros })).toBe("BAD_REQUEST");
    }
    expect(await dan.refusal("POST /api/cloud/wallet/stopped", { stopped: "no" })).toBe("BAD_REQUEST");
    expect(await dan.ask("POST /api/cloud/wallet/day-limit", { micros: 25_000_000 })).toMatchObject({
      dayLimit: 25_000_000,
      dayLimitToday: 10_000_000,
      usedToday: 10_000,
      held: 10_000,
      left: 24_990_000,
    });
    expect((await wallet(dan)).lines.map((line) => line.kind)).toEqual(["setting", "hold", "setting", "setting", "setting", "payment"]);
  });

  test("can be changed 30 times in ten minutes and not without end, and stop always works", async () => {
    const fin = await visitor(shop.cloud, "fin");
    const answers = [];
    for (let turn = 0; turn < 31; turn += 1) {
      answers.push(
        turn % 2 === 0
          ? await fin.refusal("POST /api/cloud/wallet/day-limit", { micros: 1_000 + turn })
          : await fin.refusal("POST /api/cloud/wallet/stopped", { stopped: false }),
      );
    }
    expect(answers).toEqual([...Array.from({ length: 30 }, () => "done"), "TOO_OFTEN"]);
    expect(await fin.refusal("POST /api/cloud/wallet/stopped", { stopped: false })).toBe("TOO_OFTEN");
    for (let turn = 0; turn < 3; turn += 1) {
      expect(await fin.ask("POST /api/cloud/wallet/stopped", { stopped: true })).toMatchObject({ stopped: true });
    }
    expect((await wallet(fin)).lines.filter((line) => line.kind === "setting")).toHaveLength(16);
  });
});
