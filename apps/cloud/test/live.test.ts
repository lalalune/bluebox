// spec/cloud/ears.md, "Story: Be heard right and at once"
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { mayActOn } from "../gen/cloud__ears.ts";
import { left } from "../gen/cloud__money.ts";
import { readWallet } from "../src/money/wallet.vibe";
import { liveServiceOf } from "../src/speech/live-service.ts";
import { Caller } from "./caller.ts";
import { OWNER_EMAIL, run } from "./cloud.ts";
import { EARS_KEY, FLUX, INK, LONGEST_NAP, PIECE_BYTES, letSocketsOut, noise, quiet, spoken, startEars, type FakeEars } from "./fake-ears.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { startSpeech, type FakeSpeech } from "./fake-speech.ts";
import { startOpenCloud, type OpenCloud } from "./home.ts";
import { Visitor } from "./people.ts";
import { FORM, formOf, giveMoney, recording } from "./voice.ts";

const SECOND = 180;
const PATIENT = { timeout: 8_000, interval: 20 } as const;

let cloud: OpenCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let ink: FakeEars;
let accountId = "";
let key = "";
const keepSocketsIn = letSocketsOut();

afterAll(keepSocketsIn);

async function owns(service: OpenCloud, letters: FakeMail): Promise<{ readonly accountId: string; readonly key: string }> {
  const owner = new Visitor(service, "203.0.113.1", service.address);
  const { id, projects } = await owner.enter(letters, OWNER_EMAIL);
  const made = await owner.ask("POST /api/cloud/projects/:id/keys", { name: "My phone" }, { id: projects[0]?.id ?? "" });
  return { accountId: id, key: made.body.key };
}

beforeAll(async () => {
  [mail, speech, ink] = await Promise.all([startMail(), startSpeech(), startEars(INK)]);
  cloud = await startOpenCloud({
    CLOUD_MAIL_API: mail.url,
    CLOUD_MAIL_FROM: "codes@example.com",
    CLOUD_SPEECH_API: speech.url,
    CLOUD_VOICE_KIND: "cartesia",
    CLOUD_VOICE_API: ink.url,
    CLOUD_VOICE_KEY: EARS_KEY,
  });
  ({ accountId, key } = await owns(cloud, mail));
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), ink.close()]);
});

beforeEach(() => {
  ink.feel("well");
  ink.tireAfter(LONGEST_NAP);
  ink.answerAfter(0);
});

const wallet = async () => run(readWallet(cloud.env.DB, accountId));
const moneyLeft = async () => left(await wallet());
const openHolds = async () => (await wallet()).holds.length;
const notes = async () => (await cloud.env.DB.prepare("SELECT id, what FROM attention WHERE seen_at IS NULL").all<{ readonly id: string; readonly what: string }>()).results;

async function calls(search = ""): Promise<Caller> {
  const caller = new Caller(cloud.address, key, search);
  expect(await caller.status).toBe(101);
  return caller;
}

async function leaves(caller: Caller): Promise<void> {
  caller.tell({ type: "end" });
  expect(await caller.closed).toBe(1000);
}

describe("Listening live with Ink 2", () => {
  test("opens only for a key, while listening is open, and as a line for sound", async () => {
    const knock = async (withKey = key, search = "") => new Caller(cloud.address, withKey, search).status;
    expect(await knock()).toBe(503);
    await cloud.env.DB.prepare("UPDATE desk SET listening_open = 1").run();
    expect(await knock("bbx_key_wrong")).toBe(401);
    expect([await knock(key, "?sample_rate=44"), await knock(key, "?sample_rate=fast")]).toEqual([400, 400]);
    const plain = await cloud.fetch("/v1/audio/live", { headers: { authorization: `Bearer ${key}` } });
    expect([plain.status, await plain.json()]).toMatchObject([400, { message: expect.stringContaining("WebSocket") as string }]);
    const poor = await calls();
    poor.send(spoken("hello"));
    expect(await poor.closed).toBe(1008);
    expect(poor.told).toEqual([{ type: "refused", error: "NO_MONEY", message: "There is not enough money left. Add money, then try again." }]);
    expect(ink.opened).toHaveLength(0);
    await giveMoney(cloud, accountId);
  });

  // spec/cloud/ears.md, "Story: Be heard right and at once / Only a turn that is over may be acted on"
  test("tells when they begin, what they say so far and what is probably all, and says it only when the turn is over", async () => {
    const before = await moneyLeft();
    const caller = await calls();
    caller.tell({ type: "names", names: ["Dr. Okafor", "Dr. Okafor", " Maple Street "] });
    await caller.play(Buffer.concat([quiet(5), spoken("we have a table"), quiet(4), spoken("at seven thirty"), quiet(8)]));
    await expect.poll(() => caller.said, PATIENT).toEqual(["we have a table at seven thirty"]);
    expect(caller.story).toEqual([
      "began",
      "words: we",
      "words: we have",
      "words: we have a",
      "words: we have a table",
      "draft: we have a table",
      "draft_off",
      "words: we have a table at",
      "words: we have a table at seven",
      "words: we have a table at seven thirty",
      "draft: we have a table at seven thirty",
      "said: we have a table at seven thirty",
    ]);
    expect([mayActOn("Draft"), mayActOn("WordsSoFar"), mayActOn("Said")]).toEqual([false, false, true]);
    const [{ params, key: sentKey } = { params: new URLSearchParams(), key: "" }] = ink.opened;
    expect(Object.fromEntries(params)).toMatchObject({ model: "ink-2", encoding: "pcm_s16le", sample_rate: "16000", cartesia_version: "2026-08-14" });
    expect(params.getAll("keyterm")).toEqual(["Dr. Okafor", "Maple Street"]);
    expect([sentKey, params.toString().includes(EARS_KEY)]).toEqual([EARS_KEY, false]);
    expect(new Set(ink.pieces())).toEqual(new Set([PIECE_BYTES]));
    await leaves(caller);
    expect([before - (await moneyLeft()), await openHolds(), ink.linesOpen()]).toEqual([3 * SECOND, 0, 0]);
  });

  test("tells a turn without words as nothing said, and sound in odd parts arrives whole", async () => {
    const caller = await calls();
    await caller.play(Buffer.concat([noise(3), quiet(7)]));
    await expect.poll(() => caller.story, PATIENT).toEqual(["began", "nothing"]);
    const sound = Buffer.concat([spoken("yes please"), quiet(7)]);
    for (let at = 0; at < sound.length; at += 1_100) caller.send(sound.subarray(at, at + 1_100));
    await expect.poll(() => caller.said, PATIENT).toEqual(["yes please"]);
    await leaves(caller);
  });

  // spec/cloud/ears.md, "Story: Be heard right and at once / Phone sound is doubled on its way to the live ears, because they answer sooner then"
  test("doubles phone sound for the ears, and charges the seconds of the phone", async () => {
    const before = await moneyLeft();
    const [opened, heard] = [ink.opened.length, ink.pieces().length];
    const caller = await calls("?sample_rate=8000");
    const sound = Buffer.concat([spoken("yes please"), quiet(7)]);
    const phone = Buffer.alloc(sound.length / 2);
    for (let at = 0; at < phone.length; at += 2) sound.copy(phone, at, at * 2, at * 2 + 2);
    caller.send(phone);
    await expect.poll(() => caller.said, PATIENT).toEqual(["yes please"]);
    await leaves(caller);
    expect(ink.opened[opened]?.params.get("sample_rate")).toBe("16000");
    expect(ink.pieces().slice(heard)).toEqual(Array.from({ length: sound.length / PIECE_BYTES }, () => PIECE_BYTES));
    expect(before - (await moneyLeft())).toBe(SECOND);
  });

  // spec/cloud/ears.md, "Story: Be heard right and at once / A line that breaks comes back, and no word is lost"
  test("hears the whole sentence once when the line breaks in the middle of it, and charges it once", async () => {
    const before = await moneyLeft();
    const opened = ink.opened.length;
    const caller = await calls();
    ink.breakAt("table");
    await caller.play(Buffer.concat([spoken("we have a table at seven thirty"), quiet(18)]), 2);
    await expect.poll(() => caller.said, PATIENT).toEqual(["we have a table at seven thirty"]);
    expect(ink.opened.length - opened).toBe(2);
    await leaves(caller);
    expect([before - (await moneyLeft()), await openHolds()]).toEqual([3 * SECOND, 0]);
  });

  test("says that the ears are gone after three seconds, charges nothing for it, and pieces still work", async () => {
    const before = await moneyLeft();
    for (const mood of ["are full", "never open", "say error"] as const) {
      ink.feel(mood);
      const caller = await calls();
      const began = Date.now();
      caller.send(spoken("hello"));
      expect(await caller.closed, mood).toBe(1011);
      expect(Date.now() - began, mood).toBeLessThan(4_500);
      expect(caller.story, mood).toEqual(["gone"]);
    }
    expect([await openHolds(), await moneyLeft(), await notes()]).toEqual([0, before, []]);
    expect(await cloud.env.DB.prepare("SELECT 1 FROM waste").first()).toBeNull();
    const piece = await cloud.fetch("/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${key}`, ...FORM }, body: formOf(recording(1), {}) });
    expect([piece.status, await piece.json()]).toEqual([200, { text: "Hello from the file." }]);
  }, 30_000);

  test("keeps the first word of the next sentence, which began before the ears said that the last one was over", async () => {
    const opened = ink.opened.length;
    const caller = await calls();
    ink.answerAfter(200);
    ink.breakAt("please");
    await caller.play(Buffer.concat([spoken("we have"), quiet(6), spoken("yes please"), quiet(12)]), 1);
    await expect.poll(() => caller.said, PATIENT).toEqual(["we have", "yes please"]);
    expect(ink.opened.length - opened).toBe(2);
    await leaves(caller);
  });

  test("hears the last words when the line breaks while it is being closed, and says them once", async () => {
    const before = await moneyLeft();
    const opened = ink.opened.length;
    const caller = await calls();
    await caller.play(spoken("one moment please"));
    ink.breakWhenClosing();
    caller.tell({ type: "pause" });
    await expect.poll(() => caller.said, PATIENT).toEqual(["one moment please"]);
    await leaves(caller);
    expect([ink.opened.length - opened, caller.said.length, before - (await moneyLeft()), await openHolds()]).toEqual([2, 1, SECOND, 0]);
  });

  test("comes back when the ears close a quiet line in the middle of a turn", async () => {
    const opened = ink.opened.length;
    const caller = await calls();
    ink.tireAfter(500);
    await caller.play(spoken("yes please"));
    await expect.poll(() => ink.opened.length - opened, PATIENT).toBe(2);
    ink.tireAfter(LONGEST_NAP);
    await caller.play(Buffer.concat([spoken("at seven"), quiet(7)]));
    await expect.poll(() => caller.said, PATIENT).toEqual(["yes please at seven"]);
    await leaves(caller);
  });

  // spec/cloud/ears.md, "Story: Be heard right and at once / Ears that only the owner can bring back are gone at once, and the owner is told"
  test("does not wait for ears that refuse our key, charges nothing, and tells the owner once until they hear again", async () => {
    const before = await moneyLeft();
    ink.feel("refuse the key");
    for (let calling = 0; calling < 2; calling += 1) {
      const caller = await calls();
      const began = Date.now();
      caller.send(spoken("hello"));
      expect(await caller.closed).toBe(1011);
      if (calling === 0) expect(Date.now() - began).toBeLessThan(1_500);
      expect(caller.story).toEqual(["gone"]);
    }
    expect([await openHolds(), await moneyLeft()]).toEqual([0, before]);
    expect(await notes()).toEqual([{ id: "ears:needs-owner", what: expect.stringContaining("Put a new one in as CLOUD_VOICE_KEY.") as string }]);
    ink.feel("well");
    const caller = await calls();
    await caller.play(Buffer.concat([spoken("hello"), quiet(7)]));
    await expect.poll(() => caller.said, PATIENT).toEqual(["hello"]);
    await leaves(caller);
    expect(await notes()).toEqual([]);
  });

  // spec/cloud/ears.md, "Story: Be heard right and at once / On hold the line rests, and rest is free"
  test("rests on hold when asked, ends the open turn, costs nothing meanwhile, and hears the first word after it", async () => {
    const before = await moneyLeft();
    const opened = ink.opened.length;
    const caller = await calls();
    await caller.play(spoken("one moment please"));
    caller.tell({ type: "pause" });
    await expect.poll(() => caller.said, PATIENT).toEqual(["one moment please"]);
    await expect.poll(() => [ink.linesOpen(), ink.opened.length - opened], PATIENT).toEqual([0, 1]);
    await expect.poll(openHolds, PATIENT).toBe(0);
    expect(before - (await moneyLeft())).toBe(SECOND);
    caller.send(Buffer.concat([spoken("hello"), quiet(7)]));
    await expect.poll(() => caller.said, PATIENT).toEqual(["one moment please", "hello"]);
    expect([ink.opened.length - opened, caller.story.at(-3)]).toEqual([2, "words: hello"]);
    await leaves(caller);
    expect(before - (await moneyLeft())).toBe(2 * SECOND);
  });

  test("rests by itself after five seconds without sound", async () => {
    const caller = await calls();
    const polite = ink.closedPolitely();
    caller.send(Buffer.concat([spoken("goodbye"), quiet(7)]));
    await expect.poll(() => ink.linesOpen(), PATIENT).toBe(1);
    await expect.poll(() => [ink.linesOpen(), ink.closedPolitely() - polite], PATIENT).toEqual([0, 1]);
    expect(await openHolds()).toBe(0);
    await leaves(caller);
  }, 20_000);

  // spec/cloud/ears.md, "Story: Be heard right and at once / Live sound is paid by the minute that was set aside, and only for the seconds that were sent"
  test("sets one minute aside, charges it when it is full, and ends when the next one cannot be paid", async () => {
    const before = await moneyLeft();
    const spare = 61 * SECOND;
    await cloud.env.DB.prepare("UPDATE wallets SET state = json_set(state, '$.used', json_extract(state, '$.used') + ?) WHERE account_id = ?")
      .bind(before - spare, accountId)
      .run();
    const caller = await calls();
    const playing = caller.play(quiet(752), 6);
    await expect.poll(openHolds, PATIENT).toBe(1);
    expect(await moneyLeft()).toBe(SECOND);
    await playing;
    expect(await caller.closed).toBe(1008);
    expect(caller.told.at(-1)).toMatchObject({ type: "refused", error: "NO_MONEY" });
    expect([await moneyLeft(), await openHolds()]).toEqual([SECOND, 0]);
    await cloud.env.DB.prepare("UPDATE wallets SET state = json_set(state, '$.used', json_extract(state, '$.used') - ?) WHERE account_id = ?")
      .bind(before - spare, accountId)
      .run();
  }, 40_000);

  test("charges the started seconds when the caller vanishes, and hangs up on the ears", async () => {
    const before = await moneyLeft();
    const caller = await calls();
    await caller.play(quiet(20));
    await expect.poll(() => ink.linesOpen(), PATIENT).toBe(1);
    caller.vanish();
    await expect.poll(() => ink.linesOpen(), PATIENT).toBe(0);
    await expect.poll(openHolds, PATIENT).toBe(0);
    expect(before - (await moneyLeft())).toBe(2 * SECOND);
  });

  test("ends with a plain reason when it is sent something else, or sound much faster than it is spoken", async () => {
    for (const wrong of ["hello", { type: "names", names: Array.from({ length: 101 }, (_, at) => `Name ${String(at)}`) }, { type: "names", names: ["a".repeat(1_201)] }]) {
      const caller = await calls();
      caller.tell(wrong as object);
      expect(await caller.closed).toBe(1008);
      expect(caller.told).toMatchObject([{ type: "refused", error: "BAD_REQUEST" }]);
    }
    const hasty = await calls();
    hasty.send(quiet(500));
    expect(await hasty.closed).toBe(1008);
    expect(hasty.told.at(-1)).toMatchObject({ error: "TOO_LARGE", message: "Send the sound as it is spoken, not faster." });
  });

  test("ends within the minute when listening is closed or the key is removed", async () => {
    const caller = await calls();
    await caller.play(quiet(3));
    caller.tell({ type: "pause" });
    await expect.poll(openHolds, PATIENT).toBe(0);
    await cloud.env.DB.prepare("UPDATE desk SET listening_open = 0").run();
    caller.send(quiet(3));
    expect(await caller.closed).toBe(1008);
    expect(caller.told.at(-1)).toMatchObject({ type: "refused", error: "NOT_OPEN" });
    await cloud.env.DB.prepare("UPDATE desk SET listening_open = 1").run();
  });

  test("writes no words into its database or logs", async () => {
    const caller = await calls();
    caller.tell({ type: "names", names: ["Marmalade Elephant"] });
    await caller.play(Buffer.concat([spoken("goodbye"), quiet(7)]));
    await expect.poll(() => caller.said, PATIENT).toEqual(["goodbye"]);
    await leaves(caller);
    const { results } = await cloud.env.DB.prepare("SELECT * FROM wallet_lines").all();
    for (const seen of [JSON.stringify(cloud.server.getLogs()), JSON.stringify(results)]) {
      expect(seen).not.toContain("goodbye");
      expect(seen).not.toContain("Marmalade");
    }
  });
});

describe("The program at home", () => {
  interface Heard {
    readonly news: readonly string[];
    readonly handedBack: () => Buffer;
    readonly ears: { readonly hear: (sound: Int16Array) => void; readonly rest: () => void; readonly close: () => void };
  }

  const listens = async (withKey = key): Promise<Heard> => {
    const file = pathToFileURL(path.resolve(import.meta.dirname, "../../../packages/cli/src/live-ears.ts")).href;
    const { openLiveEars } = (await import(file)) as {
      readonly openLiveEars: (access: object, wish: object, news: Readonly<Record<string, (what: unknown, sound: Int16Array) => void>>) => Heard["ears"];
    };
    const news: string[] = [];
    let handedBack: Buffer = Buffer.alloc(0);
    const ears = openLiveEars(
      { address: cloud.address, key: withKey },
      { rate: 16_000, names: ["Kyle"] },
      {
        onBegan: () => news.push("began"),
        onDraft: (words) => news.push(`draft: ${String(words)}`),
        onDraftOff: () => news.push("draft_off"),
        onSaid: (words) => news.push(`said: ${String(words)}`),
        onNothing: () => news.push("nothing"),
        onGone: (trouble, sound) => {
          handedBack = Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength);
          news.push(`gone: ${(trouble as { readonly code: string }).code}`);
        },
      },
    );
    return { news, ears, handedBack: () => handedBack };
  };
  const samples = (sound: Buffer) => new Int16Array(sound.buffer, sound.byteOffset, sound.length / 2);

  test("sends the first words while the line still opens, rests, goes on, and hears when the ears are gone", async () => {
    const { news, ears, handedBack } = await listens();
    ears.hear(samples(Buffer.from(Buffer.concat([spoken("hello"), quiet(7)]))));
    await expect.poll(() => news, PATIENT).toEqual(["began", "draft: hello", "said: hello"]);
    ears.hear(samples(spoken("one moment")));
    ears.rest();
    await expect.poll(() => news.at(-1), PATIENT).toBe("said: one moment");
    await expect.poll(openHolds, PATIENT).toBe(0);
    ink.feel("are full");
    ears.hear(samples(spoken("yes")));
    ears.hear(samples(spoken("please")));
    await expect.poll(() => news.at(-1), PATIENT).toBe("gone: NO_ANSWER");
    expect(handedBack().equals(spoken("yes please"))).toBe(true);
    const stranger = await listens("bbx_key_wrong");
    await expect.poll(() => stranger.news, PATIENT).toEqual(["gone: SIGN_IN"]);
    ink.feel("well");
    const last = await listens();
    last.ears.hear(samples(quiet(2)));
    await expect.poll(() => ink.linesOpen(), PATIENT).toBe(1);
    last.ears.close();
    await expect.poll(() => [ink.linesOpen(), last.news.length], PATIENT).toEqual([0, 0]);
  }, 20_000);
});

describe("Listening live with Flux, the setting for tests", () => {
  let flux: FakeEars;
  let letters: FakeMail;
  let other: OpenCloud;

  beforeAll(async () => {
    [letters, flux] = await Promise.all([startMail(), startEars(FLUX)]);
    other = await startOpenCloud({ CLOUD_MAIL_API: letters.url, CLOUD_MAIL_FROM: "codes@example.com", CLOUD_SPEECH_API: flux.url, CLOUD_EARS_KIND: "cloudflare" });
    await other.env.DB.prepare("UPDATE desk SET listening_open = 1").run();
  }, 60_000);

  afterAll(async () => {
    await other.close();
    await Promise.all([letters.close(), flux.close()]);
  });

  // spec/cloud/ears.md, "Story: Be heard right and at once / Cartesia listens live, and without its key nobody does"
  test("hears the same, also when the pause comes in the middle of a turn", async () => {
    const mine = await owns(other, letters);
    await giveMoney(other, mine.accountId);
    const caller = new Caller(other.address, mine.key, "?sample_rate=16000");
    expect(await caller.status).toBe(101);
    caller.tell({ type: "names", names: ["Kyle"] });
    flux.breakAt("have");
    await caller.play(Buffer.concat([spoken("we have a table"), quiet(7)]));
    await expect.poll(() => caller.said, PATIENT).toEqual(["we have a table"]);
    await caller.play(spoken("one moment"));
    caller.tell({ type: "pause" });
    await expect.poll(() => caller.said, PATIENT).toEqual(["we have a table", "one moment"]);
    await expect.poll(() => flux.linesOpen(), PATIENT).toBe(0);
    expect(Object.fromEntries(flux.opened[0]?.params ?? [])).toEqual({ encoding: "linear16", sample_rate: "16000", eager_eot_threshold: "0.5", keyterm: "Kyle" });
    await leaves(caller);
  });
});

describe("The setting for the ears", () => {
  test("is heard by Cartesia or by nobody live, and by Flux only when the setting for tests is picked", () => {
    const both = { ...cloud.env, CLOUD_VOICE_API: "https://api.cartesia.ai" };
    const onlyCloudflare = { ...both, CLOUD_VOICE_KEY: "" };
    const onlyCartesia = { ...both, CLOUD_SPEECH_API: "" };
    const isInk = (env: typeof both) => liveServiceOf(env)?.endsTurnWhenClosed;
    expect([isInk(both), isInk(onlyCloudflare), isInk(onlyCartesia)]).toEqual([true, undefined, true]);
    expect(isInk({ ...both, CLOUD_VOICE_KIND: "own" })).toBeUndefined();
    expect(isInk({ ...onlyCloudflare, CLOUD_EARS_KIND: "cloudflare" })).toBe(false);
    expect([isInk({ ...both, CLOUD_EARS_KIND: "cloudflare" }), isInk({ ...both, CLOUD_EARS_KIND: "cartesia" })]).toEqual([false, true]);
    expect([isInk({ ...onlyCloudflare, CLOUD_EARS_KIND: "cartesia" }), isInk({ ...onlyCartesia, CLOUD_EARS_KIND: "cloudflare" })]).toEqual([undefined, undefined]);
    expect([isInk({ ...both, CLOUD_EARS_KIND: "whisper" }), isInk({ ...both, CLOUD_EARS_KIND: "another" })]).toEqual([undefined, true]);
  });
});
