// spec/cloud/voices.md, "Story: Speak with my own copied voice / Ready voices speak from the first day, without any copy"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { READY_VOICE_PREVIEW, type VoicesView } from "@bluebox/core";
import { left } from "../gen/cloud__money.ts";
import { readyVoiceIds } from "../gen/cloud__voices.ts";
import { readWallet } from "../src/money/wallet.vibe";
import { READY_VOICES, readyVoices } from "../src/voices/ready.ts";
import { tidyVoices } from "../src/voices/voices.vibe";
import { run, startCloud, type RunningCloud } from "./cloud.ts";
import { CARTESIA_BYTES, cartesiaVars, startCartesia, type FakeCartesia } from "./fake-cartesia.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { Visitor } from "./people.ts";
import { giveMoney, givePlan, makeVoice } from "./voice.ts";

const SKYLAR = "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4";

let cloud: RunningCloud;
let mail: FakeMail;
let speech: FakeSpeech;
let cartesia: FakeCartesia;
let visitors = 0;

beforeAll(async () => {
  [mail, speech, cartesia] = await Promise.all([startMail(), startSpeech(), startCartesia()]);
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech), ...cartesiaVars(cartesia) });
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1, signups_open = 1").run();
}, 60_000);

beforeEach(async () => {
  cartesia.feel("well");
  await cloud.env.DB.prepare("DELETE FROM tries").run();
});

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), speech.close(), cartesia.close()]);
});

async function enter(name: string): Promise<{ readonly who: Visitor; readonly id: string; readonly projectId: string }> {
  visitors += 1;
  const who = new Visitor(cloud, `198.51.100.${String(visitors)}`);
  const account = await who.enter(mail, `${name}@example.com`);
  return { who, id: account.id, projectId: account.projects[0]?.id ?? "" };
}

const view = async (who: Visitor): Promise<VoicesView> => (await who.ask("GET /api/cloud/voices")).body;
const type = (who: Visitor, voiceId: string, text = "Hello") => who.send("/api/cloud/speak", JSON.stringify({ text, voiceId }));
const preview = (who: Visitor, id: string) => who.send(`/api/cloud/voices/${id}/preview`, "");
const moneyLeft = async (id: string) => left(await run(readWallet(cloud.env.DB, id)));
const now = () => Math.floor(Date.now() / 1000);
const lastVoice = () => cartesia.spoken.at(-1)?.voice;

describe("Ready voices", () => {
  test("stand in one table, with a name, one line and a public voice of Cartesia, and the day on which it was heard", () => {
    expect(READY_VOICES.map(({ id }) => id)).toEqual(readyVoiceIds);
    expect(READY_VOICES[0]).toMatchObject({ name: "Skylar", at: { cartesia: SKYLAR } });
    expect(new Set(READY_VOICES.map(({ at }) => at.cartesia)).size).toBe(READY_VOICES.length);
    for (const { name, line, at, checked } of READY_VOICES) {
      expect(at.cartesia, name).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      expect([line.length < 45, checked], name).toEqual([true, "2026-12-31"]);
    }
    const lines = READY_VOICES.map(({ line }) => line).join(" ");
    for (const kind of ["an American woman", "an American man", "a British woman", "a British man"]) expect(lines).toContain(kind);
  });

  test("are listed for a new account, take no place, and the first one speaks when nobody picked", async () => {
    const { who, id } = await enter("ann");
    const first = await view(who);
    expect(first.ready.map((voice) => voice.id)).toEqual(readyVoiceIds);
    expect(first).toMatchObject({ voices: [], allowed: 1, mayAdd: true, maySpeak: false, speaksUnasked: "ready_skylar" });
    expect(first.ready[0]).toEqual({ id: "ready_skylar", name: "Skylar", line: "Warm and friendly, an American woman" });
    expect(JSON.stringify(first)).not.toContain(SKYLAR);
    await givePlan(cloud, id, "Starter");
    const own = await makeVoice(who, speech);
    expect(await view(who)).toMatchObject({ voices: [{ id: own }], allowed: 1, mayAdd: false, speaksUnasked: own });
  });

  test("say what a paying person types, without any copy and for the same price", async () => {
    const { who, id } = await enter("ben");
    expect((await type(who, "ready_skylar")).status).toBe(402);
    await givePlan(cloud, id, "Starter");
    expect((await type(who, "ready_skylar")).status).toBe(402);
    await giveMoney(cloud, id);
    expect((await view(who)).maySpeak).toBe(true);
    const answer = await type(who, "ready_skylar", "Happy birthday, Grandma!");
    expect([answer.status, answer.headers.get("content-type")]).toEqual([200, "audio/pcm"]);
    expect((await answer.arrayBuffer()).byteLength).toBe(CARTESIA_BYTES);
    expect(lastVoice()).toEqual({ id: SKYLAR });
    expect(10_000_000 - (await moneyLeft(id))).toBe(2_400);
    expect((await type(who, "ready_nobody")).status).toBe(404);
    expect((await type(who, SKYLAR)).status).toBe(404);
  });

  test("speak with a key too, so the first call needs no copied voice", async () => {
    const { who, id, projectId } = await enter("eva");
    await givePlan(cloud, id, "Starter");
    await giveMoney(cloud, id);
    const { key } = (await who.ask("POST /api/cloud/projects/:id/keys", { name: "My Mac" }, { id: projectId })).body;
    const headers = { authorization: `Bearer ${key}` };
    const list = async () => ((await (await cloud.fetch("/v1/voices", { headers })).json()) as { readonly data: readonly Readonly<Record<string, unknown>>[] }).data;
    const say = (route: string, asks: unknown) => cloud.fetch(route, { method: "POST", headers, body: JSON.stringify(asks) });
    const first = await list();
    expect(first.map((voice) => voice.id)).toEqual(readyVoiceIds);
    expect(first[0]).toEqual({ id: "ready_skylar", name: "Skylar", kind: "ready", line: "Warm and friendly, an American woman", language: "en", created_at: 0 });
    expect((await say("/v1/audio/speech", { input: "Hello" })).status).toBe(200);
    expect(lastVoice()).toEqual({ id: SKYLAR });
    const output = { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 };
    const archie = await say("/tts/bytes", { transcript: "Hello", voice: { mode: "id", id: "ready_archie" }, output_format: output });
    expect((await archie.arrayBuffer()).byteLength).toBe(CARTESIA_BYTES);
    expect(lastVoice()).toEqual({ id: READY_VOICES.at(-1)?.at.cartesia });
    const own = await makeVoice(who, speech);
    expect((await list())[0]).toMatchObject({ id: own, kind: "own", line: "Your own voice" });
    expect((await say("/v1/audio/speech", { input: "Hello" })).status).toBe(200);
    expect(cartesia.voices.has((lastVoice() as { readonly id: string }).id)).toBe(true);
  });

  test("can be heard with one fixed sentence before paying, made once for everybody, without costing or counting anything after that", async () => {
    const { who } = await enter("cleo");
    const heard = await preview(who, "ready_archie");
    expect([heard.status, heard.headers.get("content-type")]).toEqual([200, "audio/wav"]);
    const sound = new Uint8Array(await heard.arrayBuffer());
    expect(cartesia.spoken.at(-1)).toMatchObject({ transcript: READY_VOICE_PREVIEW });
    expect(READY_VOICE_PREVIEW).toContain("I'm an AI");
    const made = cartesia.spoken.length;
    const { who: other } = await enter("cora");
    for (const each of [who, other]) {
      for (let turn = 0; turn < 12; turn += 1) {
        const again = await preview(each, "ready_archie");
        expect([again.status, Buffer.from(await again.arrayBuffer()).equals(sound)]).toEqual([200, true]);
      }
    }
    expect(cartesia.spoken).toHaveLength(made);
    const own = await makeVoice(who, speech);
    for (let turn = 0; turn < 10; turn += 1) expect((await preview(who, own)).status).toBe(200);
    expect((await preview(who, own)).status).toBe(429);
  });

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A ready voice that is gone is replaced by the next one"
  test("step in for one that Cartesia took away, the owner gets one note, and it comes back by itself", async () => {
    const { who, id, projectId } = await enter("greta");
    await givePlan(cloud, id, "Starter");
    await giveMoney(cloud, id);
    const { key } = (await who.ask("POST /api/cloud/projects/:id/keys", { name: "Mac" }, { id: projectId })).body;
    const say = () => cloud.fetch("/v1/audio/speech", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ input: "Hello" }) });
    const notes = async () => (await cloud.env.DB.prepare("SELECT id, what FROM attention WHERE seen_at IS NULL").all<{ readonly id: string; readonly what: string }>()).results;
    const [skylar, daniel] = READY_VOICES.map(({ at }) => at.cartesia ?? "") as [string, string];
    cartesia.taken.add(skylar);
    const before = await moneyLeft(id);
    expect([(await say()).status, lastVoice()]).toEqual([200, { id: daniel }]);
    expect(before - (await moneyLeft(id))).toBe(500);
    await expect.poll(notes).toEqual([{ id: "ready-voice:ready_skylar", what: expect.stringContaining("The ready voice Skylar is gone at Cartesia.") as string }]);
    const asked = cartesia.spoken.length;
    expect([(await say()).status, cartesia.spoken.length]).toEqual([200, asked + 1]);
    expect((await type(who, "ready_skylar")).status).toBe(200);
    expect(await view(who)).toMatchObject({ speaksUnasked: "ready_daniel" });
    expect((await view(who)).ready.map((voice) => voice.id)).not.toContain("ready_skylar");
    expect((await preview(who, "ready_skylar")).status).toBe(404);

    const own = await makeVoice(who, speech);
    for (const copy of cartesia.voices.keys()) cartesia.voices.delete(copy);
    expect([(await say()).status, lastVoice()]).toEqual([200, { id: daniel }]);
    expect((await type(who, own)).status).toBe(502);

    await run(tidyVoices(cloud.env, now()));
    expect(await notes()).toHaveLength(1);
    cartesia.taken.clear();
    await run(tidyVoices(cloud.env, now()));
    expect(await notes()).toEqual([]);
    expect(await view(who)).toMatchObject({ speaksUnasked: own });
    expect((await view(who)).ready[0]?.id).toBe("ready_skylar");
  });

  test("say plainly that nobody can speak when all of them are gone", async () => {
    const { who, id } = await enter("hedy");
    await givePlan(cloud, id, "Starter");
    await giveMoney(cloud, id);
    for (const { at } of READY_VOICES) cartesia.taken.add(at.cartesia ?? "");
    const before = await moneyLeft(id);
    expect([(await type(who, "ready_skylar")).status, await moneyLeft(id)]).toEqual([502, before]);
    await expect.poll(async () => (await view(who)).ready).toEqual([]);
    expect((await type(who, "ready_skylar")).status).toBe(404);
    cartesia.taken.clear();
    await run(tidyVoices(cloud.env, now()));
    expect((await view(who)).ready).toHaveLength(readyVoiceIds.length);
  });

  test("cannot be removed or replaced by anybody", async () => {
    const { who } = await enter("dora");
    expect((await who.ask("DELETE /api/cloud/voices/:id", undefined, { id: "ready_skylar" })).error).toBe("NOT_FOUND");
    await makeVoice(who, speech);
    expect((await view(who)).ready).toHaveLength(readyVoiceIds.length);
    expect(cartesia.deleted).toEqual([]);
  });

  test("are not offered by a voice service that has none", () => {
    expect(readyVoices({ CLOUD_VOICE_KIND: "own" })).toEqual([]);
    expect(readyVoices({})).toEqual([]);
    expect(readyVoices({ CLOUD_VOICE_KIND: "cartesia" }).map(({ providerId }) => providerId)).toContain(`cartesia:${SKYLAR}`);
  });
});
