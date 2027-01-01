// spec/cloud/voices.md, "Story: Speak with my own copied voice"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { CLOUD_LIMITS, VOICE_PREVIEW, sha256Hex, type RefusalCode, type VoicesView } from "@bluebox/core";
import { left } from "../gen/cloud__money.ts";
import { hold, readWallet } from "../src/money/wallet.vibe";
import { readWav } from "../src/speech/wav.vibe";
import { tidyVoices } from "../src/voices/voices.vibe";
import { OWNER_EMAIL, run } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { SOUND_BYTES, startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { startOpenCloud, type OpenCloud } from "./home.ts";
import { Visitor } from "./people.ts";
import { FORM, TALK, formOf, giveMoney, givePlan, loudThenQuiet, makeVoice, recording, sendCopy, twoChannels } from "./voice.ts";

const DAY = 86_400;

let cloud: OpenCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let visitors = 0;

beforeAll(async () => {
  [mail, speech] = await Promise.all([startMail(), startSpeech()]);
  cloud = await startOpenCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech) });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1, signups_open = 1").run();
}, 60_000);

beforeEach(async () => {
  speech.feel("well");
  speech.timesFrom("both");
  await cloud.env.DB.batch([cloud.env.DB.prepare("DELETE FROM tries"), cloud.env.DB.prepare("DELETE FROM voice_copies")]);
});

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close()]);
});

const now = () => Math.floor(Date.now() / 1000);

async function enter(name: string): Promise<{ readonly who: Visitor; readonly id: string }> {
  visitors += 1;
  const who = new Visitor(cloud, `198.51.100.${String(visitors)}`, cloud.address);
  const account = await who.enter(mail, `${name}@example.com`);
  return { who, id: account.id };
}

async function sentenceFor(who: Visitor): Promise<{ readonly sentenceId: string; readonly sentence: string; readonly all: string }> {
  const { sentenceId, sentence, page } = (await who.ask("POST /api/cloud/voices/sentence")).body;
  return { sentenceId, sentence, all: [sentence, ...page].join(" ") };
}

const view = async (who: Visitor) => (await who.ask("GET /api/cloud/voices")).body;
const preview = (who: Visitor, id: string) => who.send(`/api/cloud/voices/${id}/preview`, "");
const type = (who: Visitor, voiceId: string, text = "Hello") => who.send("/api/cloud/speak", JSON.stringify({ text, voiceId }));
const errorOf = async (response: Awaited<ReturnType<Visitor["send"]>>) =>
  /"error":"([A-Z_]+)"/.exec(await response.text())?.[1] as RefusalCode | undefined;
const clones = () => speech.asked.filter(({ model }) => model === "voices/clone").length;
const moneyLeft = async (id: string) => left(await run(readWallet(cloud.env.DB, id)));

async function rowsOf(id: string) {
  const { results } = await cloud.env.DB.prepare(
    "SELECT name, removed_at IS NOT NULL AS removed, provider_gone_at IS NOT NULL AS gone FROM voices WHERE account_id = ? ORDER BY rowid",
  )
    .bind(id)
    .all<{ readonly name: string; readonly removed: number; readonly gone: number }>();
  return results;
}

const waitingCopies = async () => (await cloud.env.DB.prepare("SELECT COUNT(*) AS count FROM voice_copies").first<{ readonly count: number }>())?.count;

describe("Copying a voice", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A voice is copied only after the person reads a fresh sentence out loud and agrees"
  test("needs the read sentence and a yes, and a sentence makes one voice only", async () => {
    const { who, id } = await enter("ann");
    const { sentenceId, sentence, all } = await sentenceFor(who);
    expect(sentence).toMatch(/^My name is my own, this is my voice, and I agree that Bluebox makes a copy of it\. My words are [a-z]+, [a-z]+, [a-z]+\.$/);
    const made = clones();

    speech.hear(all);
    expect(await sendCopy(who, { sentenceId, agree: "no" })).toMatchObject({ status: 400, refused: { error: "BAD_REQUEST" } });
    speech.hear("Hello, I am somebody else and I read nothing.");
    const unheard = await sendCopy(who, { sentenceId });
    expect(unheard).toMatchObject({ status: 422, refused: { error: "VOICE_CHECK", message: expect.stringMatching(/^We did not hear the sentence\. Please try again/) as string } });
    expect(unheard.refused).not.toHaveProperty("why");
    speech.hear(sentence.split(" ").slice(-3).join(" "));
    expect((await sendCopy(who, { sentenceId })).refused.error).toBe("VOICE_CHECK");
    speech.hear(all);
    speech.feel("refuses");
    expect(await sendCopy(who, { sentenceId })).toMatchObject({ status: 502, refused: { error: "PROVIDER_FAILED" } });
    speech.feel("well");
    expect([clones(), speech.voices.size, await rowsOf(id)]).toEqual([made, 0, []]);

    const done = await sendCopy(who, { sentenceId, name: " Ann's voice " });
    expect(done).toMatchObject({ status: 200, view: { voices: [{ name: "Ann's voice" }], allowed: 1, mayAdd: false, maySpeak: false } });
    const [provider, sent] = [...speech.voices][0] ?? [];
    expect(sent?.includes("RIFF")).toBe(true);
    expect(JSON.stringify(done.view)).not.toContain(provider);
    const kept = await cloud.env.DB.prepare("SELECT consent_sentence AS sentence, consent_at AS at FROM voices").first();
    expect(kept).toEqual({ sentence, at: expect.any(Number) as number });

    await givePlan(cloud, id, "Creator");
    expect((await sendCopy(who, { sentenceId })).refused.error).toBe("NOT_FOUND");
    const late = await sentenceFor(who);
    speech.hear(late.all);
    await cloud.env.DB.prepare("UPDATE voice_sentences SET expires_at = ? WHERE id = ?").bind(now(), late.sentenceId).run();
    expect((await sendCopy(who, { sentenceId: late.sentenceId })).refused.error).toBe("NOT_FOUND");
    const other = await enter("ben");
    const theirs = await sentenceFor(other.who);
    speech.hear(theirs.all);
    expect((await sendCopy(who, { sentenceId: theirs.sentenceId })).refused.error).toBe("NOT_FOUND");
    expect(speech.voices.size).toBe(1);
  });

  test("says what is wrong with a recording before anything listens to it", async () => {
    const { who } = await enter("cleo");
    const { sentenceId } = await sentenceFor(who);
    const asked = speech.asked.length;
    for (const [file, status, error, why] of [
      [recording(7), 422, "VOICE_CHECK", "short"],
      [recording(91), 422, "VOICE_CHECK", "long"],
      [recording(9, 10), 422, "VOICE_CHECK", "quiet"],
      [recording(110, 6_000, 48_000), 413, "TOO_LARGE", undefined],
      [Buffer.from("this is not a sound file, but it is long enough to look"), 400, "BAD_REQUEST", undefined],
    ] as const) {
      const answer = await sendCopy(who, { sentenceId }, file);
      expect(answer).toMatchObject({ status, refused: { error } });
      expect(answer.refused.why).toBe(why);
    }
    expect((await sendCopy(who, { sentenceId, name: "" })).refused.error).toBe("BAD_REQUEST");
    expect((await sendCopy(who, { sentenceId, name: "a".repeat(41) })).refused.error).toBe("BAD_REQUEST");
    expect((await who.send("/api/cloud/voices", formOf(undefined, { sentenceId, name: "Me", agree: "yes" }), FORM)).status).toBe(400);
    expect(speech.asked).toHaveLength(asked);
  });

  test("takes a recording only from a signed-in person on our own pages, while speaking is open", async () => {
    const { who } = await enter("dora");
    const body = formOf(recording(12), { sentenceId: "sen_1", name: "Me", agree: "yes" });
    const stranger = new Visitor(cloud, "203.0.113.9", cloud.address);
    for (const path of ["/api/cloud/voices", "/api/cloud/voices/voi_1/preview", "/api/cloud/speak"]) {
      expect(await errorOf(await stranger.send(path, body, FORM)), path).toBe("SIGN_IN");
      expect(await errorOf(await who.send(path, body, { ...FORM, origin: "https://evil.example" })), path).toBe("NOT_ALLOWED");
      expect(await errorOf(await who.send(path, body, { ...FORM, "x-bluebox": "" })), path).toBe("NOT_ALLOWED");
    }
    for (const [change, back, error] of [
      ["speaking_open = 0", "speaking_open = 1", "NOT_OPEN"],
      ["stopped = 1", "stopped = 0", "STOPPED"],
    ] as const) {
      await cloud.env.DB.prepare(`UPDATE desk SET ${change}`).run();
      expect(await errorOf(await who.send("/api/cloud/voices", body, FORM))).toBe(error);
      expect((await who.ask("POST /api/cloud/voices/sentence")).error).toBe(error);
      expect(await errorOf(await preview(who, "voi_1"))).toBe(error);
      expect(await errorOf(await type(who, "voi_1"))).toBe(error);
      expect(await view(who)).toMatchObject({ mayAdd: false, maySpeak: false });
      await cloud.env.DB.prepare(`UPDATE desk SET ${back}`).run();
    }
    expect(await view(who)).toMatchObject({ voices: [], allowed: 1, mayAdd: true, maySpeak: false });
  });

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / Before paying a person has one voice and one fixed sentence, and a plan with money opens the rest"
  test("makes three voices a day, checks ten recordings, gives a copy back that did not arrive, and gives 50 sentences", async () => {
    const { who, id } = await enter("eli");
    await givePlan(cloud, id, "Studio");
    await makeVoice(who, speech, "One");
    speech.feel("loses the answer");
    await expect(makeVoice(who, speech, "Lost")).rejects.toThrow("PROVIDER_FAILED");
    speech.feel("well");
    await makeVoice(who, speech, "Two");
    await makeVoice(who, speech, "Three");
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(all);
    expect((await sendCopy(who, { sentenceId })).refused).toMatchObject({ error: "TOO_OFTEN", message: expect.stringContaining("3 voices") as string });
    expect((await view(who)).voices.map(({ name }) => name)).toEqual(["Three", "Two", "One"]);

    speech.hear("nothing");
    const answers = [];
    for (let turn = 0; turn < 7; turn += 1) answers.push((await sendCopy(who, { sentenceId })).refused.error);
    expect(answers).toEqual([...Array.from({ length: 6 }, () => "VOICE_CHECK"), "TOO_OFTEN"]);

    const { who: full } = await enter("fay");
    await cloud.env.DB.prepare("UPDATE tries SET count = 300 WHERE what LIKE 'voice-copy-house:%'").run();
    const last = await sentenceFor(full);
    speech.hear(last.all);
    expect((await sendCopy(full, { sentenceId: last.sentenceId })).refused.error).toBe("HOUSE_LIMIT");
    await cloud.env.DB.prepare("DELETE FROM tries WHERE what LIKE 'voice-copy-house:%'").run();
    expect((await sendCopy(full, { sentenceId: last.sentenceId })).status).toBe(200);
    await cloud.env.DB.prepare("UPDATE tries SET count = 49 WHERE what LIKE 'voice-sentence:%'").run();
    expect((await full.ask("POST /api/cloud/voices/sentence")).status).toBe(200);
    expect((await full.ask("POST /api/cloud/voices/sentence")).error).toBe("TOO_OFTEN");
  });

  test("lets only as many voices in as fit, also when two arrive at once, and keeps no copy that lost", async () => {
    const { who, id } = await enter("gil");
    const [before, made] = [speech.voices.size, clones()];
    const letGo = Promise.withResolvers<undefined>();
    speech.holdCopies(letGo.promise);
    const first = await sentenceFor(who);
    speech.hear(first.all);
    const early = sendCopy(who, { sentenceId: first.sentenceId });
    await expect.poll(clones, { timeout: 5_000 }).toBe(made + 1);
    speech.holdCopies(Promise.resolve());
    const second = await sentenceFor(who);
    speech.hear(second.all);
    const late = await sendCopy(who, { sentenceId: second.sentenceId });
    letGo.resolve(undefined);
    expect([late, await early].map(({ status, refused }) => [status, refused.error])).toEqual([[200, undefined], [429, "BUSY"]]);
    expect([(await view(who)).voices.length, speech.voices.size, await waitingCopies()]).toEqual([1, before + 1, 0]);
    expect(await rowsOf(id)).toEqual([{ name: "Me", removed: 0, gone: 0 }]);

    const third = await sentenceFor(who);
    speech.hear(third.all);
    expect((await sendCopy(who, { sentenceId: third.sentenceId })).refused.error).toBe("NO_PLAN");
    await givePlan(cloud, id, "Starter");
    expect((await sendCopy(who, { sentenceId: third.sentenceId })).refused.error).toBe("NOT_ALLOWED");
    await givePlan(cloud, id, "Creator");
    expect(await sendCopy(who, { sentenceId: third.sentenceId })).toMatchObject({ status: 200, view: { allowed: 3, mayAdd: true } });
  });

  test("finishes a copy that was begun, or leaves none, when the person goes away", async () => {
    const { who, id } = await enter("hugo");
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(all);
    const leave = new AbortController();
    const made = clones();
    speech.feel("is slow");
    const waiting = who.send("/api/cloud/voices", formOf(recording(12), { sentenceId, name: "Me", agree: "yes" }), FORM, leave.signal);
    await expect.poll(clones, { timeout: 5_000 }).toBe(made + 1);
    leave.abort();
    await expect(waiting).rejects.toThrow();
    await expect.poll(async () => (await rowsOf(id)).length, { timeout: 5_000 }).toBe(1);
    expect(await rowsOf(id)).toEqual([{ name: "Me", removed: 0, gone: 0 }]);
  });
});


function wavIn(sent: Buffer): Uint8Array<ArrayBuffer> {
  const from = sent.indexOf("RIFF");
  return new Uint8Array(sent.subarray(from, from + 8 + sent.readUInt32LE(from + 4)));
}

const lastClip = () => wavIn([...speech.voices.values()].at(-1) ?? Buffer.alloc(0));
const lastListened = () => new Uint8Array(Buffer.from(String(speech.asked.findLast(({ model }) => model.includes("whisper"))?.input.audio), "base64"));
const samplesOf = (wav: Uint8Array) => Buffer.from(readWav(wav)?.samples ?? new Uint8Array());

describe("The part of a recording that is copied", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the part that was really read is copied"
  test("lies in the first 40 seconds, in one channel, and is the same sound that was listened to", async () => {
    const { who } = await enter("rita");
    const { sentenceId, all } = await sentenceFor(who);
    const words = all.split(" ");
    const read = words.map((word, at) => ({ word, start: 4 + at * 0.25, end: 4.2 + at * 0.25 }));
    speech.hear([{ word: "Okay,", start: 1, end: 1.5 }, ...read]);
    expect((await sendCopy(who, { sentenceId }, twoChannels(75))).status).toBe(200);
    const [listened, sent] = [readWav(lastListened()), readWav(lastClip())];
    expect([listened?.channels, listened?.samples.byteLength]).toEqual([1, 40 * 16_000 * 2]);
    expect([sent?.channels, sent?.rate]).toEqual([1, 16_000]);
    const at = samplesOf(lastListened()).indexOf(samplesOf(lastClip()));
    expect(at / 32_000).toBeCloseTo(3.8, 2);
    expect(samplesOf(lastClip()).length / 32_000).toBeCloseTo(4 + words.length * 0.25 - 0.05 + 0.2 - 3.8, 2);
  });

  test("leaves out what others say before and after it, and refuses nobody for that", async () => {
    const { who } = await enter("sam");
    const old = await sentenceFor(who);
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(old.all);
    expect((await sendCopy(who, { sentenceId: old.sentenceId })).refused.error).toBe("NOT_FOUND");
    expect((await sendCopy(who, { sentenceId })).refused.error).toBe("VOICE_CHECK");
    const [before, after] = [TALK.split(" "), `${TALK} ${TALK}`.split(" ")];
    const said = [...before, ...all.split(" ").slice(0, 25 + 34), ...after];
    speech.hear(said.map((word, at) => ({ word, start: at * 0.3, end: at * 0.3 + 0.28 })));
    expect((await sendCopy(who, { sentenceId }, recording(30))).status).toBe(200);
    expect(samplesOf(lastClip()).length / 32_000).toBeCloseTo((25 + 34) * 0.3 + 0.02, 1);
  });

  test("must be five seconds long and loud enough, whatever else is in the recording", async () => {
    const { who } = await enter("sue");
    const { sentenceId, sentence, all } = await sentenceFor(who);
    const made = clones();
    speech.hear(sentence.split(" ").map((word, at) => ({ word, start: 2 + at * 0.18, end: 2.17 + at * 0.18 })));
    expect((await sendCopy(who, { sentenceId }, recording(20))).refused).toMatchObject({ error: "VOICE_CHECK", message: expect.stringContaining("too little of the text") as string });
    speech.hear(all.split(" ").map((word, at) => ({ word, start: 12 + at * 0.1, end: 12.09 + at * 0.1 })));
    expect((await sendCopy(who, { sentenceId }, loudThenQuiet(11, 11))).refused).toMatchObject({ error: "VOICE_CHECK", why: "quiet" });
    expect(clones()).toBe(made);
  });

  test("is never guessed: without word times a second listener is asked, and without any nothing is copied", async () => {
    const { who } = await enter("sol");
    const { sentenceId, all } = await sentenceFor(who);
    const made = clones();
    speech.hear(all);
    speech.timesFrom("nobody");
    expect(await sendCopy(who, { sentenceId })).toMatchObject({ status: 502, refused: { error: "PROVIDER_FAILED" } });
    expect(clones()).toBe(made);
    speech.timesFrom("the small one");
    expect((await sendCopy(who, { sentenceId })).status).toBe(200);
    const models = speech.asked.map(({ model }) => model).filter((model) => model.includes("whisper"));
    expect(models.slice(-2)).toEqual(["@cf/openai/whisper-large-v3-turbo", "@cf/openai/whisper"]);
  });
});

describe("A day of ten recordings", () => {
  test("counts none that nobody checked, because the listening or the copying service was down", async () => {
    const { who } = await enter("tess");
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(all);
    speech.feel("refuses");
    for (let turn = 0; turn < 12; turn += 1) expect((await sendCopy(who, { sentenceId })).refused.error).toBe("PROVIDER_FAILED");
    speech.feel("loses the answer");
    for (let turn = 0; turn < 3; turn += 1) expect((await sendCopy(who, { sentenceId })).refused.error).toBe("PROVIDER_FAILED");
    speech.feel("well");
    expect((await sendCopy(who, { sentenceId })).status).toBe(200);
  });
});

// spec/cloud/voices.md, "Story: Speak with my own copied voice / The owner can delete the voices of an account that is on hold"
describe("The voices of an account on hold", () => {
  test("are deleted by the owner with one press, for good, and only while it is on hold", async () => {
    const owner = new Visitor(cloud, "198.51.100.250", cloud.address);
    await owner.enter(mail, OWNER_EMAIL);
    const { who, id } = await enter("uwe");
    await givePlan(cloud, id, "Creator");
    await giveMoney(cloud, id);
    const [first, second] = [await makeVoice(who, speech, "One"), await makeVoice(who, speech, "Two")];
    const { who: bystander } = await enter("vic");
    const kept = await makeVoice(bystander, speech, "Kept");
    const there = speech.voices.size;
    const wipe = (email: string) => owner.ask("POST /api/cloud/desk/voices", { email });
    expect((await wipe("uwe@example.com")).body).toMatchObject({ error: "NOT_ALLOWED", message: "Put this account on hold first. Then you can delete its voices." });
    expect((await wipe("nobody@example.com")).error).toBe("NOT_FOUND");
    expect((await who.ask("POST /api/cloud/desk/voices", { email: "vic@example.com" })).error).toBe("NOT_FOUND");
    const held = (await owner.ask("POST /api/cloud/desk/freeze", { email: "uwe@example.com", frozen: true })).body.held;
    expect(held).toContainEqual({ email: "uwe@example.com", voices: 2 });
    expect((await wipe(" Uwe@Example.com ")).body.held).toContainEqual({ email: "uwe@example.com", voices: 0 });
    await expect.poll(() => speech.voices.size).toBe(there - 2);
    expect((await who.ask("GET /api/cloud/voices")).body.voices).toEqual([]);
    expect((await who.ask("POST /api/cloud/voices/sentence")).error).toBe("FROZEN");
    await owner.ask("POST /api/cloud/desk/freeze", { email: "uwe@example.com", frozen: false });
    for (const voice of [first, second]) expect((await who.send("/api/cloud/speak", JSON.stringify({ text: "Hello", voiceId: voice }))).status).toBe(404);
    expect((await bystander.ask("GET /api/cloud/voices")).body.voices.map((voice) => voice.id)).toEqual([kept]);
  });
});

describe("A copy whose answer got lost", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A copy whose answer got lost is found again and deleted"
  test("is deleted at the voice service, and the same sentence can be read again", async () => {
    const { who, id } = await enter("tina");
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(all);
    const before = speech.voices.size;
    speech.feel("loses the answer");
    expect((await sendCopy(who, { sentenceId })).refused.error).toBe("PROVIDER_FAILED");
    expect([speech.voices.size, await rowsOf(id), await waitingCopies()]).toEqual([before + 1, [], 1]);
    speech.feel("well");
    expect((await sendCopy(who, { sentenceId })).status).toBe(200);
    await run(tidyVoices(cloud.env, now()));
    expect(speech.voices.size).toBe(before + 2);

    speech.feel("refuses");
    await run(tidyVoices(cloud.env, now() + 10_000));
    const note = "SELECT COUNT(*) AS notes FROM attention WHERE id = 'voices:stuck' AND seen_at IS NULL";
    expect([await waitingCopies(), await cloud.env.DB.prepare(note).first()]).toEqual([1, { notes: 1 }]);
    speech.feel("well");
    await run(tidyVoices(cloud.env, now() + 700));
    expect([speech.voices.size, await waitingCopies()]).toEqual([before + 1, 1]);
    await run(tidyVoices(cloud.env, now() + 3_700));
    expect([speech.voices.size, await waitingCopies()]).toEqual([before + 1, 0]);
    expect((await preview(who, (await view(who)).voices[0]?.id ?? "")).status).toBe(200);
  });
});

describe("Recording again", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A new recording takes the place of the old voice in one step"
  test("keeps the old voice until the new one is there, and then only the new one is left", async () => {
    const { who, id } = await enter("uma");
    const old = await makeVoice(who, speech, "Old");
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear("nothing");
    expect((await sendCopy(who, { sentenceId, replaces: old })).refused.error).toBe("VOICE_CHECK");
    speech.hear(all);
    expect((await sendCopy(who, { sentenceId })).refused.error).toBe("NO_PLAN");
    speech.feel("loses the answer");
    expect((await sendCopy(who, { sentenceId, replaces: old })).refused.error).toBe("PROVIDER_FAILED");
    speech.feel("well");
    await cloud.env.DB.prepare("UPDATE tries SET count = 3 WHERE what LIKE 'voice-copy:%'").run();
    await sendCopy(who, { sentenceId, replaces: old });
    expect((await view(who)).voices).toMatchObject([{ id: old }]);
    expect((await preview(who, old)).status).toBe(200);

    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const done = await sendCopy(who, { sentenceId, replaces: old, name: "New" });
    expect(done).toMatchObject({ status: 200, view: { voices: [{ name: "New" }], allowed: 1 } });
    expect(await errorOf(await preview(who, old))).toBe("NOT_FOUND");
    await expect.poll(() => rowsOf(id)).toEqual([{ name: "Old", removed: 1, gone: 1 }, { name: "New", removed: 0, gone: 0 }]);
  });

  test("works after a change to a smaller plan, and never touches somebody else's voice", async () => {
    const { who, id } = await enter("vera");
    await givePlan(cloud, id, "Creator");
    const [one] = [await makeVoice(who, speech, "One"), await makeVoice(who, speech, "Two")];
    await givePlan(cloud, id, "Starter");
    const other = await enter("wim");
    const theirs = await makeVoice(other.who, speech, "Wim");
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(all);
    expect((await sendCopy(who, { sentenceId, replaces: theirs })).refused.error).toBe("NOT_ALLOWED");
    expect((await sendCopy(who, { sentenceId, replaces: one, name: "Three" })).view.voices.map(({ name }) => name)).toEqual(["Three", "Two"]);
    expect((await view(other.who)).voices).toMatchObject([{ id: theirs }]);
  });
});

describe("The person's own Mac", () => {
  const secret = "a secret that stays on this Mac";
  const JSON_BODY = { "content-type": "application/json" } as const;

  async function macOf(who: Visitor): Promise<string> {
    const { code } = (await who.ask("POST /api/cloud/keys/code", { proof: sha256Hex(secret) })).body;
    const claimed = await cloud.fetch("/api/cloud/keys/claim", { method: "POST", body: JSON.stringify({ code, secret }) });
    return ((await claimed.json()) as { readonly key: string }).key;
  }

  async function withKey(key: string, method: string, path: string, body?: Uint8Array | string, headers: Readonly<Record<string, string>> = {}) {
    const response = await cloud.fetch(path, { method, headers: { authorization: `Bearer ${key}`, ...headers }, ...(body === undefined ? {} : { body }) });
    const text = await response.text();
    const isJson = response.headers.get("content-type")?.startsWith("application/json") === true;
    return { status: response.status, body: (isJson ? JSON.parse(text) : {}) as VoicesView & { readonly error?: RefusalCode; readonly sentenceId: string; readonly sentence: string; readonly page: readonly string[] } };
  }

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the person and their own Mac look after the voices, and no agent ever makes one"
  test("makes, hears, renames, records again and removes voices of its own account, with every check of the page", async () => {
    const { who, id } = await enter("xena");
    const key = await macOf(who);
    const asked = await withKey(key, "POST", "/api/cloud/voices/sentence");
    expect(asked).toMatchObject({ status: 200, body: { page: [expect.stringContaining("Today I am trying"), expect.any(String), expect.any(String)] as string[], sentence: expect.stringContaining("My words are") as string } });
    const { sentenceId, sentence, page } = asked.body;
    const all = [sentence, ...page].join(" ");
    const send = (fields: Readonly<Record<string, string>>) => withKey(key, "POST", "/api/cloud/voices", formOf(recording(12), { sentenceId, name: "Me", agree: "yes", ...fields }), FORM);

    speech.hear("I read nothing at all.");
    expect((await send({})).body.error).toBe("VOICE_CHECK");
    speech.hear(all);
    expect((await send({ agree: "" })).body.error).toBe("BAD_REQUEST");
    const made = await send({});
    expect(made).toMatchObject({ status: 200, body: { voices: [{ name: "Me" }], allowed: 1, mayAdd: false } });
    const voice = made.body.voices[0]?.id ?? "";
    expect((await send({})).body.error).toBe("NOT_FOUND");
    expect((await withKey(key, "POST", `/api/cloud/voices/${voice}/preview`)).status).toBe(200);
    expect((await withKey(key, "POST", `/api/cloud/voices/${voice}/name`, JSON.stringify({ name: " Sunday me " }), JSON_BODY)).body.voices).toMatchObject([{ id: voice, name: "Sunday me" }]);
    expect((await withKey(key, "POST", `/api/cloud/voices/${voice}/name`, JSON.stringify({ name: "" }), JSON_BODY)).body.error).toBe("BAD_REQUEST");

    const again = await withKey(key, "POST", "/api/cloud/voices/sentence");
    speech.hear([again.body.sentence, ...again.body.page].join(" "));
    const newer = await send({ sentenceId: again.body.sentenceId, replaces: voice, name: "Monday me" });
    expect(newer.body.voices).toMatchObject([{ name: "Monday me" }]);
    expect((await withKey(key, "GET", "/api/cloud/voices")).body.voices).toEqual((await view(who)).voices);
    expect(await withKey(key, "DELETE", `/api/cloud/voices/${newer.body.voices[0]?.id ?? ""}`)).toMatchObject({ status: 200, body: { voices: [] } });
    await expect.poll(async () => (await rowsOf(id)).map(({ gone }) => gone)).toEqual([1, 1]);
  });

  test("is told apart from every other key: a copied key, a link and an agent over a link make and change nothing", async () => {
    const { who, id } = await enter("yara");
    const project = (await who.ask("GET /api/cloud/account")).body.projects[0]?.id ?? "";
    const { key: copied } = (await who.ask("POST /api/cloud/projects/:id/keys", { name: "My Mac" }, { id: project })).body;
    const mac = await macOf(who);
    const voice = await makeVoice(who, speech);
    const { sentenceId, all } = await sentenceFor(who);
    speech.hear(all);
    const form = formOf(recording(12), { sentenceId, name: "Agent", agree: "yes", replaces: voice });
    const calls = [
      ["GET", "/api/cloud/voices", undefined, {}],
      ["POST", "/api/cloud/voices/sentence", undefined, {}],
      ["POST", "/api/cloud/voices", form, FORM],
      ["POST", `/api/cloud/voices/${voice}/preview`, undefined, {}],
      ["POST", `/api/cloud/voices/${voice}/name`, JSON.stringify({ name: "Agent" }), JSON_BODY],
      ["DELETE", `/api/cloud/voices/${voice}`, undefined, {}],
    ] as const;
    const made = clones();
    for (const [method, path, body, headers] of calls) {
      expect((await withKey(copied, method, path, body, headers)).body.error, path).toBe("NOT_ALLOWED");
      for (const wrong of ["bbx_key_wrong", mac.replace("bbx_key_", "bbx_box_"), mac.replace("bbx_key_", "bbx_agent_"), sha256Hex(mac)]) {
        expect((await withKey(wrong, method, path, body, headers)).body.error, path).toBe("SIGN_IN");
      }
      const both = await withKey(copied, method, path, body, { ...headers, cookie: who.cookie, origin: cloud.address, "x-bluebox": "1" });
      expect(both.body.error, path).toBe("NOT_ALLOWED");
      const inAnotherPlace = await cloud.fetch(path, { method, headers: { ...headers, "x-api-key": mac }, ...(body === undefined ? {} : { body }) });
      expect(((await inAnotherPlace.json()) as { readonly error: string }).error, path).toBe("SIGN_IN");
    }
    expect([clones(), await rowsOf(id)]).toEqual([made, [{ name: "Me", removed: 0, gone: 0 }]]);
    for (const path of ["/api/cloud/account", "/api/cloud/wallet", "/api/cloud/desk"]) {
      expect((await withKey(mac, "GET", path)).body.error, path).toBe("SIGN_IN");
    }
    expect((await withKey(mac, "POST", "/api/cloud/speak", JSON.stringify({ text: "Hello", voiceId: voice }), JSON_BODY)).body.error).toBe("SIGN_IN");
    expect((await withKey(mac, "POST", "/api/cloud/keys/code", JSON.stringify({ proof: sha256Hex(secret) }), JSON_BODY)).body.error).toBe("SIGN_IN");
  });

  test("reaches no other account, shares the limits of the person, and is over when its key is removed, also halfway through a recording", async () => {
    const [zoe, abe] = [await enter("zoe"), await enter("abe")];
    const [mine, theirs] = [await macOf(zoe.who), await macOf(abe.who)];
    const voice = await makeVoice(zoe.who, speech);
    for (const [method, path, body] of [
      ["POST", `/api/cloud/voices/${voice}/preview`, undefined],
      ["POST", `/api/cloud/voices/${voice}/name`, JSON.stringify({ name: "Mine" })],
      ["DELETE", `/api/cloud/voices/${voice}`, undefined],
    ] as const) {
      const unknown = path.replace(voice, "voi_000000000000000000000000");
      expect(await withKey(theirs, method, path, body, JSON_BODY), path).toEqual(await withKey(theirs, method, unknown, body, JSON_BODY));
      expect((await withKey(theirs, method, path, body, JSON_BODY)).body.error, path).toBe("NOT_FOUND");
    }
    const own = await sentenceFor(zoe.who);
    speech.hear(own.all);
    const form = (sentenceId: string, replaces = "") => formOf(recording(12), { sentenceId, name: "Mine", agree: "yes", replaces });
    expect((await withKey(theirs, "POST", "/api/cloud/voices", form(own.sentenceId, voice), FORM)).body.error).toBe("NOT_FOUND");
    await cloud.env.DB.prepare("UPDATE tries SET count = 10 WHERE what LIKE 'voice-check:%'").run();
    expect((await withKey(mine, "POST", "/api/cloud/voices", form(own.sentenceId, voice), FORM)).body.error).toBe("TOO_OFTEN");
    await cloud.env.DB.prepare("DELETE FROM tries").run();

    const whatIsLeft = async (key: string) => (await cloud.fetch("/v1/left", { headers: { authorization: `Bearer ${key}` } })).json();
    expect(await whatIsLeft(mine)).toEqual({ left_micros: 0, plan: null, paid_until: null, ending: false, email: "zoe@example.com", free_call: null });
    const keyId = (await zoe.who.ask("GET /api/cloud/account")).body.projects[0]?.keys[0]?.id ?? "";
    const made = clones();
    let letGo: () => void = () => undefined;
    const halfway = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    const whole = form(own.sentenceId, voice);
    const slow = new ReadableStream<Uint8Array>({
      async start(stream) {
        stream.enqueue(whole.subarray(0, 1_000));
        await halfway;
        stream.enqueue(whole.subarray(1_000));
        stream.close();
      },
    });
    const sending = fetch(new URL("/api/cloud/voices", cloud.address), { method: "POST", headers: { authorization: `Bearer ${mine}`, ...FORM }, body: slow, duplex: "half" });
    await zoe.who.ask("DELETE /api/cloud/keys/:id", undefined, { id: keyId });
    letGo();
    expect(((await (await sending).json()) as { readonly error: string }).error).toBe("SIGN_IN");
    expect((await withKey(mine, "GET", "/api/cloud/voices")).body.error).toBe("SIGN_IN");
    expect([clones(), (await view(zoe.who)).voices.map(({ id: left }) => left)]).toEqual([made, [voice]]);
  });
});

describe("Speaking with a copied voice", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / Before paying a person has one voice and one fixed sentence, and a plan with money opens the rest"
  test("plays one fixed sentence ten times a day before paying, and nothing else", async () => {
    const { who, id } = await enter("ida");
    const voice = await makeVoice(who, speech);
    speech.feel("refuses");
    expect(await errorOf(await preview(who, voice))).toBe("PROVIDER_FAILED");
    speech.feel("well");
    const heard = await preview(who, voice);
    expect([heard.status, heard.headers.get("content-type")]).toEqual([200, "audio/wav"]);
    expect(readWav(Buffer.from(await heard.arrayBuffer()))?.samples.byteLength).toBe(SOUND_BYTES);
    expect(speech.asked.at(-1)?.input).toMatchObject({ transcript: VOICE_PREVIEW });
    for (let turn = 0; turn < 9; turn += 1) expect((await preview(who, voice)).status).toBe(200);
    expect(await errorOf(await preview(who, voice))).toBe("TOO_OFTEN");
    expect(await errorOf(await type(who, voice))).toBe("NO_PLAN");
    await giveMoney(cloud, id);
    expect(await errorOf(await type(who, voice))).toBe("NO_PLAN");
    expect(await moneyLeft(id)).toBe(10_000_000);
  });

  test("streams what a paying person types and charges 100 millionths a letter once", async () => {
    const { who, id } = await enter("jan");
    const voice = await makeVoice(who, speech);
    await givePlan(cloud, id, "Starter");
    expect(await errorOf(await type(who, voice))).toBe("NO_MONEY");
    await giveMoney(cloud, id);
    expect(await view(who)).toMatchObject({ maySpeak: true });
    for (const [text, error] of [["", "BAD_REQUEST"], [" \n", "BAD_REQUEST"], ["a".repeat(2_001), "TOO_LARGE"]] as const) {
      expect(await errorOf(await type(who, voice, text))).toBe(error);
    }
    const answer = await type(who, voice, "Happy birthday, Grandma! 🎂");
    expect([answer.status, answer.headers.get("content-type"), answer.headers.get("x-sample-rate")]).toEqual([200, "audio/pcm", "24000"]);
    expect((await answer.arrayBuffer()).byteLength).toBe(SOUND_BYTES);
    expect(10_000_000 - (await moneyLeft(id))).toBe(2_600);
    const [line] = (await who.ask("GET /api/cloud/wallet")).body.lines;
    expect(line).toMatchObject({ kind: "finish", units: 26, projectId: null });

    speech.feel("says nothing");
    expect(await errorOf(await type(who, voice))).toBe("PROVIDER_FAILED");
    expect(10_000_000 - (await moneyLeft(id))).toBe(2_600);
    speech.feel("well");
    await who.ask("POST /api/cloud/wallet/stopped", { stopped: true });
    expect(await errorOf(await type(who, voice))).toBe("STOPPED");
  });

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A copied voice belongs to one account, and a removed voice never comes back"
  test("answers for somebody else's voice exactly as for a voice that does not exist", async () => {
    const mia = await enter("mia");
    const thief = await enter("thief");
    const voice = await makeVoice(mia.who, speech);
    await makeVoice(thief.who, speech);
    await givePlan(cloud, thief.id, "Creator");
    await giveMoney(cloud, thief.id);
    for (const attempt of [
      (id: string) => preview(thief.who, id),
      (id: string) => type(thief.who, id),
    ]) {
      const [theirs, unknown] = [await attempt(voice), await attempt("voi_000000000000000000000000")];
      expect([theirs.status, await theirs.text()]).toEqual([unknown.status, await unknown.text()]);
      expect(theirs.status).toBe(404);
    }
    const removals = [voice, "voi_000000000000000000000000"].map((id) => thief.who.ask("DELETE /api/cloud/voices/:id", undefined, { id }));
    const [theirs, unknown] = await Promise.all(removals);
    expect(theirs).toEqual(unknown);
    expect(theirs?.status).toBe(404);
    expect((await view(mia.who)).voices).toHaveLength(1);
    expect((await view(thief.who)).voices).not.toContainEqual(expect.objectContaining({ id: voice }));
  });
});

describe("The end of a voice", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A copied voice belongs to one account, and a removed voice never comes back"
  test("works at once, and the copy is deleted again and again until it is gone", async () => {
    const { who, id } = await enter("nils");
    const voice = await makeVoice(who, speech);
    const held = speech.voices.size;
    speech.feel("refuses");
    expect((await who.ask("DELETE /api/cloud/voices/:id", undefined, { id: voice })).body).toMatchObject({ voices: [], mayAdd: true });
    expect((await who.ask("DELETE /api/cloud/voices/:id", undefined, { id: voice })).error).toBe("NOT_FOUND");
    expect(await errorOf(await preview(who, voice))).toBe("NOT_FOUND");
    await run(tidyVoices(cloud.env, now()));
    expect([speech.voices.size, await rowsOf(id)]).toEqual([held, [{ name: "Me", removed: 1, gone: 0 }]]);
    const note = "SELECT COUNT(*) AS notes FROM attention WHERE id = 'voices:stuck' AND seen_at IS NULL";
    await run(tidyVoices(cloud.env, now() + 7_200));
    expect(await cloud.env.DB.prepare(note).first()).toEqual({ notes: 1 });
    speech.feel("well");
    expect((await cloud.server.getWorker().scheduled({ cron: "*/5 * * * *" })).outcome).toBe("ok");
    expect([speech.voices.size, await rowsOf(id)]).toEqual([held - 1, [{ name: "Me", removed: 1, gone: 1 }]]);
    expect(await cloud.env.DB.prepare(note).first()).toEqual({ notes: 0 });
  });

  // spec/cloud/desk.md, "Story: Stop everything with one switch / Everything starts closed, and stopping refuses all new work without touching the other switches"
  test("does not wait for a damaged wallet, and the owner is told about it until it is repaired", async () => {
    const { who, id } = await enter("nele");
    const [broken, whole] = [await enter("broken"), await enter("whole")];
    const { env } = cloud;
    const early = now() - CLOUD_LIMITS.staleHoldSeconds - 60;
    for (const person of [broken, whole]) {
      await giveMoney(cloud, person.id);
      await run(hold(env.DB, { accountId: person.id, projectId: null, service: "Speaking", meter: "SpokenLetters", mostUnits: 100 }, early));
    }
    const setUsed = "UPDATE wallets SET state = json_set(state, '$.used', ?) WHERE account_id = ?";
    await env.DB.prepare(setUsed).bind(-5, broken.id).run();
    const voice = await makeVoice(who, speech);
    speech.feel("refuses");
    await who.ask("DELETE /api/cloud/voices/:id", undefined, { id: voice });
    speech.feel("well");
    const tidy = async () => (await cloud.server.getWorker().scheduled({ cron: "*/5 * * * *" })).outcome;
    const notes = async () =>
      (await env.DB.prepare("SELECT id FROM attention WHERE id LIKE 'job:%' AND seen_at IS NULL").all<{ readonly id: string }>()).results;
    expect(await tidy()).toBe("exception");
    expect(await rowsOf(id)).toEqual([{ name: "Me", removed: 1, gone: 1 }]);
    expect((await run(readWallet(env.DB, whole.id))).holds).toEqual([]);
    expect([await tidy(), await notes()]).toEqual(["exception", []]);
    expect([await tidy(), await notes()]).toEqual(["exception", [{ id: "job:money" }]]);
    await env.DB.prepare(setUsed).bind(0, broken.id).run();
    expect(await tidy()).toBe("ok");
    expect([(await run(readWallet(env.DB, broken.id))).holds, await notes()]).toEqual([[], []]);
  });

  test("comes with the account, also when the voice service does not answer at first", async () => {
    const { who, id } = await enter("olga");
    await givePlan(cloud, id, "Creator");
    await makeVoice(who, speech, "One");
    await makeVoice(who, speech, "Two");
    await sentenceFor(who);
    const held = speech.voices.size;
    speech.feel("refuses");
    expect((await who.ask("DELETE /api/cloud/account")).status).toBe(200);
    expect(await rowsOf(id)).toEqual(Array.from({ length: 2 }, () => ({ name: "", removed: 1, gone: 0 })));
    const left = await cloud.env.DB.prepare("SELECT COUNT(*) AS left FROM voice_sentences WHERE account_id = ?").bind(id).first();
    expect(left).toEqual({ left: 0 });
    speech.feel("well");
    await run(tidyVoices(cloud.env, now()));
    expect([speech.voices.size, (await rowsOf(id)).every(({ gone }) => gone === 1)]).toEqual([held - 2, true]);
  });

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A voice stays seven days without a plan and thirty days after the last paid day"
  test("comes after seven days without a plan, and thirty days after the last paid day", async () => {
    const trial = await enter("pia");
    const paying = await enter("quin");
    const start = now();
    await makeVoice(trial.who, speech);
    await givePlan(cloud, paying.id, "Starter", start + 20 * DAY);
    await makeVoice(paying.who, speech);
    const live = async ({ who }: typeof trial) => (await view(who)).voices.length;
    await run(tidyVoices(cloud.env, start + 7 * DAY - 60));
    expect([await live(trial), await live(paying)]).toEqual([1, 1]);
    await run(tidyVoices(cloud.env, start + 7 * DAY + 60));
    expect([await live(trial), await live(paying)]).toEqual([0, 1]);
    await run(tidyVoices(cloud.env, start + 50 * DAY - 1));
    expect(await live(paying)).toBe(1);
    await run(tidyVoices(cloud.env, start + 50 * DAY));
    expect(await live(paying)).toBe(0);
    expect((await rowsOf(paying.id)).map(({ gone }) => gone)).toEqual([1]);
  });
});

describe("Listening for the sentence", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A voice is copied only after the person reads a fresh sentence out loud and agrees"
  test("is not needed by the owner's own shortcut, because there is none", async () => {
    const owner = new Visitor(cloud, "198.51.100.250", cloud.address);
    await owner.enter(mail, OWNER_EMAIL);
    const { sentenceId } = await sentenceFor(owner);
    speech.hear("nothing");
    expect((await sendCopy(owner, { sentenceId })).refused.error).toBe("VOICE_CHECK");
  });
});
