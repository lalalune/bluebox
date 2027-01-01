// spec/cloud/brain.md, "Story: Let my calls think with the same key / The owner picks who runs the brain, and nothing changes over by itself"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { tokensHeard, tokensSetAside } from "../gen/cloud__brain.ts";
import { left } from "../gen/cloud__money.ts";
import { hasBrain } from "../src/brain/brain-service.ts";
import { readQuestion } from "../src/brain/question.vibe";
import { think } from "../src/brain/think.vibe";
import type { Env } from "../src/env.vibe";
import { readWallet } from "../src/money/wallet.vibe";
import { OWNER_EMAIL, PUBLIC_URL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { BRAIN_SAYS, TOKENS_OUT_AT_CLOUDFLARE as TOKENS_OUT, bindingTo, brainVars, cloudflareVars, startCerebras, tokensIn, type FakeCerebras } from "./fake-cerebras.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { Visitor } from "./people.ts";
import { NOBODY_SPEAKS } from "./shop.ts";
import { giveMoney, givePlan } from "./voice.ts";

const PRICE = 2;
const SAID = [
  { role: "system", content: "You book tables. Answer in one short sentence." },
  { role: "user", content: "Does three o’clock work?" },
] as const;
const REAL_PRICE = (tokensIn(SAID) + TOKENS_OUT) * PRICE;
const HALF_AN_ANSWER = "Sí, three o’clock";

let cloud: RunningCloud;
let mail: FakeMail;
let brain: FakeCerebras;
let cerebras: FakeCerebras;
let accountId = "";
let key = "";

beforeAll(async () => {
  [mail, brain, cerebras] = await Promise.all([startMail(), startCerebras(), startCerebras()]);
  cloud = await startCloud({
    ...NOBODY_SPEAKS,
    CLOUD_MAIL_API: mail.url,
    CLOUD_MAIL_FROM: "codes@example.com",
    ...brainVars(cerebras),
    ...cloudflareVars(brain),
  });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1").run();
  const owner = new Visitor(cloud);
  const account = await owner.enter(mail, OWNER_EMAIL);
  accountId = account.id;
  key = (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "My phone" }, { id: account.projects[0]?.id ?? "" })).body.key;
  await givePlan(cloud, accountId, "Starter");
  await giveMoney(cloud, accountId);
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), brain.close(), cerebras.close()]);
});

beforeEach(() => brain.feel("well"));

const ask = (more: Readonly<Record<string, unknown>> = {}) =>
  cloud.fetch("/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: "bluebox-brain", messages: SAID, ...more }),
  });

const wallet = () => run(readWallet(cloud.env.DB, accountId));
const moneyLeft = async () => left(await wallet());
const openHolds = async () => (await wallet()).holds.length;

describe("The hosted brain at Cloudflare", () => {
  test("gets the same model with little thinking and room for it, and answers in the same shape for the tokens Cloudflare counted", async () => {
    const before = await moneyLeft();
    const response = await ask({ temperature: 0.7, top_p: 0, max_tokens: 300, stop: ["\n"] });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      object: "chat.completion",
      model: "bluebox-brain",
      choices: [{ index: 0, message: { role: "assistant", content: BRAIN_SAYS }, finish_reason: "stop" }],
      usage: { prompt_tokens: tokensIn(SAID), completion_tokens: TOKENS_OUT, total_tokens: tokensIn(SAID) + TOKENS_OUT },
    });
    expect(text).not.toMatch(/gpt-oss|secret|cloudflare|reasoning/i);
    expect(brain.asked.at(-1)).toEqual({
      model: "@cf/openai/gpt-oss-120b",
      messages: SAID,
      max_tokens: 2_300,
      reasoning_effort: "low",
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.7,
      top_p: 0.001,
      stop: ["\n"],
    });
    expect(before - (await moneyLeft())).toBe(REAL_PRICE);
  });

  test("streams each word while the rest is still made, without what it thought, and is charged once", async () => {
    brain.feel("is slow");
    const before = await moneyLeft();
    const done = brain.answered();
    const response = await ask({ stream: true, stream_options: { include_usage: true } });
    const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
    const letters = new TextDecoder();
    let text = letters.decode((await reader?.read())?.value, { stream: true });
    expect(text).toContain('"content":"Sí,"');
    expect([brain.answered(), await openHolds()]).toEqual([done, 1]);
    for (let part = await reader?.read(); part?.done === false; part = await reader?.read()) text += letters.decode(part.value, { stream: true });
    expect(text).not.toMatch(/gpt-oss|secret|reasoning/i);
    expect(text).toContain(`"total_tokens":${String(REAL_PRICE / PRICE)}`);
    expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
    expect([await openHolds(), before - (await moneyLeft())]).toEqual([0, REAL_PRICE]);
  });

  // spec/cloud/brain.md, "Story: Let my calls think with the same key / Thinking is open exactly while speaking is, and costs what the brain counted"
  test("costs nothing without a word, only the words that were sent when the answer breaks off, and Cerebras never steps in", async () => {
    const before = await moneyLeft();
    for (const stream of [true, false]) {
      brain.feel("only thinks");
      const empty = await ask({ stream, max_tokens: 20 });
      expect(empty.status).toBe(502);
      expect(await empty.json()).toEqual({
        error: "PROVIDER_FAILED",
        message: "The brain thought for too long and had no room left for a word. Nothing was charged. Ask again, or ask for less at once.",
      });
    }
    expect(await moneyLeft()).toBe(before);
    for (const [mood, words] of [
      ["refuses", ""],
      ["breaks halfway", HALF_AN_ANSWER],
      ["says that it broke", HALF_AN_ANSWER],
      ["forgets the end", HALF_AN_ANSWER],
      ["forgets to count", BRAIN_SAYS],
    ] as const) {
      brain.feel(mood);
      const start = await moneyLeft();
      const failed = await ask();
      expect([failed.status, ((await failed.json()) as { readonly error: string }).error], mood).toEqual([502, "PROVIDER_FAILED"]);
      const heard = await ask({ stream: true });
      expect(await heard.text().catch(() => ""), mood).not.toContain("[DONE]");
      const price = tokensHeard(Buffer.byteLength(JSON.stringify(SAID)), Buffer.byteLength(words)) * PRICE;
      expect([await openHolds(), start - (await moneyLeft())], mood).toEqual([0, price]);
    }
    expect(cerebras.asked).toHaveLength(0);
  });

  test("works the same through the binding of the Worker, also when Cloudflare sends the whole answer at once", async () => {
    const env: Env = { ...cloud.env, DB: cloud.env.DB, BOX: cloud.env.BOX, CLOUD_SPEECH_API: "", CLOUD_BRAIN_KIND: "cloudflare", AI: bindingTo(brain) };
    const most = tokensSetAside(Buffer.byteLength(JSON.stringify(SAID)), 800) * PRICE;
    for (const [mood, price] of [["well", REAL_PRICE], ["does not stream", REAL_PRICE], ["counts too much", most]] as const) {
      brain.feel(mood);
      for (const stream of [true, false]) {
        const before = await moneyLeft();
        const asking = await run(readQuestion({ model: "bluebox-brain", messages: SAID, stream }));
        const asked = { request: new Request(PUBLIC_URL), env, now: Math.floor(Date.now() / 1000), later: (work: Promise<unknown>) => void work };
        const text = await (await run(think(asked, { accountId, projectId: null }, asking))).text();
        const words = [...text.matchAll(/"content":"([^"]*)"/g)].map(([, word]) => word).join("");
        expect([words, before - (await moneyLeft())], mood).toEqual([BRAIN_SAYS, price]);
        expect(text, mood).not.toMatch(/gpt-oss|secret/i);
      }
    }
  });
});

describe("The setting for the brain", () => {
  test("counts only with a known name and what that one needs, and never takes the other instead", () => {
    const both: Env = { ...cloud.env, CLOUD_SPEECH_API: "", AI: bindingTo(brain), CLOUD_BRAIN_API: "https://api.cerebras.ai/v1", CLOUD_BRAIN_KEY: "key" };
    const { AI: _, ...withoutAi } = both;
    expect([hasBrain({ ...both, CLOUD_BRAIN_KIND: "cloudflare" }), hasBrain({ ...both, CLOUD_BRAIN_KIND: "cerebras" })]).toEqual([true, true]);
    for (const picked of ["", "Cloudflare", "toString", " cerebras"]) expect(hasBrain({ ...both, CLOUD_BRAIN_KIND: picked }), picked).toBe(false);
    const { CLOUD_BRAIN_KIND: _kind, ...unset } = both;
    expect(hasBrain(unset)).toBe(false);
    expect(hasBrain({ ...withoutAi, CLOUD_BRAIN_KIND: "cloudflare" })).toBe(false);
    for (const missing of [{ CLOUD_BRAIN_KEY: "" }, { CLOUD_BRAIN_API: "" }, { CLOUD_BRAIN_API: "http://api.cerebras.ai/v1" }]) {
      expect(hasBrain({ ...both, CLOUD_BRAIN_KIND: "cerebras", ...missing }), JSON.stringify(missing)).toBe(false);
    }
  });
});
