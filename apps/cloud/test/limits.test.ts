// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"; spec/cloud/money.md, "Story: Pay first, then use"
import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { AccountView, Links, Plans } from "@bluebox/core";
import { forgetOldMarks } from "../src/access/marks.vibe";
import { boxOf } from "../src/links/links.vibe";
import { writingOnlyChanges } from "../src/links/platform.ts";
import { LinkBook, monthOf } from "../src/links/book.vibe";
import { OWNER_EMAIL, run } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { FakeStripe, type StripeMessage } from "./fake-stripe.ts";
import { FakeComputer, StubbornComputer, startOpenCloud, type OpenCloud } from "./home.ts";
import { Visitor } from "./people.ts";
import { NOBODY_SPEAKS, sessionOf, whileOnAPlan } from "./shop.ts";

const BACK = "http://127.0.0.1:9/back";
const USUAL = ["VoiceRead", "VoiceSpeak", "VoiceTranscribe", "CallRehearse"] as const;

let cloud: OpenCloud;
let stripe: FakeStripe;
let mail: FakeMail;
let owner: Visitor;
let visitors = 0;

interface Linked {
  readonly who: Visitor;
  readonly account: AccountView;
  readonly key: string;
  readonly payment: string;
  readonly linkId: string;
  readonly address: string;
  readonly socket: string;
  readonly boxKey: string;
}

beforeAll(async () => {
  stripe = new FakeStripe();
  await stripe.start();
  mail = await startMail();
  cloud = await startOpenCloud({ ...stripe.vars(), ...NOBODY_SPEAKS, CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" });
  owner = await enter(OWNER_EMAIL);
}, 60_000);

beforeEach(async () => {
  await cloud.env.DB.prepare("UPDATE desk SET stopped = 0, links_open = 1, speaking_open = 1, signups_open = 1").run();
});

afterAll(async () => {
  await cloud.close();
  await Promise.all([stripe.stop(), mail.close()]);
});

async function enter(email: string): Promise<Visitor> {
  await cloud.env.DB.prepare("UPDATE desk SET signups_open = 1").run();
  visitors += 1;
  const who = new Visitor(cloud, `198.51.100.${String(visitors)}`, cloud.address);
  await who.enter(mail, email);
  return who;
}

async function tell(messages: readonly StripeMessage[]): Promise<void> {
  for (const message of messages) {
    const body = JSON.stringify(message);
    const headers = { "stripe-signature": stripe.signature(body) };
    expect((await fetch(`${cloud.address}/stripe/webhook`, { method: "POST", body, headers })).status).toBe(200);
  }
}

async function buy(who: Visitor, item: Plans.Item): Promise<string> {
  const { id } = (await who.ask("GET /api/cloud/account")).body;
  const { url } = await whileOnAPlan(cloud, id, item, async () => (await who.ask("POST /api/cloud/checkout", { item })).body);
  const { payment, messages } = stripe.pay(sessionOf(url));
  await tell(messages);
  return payment.id;
}

async function claim(code: string): Promise<{ readonly key: string; readonly socket: string }> {
  const response = await fetch(`${cloud.address}/api/cloud/links/claim`, { method: "POST", body: JSON.stringify({ code }) });
  expect(response.status).toBe(200);
  return (await response.json()) as { readonly key: string; readonly socket: string };
}

async function makeLink(who: Visitor, project: string) {
  const made = await who.ask("POST /api/cloud/projects/:id/links", { name: "Home" }, { id: project });
  expect(made.error).toBe("");
  const link = made.body.account.projects[0]?.links.at(-1);
  return { linkId: link?.id ?? "", address: link?.address ?? "", code: made.body.code };
}

async function newLinked(name: string): Promise<Linked> {
  const who = await enter(`${name}@example.com`);
  const account = (await who.ask("GET /api/cloud/account")).body;
  const project = account.projects[0]?.id ?? "";
  const payment = await buy(who, "Link");
  const { key } = (await who.ask("POST /api/cloud/projects/:id/keys", { name: "Robot" }, { id: project })).body;
  const { linkId, address, code } = await makeLink(who, project);
  const claimed = await claim(code);
  return { who, account, key, payment, linkId, address, socket: claimed.socket, boxKey: claimed.key };
}

async function viewLink(who: Visitor) {
  return (await who.ask("GET /api/cloud/account")).body.projects[0]?.links[0];
}

async function online(linked: Pick<Linked, "who" | "socket" | "boxKey">): Promise<FakeComputer> {
  const computer = new FakeComputer(linked.socket, linked.boxKey);
  expect(await computer.hello()).toBe(101);
  await expect.poll(async () => (await viewLink(linked.who))?.status).toBe("LinkOnline");
  return computer;
}

const VOICES = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "voice_list", arguments: {} } });

async function use(address: string, key: string): Promise<string> {
  const headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };
  const response = await fetch(address, { method: "POST", headers, body: VOICES });
  const body = await response.text();
  return response.ok ? "passed" : (/"error":"([A-Z_]+)"/.exec(body)?.[1] ?? String(response.status));
}

const flip = (name: "stopped" | "linksOpen", on: boolean) => owner.ask("POST /api/cloud/desk/switch", { name, on });

describe("A connected computer", () => {
  test.each([
    ["Stop everything", "STOPPED", () => flip("stopped", true)],
    ["closed links", "NOT_OPEN", () => flip("linksOpen", false)],
    ["a hold", "FROZEN", ({ who: _ }: Linked, email: string) => owner.ask("POST /api/cloud/desk/freeze", { email, frozen: true })],
    ["a refund", "NO_PLAN", ({ payment }: Linked) => tell(stripe.refund(payment, 500))],
    ["a dispute", "FROZEN", ({ payment }: Linked) => tell(stripe.dispute(payment))],
  ] as const)("is hung up by %s, and nobody else is", async (what, refusal, cut) => {
    const name = what.replaceAll(" ", "-").toLowerCase();
    const linked = await newLinked(name);
    const other = await newLinked(`beside-${name}`);
    const [computer, beside] = [await online(linked), await online(other)];
    await cut(linked, `${name}@example.com`);
    await expect.poll(() => computer.hungUp).toBe(1000);
    expect(computer.said).toEqual(["closing"]);
    expect((await viewLink(linked.who))?.status).toBe("LinkOffline");
    expect(await new FakeComputer(linked.socket, linked.boxKey).hello()).toBeGreaterThanOrEqual(400);
    expect(await use(linked.address, linked.key)).toBe(refusal);
    if (refusal === "STOPPED" || refusal === "NOT_OPEN") {
      await expect.poll(() => beside.hungUp).toBe(1000);
      await flip("stopped", false);
      await flip("linksOpen", true);
      expect(await use(other.address, other.key)).toBe("OFFLINE");
      const again = await online(linked);
      expect(await use(linked.address, linked.key)).toBe("passed");
      again.leave();
    } else {
      expect(beside.hungUp).toBeUndefined();
      expect(await use(other.address, other.key)).toBe("passed");
    }
    beside.leave();
  }, 30_000);

  test("is found again by the timer when a message about the end of its plan never came", async () => {
    const linked = await newLinked("late");
    const computer = await online(linked);
    const db = cloud.env.DB;
    for (const table of ["plans", "payments"]) {
      await db.prepare(`UPDATE ${table} SET paid_until = 1 WHERE account_id = ?`).bind(linked.account.id).run();
    }
    const runTheClock = async () => {
      expect((await cloud.server.getWorker().scheduled({ cron: "*/5 * * * *" })).outcome).toBe("ok");
    };
    await runTheClock();
    await expect.poll(() => computer.said).toEqual(["closing"]);
    const connectedAt = () => db.prepare("SELECT connected_at AS at FROM links WHERE id = ?").bind(linked.linkId).first<{ at: number | null }>();
    expect((await connectedAt())?.at).not.toBeNull();
    await db.prepare("UPDATE links SET connected_at = connected_at - 120 WHERE id = ?").bind(linked.linkId).run();
    await runTheClock();
    expect((await connectedAt())?.at).toBeNull();
  }, 30_000);

  test("may change what it allows now and then, and is hung up when it does nothing else", async () => {
    const linked = await newLinked("chatty");
    const calm = await online(linked);
    calm.say({ type: "hello", version: "test", allowed: ["VoiceRead", "PolicyRead"] });
    await expect.poll(async () => (await viewLink(linked.who))?.allowed).toEqual(["VoiceRead", "PolicyRead"]);
    expect(await use(linked.address, linked.key)).toBe("passed");
    expect(calm.hungUp).toBeUndefined();
    for (let turn = 0; turn < 40; turn += 1) {
      calm.say({ type: "hello", version: "test", allowed: turn % 2 === 0 ? [] : [...USUAL] });
    }
    await expect.poll(() => calm.hungUp).toBe(1008);
    const back = await online(linked);
    expect(await use(linked.address, linked.key)).toBe("passed");
    back.leave();
  }, 30_000);

  test("that was replaced cannot throw the new one off the link, and is dropped when it goes on talking", async () => {
    const linked = await newLinked("lost-laptop");
    const old = new StubbornComputer(linked.socket, linked.boxKey);
    old.hello([...USUAL]);
    await expect.poll(async () => (await viewLink(linked.who))?.status).toBe("LinkOnline");
    const { code } = (await linked.who.ask("POST /api/cloud/links/:id/code", undefined, { id: linked.linkId })).body;
    const fresh = await claim(code);
    const now = await online({ who: linked.who, socket: fresh.socket, boxKey: fresh.key });
    old.hello([]);
    old.hello([]);
    expect(await use(linked.address, linked.key)).toBe("passed");
    expect(now.said).toEqual([]);
    expect((await viewLink(linked.who))?.allowed).toEqual([...USUAL]);
    for (let turn = 0; turn < 40; turn += 1) old.hello([]);
    await expect.poll(() => old.gone, { timeout: 5_000 }).toBe(true);
    const back = await online({ who: linked.who, socket: fresh.socket, boxKey: fresh.key });
    expect(await use(linked.address, linked.key)).toBe("passed");
    back.leave();
    old.leave();
  }, 30_000);
});

describe("The month of an account", () => {
  test("goes on where it was when a link is removed and made again, claimed or not", async () => {
    const linked = await newLinked("again");
    const project = linked.account.projects[0]?.id ?? "";
    const computer = await online(linked);
    for (let turn = 0; turn < 3; turn += 1) expect(await use(linked.address, linked.key)).toBe("passed");
    await linked.who.ask("DELETE /api/cloud/links/:id", undefined, { id: linked.linkId });
    await expect.poll(() => computer.said).toEqual(["removed"]);

    const unclaimed = await makeLink(linked.who, project);
    await linked.who.ask("DELETE /api/cloud/links/:id", undefined, { id: unclaimed.linkId });
    const second = await makeLink(linked.who, project);
    const claimed = await claim(second.code);
    const at = { who: linked.who, socket: claimed.socket, boxKey: claimed.key };
    (await online(at)).leave();
    expect(await viewLink(linked.who)).toMatchObject({ requestsThisMonth: 3, minutesThisMonth: expect.any(Number) as number });
    expect((await viewLink(linked.who))?.minutesThisMonth).toBeGreaterThan(0);

    await linked.who.ask("DELETE /api/cloud/links/:id", undefined, { id: second.linkId });
    await cloud.env.DB.prepare("UPDATE link_use SET requests = 99999 WHERE account_id = ?").bind(linked.account.id).run();
    const third = await makeLink(linked.who, project);
    const last = await claim(third.code);
    const full = await online({ who: linked.who, socket: last.socket, boxKey: last.key });
    expect(await use(third.address, linked.key)).toBe("passed");
    expect(await use(third.address, linked.key)).toBe("LINK_LIMIT");
    full.leave();
  }, 30_000);

  test("is a new one for everybody on the first of the next month", async () => {
    const linked = await newLinked("new-month");
    await linked.who.ask("DELETE /api/cloud/links/:id", undefined, { id: linked.linkId });
    const thisMonth = monthOf(Math.floor(Date.now() / 1000));
    await cloud.env.DB.prepare("INSERT INTO link_use VALUES (?, ?, 100000, 10000)").bind(linked.account.id, thisMonth - 1).run();
    const next = await makeLink(linked.who, linked.account.projects[0]?.id ?? "");
    const claimed = await claim(next.code);
    const computer = await online({ who: linked.who, socket: claimed.socket, boxKey: claimed.key });
    expect(await use(next.address, linked.key)).toBe("passed");
    expect(await viewLink(linked.who)).toMatchObject({ requestsThisMonth: 1 });
    computer.leave();
  }, 30_000);

  test("costs one write for a request, and none for a hello that changes nothing", () => {
    const kept = new Map<string, unknown>();
    let writes = 0;
    const kv = {
      get: (name: string) => structuredClone(kept.get(name)),
      put: (name: string, value: unknown) => {
        writes += 1;
        kept.set(name, structuredClone(value));
      },
      delete: (name: string) => kept.delete(name),
    };
    const book = new LinkBook(writingOnlyChanges(kv as unknown as Parameters<typeof writingOnlyChanges>[0]), () => true);
    const count = (work: () => void) => {
      const before = writes;
      work();
      return writes - before;
    };
    const agent = { id: "key_1", name: "Robot", permissions: USUAL as readonly Links.Permission[], byKey: true };
    expect(count(() => book.welcome([...USUAL]))).toBe(1);
    expect(count(() => book.welcome([...USUAL]))).toBe(0);
    expect(count(() => book.welcome(["VoiceRead"]))).toBe(1);
    book.welcome([...USUAL]);
    book.pass(agent, "VoiceRead", 1_800_000_000);
    expect(count(() => book.pass(agent, "VoiceRead", 1_800_000_001))).toBe(1);
    expect(count(() => book.countUse(agent.id, 1_800_000_001))).toBe(0);
  });
});

// spec/cloud/desk.md, "Story: Stop everything with one switch / Everything starts closed, and stopping refuses all new work without touching the other switches"
test("The clean-up hangs up everybody whose plan is over, also when the wallet of one of them is damaged", async () => {
  const linked = [await newLinked("torn-1"), await newLinked("torn-2"), await newLinked("torn-3")];
  const computers: FakeComputer[] = [];
  for (const one of linked) computers.push(await online(one));
  const [first, torn, last] = linked.map(({ account }) => account.id);
  const { DB: db } = cloud.env;
  await db.prepare("UPDATE links SET connected_at = connected_at - 600").run();
  await db.prepare("UPDATE plans SET paid_until = 1 WHERE account_id IN (?, ?, ?)").bind(first ?? "", torn ?? "", last ?? "").run();
  await db.prepare("INSERT OR IGNORE INTO wallets (account_id, state, seq) VALUES (?, '{}', 1)").bind(torn ?? "").run();
  await db.prepare("UPDATE wallets SET state = '{\"payments\":[\"torn\"],\"holds\":[\"torn\"]}' WHERE account_id = ?").bind(torn ?? "").run();
  const tidy = async () => (await cloud.server.getWorker().scheduled({ cron: "*/5 * * * *" })).outcome;
  const notes = async () => (await owner.ask("GET /api/cloud/desk")).body.attention.map(({ id }) => id).filter((id) => id.startsWith("job:"));
  expect(await tidy()).toBe("exception");
  await expect.poll(() => [computers[0]?.hungUp, computers[2]?.hungUp]).toEqual([1000, 1000]);
  expect(await notes()).toEqual([]);
  expect([await tidy(), await notes()]).toEqual(["exception", []]);
  expect([await tidy(), await notes()]).toEqual(["exception", ["job:links"]]);
  await db.prepare("DELETE FROM wallets WHERE account_id = ?").bind(torn ?? "").run();
  expect([await tidy(), await notes()]).toEqual(["ok", []]);
  await expect.poll(() => computers[1]?.hungUp).toBe(1000);
}, 40_000);

describe("A request over a link", () => {
  test("that was opened before Stop everything or a hold does not pass after it", async () => {
    const linked = await newLinked("slow");
    const computer = await online(linked);
    const { hostname, port, pathname } = new URL(linked.address);
    const begin = () => {
      const headers = { authorization: `Bearer ${linked.key}`, "content-type": "application/json", "content-length": VOICES.length };
      let request: http.ClientRequest | undefined;
      const answer = new Promise<string>((resolve) => {
        request = http.request({ host: hostname, port, path: pathname, method: "POST", headers }, (response) => {
          let body = "";
          response.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
          response.on("end", () => resolve(/"error":"([A-Z_]+)"/.exec(body)?.[1] ?? "passed"));
        });
      });
      request?.write(VOICES.slice(0, 10));
      return { answer, finish: () => request?.end(VOICES.slice(10)) };
    };
    const honest = begin();
    honest.finish();
    expect(await honest.answer).toBe("passed");

    const early = [begin(), begin(), begin()];
    await expect.poll(() => early.length).toBe(3);
    await new Promise((resolve) => http.get(`${cloud.address}/api/cloud/offer`, (response) => response.resume().on("end", resolve)));
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 1").run();
    for (const request of early) request.finish();
    expect(await Promise.all(early.map((request) => request.answer))).toEqual(["STOPPED", "STOPPED", "STOPPED"]);
    expect(computer.asks).toHaveLength(1);
    computer.leave();
  }, 30_000);
});

function knocker(linked: Linked) {
  const box = boxOf(cloud.env, linked.linkId);
  const at = {
    resource: linked.address,
    issuer: `${cloud.address}/oauth/${linked.linkId}`,
    approvalPage: `${cloud.address}/approve/${linked.linkId}-`,
  };
  const authorize = (clientId: string) =>
    box.signIn(at, {
      method: "GET",
      pathname: "/oauth/authorize",
      searchParams: {
        client_id: clientId,
        redirect_uri: BACK,
        response_type: "code",
        code_challenge: "x".repeat(43),
        code_challenge_method: "S256",
      },
      headers: {},
      rawBody: "",
    });
  return {
    register: async (name: string) => {
      const answer = await box.signIn(at, {
        method: "POST",
        pathname: "/oauth/register",
        searchParams: {},
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({ client_name: name, redirect_uris: [BACK] }),
      });
      return { status: answer?.status, id: (JSON.parse(String(answer?.body)) as { readonly client_id?: string }).client_id ?? "" };
    },
    authorize,
    allow: (asked: Awaited<ReturnType<typeof authorize>>) =>
      box.answerAsk(at, (asked?.headers?.location ?? "").split("-").slice(1).join("-"), true),
  };
}

describe("Agents that knock on a link", () => {
  test("cannot fill it up: old knocks make room for a new agent, and an approved agent stays", async () => {
    const { register, authorize, allow } = knocker(await newLinked("popular"));
    const known = await register("Known");
    expect(await allow(await authorize(known.id))).toContain("code=");
    for (let turn = 0; turn < 300; turn += 1) expect((await register(`Flood ${String(turn)}`)).status, String(turn)).toBe(201);
    const late = await register("New and honest");
    expect((await authorize(late.id))?.status).toBe(302);
    expect((await authorize(known.id))?.status).toBe(302);
  }, 60_000);

  test("cannot keep others out with open questions: the oldest question makes room, and an approved agent stays", async () => {
    const linked = await newLinked("besieged");
    const { register, authorize, allow } = knocker(linked);
    const known = await register("Known");
    expect(await allow(await authorize(known.id))).toContain("code=");
    for (let turn = 0; turn < 256; turn += 1) {
      const { status, id } = await register(`Siege ${String(turn)}`);
      expect([status, (await authorize(id))?.status], String(turn)).toEqual([201, 302]);
    }
    const honest = await register("New and honest");
    expect(honest.status).toBe(201);
    const question = await authorize(honest.id);
    expect(question?.status).toBe(302);

    const pushy = await register("Pushy");
    for (let turn = 0; turn < 200; turn += 1) expect((await authorize(pushy.id))?.status, String(turn)).toBe(302);
    expect(await allow(question)).toContain("code=");
    for (let turn = 0; turn < 100; turn += 1) expect((await authorize(pushy.id))?.status, String(turn)).toBe(302);
    const late = await register("Late and honest");
    expect(await allow(await authorize(late.id))).toContain("code=");
    expect(await allow(await authorize(known.id))).toContain("code=");
    expect((await viewLink(linked.who))?.agents.map(({ name }) => name).sort()).toEqual(["Known", "Late and honest", "New and honest"]);
  }, 120_000);

  test("are counted for each visitor and link, so one stranger cannot keep knocking", async () => {
    const linked = await newLinked("knocked");
    const knock = async (address: string, name = "Knock") => {
      const response = await fetch(`${cloud.address}/oauth/${linked.linkId}/register`, {
        method: "POST",
        headers: { "cf-connecting-ip": address },
        body: JSON.stringify({ client_name: name, redirect_uris: [BACK] }),
      });
      await response.arrayBuffer();
      return response.status;
    };
    const answers = [];
    for (let turn = 0; turn < 32; turn += 1) answers.push(await knock("203.0.113.200"));
    expect(answers.filter((status) => status === 201)).toHaveLength(30);
    expect(answers.at(-1)).toBe(429);
    expect(await knock("203.0.113.201")).toBe(201);
    expect(await knock("203.0.113.201", "x".repeat(9_000))).toBe(413);
  }, 30_000);
});

test("A second link says that the plan has one, and that it is in use", async () => {
  const linked = await newLinked("second");
  const again = await linked.who.ask("POST /api/cloud/projects/:id/links", { name: "Two" }, { id: linked.account.projects[0]?.id ?? "" });
  expect(again).toMatchObject({
    error: "NO_PLAN",
    body: { message: "Your plan has one link, and you are using it. Remove it to make a new one." },
  });
}, 30_000);

// spec/cloud/money.md, "Story: Pay first, then use / A hold or a debt comes back with the person"
describe("A person who deletes an account and comes back", () => {
  const db = () => cloud.env.DB;
  const leave = async (who: Visitor) => expect((await who.ask("DELETE /api/cloud/account")).status).toBe(200);
  const back = async (email: string) => {
    await db().prepare("DELETE FROM tries").run();
    return enter(email);
  };
  const frozen = async (who: Visitor) => (await who.ask("GET /api/cloud/wallet")).body.frozen;
  const notes = async () => (await owner.ask("GET /api/cloud/desk")).body.attention.map(({ id }) => id);
  const mark = async (accountId: string) =>
    (await db().prepare("SELECT email_mark AS mark FROM accounts WHERE id = ?").bind(accountId).first<{ mark: string | null }>())?.mark;

  test("finds the hold again after a lost dispute, until the owner lifts it", async () => {
    const mallory = await enter("mallory@example.com");
    const before = (await mallory.ask("GET /api/cloud/account")).body.id;
    const payment = await buy(mallory, "TopUp10");
    await tell(stripe.dispute(payment));
    await tell([stripe.decide(payment, "lost")]);
    expect(await frozen(mallory)).toBe(true);
    await leave(mallory);
    expect(await mark(before)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify((await db().prepare("SELECT * FROM accounts").all()).results)).not.toContain("mallory");

    const again = await back("mallory@example.com");
    const after = (await again.ask("GET /api/cloud/account")).body.id;
    expect(after).not.toBe(before);
    expect(await frozen(again)).toBe(true);
    expect((await again.ask("POST /api/cloud/checkout", { item: "TopUp10" })).error).toBe("FROZEN");
    expect(await notes()).toContain(`${after}:back`);
    expect((await owner.ask("GET /api/cloud/desk")).body.held).toContainEqual({ email: "mallory@example.com", voices: 0 });

    await owner.ask("POST /api/cloud/desk/freeze", { email: "mallory@example.com", frozen: false });
    expect(await notes()).not.toContain(`${after}:back`);
    await buy(again, "TopUp10");
    expect(await frozen(again)).toBe(false);
  }, 30_000);

  test("is held when the dispute comes only after the new account, and starts clean when nothing is owed", async () => {
    const nora = await enter("nora@example.com");
    const payment = await buy(nora, "TopUp10");
    await leave(nora);
    const again = await back("nora@example.com");
    expect(await frozen(again)).toBe(false);
    await buy(again, "TopUp10");
    await tell(stripe.dispute(payment));
    expect(await frozen(again)).toBe(true);

    const free = await enter("never-paid@example.com");
    const { id } = (await free.ask("GET /api/cloud/account")).body;
    await leave(free);
    expect(await mark(id)).toBeNull();
    expect(await frozen(await back("never-paid@example.com"))).toBe(false);
  }, 30_000);

  test("is forgotten after 180 days, unless there is still a hold", async () => {
    const [olga, pete] = [await enter("olga@example.com"), await enter("pete@example.com")];
    const ids = [(await olga.ask("GET /api/cloud/account")).body.id, (await pete.ask("GET /api/cloud/account")).body.id] as const;
    await buy(olga, "TopUp10");
    await buy(pete, "TopUp10");
    await owner.ask("POST /api/cloud/desk/freeze", { email: "pete@example.com", frozen: true });
    await leave(olga);
    await leave(pete);
    const midnight = (Math.floor(Date.now() / 86_400_000) + 179) * 86_400;
    await run(forgetOldMarks(cloud.env.DB, midnight));
    expect(await mark(ids[0])).not.toBeNull();
    await run(forgetOldMarks(cloud.env.DB, midnight + 86_400));
    expect(await mark(ids[0])).toBeNull();
    expect(await mark(ids[1])).not.toBeNull();
  }, 30_000);

  // spec/cloud/desk.md, "Story: Stop everything with one switch / Everything starts closed, and stopping refuses all new work without touching the other switches"
  test("is forgotten also when the wallet of another old account is damaged, and that one is tried again until it is repaired", async () => {
    const names = ["rosa", "sven", "tess"] as const;
    const ids: string[] = [];
    for (const name of names) {
      const who = await enter(`${name}@example.com`);
      ids.push((await who.ask("GET /api/cloud/account")).body.id);
      await buy(who, "TopUp10");
      await leave(who);
    }
    const setUsed = "UPDATE wallets SET state = json_set(state, '$.used', ?) WHERE account_id = ?";
    const marked = async () => Promise.all(ids.map(async (id) => (await mark(id)) !== null));
    await db().prepare(setUsed).bind(-5, ids[1] ?? "").run();
    const anHourAfterMidnight = (Math.floor(Date.now() / 86_400_000) + 180) * 86_400 + 3_600;
    await expect(run(forgetOldMarks(db(), anHourAfterMidnight))).rejects.toThrow("An old account was not forgotten: 1 of");
    expect(await marked()).toEqual([false, true, false]);
    await expect(run(forgetOldMarks(db(), anHourAfterMidnight + 300))).rejects.toThrow("An old account was not forgotten: 1 of");
    await db().prepare(setUsed).bind(0, ids[1] ?? "").run();
    await run(forgetOldMarks(db(), anHourAfterMidnight + 600));
    expect(await marked()).toEqual([false, false, false]);
  }, 40_000);
});
