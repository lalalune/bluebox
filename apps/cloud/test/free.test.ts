// spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
import fs from "node:fs";
import { CLOUD_LIMITS } from "@bluebox/core";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { left, wrongRequestWaste } from "../gen/cloud__money.ts";
import { readWallet } from "../src/money/wallet.vibe";
import { cleanText, isSpoken, lettersOf, spokenPiecesOf } from "../src/speech/pieces.ts";
import { OWNER_EMAIL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { REFUSED_SIGN, SOUND_BYTES, startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { Visitor } from "./people.ts";
import { FORM, formOf, giveMoney, givePlan, makeVoice, recording, sayDirectly, wasted } from "./voice.ts";

const LETTER = 100;
const SECOND = 180;
const SIX_PIECES = `${"a".repeat(298)}. `.repeat(6);
const HEARD = 6 * 300 - 1;
const RAW = { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 };

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let owner: Visitor;
let accountId = "";
let projectId = "";
let key = "";
let voiceId = "";

beforeAll(async () => {
  [mail, speech] = await Promise.all([startMail(), startSpeech()]);
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech) });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1").run();
  owner = new Visitor(cloud);
  const account = await owner.enter(mail, OWNER_EMAIL);
  accountId = account.id;
  projectId = account.projects[0]?.id ?? "";
  key = await newKey();
  await givePlan(cloud, accountId, "Studio");
  await giveMoney(cloud, accountId);
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close()]);
});

beforeEach(async () => {
  speech.feel("well");
  await cloud.env.DB.prepare("DELETE FROM tries").run();
  voiceId = await makeVoice(owner, speech, `Me ${String(Math.random())}`);
  return () => owner.ask("DELETE /api/cloud/voices/:id", undefined, { id: voiceId }).then(() => undefined);
});

const newKey = async () => (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "Robot" }, { id: projectId })).body.key;
const wallet = () => run(readWallet(cloud.env.DB, accountId));
const moneyLeft = async () => left(await wallet());
const openHolds = async () => (await wallet()).holds.length;
const waste = () => wasted(cloud, accountId);

const speak = (transcript: string) =>
  cloud.fetch("/tts/bytes", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({ transcript, voice: { mode: "id", id: voiceId }, output_format: RAW }),
  });

type Sound = Pick<Response, "body">;

async function listen({ body }: Sound | Awaited<ReturnType<typeof speak>>, onPart: (bytes: number) => Promise<unknown> | void = () => undefined) {
  const reader = body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  let bytes = 0;
  try {
    for (let part = await reader?.read(); part?.done === false; part = await reader?.read()) {
      bytes += part.value.byteLength;
      await onPart(bytes);
    }
    return { bytes, isWhole: true };
  } catch {
    return { bytes, isWhole: false };
  }
}

describe("Sound that was heard", () => {
  test("is paid when the voice service refuses the last piece, as often as somebody tries it, and with four at once", async () => {
    const before = await moneyLeft();
    const trick = () => sayDirectly(cloud, accountId, voiceId, "pcm", `${SIX_PIECES}a ${REFUSED_SIGN}`).then((response) => listen(response));
    for (let turn = 1; turn <= 3; turn += 1) {
      expect(await trick()).toEqual({ bytes: 6 * SOUND_BYTES, isWhole: false });
      expect(before - (await moneyLeft())).toBe(turn * HEARD * LETTER);
    }
    expect(await Promise.all([trick(), trick(), trick(), trick()])).toEqual(Array.from({ length: 4 }, () => ({ bytes: 6 * SOUND_BYTES, isWhole: false })));
    expect([before - (await moneyLeft()), await openHolds(), await waste()]).toEqual([7 * HEARD * LETTER, 0, 7 * wrongRequestWaste]);
  }, 60_000);

  test("is paid when its own voice is deleted in the middle", async () => {
    speech.feel("is slow");
    const before = await moneyLeft();
    let deleted = false;
    const heard = await listen(await sayDirectly(cloud, accountId, voiceId, "pcm", SIX_PIECES), async () => {
      if (deleted) return;
      deleted = true;
      await owner.ask("DELETE /api/cloud/voices/:id", undefined, { id: voiceId });
      await expect.poll(() => speech.voices.size).toBe(0);
    });
    expect(heard.isWhole).toBe(false);
    const pieces = Math.ceil(heard.bytes / SOUND_BYTES);
    expect([before - (await moneyLeft()), await openHolds()]).toEqual([(pieces * 300 - 1) * LETTER, 0]);
    voiceId = await makeVoice(owner, speech);
  }, 60_000);

  test("is paid when the time is up before the text is over", async () => {
    speech.feel("never ends");
    const before = await moneyLeft();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const response = await sayDirectly(cloud, accountId, voiceId, "pcm", SIX_PIECES);
    await vi.advanceTimersByTimeAsync(CLOUD_LIMITS.speechSeconds * 1_000);
    vi.useRealTimers();
    expect(await listen(response)).toEqual({ bytes: SOUND_BYTES / 3, isWhole: false });
    expect([before - (await moneyLeft()), await openHolds()]).toEqual([299 * LETTER, 0]);
  }, 60_000);

  test("goes on to its end and is paid when the plan ends, the key is removed, the customer stops and the owner holds the account in the middle", async () => {
    const { DB: db } = cloud.env;
    speech.feel("is slow");
    const before = await moneyLeft();
    let cut = false;
    const heard = await listen(await speak(`${"a".repeat(298)}. ${"b".repeat(200)}`), async () => {
      if (cut) return;
      cut = true;
      await givePlan(cloud, accountId, "Studio", 1);
      await db.prepare("UPDATE api_keys SET removed_at = 1").run();
      await owner.ask("POST /api/cloud/wallet/stopped", { stopped: true });
      await owner.ask("POST /api/cloud/desk/freeze", { email: OWNER_EMAIL, frozen: true });
    });
    expect(heard).toEqual({ bytes: 2 * SOUND_BYTES, isWhole: true });
    expect([before - (await moneyLeft()), await openHolds()]).toEqual([500 * LETTER, 0]);
    expect((await speak("Hello")).status).toBe(401);
    await owner.ask("POST /api/cloud/desk/freeze", { email: OWNER_EMAIL, frozen: false });
    await owner.ask("POST /api/cloud/wallet/stopped", { stopped: false });
    await givePlan(cloud, accountId, "Studio");
    key = await newKey();
  }, 60_000);

  test("is only sound: a file that breaks off is not sent and costs nothing", async () => {
    const [before, wastedBefore] = [await moneyLeft(), await waste()];
    await expect(sayDirectly(cloud, accountId, voiceId, "wav", `${SIX_PIECES}a ${REFUSED_SIGN}`)).rejects.toMatchObject({ code: "PROVIDER_FAILED" });
    expect([await moneyLeft(), await openHolds(), (await waste()) - wastedBefore]).toEqual([before, 0, wrongRequestWaste]);
  });
});

// spec/cloud/money.md, "Story: Pay first, then use / Text that cannot be spoken is found before anything is set aside"
describe("A text that cannot be spoken", () => {
  test("is refused before money is set aside and before the voice service is asked", async () => {
    const lines = async () => (await cloud.env.DB.prepare("SELECT COUNT(*) AS count FROM wallet_lines").first<{ count: number }>())?.count;
    const [asked, written, wastedBefore] = [speech.asked.length, await lines(), await waste()];
    for (const text of ["<|x|>", "<|<|a|>b|>", "<|a b\n|> ...", "?!", "\u{1F382}", "\u0000\u0007", "\uD800", "\uE000", "_", " <|end|> \u2014 "]) {
      const answer = await speak(text);
      expect([answer.status, await answer.json()], JSON.stringify(text)).toEqual([
        400,
        { error: "BAD_REQUEST", message: 'Nothing in "transcript" can be spoken. Write at least one letter or number.' },
      ]);
    }
    const page = await owner.send("/api/cloud/speak", JSON.stringify({ text: "<|x|>", voiceId }));
    expect(page.status).toBe(400);
    expect([speech.asked.length, await lines(), await waste()]).toEqual([asked, written, wastedBefore]);
  });

  test("is taken out of a text that can, and only what is spoken is paid, while the whole length is set aside so that our page finds the job again", async () => {
    const before = await moneyLeft();
    const asked = speech.asked.length;
    const heard = await listen(await speak(`${SIX_PIECES}<|x|>`));
    expect([heard, speech.asked.length - asked]).toEqual([{ bytes: 6 * SOUND_BYTES, isWhole: true }, 6]);
    expect(before - (await moneyLeft())).toBe(HEARD * LETTER);

    const mixed = await listen(await speak("Hel\uD800lo <|<|a|>b|>you\u0000"));
    expect([mixed.isWhole, speech.asked.at(-1)?.input.transcript]).toEqual([true, `Hel lo ${" ".repeat(10)}you`]);

    const [money, sent] = [await moneyLeft(), speech.asked.length];
    const dotted = `${"a".repeat(298)}. ${"\u2026".repeat(900)} ${"b".repeat(100)}<|x|>`;
    expect((await listen(await speak(dotted))).isWhole).toBe(true);
    const lines = await cloud.env.DB.prepare("SELECT kind, units FROM wallet_lines ORDER BY seq DESC LIMIT 2").all<{ kind: string; units: number }>();
    expect(lines.results.map(({ kind }) => kind)).toEqual(["finish", "hold"]);
    expect(lines.results[1]?.units).toBe(lettersOf(dotted));
    const spoken = speech.asked.slice(sent).map(({ input }) => String(input.transcript));
    expect(spoken.every(isSpoken)).toBe(true);
    expect(money - (await moneyLeft())).toBeLessThanOrEqual((299 + 300) * LETTER);
  });

  test("is found with the same rule as in our own voice service, and nothing that is left can be cleaned away there", () => {
    const service = fs.readFileSync(new URL("../../../services/voice/audio.py", import.meta.url), "utf8");
    expect(service).toContain(String.raw`re.sub(r"<\|[^|>]*\|>", " ", text)`);
    expect(service).toContain(String.raw`re.search(r"\w", piece)`);
    const signs = ["<|", "|>", "<", "|", ">", "a", "9", " ", ".", "\n", "\u0000", "\uD83C", "\u{1F382}", "é", "你", "_"];
    let seed = 7;
    const next = (most: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % most;
    };
    for (let turn = 0; turn < 3_000; turn += 1) {
      const text = Array.from({ length: next(60) + 1 }, () => signs[next(signs.length)]).join("");
      const clean = cleanText(text);
      expect(clean).not.toMatch(/<\|[^|>]*\|>/);
      expect(clean.isWellFormed()).toBe(true);
      expect(cleanText(clean)).toBe(clean);
      expect(lettersOf(clean)).toBe(lettersOf(text));
      for (const piece of spokenPiecesOf(clean)) expect(piece.replace(/<\|[^|>]*\|>/g, " ")).toMatch(/[\p{L}\p{N}]/u);
    }
    const deep = `${"<|".repeat(400)}a${"|>".repeat(400)}`;
    expect(isSpoken(cleanText(deep))).toBe(false);
  });
});

describe("Listening", () => {
  const hear = () =>
    cloud.fetch("/v1/audio/transcriptions", { method: "POST", headers: { "x-api-key": key, ...FORM }, body: formOf(recording(3), {}) });

  test("is paid when nobody says a word, and tells nothing when it is not paid", async () => {
    const before = await moneyLeft();
    speech.hear("");
    expect(await (await hear()).json()).toEqual({ text: "" });
    expect(before - (await moneyLeft())).toBe(3 * SECOND);
    speech.hear("The secret words.");
    await cloud.env.DB.prepare(
      `CREATE TRIGGER no_more_charges BEFORE INSERT ON wallet_lines WHEN NEW.kind = 'finish'
       BEGIN SELECT RAISE(ABORT, 'desk:STOPPED'); END`,
    ).run();
    const unpaid = await hear();
    await cloud.env.DB.prepare("DROP TRIGGER no_more_charges").run();
    expect([unpaid.status, await unpaid.text()]).toEqual([502, expect.not.stringContaining("secret")]);
    expect([before - (await moneyLeft()), await openHolds()]).toEqual([3 * SECOND, 0]);
  });

  test("is paid when the caller hangs up while it is heard", async () => {
    speech.feel("is slow");
    const before = await moneyLeft();
    const leave = new AbortController();
    const asked = speech.asked.length;
    const waiting = cloud
      .fetch("/v1/audio/transcriptions", { method: "POST", headers: { "x-api-key": key, ...FORM }, body: formOf(recording(3), {}), signal: leave.signal })
      .catch(() => undefined);
    await expect.poll(() => speech.asked.length).toBe(asked + 2);
    leave.abort();
    await waiting;
    await expect.poll(openHolds, { timeout: 5_000 }).toBe(0);
    await Effect.runPromise(Effect.sleep("100 millis"));
    expect(before - (await moneyLeft())).toBe(3 * SECOND);
  });
});
