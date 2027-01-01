// spec/cloud/free.md, "Story: Try one real call before I pay"; spec/core/plans.md, "Story: See what hosting costs / The first call is free, and after it a plan pays"
import { createHash } from "node:crypto";
import { FREE_CALL_HEADER, Plans, type FreeCallView } from "@bluebox/core";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { answerSeconds, goodbyeSeconds, mostFreeMicros, mostTries, noWordsSeconds, readySeconds } from "../gen/cloud__free.ts";
import { tidyFree } from "../src/free/free.vibe";
import { watchMoney } from "../src/watch/money.vibe";
import { Caller } from "./caller.ts";
import { OWNER_EMAIL, run } from "./cloud.ts";
import { brainVars, startCerebras, type FakeCerebras } from "./fake-cerebras.ts";
import { CARTESIA_KEY, cartesiaVars, startCartesia, type FakeCartesia } from "./fake-cartesia.ts";
import { INK, letSocketsOut, quiet, spoken, startEars, type FakeEars } from "./fake-ears.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { startOpenCloud, type OpenCloud } from "./home.ts";
import { Visitor } from "./people.ts";
import { giveMoney, givePlan, makeVoice } from "./voice.ts";
import { oneDoor } from "./whole-call-ears.ts";

const PATIENT = { timeout: 8_000, interval: 20 } as const;
const RAW = { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 };
const keepSocketsIn = letSocketsOut();

let cloud: OpenCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let cartesia: FakeCartesia;
let brain: FakeCerebras;
let ink: FakeEars;
let door: Awaited<ReturnType<typeof oneDoor>>;
let owner: Visitor;
let people = 0;

beforeAll(async () => {
  [mail, speech, cartesia, brain, ink] = await Promise.all([startMail(), startSpeech(), startCartesia(), startCerebras(), startEars(INK)]);
  door = await oneDoor(cartesia.url, ink.url);
  cloud = await startOpenCloud({
    CLOUD_MAIL_API: mail.url,
    CLOUD_MAIL_FROM: "codes@example.com",
    ...voiceVars(speech),
    ...cartesiaVars(cartesia),
    ...brainVars(brain),
    CLOUD_VOICE_API: door.url,
    CLOUD_VOICE_KEY: CARTESIA_KEY,
  });
  owner = new Visitor(cloud, "203.0.113.1", cloud.address);
  await owner.enter(mail, OWNER_EMAIL);
}, 60_000);

afterAll(async () => {
  keepSocketsIn();
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), cartesia.close(), brain.close(), ink.close(), door.close()]);
});

beforeEach(async () => {
  cartesia.feel("well");
  brain.feel("well");
  ink.feel("well");
  const { DB: db } = cloud.env;
  await db.batch(["DELETE FROM free_work", "DELETE FROM free_calls", "DELETE FROM tries"].map((each) => db.prepare(each)));
  await db.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1, signups_open = 1, free_open = 1, free_limit = 10000000, stopped = 0").run();
});

const macOf = (name: string) => createHash("sha256").update(name).digest("hex");

interface Person {
  readonly who: Visitor;
  readonly id: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly key: string;
  readonly mac: string;
}

async function newPerson(email?: string, mac = `mac ${String(people + 1)}`): Promise<Person> {
  people += 1;
  const who = new Visitor(cloud, `198.51.100.${String(people)}`, cloud.address);
  const account = await who.enter(mail, email ?? `person${String(people)}@example.com`);
  const { key } = (await who.ask("POST /api/cloud/projects/:id/keys", { name: "My Mac" }, { id: account.projects[0]?.id ?? "" })).body;
  return { who, id: account.id, key, mac: macOf(mac), headers: { authorization: `Bearer ${key}`, [FREE_CALL_HEADER]: macOf(mac) } };
}

const errorOf = async (response: Awaited<ReturnType<OpenCloud["fetch"]>>) => {
  if (response.status === 200) {
    await response.arrayBuffer();
    return "";
  }
  return ((await response.json()) as { readonly error: string }).error;
};
const post = (path: string, headers: Person["headers"], body: unknown) => cloud.fetch(path, { method: "POST", headers: { ...headers }, body: JSON.stringify(body) });
const thinks = async ({ headers }: Pick<Person, "headers">) => errorOf(await post("/v1/chat/completions", headers, { model: "bluebox-brain", messages: [{ role: "user", content: "Hello" }] }));
const speaks = async ({ headers }: Pick<Person, "headers">, voice = "ready_skylar", transcript = "Hello") =>
  errorOf(await post("/tts/bytes", headers, { transcript, voice: { mode: "id", id: voice }, output_format: RAW }));
const isOver = async ({ headers }: Pick<Person, "headers">, reached: boolean) =>
  (await (await post("/v1/free-call/over", headers, { reached })).json()) as { readonly used: boolean; readonly tries_left: number };
const left = async ({ headers }: Pick<Person, "headers">) =>
  ((await (await cloud.fetch("/v1/left", { headers: { ...headers } })).json()) as { readonly free_call: { readonly answer: FreeCallView["answer"]; readonly tries_left: number } | null }).free_call;
const line = async ({ key, mac }: Person) => {
  const caller = new Caller(cloud.address, key, "", { [FREE_CALL_HEADER]: mac });
  expect(await caller.status).toBe(101);
  return caller;
};
const hears = async (caller: Caller) => {
  await caller.play(Buffer.concat([spoken("hello"), quiet(8)]));
  await expect.poll(() => caller.said, PATIENT).toEqual(["hello"]);
};
const row = async ({ id }: Pick<Person, "id">) =>
  cloud.env.DB.prepare("SELECT * FROM free_calls WHERE account_id = ? ORDER BY ready_at DESC, rowid DESC LIMIT 1").bind(id).first<Readonly<Record<string, number>>>();
const earlier = async ({ id }: Pick<Person, "id">, column: "ready_at" | "line_at" | "words_at", seconds: number) => {
  const before = { ready_at: "ready_at = ready_at - ?1", line_at: "line_at = line_at - ?1, ready_at = ready_at - ?1", words_at: "words_at = words_at - ?1, line_at = line_at - ?1, ready_at = ready_at - ?1" };
  await cloud.env.DB.prepare(`UPDATE free_calls SET ${before[column]} WHERE account_id = ?2 AND settled_at = 0`).bind(seconds, id).run();
};
const wordsCame = (person: Person) => expect.poll(async () => (await row(person))?.words_at ?? 0, PATIENT).toBeGreaterThan(0);

async function callsSomebody(person: Person): Promise<void> {
  expect(await thinks(person)).toBe("");
  const caller = await line(person);
  await hears(caller);
  await wordsCame(person);
  caller.tell({ type: "end" });
  expect(await caller.closed).toBe(1000);
}

describe("The first call", () => {
  test("is free for a new account without a card: it thinks, speaks with a ready voice and hears, and no wallet is touched", async () => {
    const ann = await newPerson();
    expect(await left(ann)).toEqual({ answer: "ItIsThere", tries_left: mostTries });
    await callsSomebody(ann);
    expect(await speaks(ann)).toBe("");
    expect(await cloud.env.DB.prepare("SELECT COUNT(*) AS count FROM wallet_lines WHERE account_id = ?").bind(ann.id).first()).toEqual({ count: 0 });
    const spent = (await row(ann))?.spent ?? 0;
    expect(spent).toBeGreaterThan(0);
    expect(await cloud.env.DB.prepare("SELECT SUM(cost) AS cost FROM free_work").first()).toEqual({ cost: spent });
    expect(await isOver(ann, true)).toEqual({ used: true, tries_left: 0 });
    expect([await thinks(ann), await speaks(ann), await left(ann)]).toEqual(["NO_PLAN", "NO_PLAN", { answer: "ItIsUsedUp", tries_left: 0 }]);
  }, 30_000);

  test("needs the fingerprint of a Mac, so a key alone gets nothing", async () => {
    const { headers } = await newPerson();
    expect([await thinks({ headers: { authorization: headers.authorization ?? "" } }), await thinks({ headers: { ...headers, [FREE_CALL_HEADER]: "a Mac" } })]).toEqual(["NO_PLAN", "NO_PLAN"]);
  });

  test("speaks with no own voice, and somebody with a plan pays from the plan", async () => {
    const ben = await newPerson();
    const own = await makeVoice(ben.who, speech);
    expect([await speaks(ben, own), await speaks(ben)]).toEqual(["NO_PLAN", ""]);
    const voices = (await (await cloud.fetch("/v1/voices", { headers: { ...ben.headers } })).json()) as { readonly data: readonly Readonly<Record<string, unknown>>[] };
    expect(voices.data.filter((voice) => voice.needs_plan === true).map(({ id }) => id)).toEqual([own]);
    await givePlan(cloud, ben.id, "Starter");
    await giveMoney(cloud, ben.id);
    const before = (await row(ben))?.spent;
    expect([await speaks(ben, own), await thinks(ben), await left(ben)]).toEqual(["", "", null]);
    expect((await row(ben))?.spent).toBe(before);
  });
});

// spec/cloud/free.md, "Story: Try one real call before I pay / One free call belongs to one email address and one Mac, and only a call that reached somebody uses it up"
describe("One free call", () => {
  test("is for one Mac and one mailbox, whatever account comes next, and also after the account was deleted", async () => {
    const cleo = await newPerson("cleo@example.com", "the Mac of Cleo");
    await callsSomebody(cleo);
    await isOver(cleo, true);
    const sameMac = await newPerson("other@example.com", "the Mac of Cleo");
    const sameMailbox = await newPerson("c.leo+again@example.com", "a new Mac");
    expect([await thinks(sameMac), await thinks(sameMailbox)]).toEqual(["NO_PLAN", "NO_PLAN"]);
    await cleo.who.ask("DELETE /api/cloud/account");
    expect(await thinks(await newPerson("cleo@example.com", "one more Mac"))).toBe("NO_PLAN");
    const stored = JSON.stringify((await cloud.env.DB.prepare("SELECT mail_mark, mac_mark FROM free_calls").all()).results);
    expect([stored.includes("cleo"), stored.includes(cleo.mac)]).toEqual([false, false]);
  }, 30_000);

  test("is still there when nobody was reached, and is gone after three tries", async () => {
    const dan = await newPerson();
    for (let tries = 1; tries <= mostTries; tries += 1) {
      await callsSomebody(dan);
      expect(await isOver(dan, false)).toEqual({ used: false, tries_left: mostTries - tries });
    }
    expect([await thinks(dan), await left(dan)]).toEqual(["NO_PLAN", { answer: "ItIsUsedUp", tries_left: 0 }]);
  }, 30_000);

  test("does not count a wish that was never dialed, and keeps what it cost on the same try", async () => {
    const eve = await newPerson();
    expect(await thinks(eve)).toBe("");
    const first = await row(eve);
    await earlier(eve, "ready_at", readySeconds);
    await run(tidyFree(cloud.env, Math.floor(Date.now() / 1000)));
    expect(await row(eve)).toMatchObject({ line_at: 0, reached: 0, spent: first?.spent });
    expect((await row(eve))?.settled_at).toBeGreaterThan(0);
    expect(await thinks(eve)).toBe("");
    expect(await row(eve)).toMatchObject({ id: first?.id, settled_at: 0, spent: 2 * (first?.spent ?? 0) });
    expect(await left(eve)).toEqual({ answer: "ItIsThere", tries_left: mostTries });
  });

  test("decides by itself when the Mac says nothing any more: words count, silence does not", async () => {
    const [fay, gus] = [await newPerson(), await newPerson()];
    await callsSomebody(fay);
    const silent = await line(gus);
    silent.vanish();
    await expect.poll(async () => (await row(gus))?.line_at ?? 0, PATIENT).toBeGreaterThan(0);
    await earlier(fay, "words_at", Plans.freeCallSeconds + goodbyeSeconds + answerSeconds);
    await earlier(gus, "line_at", noWordsSeconds + goodbyeSeconds + answerSeconds);
    await run(tidyFree(cloud.env, Math.floor(Date.now() / 1000)));
    expect([await row(fay), await row(gus)]).toMatchObject([{ reached: 1, held: 0 }, { reached: 0, held: 0 }]);
    expect([await thinks(fay), await left(gus)]).toEqual(["NO_PLAN", { answer: "ItIsThere", tries_left: mostTries - 1 }]);
  }, 30_000);
});

// spec/cloud/free.md, "Story: Try one real call before I pay / The three minutes begin with their first word, and the service counts them"
describe("The three minutes", () => {
  test("are told on the open line when they are over, and after the goodbye only the answer is written", async () => {
    const hal = await newPerson();
    await callsSomebody(hal);
    await earlier(hal, "words_at", Plans.freeCallSeconds - 1);
    const caller = await line(hal);
    await expect.poll(() => caller.story, PATIENT).toContain("time");
    expect([await speaks(hal), await thinks(hal)]).toEqual(["", ""]);
    caller.hangUp();
    await earlier(hal, "words_at", goodbyeSeconds);
    expect([await speaks(hal), await thinks(hal)]).toEqual(["FREE_OVER", ""]);
    const late = await cloud.fetch("/v1/audio/live", { headers: { ...hal.headers, upgrade: "websocket" } }).catch(() => undefined);
    expect(late?.status === 101).toBe(false);
    await earlier(hal, "words_at", answerSeconds);
    expect([await speaks(hal), await thinks(hal)]).toEqual(["NO_PLAN", "NO_PLAN"]);
  }, 30_000);

  test("begin with the first word and not with the ringing", async () => {
    const ida = await newPerson();
    const caller = await line(ida);
    await earlier(ida, "line_at", noWordsSeconds - 20);
    await hears(caller);
    await wordsCame(ida);
    const { words_at: wordsAt = 0 } = (await row(ida)) ?? {};
    expect(Math.abs(Date.now() / 1000 - wordsAt)).toBeLessThan(15);
    caller.hangUp();
  }, 30_000);
});

// spec/cloud/free.md, "Story: Try one real call before I pay / A free call can cost us 25 cents at most, and all free calls of a day what the owner allows"
describe("The money for free calls", () => {
  test("has a limit for each day, says when it is used up, and says something else while calls only run", async () => {
    const db = cloud.env.DB;
    const [jay, kim] = [await newPerson(), await newPerson()];
    const { dayTotal } = (await owner.ask("GET /api/cloud/desk")).body;
    await owner.ask("POST /api/cloud/desk/free-limit", { micros: 2 * mostFreeMicros - 1 });
    expect(await thinks(jay)).toBe("");
    expect([await thinks(kim), await left(kim)]).toMatchObject(["FREE_BUSY", { answer: "TooManyAtOnce" }]);
    await callsSomebody(jay);
    await db.prepare("UPDATE free_calls SET spent = ?").bind(mostFreeMicros).run();
    await isOver(jay, true);
    const refused = await post("/v1/chat/completions", kim.headers, { model: "bluebox-brain", messages: [{ role: "user", content: "Hello" }] });
    expect(await refused.json()).toMatchObject({ error: "FREE_LIMIT", message: "Free calls are used up for today. Try tomorrow, or start for $9." });
    expect(await left(kim)).toMatchObject({ answer: "UsedUpForToday" });
    const { body } = await owner.ask("GET /api/cloud/desk");
    expect(body).toMatchObject({ freeOpen: true, dayTotal, free: { limit: 2 * mostFreeMicros - 1, spent: mostFreeMicros, calls: 1, running: 0 } });
    const notes = async () => {
      await run(watchMoney(cloud.env, Math.floor(Date.now() / 1000)));
      return (await db.prepare("SELECT what FROM attention WHERE id = 'money:free' AND seen_at IS NULL").all<{ readonly what: string }>()).results.map(({ what }) => what);
    };
    expect(await notes()).toEqual([expect.stringContaining("1 call for $0.25 of $0.50")]);
    await owner.ask("POST /api/cloud/desk/free-limit", { micros: 10_000_000 });
    expect(await notes()).toEqual([]);
    expect(await thinks(kim)).toBe("");
  }, 30_000);

  test("fits only whole calls when many come in the same moment", async () => {
    const several = await Promise.all(Array.from({ length: 4 }, () => newPerson()));
    await owner.ask("POST /api/cloud/desk/free-limit", { micros: 2 * mostFreeMicros });
    const answers = await Promise.all(several.map(thinks));
    expect(answers.filter((answer) => answer === "")).toHaveLength(2);
    expect(answers.filter((answer) => answer === "FREE_BUSY")).toHaveLength(2);
  }, 30_000);

  test("is never more than 25 cents for one call, and a call whose money is gone is over", async () => {
    const lou = await newPerson();
    await callsSomebody(lou);
    await cloud.env.DB.prepare("UPDATE free_calls SET spent = ? WHERE account_id = ?").bind(mostFreeMicros - 100, lou.id).run();
    expect([await speaks(lou, "ready_skylar", "a".repeat(200)), await thinks(lou)]).toEqual(["FREE_OVER", "FREE_OVER"]);
    expect((await row(lou))?.spent).toBeLessThanOrEqual(mostFreeMicros);
  }, 30_000);

  test("is switched off by the owner alone, by stopping everything, and by closing speaking or listening", async () => {
    const mia = await newPerson();
    const flip = (name: "freeOpen" | "stopped" | "listeningOpen", on: boolean) => owner.ask("POST /api/cloud/desk/switch", { name, on });
    await flip("freeOpen", false);
    expect([await thinks(mia), await left(mia)]).toMatchObject(["NO_PLAN", { answer: "NoFreeCalls" }]);
    await flip("freeOpen", true);
    await flip("listeningOpen", false);
    expect(await thinks(mia)).toBe("NO_PLAN");
    await flip("listeningOpen", true);
    await flip("stopped", true);
    expect(await thinks(mia)).toBe("STOPPED");
    await flip("stopped", false);
    expect(await thinks(mia)).toBe("");
  });
});
