// spec/cloud/voices.md, "Story: Speak with my own copied voice"; spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
import { it } from "@effect/vitest";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { left } from "../gen/cloud__money.ts";
import { readWallet } from "../src/money/wallet.vibe";
import { whenThereIsRoom } from "../src/speech/room.vibe";
import { VoiceServiceIsFull, hasVoiceService } from "../src/speech/voice-service.ts";
import { readWav } from "../src/speech/wav.vibe";
import { tidyVoices } from "../src/voices/voices.vibe";
import { OWNER_EMAIL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { CARTESIA_BYTES, CARTESIA_KEY, cartesiaVars, startCartesia, type FakeCartesia } from "./fake-cartesia.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { REFUSED_SIGN, startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { Visitor } from "./people.ts";
import { giveMoney, givePlan, makeVoice, sayDirectly, wasted } from "./voice.ts";

const RAW = { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 };

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let cartesia: FakeCartesia;
let owner: Visitor;
let accountId = "";
let key = "";
let voiceId = "";

beforeAll(async () => {
  [mail, speech, cartesia] = await Promise.all([startMail(), startSpeech(), startCartesia()]);
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech), ...cartesiaVars(cartesia) });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1").run();
  owner = new Visitor(cloud);
  const account = await owner.enter(mail, OWNER_EMAIL);
  accountId = account.id;
  key = (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "My phone" }, { id: account.projects[0]?.id ?? "" })).body.key;
  await givePlan(cloud, accountId, "Creator");
  await giveMoney(cloud, accountId);
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), cartesia.close()]);
});

beforeEach(() => cartesia.feel("well"));

const now = () => Math.floor(Date.now() / 1000);
const wallet = async () => run(readWallet(cloud.env.DB, accountId));
const moneyLeft = async () => left(await wallet());
const openHolds = async () => (await wallet()).holds.length;

const waste = () => wasted(cloud, accountId);

const speak = (transcript: string) =>
  cloud.fetch("/tts/bytes", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({ model_id: "sonic-3.6", transcript, voice: { mode: "id", id: voiceId }, output_format: RAW }),
  });

describe("Hosted speech with the voices of Cartesia", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A copy whose answer got lost is found again and deleted"
  test("finds a copy whose answer got lost by the name that was sent with it, and deletes only that one", async () => {
    const kept = await makeVoice(owner, speech, "Kept");
    const [mine = ""] = cartesia.voices.keys();
    cartesia.feel("loses the answer");
    await expect(makeVoice(owner, speech, "Lost")).rejects.toThrow("PROVIDER_FAILED");
    expect(cartesia.voices.size).toBe(2);
    cartesia.feel("refuses");
    await run(tidyVoices(cloud.env, now() + 700));
    expect(cartesia.voices.size).toBe(2);
    cartesia.feel("well");
    await run(tidyVoices(cloud.env, now() + 700));
    expect([...cartesia.voices.keys()]).toEqual([mine]);
    const waiting = async () => (await cloud.env.DB.prepare("SELECT COUNT(*) AS count FROM voice_copies").first<{ count: number }>())?.count;
    expect(await waiting()).toBe(1);
    await run(tidyVoices(cloud.env, now() + 3_700));
    expect([await waiting(), cartesia.voices.size]).toEqual([0, 1]);
    await owner.ask("DELETE /api/cloud/voices/:id", undefined, { id: kept });
    await expect.poll(() => cartesia.voices.size).toBe(0);
  });

  test("copies a voice there as a private one, also when it has to wait a moment, and tells nobody its id", async () => {
    cartesia.fullFor(1);
    const away = cartesia.turnedAway();
    voiceId = await makeVoice(owner, speech);
    const [[id = "", form] = []] = [...cartesia.voices];
    expect(form?.toString("latin1")).toMatch(/name="access"\r\n(?:[^\r\n]+\r\n)*\r\nprivate/);
    expect(form?.toString("latin1")).not.toContain(OWNER_EMAIL);
    const seen = JSON.stringify((await owner.ask("GET /api/cloud/voices")).body);
    expect(seen).toContain(voiceId);
    expect(seen).not.toContain(id);
    expect([speech.voices.size, cartesia.voices.size, cartesia.turnedAway() - away]).toEqual([0, 1, 1]);
  });

  test("speaks with Sonic 3.6 in the copied voice, for the same price as before", async () => {
    const before = await moneyLeft();
    const response = await cloud.fetch("/v1/audio/speech", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({ input: "a".repeat(1_000) }),
    });
    expect(response.status).toBe(200);
    expect(readWav(new Uint8Array(await response.arrayBuffer()))?.samples.byteLength).toBe(4 * CARTESIA_BYTES);
    expect(cartesia.spoken.slice(-4).map(({ transcript }) => String(transcript).length)).toEqual([300, 300, 300, 100]);
    expect(cartesia.spoken.at(-1)).toEqual({
      model_id: "sonic-3.6",
      transcript: "a".repeat(100),
      voice: { id: [...cartesia.voices.keys()][0] },
      output_format: RAW,
      language: "en",
    });
    expect(before - (await moneyLeft())).toBe(100_000);
  });

  test("streams the sound while it is made, and charges only what had begun when the listener leaves", async () => {
    cartesia.feel("is slow");
    const before = await moneyLeft();
    const made = cartesia.whole();
    const heard = await speak("a".repeat(100));
    expect([heard.status, cartesia.whole(), await openHolds()]).toEqual([200, made, 1]);
    expect((await heard.arrayBuffer()).byteLength).toBe(CARTESIA_BYTES);
    expect([cartesia.whole(), before - (await moneyLeft())]).toEqual([made + 1, 10_000]);
    const begun = cartesia.spoken.length;
    const reader = (await speak("a".repeat(700))).body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await expect.poll(openHolds, { timeout: 5_000 }).toBe(0);
    const letters = cartesia.spoken.slice(begun).reduce((all, { transcript }) => all + String(transcript).length, 0);
    expect([before - (await moneyLeft()), letters < 700]).toEqual([10_000 + letters * 100, true]);
  });

  test("costs nothing when Cartesia refuses or says nothing, and only what was heard when it breaks off", async () => {
    const before = await moneyLeft();
    for (const mood of ["refuses", "says nothing", "has nothing left"] as const) {
      cartesia.feel(mood);
      expect((await speak("Hello")).status, mood).toBe(502);
    }
    cartesia.feel("breaks halfway");
    const response = await sayDirectly(cloud, accountId, voiceId, "pcm");
    expect(response.status).toBe(200);
    await expect(response.arrayBuffer()).rejects.toThrow("The sound broke off");
    expect([await openHolds(), before - (await moneyLeft())]).toEqual([0, 500]);
    cartesia.feel("well");
    const tricked = await sayDirectly(cloud, accountId, voiceId, "pcm", `${"a".repeat(600)}${REFUSED_SIGN} a`);
    await expect(tricked.arrayBuffer()).rejects.toThrow("The sound broke off");
    expect([await openHolds(), before - (await moneyLeft())]).toEqual([0, 60_500]);
  });

  // spec/cloud/money.md, "Story: Pay first, then use / A full voice service is asked again for a few seconds, and then it costs nobody anything"
  test("waits a little while Cartesia is full, then speaks and charges once", async () => {
    const before = await moneyLeft();
    const away = cartesia.turnedAway();
    cartesia.fullFor(2);
    const heard = await speak("a".repeat(100));
    expect([heard.status, (await heard.arrayBuffer()).byteLength]).toEqual([200, CARTESIA_BYTES]);
    expect([cartesia.turnedAway() - away, before - (await moneyLeft())]).toEqual([2, 10_000]);
  });

  test("says that the voices are busy after eight seconds, and counts nothing for anybody", async () => {
    const db = cloud.env.DB;
    const houseDay = async () => (await db.prepare("SELECT day_total AS total FROM desk").first<{ total: number }>())?.total;
    const listed = async (wanted: string) => (await owner.ask("GET /api/cloud/wallet")).body.lines.filter(({ kind }) => kind === wanted).length;
    const seen = () => listed("finish");
    const uncharged = await listed("release");
    const [money, failed, house, lines] = [await moneyLeft(), await waste(), await houseDay(), await seen()];
    cartesia.feel("is full");
    const began = Date.now();
    const answers = await Promise.all([
      speak("a".repeat(2_000)),
      cloud.fetch("/v1/audio/speech", { method: "POST", headers: { "x-api-key": key }, body: JSON.stringify({ input: "Hello" }) }),
      owner.send(`/api/cloud/voices/${voiceId}/preview`, Buffer.from("{}"), {}),
    ]);
    expect(Date.now() - began).toBeGreaterThan(7_900);
    for (const answer of answers) {
      expect(answer.status).toBe(429);
      expect(await answer.json()).toEqual({ error: "BUSY", message: "All voices are busy right now. Nothing was charged. Try again in a few seconds." });
    }
    expect([await openHolds(), await moneyLeft(), await waste(), await houseDay(), await seen()]).toEqual([0, money, failed, house, lines]);
    expect(await listed("release")).toBe(uncharged + 2);
  }, 30_000);

  test("waits for room before each piece of a long text, and charges what was heard when a later one finds none", async () => {
    const [before, away, failed] = [await moneyLeft(), cartesia.turnedAway(), await waste()];
    cartesia.feel("is slow");
    const whole = await speak("a".repeat(600));
    cartesia.fullFor(2);
    expect([whole.status, (await whole.arrayBuffer()).byteLength]).toEqual([200, 2 * CARTESIA_BYTES]);
    expect([cartesia.turnedAway() - away, before - (await moneyLeft())]).toEqual([2, 60_000]);

    const broken = await sayDirectly(cloud, accountId, voiceId, "pcm", "a".repeat(600));
    cartesia.feel("is full");
    await expect(broken.arrayBuffer()).rejects.toThrow("The sound broke off");
    expect([await openHolds(), before - (await moneyLeft()), await waste()]).toEqual([0, 90_000, failed]);
  }, 60_000);

  test("sends and charges nothing of a whole file when a later piece finds no room", async () => {
    const [before, failed] = [await moneyLeft(), await waste()];
    cartesia.feel("is slow");
    const file = sayDirectly(cloud, accountId, voiceId, "wav", "b".repeat(600));
    await expect.poll(() => cartesia.spoken.at(-1)?.transcript, { timeout: 8_000 }).toBe("b".repeat(300));
    cartesia.feel("is full");
    await expect(file).rejects.toMatchObject({ code: "BUSY" });
    expect([await openHolds(), await moneyLeft(), await waste()]).toEqual([0, before, failed]);
  }, 60_000);

  test("settles at once and charges nothing when the listener leaves while the voices are busy", async () => {
    const [before, away] = [await moneyLeft(), cartesia.turnedAway()];
    cartesia.feel("is full");
    const leave = new AbortController();
    const waiting = sayDirectly(cloud, accountId, voiceId, "pcm", "Hello", leave.signal);
    await expect.poll(cartesia.turnedAway).toBeGreaterThan(away);
    leave.abort();
    await expect(waiting).rejects.toMatchObject({ code: "PROVIDER_FAILED" });
    await expect.poll(openHolds, { timeout: 2_000 }).toBe(0);
    expect(await moneyLeft()).toBe(before);
  });

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A copied voice belongs to one account, and a removed voice never comes back"
  test("asks only the service that made a copy to delete it, and takes a copy that is not there as gone", async () => {
    const gone = async () => (await cloud.env.DB.prepare("SELECT provider_gone_at AS at FROM voices WHERE id = ?").bind(voiceId).first<{ at: number | null }>())?.at ?? null;
    const [id = ""] = cartesia.voices.keys();
    cartesia.feel("refuses");
    await owner.ask("DELETE /api/cloud/voices/:id", undefined, { id: voiceId });
    expect((await speak("Hello")).status).toBe(404);
    const elsewhere = { DB: cloud.env.DB, BOX: cloud.env.BOX, ...voiceVars(speech) } as unknown as RunningCloud["env"];
    const asked = speech.asked.length;
    await run(tidyVoices(elsewhere, now()));
    expect([await gone(), speech.asked.length, cartesia.voices.has(id)]).toEqual([null, asked, true]);
    cartesia.feel("well");
    cartesia.voices.delete(id);
    await run(tidyVoices(cloud.env, now()));
    expect(cartesia.deleted.at(-1)).toBe(id);
    expect(await gone()).not.toBeNull();
  });
});

describe("The wait for a free voice", () => {
  it.effect("grows from a quarter of a second, and ends eight seconds after the first try", () =>
    Effect.gen(function* () {
      const askedAt: number[] = [];
      const clock = yield* Clock.Clock;
      const asking = yield* Effect.forkChild(
        Effect.flip(
          whenThereIsRoom(() => {
            askedAt.push(clock.currentTimeMillisUnsafe());
            return Promise.reject(new VoiceServiceIsFull());
          }),
        ),
      );
      for (let turn = 0; turn < 90; turn += 1) {
        yield* TestClock.withLive(Effect.sleep("1 millis"));
        yield* TestClock.adjust("100 millis");
      }
      expect(yield* Fiber.join(asking)).toMatchObject({ code: "BUSY" });
      expect(askedAt.map((at) => at - (askedAt[0] ?? 0))).toEqual([0, 250, 750, 1_750, 3_750, 7_750, 8_000]);
    }),
  );
});

describe("The setting for the voice service", () => {
  test("counts only with a known kind, a safe address and a key", () => {
    const ready = { ...cloud.env, CLOUD_VOICE_KIND: "cartesia", CLOUD_VOICE_API: "https://api.cartesia.ai", CLOUD_VOICE_KEY: CARTESIA_KEY };
    expect(hasVoiceService(ready)).toBe(true);
    for (const wrong of [
      { CLOUD_VOICE_KIND: "" },
      { CLOUD_VOICE_KIND: "toString" },
      { CLOUD_VOICE_API: "http://api.cartesia.ai" },
      { CLOUD_VOICE_API: "" },
      { CLOUD_VOICE_KEY: "" },
    ]) {
      expect(hasVoiceService({ ...ready, ...wrong }), JSON.stringify(wrong)).toBe(false);
    }
  });
});
