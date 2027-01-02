// spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the person and their own Mac look after the voices, and no agent ever makes one"; spec/core/home.md, "Story: Pick who speaks for me and see what I have left"
import fs from "node:fs";
import path from "node:path";
import { CLOUD_LIMITS, DEFAULT_VOICE_ID, READY_VOICE_PREVIEW, VOICE_PREVIEW, VOICE_SCRIPT, type ConsoleSnapshot } from "@bluebox/core";
import { encodePcm16ToWav } from "@bluebox/voice";
import { describe, expect, test } from "vitest";
import { createCliVoiceClient } from "../src/index.ts";
import { pickVoice } from "../src/hosted-call.ts";
import { forgetHostedKey } from "../src/hosted.ts";
import type { VoicesAtHome } from "../src/voices-at-home.ts";
import { mcpFor, person, withDataDir, withHostedDir } from "./call-rig.ts";
import { KEY, MY_VOICE, ONLY_SPEAKS, READY_VOICES, SENTENCE, type FakeCloud } from "./cloud-rig.ts";
import { onOwnPage, type OwnPage } from "./page-rig.ts";

const RATE = 24_000;
const [SKYLAR, DANIEL] = READY_VOICES.map(({ id }) => id) as [string, string];
const READY_NAMES = READY_VOICES.map(({ name }) => name);

function recording(seconds: number, loud = 9_000): string {
  const samples = Int16Array.from({ length: seconds * RATE }, (_, at) => Math.round(Math.sin(at / 11) * loud));
  return Buffer.from(encodePcm16ToWav(samples, RATE, 1)).toString("base64");
}

const GOOD = recording(9);
const asHostedVoices = async (page: OwnPage) =>
  (await view(page)).voices.map(({ voiceId, name, kind, line }) => ({ id: voiceId, name, kind, line, language: "en", createdAt: 0 }));
const view = async (page: OwnPage) => (await page.ask("GET", "voices")).body as unknown as VoicesAtHome;
const chosenIn = ({ voices }: VoicesAtHome) => voices.filter(({ isChosen }) => isChosen).map(({ voiceId }) => voiceId);
const recordings = (cloud: FakeCloud) => cloud.of("/api/cloud/voices").filter(({ method }) => method === "POST");
const spokenWith = (cloud: FakeCloud) => cloud.of("/tts/bytes").map(({ fields }) => fields.voice);
const RIFF = (sound: unknown) => Buffer.from(String(sound), "base64").subarray(0, 4).toString("latin1");

function atHome(answer: boolean, run: (page: OwnPage, cloud: FakeCloud, asked: ReturnType<typeof person>, dir: string) => Promise<void>): Promise<void> {
  const asked = person(answer);
  return withHostedDir((dir, cloud) => {
    cloud.voices = [...READY_VOICES, ...cloud.voices];
    return onOwnPage(dir, asked.ask, (page) => run(page, cloud, asked, dir));
  });
}

async function sentenceOf(page: OwnPage): Promise<string> {
  const { status, body } = await page.ask("POST", "voices/sentence");
  expect({ status, ...body }).toEqual({ status: 200, sentenceId: expect.any(String) as string, words: SENTENCE, page: VOICE_SCRIPT.join("\n\n") });
  return String(body.sentenceId);
}

describe("Picking who speaks", () => {
  // spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"
  test("ready and own voices stand in one list, and the picked one speaks in calls until it is gone", async () => {
    await atHome(true, async (page, cloud, asked, dir) => {
      const first = await view(page);
      expect(first).toMatchObject({ ownAllowed: 3, ownUsed: 2, whyNoOwn: null });
      expect(first.voices.map(({ name, kind, line }) => [name, kind, line])).toEqual([
        ...READY_VOICES.map(({ name, line }) => [name, "ready", line]),
        ["Older me", "own", "Your own voice"],
        ["Me", "own", "Your own voice"],
      ]);
      expect(chosenIn(first)).toEqual([MY_VOICE]);

      const picked = await page.ask("POST", "voices/choose", { voiceId: DANIEL });
      expect([picked.status, chosenIn(picked.body as unknown as VoicesAtHome)]).toEqual([200, [DANIEL]]);
      expect(fs.statSync(path.join(dir, "picked-voice")).mode & 0o777).toBe(0o600);
      expect((await page.ask("POST", "test-call", {})).status).toBe(200);
      expect(spokenWith(cloud).at(-1)).toBe(DANIEL);
      expect((await page.ask("GET", "key")).body).toMatchObject({ voice: "Daniel" });
      expect(await page.ask("POST", "voices/choose", { voiceId: "voice_of_somebody" })).toMatchObject({ status: 404, body: { error: "not_found" } });
      expect(chosenIn(await view(page))).toEqual([DANIEL]);

      cloud.voices = cloud.voices.filter(({ id }) => id !== DANIEL);
      expect(chosenIn(await view(page))).toEqual([MY_VOICE]);
      cloud.voices = READY_VOICES.filter(({ id }) => id === SKYLAR);
      expect(await view(page)).toMatchObject({ ownUsed: 0, voices: [{ voiceId: SKYLAR, isChosen: true }] });
      expect((await page.ask("GET", "key")).body).toMatchObject({ voice: "Skylar", problem: null });
      cloud.voices = [];
      expect((await view(page)).voices).toEqual([]);
      expect(asked.questions).toEqual([]);
    });
  }, 60_000);

  test("a voice that is named wins over the picked one, and a wrong name is no reason to take another", () => {
    const voices = [
      { id: "a", name: "A", language: "en", createdAt: 0, kind: "ready", line: "" },
      { id: "b", name: "B", language: "en", createdAt: 5, kind: "own", line: "" },
      { id: "c", name: "C", language: "en", createdAt: 9, kind: "own", line: "" },
    ] as const;
    expect([pickVoice(voices, "a", "b").id, pickVoice(voices, "", "a").id, pickVoice(voices, "alloy", "gone").id, pickVoice([voices[0]], "").id]).toEqual(["a", "a", "c", "a"]);
    expect(() => pickVoice(voices, "boss", "a")).toThrow('no voice with the id "boss"');
  });

  test("a call that the Control Panel prepares keeps the voice of the account that it names, and any other name leaves the picked voice to speak", async () => {
    await atHome(true, async (page) => {
      const voiceOfCall = async (voiceId: string) => {
        const { status, body } = await page.act("prepareCall", { destination: "", voiceId, mode: "Rehearsal", objective: "" });
        expect(status).toBe(200);
        return (body as unknown as ConsoleSnapshot).call.calls.at(-1)?.voiceId;
      };
      expect([await voiceOfCall(DANIEL), await voiceOfCall("voice_older")]).toEqual([DANIEL, "voice_older"]);
      const voices = await asHostedVoices(page);
      for (const other of ["", "voice_of_somebody", DEFAULT_VOICE_ID]) {
        const kept = await voiceOfCall(other);
        expect(kept).toBe(DEFAULT_VOICE_ID);
        expect(pickVoice(voices, kept ?? "", SKYLAR).id).toBe(SKYLAR);
      }
      expect(pickVoice(voices, DANIEL, SKYLAR).id).toBe(DANIEL);
    });
  }, 60_000);

  test("a voice is heard from the service once and then from this Mac, and every sound of a deleted voice is gone", async () => {
    await atHome(true, async (page, cloud, _asked, dir) => {
      const listen = (voiceId: string) => page.ask("POST", "voices/try", { voiceId });
      const preview = `/api/cloud/voices/${MY_VOICE}/preview`;
      const heard = await listen(MY_VOICE);
      expect([heard.status, RIFF(heard.body.sound), heard.body.said]).toEqual([200, "RIFF", VOICE_PREVIEW]);
      expect(await listen(MY_VOICE)).toEqual(heard);
      expect([cloud.of(preview).length, cloud.of("/tts/bytes").length]).toEqual([1, 0]);

      const ready = await listen(SKYLAR);
      expect([RIFF(ready.body.sound), ready.body.said, cloud.of("/tts/bytes").length]).toEqual(["RIFF", READY_VOICE_PREVIEW, 0]);
      cloud.refuse = (route) => (route.endsWith("/preview") ? "NOT_FOUND" : undefined);
      expect((await listen(DANIEL)).body.said).toBe(READY_VOICE_PREVIEW);
      expect(cloud.of("/tts/bytes").map(({ text, fields }) => [text, fields.voice])).toEqual([[READY_VOICE_PREVIEW, DANIEL]]);
      cloud.refuse = () => undefined;
      expect(await listen("voice_of_somebody")).toMatchObject({ status: 404 });

      expect((await page.ask("GET", "voices")).status).toBe(200);
      expect(fs.readdirSync(path.join(dir, "voice-lines")).length).toBeGreaterThan(0);
      const removed = await page.ask("DELETE", `voices/${MY_VOICE}`);
      expect((removed.body as unknown as VoicesAtHome).voices.map(({ name }) => name)).toEqual([...READY_NAMES, "Older me"]);
      expect(fs.existsSync(path.join(dir, "voice-lines"))).toBe(false);
      expect(await listen(MY_VOICE)).toMatchObject({ status: 404 });

      await listen("voice_older");
      cloud.voices = READY_VOICES;
      await view(page);
      expect(fs.existsSync(path.join(dir, "voice-lines"))).toBe(false);
    });
  }, 60_000);
});

describe("Making my own voice on my own Mac", () => {
  test("asks the person in the Mac's own window, sends exactly the recording once, picks the new voice and keeps no sound", async () => {
    await atHome(true, async (page, cloud, asked, dir) => {
      cloud.voicesAllowed = 9;
      const sentenceId = await sentenceOf(page);
      const { status, body } = await page.ask("POST", "voices", { sentenceId, name: " Sunday \u0007me ", replaces: null, sound: GOOD });
      expect(status).toBe(200);
      expect(body).toEqual({ voiceId: "voice_made_1", name: "Sunday me", line: "Your own voice", kind: "own", isChosen: true });
      expect(asked.questions).toEqual(['make a copy of the voice you just recorded and call it "Sunday me". Say yes only if you are 18 or older and it is your own voice']);
      expect(recordings(cloud).map(({ fields }) => fields)).toEqual([{ sentenceId, name: "Sunday me", agree: "yes", replaces: "" }]);
      expect(chosenIn(await view(page))).toEqual(["voice_made_1"]);
      const inTheMiddle = Buffer.from(GOOD, "base64").subarray(90_000, 90_400);
      for (const file of fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => fs.statSync(path.join(dir, name)).isFile())) {
        expect(fs.readFileSync(path.join(dir, file)).includes(inTheMiddle), file).toBe(false);
      }
      expect(await page.ask("POST", "voices", { sentenceId, name: "Again", replaces: null, sound: GOOD })).toMatchObject({ status: 409, body: { error: "NOT_FOUND" } });
    });
  }, 60_000);

  test("recording again takes the place of the old voice, says so in the window, and works without a free place", async () => {
    await atHome(true, async (page, cloud, asked) => {
      cloud.voicesAllowed = 2;
      expect(await view(page)).toMatchObject({ ownUsed: 2, whyNoOwn: "You have room for 2 voices of your own. Record one again or delete one." });
      expect(await page.ask("POST", "voices", { sentenceId: await sentenceOf(page), name: "Me", replaces: null, sound: GOOD })).toMatchObject({ status: 409, body: { error: "no_room" } });
      expect([asked.questions, recordings(cloud)]).toEqual([[], []]);
      await page.ask("POST", "voices/choose", { voiceId: MY_VOICE });
      await page.ask("POST", "voices/try", { voiceId: MY_VOICE });
      const { status, body } = await page.ask("POST", "voices", { sentenceId: await sentenceOf(page), name: "Me", replaces: MY_VOICE, sound: GOOD });
      expect([status, body.voiceId]).toEqual([200, "voice_made_1"]);
      expect(asked.questions[0]).toContain('call it "Me" in place of "Me"');
      expect((await view(page)).voices.filter(({ kind }) => kind === "own").map(({ voiceId, isChosen }) => [voiceId, isChosen])).toEqual([["voice_older", false], ["voice_made_1", true]]);
      expect(await page.ask("POST", "voices", { sentenceId: await sentenceOf(page), name: "Me", replaces: MY_VOICE, sound: GOOD })).toMatchObject({ status: 404 });
      expect(await page.ask("POST", "voices", { sentenceId: await sentenceOf(page), name: "Me", replaces: SKYLAR, sound: GOOD })).toMatchObject({ status: 404 });
      expect(asked.questions).toHaveLength(1);
    });
  }, 60_000);

  test("a no in the window sends nothing, and a bad recording or name is refused before anybody is asked", async () => {
    await atHome(false, async (page, cloud, asked) => {
      const sentenceId = await sentenceOf(page);
      const send = (change: Record<string, unknown>) => page.ask("POST", "voices", { sentenceId, name: "Me", replaces: null, sound: GOOD, ...change });
      for (const [change, words] of [
        [{ sound: recording(5) }, "too short"],
        [{ sound: recording(91) }, "too long"],
        [{ sound: recording(9, 0) }, "silent"],
        [{ sound: Buffer.from("hello, I am no sound").toString("base64") }, "not a recording"],
        [{ sound: Buffer.alloc(CLOUD_LIMITS.speechFileBytes + 1).toString("base64") }, "too large"],
        [{ sound: undefined }, "not a recording"],
        [{ name: "" }, "Give your voice a name"],
        [{ name: "a".repeat(41) }, "Give your voice a name"],
      ] as const) {
        expect(await send(change), words).toMatchObject({ status: 409, body: { message: expect.stringContaining(words) as string } });
      }
      expect(asked.questions).toEqual([]);
      expect(await send({})).toMatchObject({ status: 409, body: { error: "person_required", message: expect.stringContaining("No voice was made.") as string } });
      expect([asked.questions.length, recordings(cloud).length]).toEqual([1, 0]);
      const tooMuch = await page.ask("POST", "voices/rename", { voiceId: MY_VOICE, name: "a".repeat(70_000) });
      expect(tooMuch.status).toBe(413);
      expect((await send({ sound: "A".repeat(14_000_000) })).status).toBe(413);
    });
  }, 60_000);

  test("says in kind words what the service refused, and the same sentence can be read again", async () => {
    await atHome(true, async (page, cloud) => {
      const sentenceId = await sentenceOf(page);
      const send = () => page.ask("POST", "voices", { sentenceId, name: "Me", replaces: null, sound: GOOD });
      cloud.refuse = (route, _text) => (route === "/api/cloud/voices" && recordings(cloud).length === 1 ? "VOICE_CHECK" : undefined);
      const before = await view(page);
      expect(await send()).toMatchObject({ status: 409, body: { error: "VOICE_CHECK", message: "We could not hear the sentence. Read it again, a little slower." } });
      cloud.refuse = () => undefined;
      expect(await view(page)).toEqual(before);
      expect((await send()).status).toBe(200);
      cloud.refuse = () => "NOT_OPEN";
      expect(await page.ask("GET", "voices")).toMatchObject({ status: 409, body: { error: "NOT_OPEN" } });
    });
  }, 60_000);

  test("own voices get a new name or go, and ready ones stay as they are", async () => {
    await atHome(true, async (page, cloud, asked) => {
      const renamed = await page.ask("POST", "voices/rename", { voiceId: MY_VOICE, name: "Phone me" });
      expect((renamed.body as unknown as VoicesAtHome).voices.map(({ name }) => name)).toEqual([...READY_NAMES, "Older me", "Phone me"]);
      expect(await page.ask("POST", "voices/rename", { voiceId: MY_VOICE, name: " " })).toMatchObject({ status: 409, body: { error: "invalid_name" } });
      for (const attempt of [page.ask("POST", "voices/rename", { voiceId: SKYLAR, name: "Mine" }), page.ask("DELETE", `voices/${SKYLAR}`)]) {
        expect(await attempt).toMatchObject({ status: 409, body: { error: "not_yours" } });
      }
      expect(await page.ask("DELETE", "voices/voice_of_somebody")).toMatchObject({ status: 404 });
      expect(cloud.voices).toHaveLength(READY_VOICES.length + 2);
      expect(asked.questions).toEqual([]);
    });
  }, 60_000);
});

describe("Who can not make a voice", () => {
  test("a key that was copied from a page lists and speaks, and is told kindly what to do for more", async () => {
    await atHome(true, async (page, cloud, asked) => {
      cloud.isOwnMac = false;
      const again = "To make your own voice here, connect this Mac with your account again.";
      expect(await view(page)).toMatchObject({ ownUsed: 2, ownAllowed: 2, whyNoOwn: again });
      expect((await page.ask("POST", "voices/choose", { voiceId: SKYLAR })).status).toBe(200);
      const heard = await page.ask("POST", "voices/try", { voiceId: MY_VOICE });
      expect(RIFF(heard.body.sound)).toBe("RIFF");
      expect(cloud.of("/tts/bytes").map(({ text }) => text)).toEqual([VOICE_PREVIEW]);
      for (const attempt of [
        page.ask("POST", "voices/sentence"),
        page.ask("POST", "voices", { sentenceId: "sen_1", name: "Me", replaces: null, sound: GOOD }),
        page.ask("POST", "voices/rename", { voiceId: MY_VOICE, name: "Mine" }),
        page.ask("DELETE", `voices/${MY_VOICE}`),
      ]) {
        expect(await attempt).toMatchObject({ status: 409, body: { error: "NOT_ALLOWED", message: ONLY_SPEAKS } });
      }
      expect([asked.questions, recordings(cloud)]).toEqual([[], []]);
    });
  }, 60_000);

  test("without a key nothing is asked of anybody, and the words say what comes first", async () => {
    await withDataDir((dir) =>
      onOwnPage(dir, person(true).ask, async (page) => {
        forgetHostedKey(dir);
        for (const attempt of [page.ask("GET", "voices"), page.ask("POST", "voices/sentence"), page.ask("POST", "voices/try", { voiceId: MY_VOICE })]) {
          expect(await attempt).toMatchObject({ status: 409, body: { error: "NO_KEY", message: "Connect this Mac with your account first." } });
        }
      }),
    );
  }, 60_000);

  test("an agent with every right, a page without the console key and another website send no recording, whatever they claim", async () => {
    await atHome(true, async (page, cloud, asked, dir) => {
      const agent = await mcpFor(page.store, asked.ask, undefined, createCliVoiceClient({ dataDir: dir }));
      const sentenceId = await sentenceOf(page);
      const refused = await agent("voice_clone", { name: "Boss", audioBase64: GOOD, speakerConsent: true });
      expect(refused.error).toBeDefined();
      expect(String(refused.message)).toContain("/voice");
      for (const tool of ["voices_create", "voice_sentence", "console_voices"]) expect((await agent(tool, { sentenceId, sound: GOOD, name: "Boss" })).error).toBeDefined();
      const wrongDoors: readonly Record<string, string>[] = [{}, { "x-bluebox-console": KEY }, { origin: "https://evil.example" }, { host: "evil.example" }];
      for (const headers of wrongDoors) {
        expect([401, 403]).toContain((await page.visit("voices", {}, headers)).status);
      }
      expect([asked.questions, recordings(cloud), (await view(page)).ownUsed]).toEqual([[], [], 2]);
    });
  }, 60_000);
});
