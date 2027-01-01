// spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { Env } from "../src/env.vibe";
import { readWallet } from "../src/money/wallet.vibe";
import { answer } from "../src/router.vibe";
import { OWNER_EMAIL, PUBLIC_URL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { TOKENS_OUT, brainVars, startCerebras, tokensIn, type FakeCerebras } from "./fake-cerebras.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { Visitor } from "./people.ts";
import { FORM, formOf, giveMoney, givePlan, makeVoice, recording } from "./voice.ts";

const ASKS: readonly PropertyKey[] = ["first", "all", "run", "raw"];
const RAW = { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 };

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let brain: FakeCerebras;
let vars: Readonly<Record<string, string>>;
let accountId = "";
let key = "";
let cookie = "";
let voiceId = "";

beforeAll(async () => {
  [mail, speech, brain] = await Promise.all([startMail(), startSpeech(), startCerebras()]);
  vars = { ...voiceVars(speech), ...brainVars(brain) };
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...vars });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1").run();
  const owner = new Visitor(cloud);
  const account = await owner.enter(mail, OWNER_EMAIL);
  key = (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "My phone" }, { id: account.projects[0]?.id ?? "" })).body.key;
  accountId = account.id;
  cookie = owner.cookie;
  await givePlan(cloud, accountId, "Studio");
  await giveMoney(cloud, accountId);
  voiceId = await makeVoice(owner, speech);
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), brain.close()]);
});

function counting(db: D1Database, count: () => void): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const watch = (statement: D1PreparedStatement): D1PreparedStatement => {
    const watched = new Proxy(statement, {
      get: (_, name) => {
        if (name === "bind") return (...values: unknown[]) => watch(statement.bind(...values));
        const work = Reflect.get(statement, name) as (...asks: unknown[]) => unknown;
        return (...asks: unknown[]) => {
          if (ASKS.includes(name)) count();
          return work.apply(statement, asks);
        };
      },
    });
    real.set(watched, statement);
    return watched;
  };
  return {
    prepare: (text: string) => watch(db.prepare(text)),
    batch: (statements: D1PreparedStatement[]) => {
      count();
      return db.batch(statements.map((statement) => real.get(statement) ?? statement));
    },
  } as unknown as D1Database;
}

async function roundsBefore(engine: { readonly asked: readonly unknown[] }, path: string, init: RequestInit, asks = 1): Promise<number> {
  const asked = engine.asked.length;
  let rounds = 0;
  const count = () => {
    if (engine.asked.length === asked) rounds += 1;
  };
  const env = { DB: counting(cloud.env.DB, count), BOX: cloud.env.BOX, CLOUD_PUBLIC_URL: PUBLIC_URL, CLOUD_OWNER_EMAIL: OWNER_EMAIL, ...vars };
  const later: Promise<unknown>[] = [];
  const response = await run(answer(new Request(`${PUBLIC_URL}${path}`, { method: "POST", ...init }), env as unknown as Env, (work) => void later.push(work)));
  expect(response.status, path).toBe(200);
  await response.arrayBuffer();
  await Promise.all(later);
  expect(engine.asked, path).toHaveLength(asked + asks);
  return rounds;
}

const byKey = (body: unknown) => ({ headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) });

describe("The way to the first sound and the first word", () => {
  test("asks the database twice: once for everything that is checked, and once to set the money aside", async () => {
    await cloud.env.DB.prepare("UPDATE api_keys SET used_at = ?").bind(Math.floor(Date.now() / 1000)).run();
    const said = { model: "bluebox-brain", messages: [{ role: "user", content: "Hello" }], stream: true };
    const spoken = { transcript: "Hello", voice: { mode: "id", id: voiceId }, output_format: RAW };
    expect(await roundsBefore(brain, "/v1/chat/completions", byKey(said))).toBe(2);
    expect(await roundsBefore(speech, "/tts/bytes", byKey(spoken))).toBe(2);
    expect(await roundsBefore(speech, "/v1/audio/speech", byKey({ input: "Hello" }))).toBe(2);
  });

  test("asks once more before a large recording is read, and twice for the person on our own pages", async () => {
    const form = { headers: { authorization: `Bearer ${key}`, ...FORM }, body: formOf(recording(1), {}) as Uint8Array<ArrayBuffer> };
    expect(await roundsBefore(speech, "/v1/audio/transcriptions", form, 2)).toBe(3);
    const page = { headers: { cookie, origin: PUBLIC_URL, "x-bluebox": "1" }, body: JSON.stringify({ text: "Hello", voiceId }) };
    expect(await roundsBefore(speech, "/api/cloud/speak", page)).toBe(4);
  });

  test("loses no charge when four jobs of one call read the wallet at the same moment", async () => {
    const messages = [{ role: "user", content: "Hello" }];
    const before = await run(readWallet(cloud.env.DB, accountId));
    const think = () => cloud.fetch("/v1/chat/completions", { method: "POST", ...byKey({ model: "bluebox-brain", messages }) });
    const four = await Promise.all([think(), think(), think(), think()]);
    expect(four.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    const { used, holds, nextHold } = await run(readWallet(cloud.env.DB, accountId));
    expect([used - before.used, holds, nextHold - before.nextHold]).toEqual([4 * (tokensIn(messages) + TOKENS_OUT) * 2, [], 4]);
  });
});
