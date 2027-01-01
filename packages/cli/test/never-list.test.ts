// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Somebody who says never to call again is not called again"
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Policy } from "@bluebox/core";
import { openBlueboxStore, type ApprovalDesk, type ApprovalSubject, type BlueboxStoreHandle } from "@bluebox/phone";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { approveLiveDial } from "../src/context.ts";
import { saveHostedKey } from "../src/hosted.ts";
import { askingEverybody, tellWhoSaidNever } from "../src/never-list.ts";
import { withTmpDir } from "./harness.ts";

const KEY = "bbx_key_test_only_0123456789abcdef";
const SHOP = "+14155550123";
const FRIEND = "+14155550124";

type Mood = "well" | "silent" | "broken";

interface Asked {
  readonly route: string;
  readonly number: string;
  readonly key: string;
}

let server: http.Server;
let mood: Mood;
let asked: Asked[];
let list: Set<string>;

beforeEach(async () => {
  [mood, asked, list] = ["well", [], new Set()];
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString("utf8")));
    request.on("end", () => {
      const { number } = JSON.parse(body) as { readonly number: string };
      const route = request.url ?? "";
      asked.push({ route, number, key: request.headers.authorization ?? "" });
      if (mood === "silent") return;
      if (route.endsWith("/never") && mood === "well") list.add(number);
      response.writeHead(mood === "broken" ? 503 : 200, { "content-type": "application/json" });
      response.end(JSON.stringify(mood === "broken" ? { error: "NOT_OPEN", message: "This is not open yet." } : { never: list.has(number) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

function atHome(run: (store: BlueboxStoreHandle, dir: string) => Promise<void>, hasKey = true): Promise<void> {
  return withTmpDir(async (dir) => {
    if (hasKey) saveHostedKey(dir, { address: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, key: KEY });
    const store = await Effect.runPromise(openBlueboxStore({ dataDir: dir }));
    try {
      await run(store, dir);
    } finally {
      await Effect.runPromise(store.close());
    }
  });
}

const call = (destination: string): ApprovalSubject => ({ action: "call", destination, text: "Book a table.", mode: "MacContinuity", startedBy: "ThePerson" });
const own = async (store: BlueboxStoreHandle) => (await Effect.runPromise(store.policyMachine.get())).neverAgain;
const heardNever = (store: BlueboxStoreHandle, destination: string) => Effect.runPromise(store.policyMachine.send({ type: "neverCallAgain", destination }));

const inner = (store: BlueboxStoreHandle): ApprovalDesk => ({
  request: () =>
    store.policyMachine.get().pipe(
      Effect.orDie,
      Effect.map(({ neverAgain }) => ({ approved: false as const, detail: neverAgain.length === 0 ? "would call" : "said never" })),
    ),
});

describe("The list of everybody, asked before a call", () => {
  test("a number that said never to somebody else's Bluebox is not called, and stands on the list at home after that", () =>
    atHome(async (store) => {
      list.add(SHOP);
      const desk = askingEverybody(store, inner(store));
      expect(await approveLiveDial(store, desk, call(SHOP))).toMatchObject({ allowed: false, why: "never_again", detail: expect.stringContaining("never to call again") as string });
      expect([await own(store), asked]).toEqual([[SHOP], [{ route: "/v1/numbers/ask", number: SHOP, key: `Bearer ${KEY}` }]]);
      expect(await approveLiveDial(store, desk, call(SHOP))).toMatchObject({ allowed: false, why: "never_again" });
      expect(asked).toHaveLength(1);
      await tellWhoSaidNever(store);
      expect(asked).toHaveLength(1);
      expect((await Effect.runPromise(store.policyMachine.get())).auditLog.at(-1)).toMatchObject({ destination: SHOP, permitted: false });
    }));

  test("one wish asks for all its places at once, and only calls and wishes ask at all", () =>
    atHome(async (store) => {
      const desk = askingEverybody(store, inner(store));
      const places = [SHOP, FRIEND].map((number) => ({ name: number, number }));
      await Effect.runPromise(desk.request({ action: "wish", destination: "", text: "Ask for the price.", places }));
      expect(asked.map(({ number }) => number).sort()).toEqual([SHOP, FRIEND]);
      await Effect.runPromise(desk.request({ action: "stop-asking", destination: "", text: "" }));
      expect(asked).toHaveLength(2);
    }));

  test.each(["silent", "broken"] as const)("when the service is %s, the list at home decides, after at most a second and a half", (how) =>
    atHome(async (store) => {
      mood = how;
      const desk = askingEverybody(store, inner(store));
      const began = Date.now();
      expect(await Effect.runPromise(desk.request(call(FRIEND)))).toEqual({ approved: false, detail: "would call" });
      expect(Date.now() - began).toBeLessThan(Policy.askEverybodyMillis + 1_000);
      expect(await own(store)).toEqual([]);
    }));

  test("without a key nobody is asked", () =>
    atHome(async (store) => {
      expect(await Effect.runPromise(askingEverybody(store, inner(store)).request(call(FRIEND)))).toEqual({ approved: false, detail: "would call" });
      await heardNever(store, SHOP);
      await tellWhoSaidNever(store);
      expect(asked).toEqual([]);
    }, false));
});

describe("What was heard at home, told to everybody", () => {
  test("goes to the service once, and again later when it did not arrive", () =>
    atHome(async (store, dir) => {
      await heardNever(store, SHOP);
      mood = "broken";
      await tellWhoSaidNever(store);
      expect([asked.length, list.size]).toEqual([1, 0]);
      mood = "well";
      await tellWhoSaidNever(store);
      await tellWhoSaidNever(store);
      expect([asked.length, [...list]]).toEqual([2, [SHOP]]);
      await heardNever(store, FRIEND);
      await tellWhoSaidNever(store);
      expect([[...list], asked.at(-1)?.route]).toEqual([[SHOP, FRIEND], "/v1/numbers/never"]);
      expect(dir).toBe(store.dataDir);
    }));
});
