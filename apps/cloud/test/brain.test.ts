// spec/cloud/brain.md, "Story: Let my calls think with the same key"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { CLOUD_LIMITS, type OfferView } from "@bluebox/core";
import { mostAnswerTokens, mostQuestionTokens, secondsAfterLeaving, thinkingTokens, tokensHeard, tokensSetAside } from "../gen/cloud__brain.ts";
import { left } from "../gen/cloud__money.ts";
import { readQuestion } from "../src/brain/question.vibe";
import { think } from "../src/brain/think.vibe";
import { readWallet } from "../src/money/wallet.vibe";
import { OWNER_EMAIL, PUBLIC_URL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { BRAIN_SAYS, TOKENS_OUT, brainVars, startCerebras, tokensIn, type FakeCerebras } from "./fake-cerebras.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { Visitor } from "./people.ts";
import { FORM, formOf, giveMoney, givePlan, makeVoice, recording, wasted } from "./voice.ts";

const PRICE = 2;
const SAID = [
  { role: "system", content: "You book tables. Answer in one short sentence." },
  { role: "user", content: "Does three o’clock work?" },
] as const;
const REAL_PRICE = (tokensIn(SAID) + TOKENS_OUT) * PRICE;
const HALF_AN_ANSWER = "Sí, three o’clock";
const priceOfHeard = (words: string) => tokensHeard(Buffer.byteLength(JSON.stringify(SAID)), Buffer.byteLength(words)) * PRICE;

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let brain: FakeCerebras;
let owner: Visitor;
let accountId = "";
let key = "";

beforeAll(async () => {
  [mail, speech, brain] = await Promise.all([startMail(), startSpeech(), startCerebras()]);
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech), ...brainVars(brain) });
  owner = new Visitor(cloud);
  const account = await owner.enter(mail, OWNER_EMAIL);
  accountId = account.id;
  key = (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "My phone" }, { id: account.projects[0]?.id ?? "" })).body.key;
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), brain.close()]);
});

beforeEach(() => {
  speech.feel("well");
  brain.feel("well");
});

const send = (path: string, body: unknown) =>
  cloud.fetch(path, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });

const ask = (more: Readonly<Record<string, unknown>> = {}) => send("/v1/chat/completions", { model: "bluebox-brain", messages: SAID, ...more });

interface Refusal {
  readonly status: number;
  readonly error: string;
  readonly message: string;
}

async function refusal(response: Awaited<ReturnType<typeof ask>>): Promise<Refusal> {
  return { status: response.status, ...((await response.json()) as Omit<Refusal, "status">) };
}

async function wallet() {
  return run(readWallet(cloud.env.DB, accountId));
}

const moneyLeft = async () => left(await wallet());
const openHolds = async () => (await wallet()).holds.length;
const waste = () => wasted(cloud, accountId);
const dropped = async () => (await cloud.env.DB.prepare("SELECT dropped FROM wallet_lines ORDER BY seq DESC LIMIT 1").first<{ readonly dropped: number }>())?.dropped;

async function spendDownTo(micros: number): Promise<() => Promise<void>> {
  const spent = (await moneyLeft()) - micros;
  const change = (by: number) =>
    cloud.env.DB.prepare("UPDATE wallets SET state = json_set(state, '$.used', json_extract(state, '$.used') + ?) WHERE account_id = ?")
      .bind(by, accountId)
      .run();
  await change(spent);
  return async () => {
    await change(-spent);
  };
}

function chunksOf(text: string): readonly Readonly<Record<string, unknown>>[] {
  return text
    .split("\n\n")
    .filter((line) => line !== "" && line !== "data: [DONE]")
    .map((line) => JSON.parse(line.replace(/^data: /, "")) as Readonly<Record<string, unknown>>);
}

async function thinkDirectly(streams: boolean, { leaves = new AbortController().signal, env = cloud.env } = {}): Promise<Response> {
  const asking = await run(readQuestion({ model: "bluebox-brain", messages: SAID, stream: streams }));
  const asked = { request: new Request(PUBLIC_URL, { signal: leaves }), env, now: Math.floor(Date.now() / 1000), later: (work: Promise<unknown>) => void work };
  return run(think(asked, { accountId, projectId: null }, asking));
}

describe("The hosted brain", () => {
  // spec/cloud/brain.md, "Story: Let my calls think with the same key / Thinking is open exactly while speaking is, and costs what the brain counted"
  test("opens and closes with speaking, and needs a key, a plan with a voice and money", async () => {
    const isOffered = async () => {
      const offer = (await (await cloud.fetch("/api/cloud/offer")).json()) as OfferView;
      return ["SpokenLetters", "ThoughtTokens"].map((meter) => offer.prices.find((price) => price.meter === meter)?.open);
    };
    expect(await isOffered()).toEqual([false, false]);
    expect((await refusal(await ask())).error).toBe("NOT_OPEN");
    await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1").run();
    expect(await isOffered()).toEqual([true, true]);
    const stranger = await cloud.fetch("/v1/chat/completions", { method: "POST", headers: { "x-api-key": "bbx_key_wrong" }, body: "{}" });
    expect((await refusal(stranger)).error).toBe("SIGN_IN");
    expect((await refusal(await ask())).error).toBe("NO_PLAN");
    await givePlan(cloud, accountId, "Starter");
    expect((await refusal(await ask())).error).toBe("NO_MONEY");
    await giveMoney(cloud, accountId);
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 1").run();
    expect((await refusal(await ask())).error).toBe("STOPPED");
    expect(await isOffered()).toEqual([false, false]);
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 0").run();
    expect(brain.asked).toHaveLength(0);
  });

  test("answers in the shape of OpenAI, under its own name, for exactly the tokens the brain counted", async () => {
    const before = await moneyLeft();
    const response = await ask({ temperature: 0.7, stop: ["\n"], user: "ignored" });
    expect([response.status, response.headers.get("content-type")]).toEqual([200, "application/json; charset=utf-8"]);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      object: "chat.completion",
      model: "bluebox-brain",
      choices: [{ index: 0, message: { role: "assistant", content: BRAIN_SAYS }, finish_reason: "stop" }],
      usage: { prompt_tokens: tokensIn(SAID), completion_tokens: TOKENS_OUT, total_tokens: tokensIn(SAID) + TOKENS_OUT },
    });
    expect(text).not.toMatch(/gpt-oss|secret|cerebras/i);
    expect(brain.asked.at(-1)).toEqual({
      model: "gpt-oss-120b",
      messages: SAID,
      max_completion_tokens: 2_800,
      reasoning_effort: "medium",
      reasoning_format: "hidden",
      stream: true,
      temperature: 0.7,
      stop: ["\n"],
    });
    expect(before - (await moneyLeft())).toBe(REAL_PRICE);
    const line = await cloud.env.DB.prepare("SELECT kind, amount, units, meter, service FROM wallet_lines ORDER BY seq DESC").first();
    expect(line).toEqual({ kind: "finish", amount: REAL_PRICE, units: REAL_PRICE / PRICE, meter: "ThoughtTokens", service: "Speaking" });
  });

  test("streams each word while the rest is still made, and ends only after it was charged once", async () => {
    brain.feel("is slow");
    const before = await moneyLeft();
    const done = brain.answered();
    const response = await ask({ stream: true, stream_options: { include_usage: true } });
    expect([response.status, response.headers.get("content-type")]).toEqual([200, "text/event-stream; charset=utf-8"]);
    const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
    const letters = new TextDecoder();
    let text = letters.decode((await reader?.read())?.value, { stream: true });
    expect(text).toContain('"content":"Sí,"');
    expect([brain.answered(), await openHolds()]).toEqual([done, 1]);
    for (let part = await reader?.read(); part?.done === false; part = await reader?.read()) text += letters.decode(part.value, { stream: true });
    expect([await openHolds(), before - (await moneyLeft())]).toEqual([0, REAL_PRICE]);
    expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
    const chunks = chunksOf(text);
    const choices = chunks.flatMap(({ choices }) => choices as readonly { readonly delta: { readonly role?: string; readonly content?: string }; readonly finish_reason: string | null }[]);
    expect(choices.map(({ delta }) => delta.content ?? "").join("")).toBe(BRAIN_SAYS);
    expect(choices.flatMap(({ delta }) => delta.role ?? [])).toEqual(["assistant"]);
    expect(choices.at(-1)).toEqual({ index: 0, delta: {}, finish_reason: "stop" });
    expect(chunks.at(-1)).toMatchObject({ choices: [], usage: { total_tokens: REAL_PRICE / PRICE } });
    expect(new Set(chunks.map(({ id, model }) => `${String(id)} ${String(model)}`)).size).toBe(1);
  });

  test("charges the question and the words that were sent when the answer breaks off or ends without a number, and never says that it was whole", async () => {
    for (const [mood, words] of [
      ["breaks halfway", HALF_AN_ANSWER],
      ["says that it broke", HALF_AN_ANSWER],
      ["forgets the end", HALF_AN_ANSWER],
      ["forgets to count", BRAIN_SAYS],
    ] as const) {
      const [before, lost] = [await moneyLeft(), await waste()];
      brain.feel(mood);
      const response = await thinkDirectly(true);
      expect(response.status, mood).toBe(200);
      await expect(response.text(), mood).rejects.toThrow("broke off");
      await expect(thinkDirectly(false), mood).rejects.toMatchObject({ code: "PROVIDER_FAILED" });
      const heard = await ask({ stream: true });
      expect(await heard.text().catch(() => ""), mood).not.toContain("[DONE]");
      expect(await refusal(await ask()), mood).toEqual({
        status: 502,
        error: "PROVIDER_FAILED",
        message: "The brain did not answer. Nothing was charged.",
      });
      expect([await openHolds(), before - (await moneyLeft()), await waste()], mood).toEqual([0, 2 * priceOfHeard(words), lost]);
    }
    const last = await cloud.env.DB.prepare("SELECT kind, amount FROM wallet_lines ORDER BY seq DESC").first();
    expect(last).toEqual({ kind: "release", amount: 0 });
  });

  test("costs nothing when no word comes, and says so before the answer starts", async () => {
    const before = await moneyLeft();
    for (const stream of [true, false]) {
      brain.feel("refuses");
      expect(await refusal(await ask({ stream }))).toMatchObject({ status: 502, message: "The brain did not answer. Nothing was charged." });
      brain.feel("only thinks");
      expect(await refusal(await ask({ stream, max_tokens: 20 }))).toMatchObject({
        status: 502,
        message: "The brain thought for too long and had no room left for a word. Nothing was charged. Ask again, or ask for less at once.",
      });
    }
    expect([await openHolds(), await moneyLeft()]).toEqual([0, before]);
  });

  test("tells nothing, charges nothing and counts as dropped work when a stop sign of the caller cuts the answer before its first word", async () => {
    const [before, lost] = [await moneyLeft(), await waste()];
    brain.feel("stops before a word");
    for (const stream of [true, false]) {
      expect(await refusal(await ask({ stream, stop: ["Sí"] }))).toEqual({
        status: 502,
        error: "PROVIDER_FAILED",
        message: "The brain did not answer. Nothing was charged.",
      });
    }
    expect([await openHolds(), await moneyLeft(), await dropped()]).toEqual([0, before, 1]);
    expect(await waste()).toBeGreaterThan(lost);
  });

  test("finishes, counts and charges once when the caller leaves in the middle of the answer", async () => {
    brain.feel("is slow");
    const before = await moneyLeft();
    const done = brain.answered();
    const reader = (await ask({ stream: true })).body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await expect.poll(openHolds, { timeout: 5_000 }).toBe(0);
    expect([brain.answered(), before - (await moneyLeft())]).toEqual([done + 1, REAL_PRICE]);
  });

  test("stops at once and charges nothing when the caller leaves before the first word, or before a whole answer is there", async () => {
    const before = await moneyLeft();
    for (const [mood, stream] of [["thinks for long", true], ["never ends", false]] as const) {
      brain.feel(mood);
      const [asked, lost] = [brain.asked.length, await waste()];
      const leave = new AbortController();
      const waiting = thinkDirectly(stream, { leaves: leave.signal });
      await expect.poll(() => brain.asked.length).toBe(asked + 1);
      expect(await openHolds()).toBe(1);
      leave.abort();
      await expect(waiting, mood).rejects.toMatchObject({ code: "PROVIDER_FAILED" });
      await expect.poll(openHolds, { timeout: 2_000 }).toBe(0);
      await expect.poll(waste).toBeGreaterThan(lost);
      expect([await moneyLeft(), await dropped()], mood).toEqual([before, 1]);
    }
  });

  test("gives up when the answer is not over 20 seconds after the caller left, and charges the words that were sent", async () => {
    brain.feel("never ends");
    const [before, lost] = [await moneyLeft(), await waste()];
    const reader = (await thinkDirectly(true)).body?.getReader();
    await reader?.read();
    const leftAt = Date.now();
    await reader?.cancel();
    await expect.poll(openHolds, { timeout: 28_000, interval: 250 }).toBe(0);
    const waited = (Date.now() - leftAt) / 1_000;
    expect([waited > secondsAfterLeaving(true) - 1, waited < secondsAfterLeaving(true) + 4], `${String(waited)} seconds`).toEqual([true, true]);
    const charged = before - (await moneyLeft());
    expect([charged >= priceOfHeard("Sí,"), charged <= priceOfHeard(HALF_AN_ANSWER), await waste()]).toEqual([true, true, lost]);
  }, 40_000);

  // spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
  test("listens, thinks and speaks at once for one call, and lets no fifth job in", async () => {
    await cloud.env.DB.prepare("UPDATE desk SET listening_open = 1").run();
    await makeVoice(owner, speech);
    speech.feel("is slow");
    brain.feel("is slow");
    const before = await moneyLeft();
    const listen = () =>
      cloud.fetch("/v1/audio/transcriptions", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, ...FORM },
        body: formOf(recording(2), {}),
      });
    const speak = () => send("/v1/audio/speech", { input: "One moment.", response_format: "pcm" });
    const jobs = [listen, () => ask({ stream: true }), speak, speak].map(async (begin) => {
      const answer = await begin();
      const { byteLength: size } = await answer.arrayBuffer();
      return { status: answer.status, size };
    });
    await expect.poll(openHolds, { timeout: 5_000 }).toBe(4);
    expect(await refusal(await ask())).toMatchObject({
      status: 429,
      error: "BUSY",
      message: "Four jobs are already running. Wait for one to finish.",
    });
    const answers = await Promise.all(jobs);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(answers.every(({ size }) => size > 0)).toBe(true);
    expect([await openHolds(), before - (await moneyLeft())]).toEqual([0, 360 + REAL_PRICE + 2 * 1_100]);
  });

  // spec/cloud/brain.md, "Story: Let my calls think with the same key / A question and its answer have a most, and their highest price is set aside first"
  test("sets the highest price aside first, and asks nothing when the wallet is one step below it", async () => {
    const most = tokensSetAside(Buffer.byteLength(JSON.stringify(SAID)), 800) * PRICE;
    const asked = brain.asked.length;
    let putBack = await spendDownTo(most - 1);
    expect(await refusal(await ask())).toMatchObject({ status: 402, error: "NO_MONEY" });
    expect([brain.asked.length, await moneyLeft()]).toEqual([asked, most - 1]);
    await putBack();
    putBack = await spendDownTo(most);
    expect((await ask()).status).toBe(200);
    expect(await moneyLeft()).toBe(most - REAL_PRICE);
    await putBack();
  });

  test("never charges more than was set aside, also when the brain counts more", async () => {
    const most = tokensSetAside(Buffer.byteLength(JSON.stringify(SAID)), 800) * PRICE;
    brain.feel("counts too much");
    const before = await moneyLeft();
    expect((await ask()).status).toBe(200);
    expect(before - (await moneyLeft())).toBe(most);
  });

  test("takes 16,000 tokens in and gives at most 800 back", async () => {
    expect([CLOUD_LIMITS.questionTokens, CLOUD_LIMITS.answerTokens]).toEqual([mostQuestionTokens, mostAnswerTokens]);
    const room = 64_000 - Buffer.byteLength(JSON.stringify([{ role: "user", content: "" }]));
    const question = (letters: number) => ({ messages: [{ role: "user", content: "a".repeat(letters) }] });
    expect((await ask(question(room))).status).toBe(200);
    const asked = brain.asked.length;
    for (const letters of [room + 1, 300_000]) {
      expect(await refusal(await ask(question(letters)))).toEqual({
        status: 413,
        error: "TOO_LARGE",
        message: "This question is too long. The most is 16,000 tokens, which is about 64,000 letters.",
      });
    }
    expect(brain.asked).toHaveLength(asked);
    for (const [more, sent] of [
      [{ max_tokens: 4_096 }, 800],
      [{ max_completion_tokens: 300 }, 300],
      [{ max_tokens: null }, 800],
    ] as const) {
      expect((await ask(more)).status).toBe(200);
      expect(brain.asked.at(-1)).toMatchObject({ max_completion_tokens: sent + thinkingTokens });
    }
  });

  test("leaves room to think on top of a short answer, so that it is not empty, and charges the thinking", async () => {
    const before = await moneyLeft();
    for (const stream of [true, false]) {
      const response = await ask({ max_tokens: 12, stream });
      expect(response.status).toBe(200);
      const text = await response.text();
      expect([...text.matchAll(/"content":"([^"]*)"/g)].map(([, word]) => word).join("")).toBe(BRAIN_SAYS);
    }
    expect(TOKENS_OUT).toBeGreaterThan(12);
    expect(before - (await moneyLeft())).toBe(2 * REAL_PRICE);
  });

  // spec/cloud/brain.md, "Story: Let my calls think with the same key / When only the owner can bring the brain back, a call ends with a goodbye and the owner is told at once"
  test("says that it is closed when our account is empty, our key is old or the model is gone, charges nothing and tells the owner once", async () => {
    const before = await moneyLeft();
    const notes = async () =>
      (await cloud.env.DB.prepare("SELECT id, what FROM attention WHERE seen_at IS NULL").all<{ readonly id: string; readonly what: string }>()).results;
    const closed = {
      status: 503,
      error: "NOT_OPEN",
      message: "The brain is closed for the moment. That is on our side, not on yours. Nothing was charged.",
    };
    for (const [mood, words] of [
      ["has an empty account", "The account at Cerebras is empty."],
      ["lost the model", "Cerebras does not have gpt-oss-120b any more."],
    ] as const) {
      brain.feel(mood);
      expect(await refusal(await ask({ stream: true })), mood).toEqual(closed);
      expect(await refusal(await ask()), mood).toEqual(closed);
      expect(await notes(), mood).toEqual([{ id: "brain:needs-owner", what: expect.stringContaining(words) as string }]);
      brain.feel("well");
      expect((await ask()).status).toBe(200);
      await expect.poll(notes, { timeout: 5_000 }).toEqual([]);
    }
    await expect(thinkDirectly(true, { env: { ...cloud.env, CLOUD_BRAIN_KEY: "an-old-key" } })).rejects.toMatchObject({ code: "NOT_OPEN" });
    expect(await notes()).toEqual([{ id: "brain:needs-owner", what: expect.stringContaining("CLOUD_BRAIN_KEY") as string }]);
    await ask();
    await expect.poll(notes, { timeout: 5_000 }).toEqual([]);

    brain.feel("refuses");
    expect((await refusal(await ask())).error).toBe("PROVIDER_FAILED");
    expect(await notes()).toEqual([]);
    expect([await openHolds(), before - (await moneyLeft())]).toEqual([0, 3 * REAL_PRICE]);
  });

  test("says what is wrong with a question in words a person can act on, and asks the brain nothing", async () => {
    const asked = brain.asked.length;
    const before = await moneyLeft();
    for (const [more, words] of [
      [{ model: "gpt-oss-120b" }, '"model" can only be "bluebox-brain".'],
      [{ model: undefined }, '"model" can only be "bluebox-brain".'],
      [{ messages: [] }, 'Put what was said in "messages"'],
      [{ messages: [{ role: "tool", content: "1" }] }, "A role can be system, developer, user, assistant."],
      [{ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "x" } }] }] }, "Only text works here"],
      [{ tools: [{ type: "function" }] }, '"tools" does not work here.'],
      [{ response_format: { type: "json_object" } }, '"response_format" can only be {"type":"text"}.'],
      [{ n: 2 }, '"n" can only be 1.'],
      [{ stream: "yes" }, '"stream" can be true or false.'],
      [{ temperature: 3 }, '"temperature" can be a number from 0 to 2.'],
      [{ stop: [1] }, '"stop" can be a text, or a list of up to 4 texts.'],
      [{ max_tokens: 0 }, '"max_tokens" can be a whole number from 1 to 800.'],
    ] as const) {
      const refused = await refusal(await ask(more));
      expect(refused).toMatchObject({ status: 400, error: "BAD_REQUEST" });
      expect(refused.message).toContain(words);
    }
    expect([brain.asked.length, await moneyLeft()]).toEqual([asked, before]);
    const parts = [{ role: "user", content: [{ type: "text", text: "Hel" }, { type: "text", text: "lo" }] }];
    expect((await ask({ messages: parts })).status).toBe(200);
    expect(brain.asked.at(-1)?.messages).toEqual([{ role: "user", content: "Hello" }]);
  });

  test("keeps no question and no answer in its database or logs", async () => {
    const secret = "marmalade elephant";
    expect((await ask({ messages: [{ role: "user", content: secret }] })).status).toBe(200);
    brain.feel("breaks halfway");
    await ask({ messages: [{ role: "user", content: secret }] });
    const kept = [JSON.stringify(cloud.server.getLogs())];
    for (const table of ["wallet_lines", "wallets", "api_keys", "attention", "tries"]) {
      kept.push(JSON.stringify((await cloud.env.DB.prepare(`SELECT * FROM ${table}`).all()).results));
    }
    expect(kept.join()).not.toContain(secret);
    expect(kept.join()).not.toContain("three o’clock works");
  });
});
