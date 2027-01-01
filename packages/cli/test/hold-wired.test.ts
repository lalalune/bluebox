import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { concatPcm16, decodeMulaw, encodeMulaw, resamplePcm16 } from "@bluebox/voice";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { describeCallLines, writeCallNote } from "../src/call-note.ts";
import { THEY_HUNG_UP_OUTCOME, ensureLiveCallRecord } from "../src/context.ts";
import { openWith, sayOnlyWhoItIs } from "../src/first-words.ts";
import { SOMEBODY_NEW } from "../src/hold/attach.ts";
import { BOX_IS_FULL_OUTCOME, LINE_DEAD_OUTCOME, MENU_ENDED_OUTCOME, MESSAGE_GOODBYE, MESSAGE_LEFT_OUTCOME } from "../src/hold/keeper.ts";
import { KEEPER_RATE, createLineReader, type LineEvent } from "../src/hold/line-sound.ts";
import { recordingInWords } from "../src/hold/prompts.ts";
import { describeCallEnds } from "../src/home-calls.ts";
import type { HostedCall } from "../src/hosted-call.ts";
import { HostedTrouble } from "../src/hosted.ts";
import { withBlueboxStore } from "../src/index.ts";
import { createPhoneConversation } from "../src/phone-line.ts";
import { NUMBER, latestCall, withDataDir, withFakeMac, type FakeMac } from "./call-rig.ts";
import { toneFor } from "./cloud-rig.ts";
import { REPO_ROOT, pause } from "./harness.ts";
import { createOldKeyReader } from "./hold-line.ts";
import { RATE, TALKERS, holdTune, lineTone, madeSpeech, quiet, type Talker } from "./hold-sounds.ts";

const STORY = 'spec/call/hold.md, "Story: Wait on hold and get through a menu"';
const LONG = 120_000;
const ERRAND = "Cancel my gym membership";
const QUESTION = "Could you cancel my gym membership?";
const OPENING = `Hi, I'm an AI, calling for Dave. ${QUESTION}`;
const WHO = sayOnlyWhoItIs("Dave").words;
const MENU = "For opening hours press one for your membership press two";
const ANNA = "Hello, this is Anna. How can I help you?";

interface Part {
  readonly sound?: Int16Array;
  readonly words?: string;
  readonly untilSaid?: number;
  readonly mark?: string;
}

const says = (words: string, talker: Talker = TALKERS.desk): Part => ({ sound: madeSpeech(words, talker.made), words });

const FAR_SIDE = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const [dir] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(path.join(dir, "plan.json"), "utf8"));
const tell = (event) => process.stdout.write(JSON.stringify(event) + "\n");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const speeches = new Map();
const line = (sound) => tell({ type: "line", rate: 8000, sound: Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength).toString("base64") });
let speaking = 0;
let said = 0;
let taken = 0;
process.on("SIGTERM", () => process.exit(0));
require("node:readline").createInterface({ input: process.stdin }).on("line", (row) => {
  const order = JSON.parse(row);
  if (order.type === "speak") {
    speeches.set(order.id, { text: order.text, parts: [] });
    fs.appendFileSync(path.join(dir, "said"), JSON.stringify({ text: order.text, at: Date.now() }) + "\n");
  } else if (order.type === "sound") {
    const speech = speeches.get(order.id);
    if (speech.parts.length === 0) { speaking += 1; tell({ type: "sounding", id: order.id, text: speech.text }); }
    speech.parts.push(Buffer.from(order.pcm, "base64"));
  } else if (order.type === "said") {
    const speech = speeches.get(order.id);
    const pcm = Buffer.concat(speech.parts);
    if (speech.text.startsWith("(")) fs.writeFileSync(path.join(dir, "keys.pcm"), pcm);
    setTimeout(() => { speaking -= 1; said += 1; tell({ type: "spoke", id: order.id, text: speech.text }); }, Math.min(900, pcm.length / 48));
  }
});
(async () => {
  tell({ type: "ready" });
  while (!fs.existsSync(path.join(dir, "on-call"))) await wait(50);
  await wait(300);
  for (const part of plan) {
    if (part.mark) fs.writeFileSync(path.join(dir, "mark-" + part.mark), String(Date.now()));
    if (part.untilSaid) {
      taken += part.untilSaid;
      for (let i = 0; i < 150 && said < taken; i += 1) { if (speaking === 0) line(new Float32Array(800)); await wait(100); }
    }
    if (!part.file) continue;
    const pcm = fs.readFileSync(path.join(dir, part.file));
    const sound = Float32Array.from(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2), (sample) => sample / 32768);
    if (part.words) fs.writeFileSync(path.join(dir, "words-now"), part.words);
    for (let at = 0; at < sound.length; at += 800) {
      if (speaking === 0) line(sound.slice(at, at + 800));
      await wait(100);
    }
  }
  fs.rmSync(path.join(dir, "on-call"), { force: true });
  for (;;) await wait(500);
})();
`;

function prepare(mac: FakeMac, parts: readonly Part[]): void {
  const plan = parts.map(({ sound, words, untilSaid, mark }, at) => {
    const file = `part-${String(at)}`;
    if (sound !== undefined) fs.writeFileSync(path.join(mac.dir, file), Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength));
    return { ...(sound === undefined ? {} : { file }), words, untilSaid, mark };
  });
  fs.writeFileSync(path.join(mac.dir, "plan.json"), JSON.stringify(plan));
  fs.writeFileSync(path.join(mac.dir, "far-side.cjs"), FAR_SIDE);
  fs.writeFileSync(
    path.join(mac.dir, "fake-path", "python"),
    `#!/bin/sh\necho "$*" > "${mac.dir}/bridge-args"\nexec "${process.execPath}" "${mac.dir}/far-side.cjs" "${mac.dir}"\n`,
    { mode: 0o755 },
  );
  mac.cloud.question = QUESTION;
  const wordsNow = path.join(mac.dir, "words-now");
  mac.cloud.hearing = () => {
    if (!fs.existsSync(wordsNow)) return "";
    const words = fs.readFileSync(wordsNow, "utf8");
    fs.writeFileSync(wordsNow, "");
    return words;
  };
}

async function callOver(mac: FakeMac, parts: readonly Part[], ...extra: readonly string[]) {
  prepare(mac, parts);
  return withBlueboxStore(mac.dir, async (store) => {
    const lines: string[] = [];
    let isOver = false;
    const look = async () => {
      while (!isOver) {
        const call = await latestCall(store);
        const line = call === undefined ? undefined : describeCallLines([call])[call.callId];
        if (line !== undefined && lines.at(-1) !== line) lines.push(line);
        await pause(40);
      }
    };
    const looking = look();
    const { code, out } = await mac.startCall(() => Promise.resolve({ approved: true, detail: "yes" }), "--objective", ERRAND, "--for", "Dave", ...extra);
    isOver = true;
    await looking;
    const record = await latestCall(store);
    const turns = (await Effect.runPromise(store.listCallTurns(record?.callId ?? ""))).map(({ speaker, text }) => `${speaker.replace("Turn", "")}: ${text}`);
    const said = fs.existsSync(path.join(mac.dir, "said"))
      ? fs
          .readFileSync(path.join(mac.dir, "said"), "utf8")
          .trim()
          .split("\n")
          .map((row) => JSON.parse(row) as { readonly text: string; readonly at: number })
      : [];
    return { code, out, lines, turns, said, outcome: record?.outcome ?? "", ends: describeCallEnds(record === undefined ? [] : [record], []) };
  });
}

function keysIn(mac: FakeMac): string {
  const keys: string[] = [];
  const pcm = fs.readFileSync(path.join(mac.dir, "keys.pcm"));
  createOldKeyReader((key) => keys.push(key))(resamplePcm16(new Int16Array(new Uint8Array(pcm).buffer), 24_000, RATE));
  return keys.join("");
}

describe.skipIf(process.platform !== "darwin")("a call over the Mac that waits", () => {
  test(`presses the key, waits through the music for nothing, talks to the person who comes, and shows every step (${STORY})`, async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.reply = (heard) => (heard.includes("press") ? "[KEYS 2]" : "Thank you, goodbye. [END_CALL]");
      const report = await callOver(
        mac,
        [
          { sound: quiet(400) },
          says(MENU, TALKERS.menu),
          { untilSaid: 1 },
          { sound: holdTune(9), mark: "music" },
          { sound: quiet(300), mark: "over" },
          says(ANNA),
          { untilSaid: 1 },
          { sound: quiet(500) },
          says("Okay, it is cancelled now."),
          { untilSaid: 1 },
          { sound: quiet(2500) },
        ],
        "--hold-minutes",
        "3",
      );
      const { said, turns, lines, code } = report;
      expect(code).toBe(0);
      expect(fs.readFileSync(path.join(mac.dir, "bridge-args"), "utf8")).toContain("--bridge --line");
      expect(keysIn(mac)).toBe("2");
      expect(said.slice(1).map(({ text }) => text)).toEqual([OPENING, "Thank you, goodbye."]);
      expect(lines).toEqual(["A menu is talking", "A menu: pressed 2", "On hold", "Somebody is there"]);
      expect(turns).toEqual([
        `System: ${recordingInWords(MENU)}`,
        "System: A menu: pressed 2",
        "System: On hold",
        "System: Somebody is there",
        `Caller: ${ANNA}`,
        `Agent: ${OPENING}`,
        "Caller: Okay, it is cancelled now.",
        "Agent: Thank you, goodbye.",
      ]);
      const [from, to] = ["music", "over"].map((mark) => Number(fs.readFileSync(path.join(mac.dir, `mark-${mark}`), "utf8")) - performance.timeOrigin);
      const duringTheMusic = mac.cloud.asks.filter(({ at }) => at > (from ?? 0) && at < (to ?? 0));
      expect(duringTheMusic.map(({ route }) => route)).toEqual([]);
    });
  }, LONG);

  test(`tells the next person who calls when it is passed on, and goes on from what they say (${STORY})`, async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.reply = () => QUESTION;
      const moira = "Billing this is Moira what can I do for you?";
      const { said, turns } = await callOver(mac, [
        { sound: quiet(400) },
        says(ANNA),
        { untilSaid: 1 },
        { sound: quiet(500) },
        says("I will put you through to billing."),
        { sound: quiet(300) },
        { sound: holdTune(5) },
        { sound: quiet(300) },
        says(moira, TALKERS.doctor),
        { untilSaid: 2 },
        { sound: quiet(600) },
      ]);
      expect(said.map(({ text }) => text)).toEqual([OPENING, WHO, QUESTION]);
      expect(mac.cloud.prompts.filter((prompt) => prompt.includes(SOMEBODY_NEW))).toHaveLength(1);
      expect(turns.slice(-3)).toEqual(["System: Somebody is there", `Caller: ${moira}`, `Agent: ${WHO} ${QUESTION}`]);
    });
  }, LONG);

  test(`leaves the first words after the beep of an answering machine, says goodbye and hangs up (${STORY})`, async () => {
    await withFakeMac(async (mac) => {
      const box = "Tom is not here. Please leave a message after the tone.";
      const { said, outcome, ends, lines, out } = await callOver(mac, [
        { sound: quiet(400) },
        says(box, TALKERS.announcer),
        { sound: quiet(500) },
        { sound: lineTone([1000], 700, 20, 1) },
        { untilSaid: 2 },
        { sound: quiet(3000) },
      ]);
      expect(said.map(({ text }) => text)).toEqual([OPENING, MESSAGE_GOODBYE]);
      expect(outcome).toBe(MESSAGE_LEFT_OUTCOME);
      expect(Object.values(ends)).toEqual(["NoAnswer"]);
      expect(lines).toContain("A mailbox answers");
      expect(out).toContain("[LINE] A mailbox answers");
    });
  }, LONG);

  test(`does not say that it left a message when the mailbox takes none (${STORY})`, async () => {
    await withFakeMac(async (mac) => {
      const { said, outcome, ends } = await callOver(mac, [
        { sound: quiet(400) },
        says("The mailbox is full and cannot accept any messages at this time.", TALKERS.announcer),
        { sound: quiet(6000) },
      ]);
      expect(said).toEqual([]);
      expect(outcome).toBe(BOX_IS_FULL_OUTCOME);
      expect(Object.values(ends)).toEqual(["NoAnswer"]);
    });
  }, LONG);

  test(`hangs up without a word when the money runs out before anybody was there, and never talks to a recording about it (${STORY})`, async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.refuse = (route) => (route === "/v1/audio/transcriptions" && fs.existsSync(path.join(mac.dir, "words-now")) ? "NO_MONEY" : undefined);
      const { said, ends } = await callOver(mac, [{ sound: quiet(400) }, says("Please stay on the line. Your call is important to us.", TALKERS.menu), { sound: quiet(300) }, { sound: holdTune(6) }]);
      expect(said).toEqual([]);
      expect(Object.values(ends)).toEqual(["NoMoney"]);
    });
  }, LONG);
});

const pythonWithNumpy = spawnSync("python3", ["-c", "import numpy, sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();

describe.skipIf(pythonWithNumpy === "")("the real sound bridge on a pretend sound card", () => {
  test(`hands over the whole line, also when nobody says a word, but not while it speaks itself (${STORY})`, async () => {
    const child = spawn(
      pythonWithNumpy,
      [path.join(REPO_ROOT, "packages/voice/native/bluebox_mac_duplex.py"), "duplex", "--bridge", "--line", "--input-device", "default", "--output-device", "Test Speakers"],
      { env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: path.join(REPO_ROOT, "packages/voice/test/fake-sound-card") }, stdio: ["pipe", "pipe", "inherit"] },
    );
    const events: (LineEvent & { readonly at: number })[] = [];
    createInterface({ input: child.stdout }).on("line", (row) => events.push({ ...(JSON.parse(row) as LineEvent), at: performance.now() }));
    const whenOf = (type: string) => events.find((event) => event.type === type)?.at ?? Number.NaN;
    const waitFor = async (type: string) => {
      for (let i = 0; i < 200 && Number.isNaN(whenOf(type)); i += 1) await pause(50);
    };
    await waitFor("line");
    await pause(2500);
    const pcm = toneFor("A short sentence that is spoken.");
    for (const message of [{ type: "speak", id: "1", text: "A short sentence", rate: 24_000 }, { type: "sound", id: "1", pcm: pcm.toString("base64") }, { type: "said", id: "1" }]) child.stdin.write(`${JSON.stringify(message)}\n`);
    await waitFor("spoke");
    await pause(700);
    const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await gone;
    const lines = events.filter(({ type }) => type === "line");
    const between = (from: number, to: number) => lines.filter(({ at }) => at > from && at < to);
    expect(events.map(({ type }) => type)).not.toContain("utterance");
    expect(between(whenOf("sounding") + 250, whenOf("spoke") - 50)).toEqual([]);
    expect(between(whenOf("spoke"), Number.POSITIVE_INFINITY).length).toBeGreaterThan(2);
    let samples = 0;
    let loudest = 0;
    const read = createLineReader((sound) => {
      samples += sound.length;
      loudest = sound.reduce((most, sample) => Math.max(most, Math.abs(sample)), loudest);
    });
    const before = between(0, whenOf("sounding"));
    for (const event of before) expect(read(event)).toBe(true);
    const seconds = ((before.at(-1)?.at ?? 0) - (before[0]?.at ?? 0)) / 1000;
    expect(samples / KEEPER_RATE).toBeGreaterThan(seconds * 0.8);
    expect(samples / KEEPER_RATE).toBeLessThan(seconds * 1.3 + 0.3);
    expect(loudest).toBeGreaterThan(500);
  }, 30_000);
});

describe("a call over a phone company that waits", () => {
  const withTalk = async (
    run: (line: {
      readonly play: (sound: Int16Array, words?: string) => Promise<void>;
      readonly until: (check: () => boolean, seconds: number) => Promise<void>;
      readonly said: readonly string[];
      readonly sent: readonly Int16Array[];
      readonly asked: readonly string[];
      readonly lines: () => Promise<readonly string[]>;
      readonly isOver: () => boolean;
      readonly outcome: () => string;
      readonly breakEars: (cause: Error) => void;
    }) => Promise<void>,
  ) =>
    withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        const first = openWith("Dave", QUESTION);
        const said: string[] = [];
        const sent: Int16Array[] = [];
        const asked: string[] = [];
        let now = "";
        let isOpen = true;
        let isOver = false;
        let outcome = "";
        let earsTrouble: Error | undefined;
        const call = { callId: "call-1", voiceId: "voice", objective: ERRAND };
        await ensureLiveCallRecord(store, { ...call, destination: NUMBER, mode: "Carrier", transport: "sip", status: "CallLive" });
        const hosted: HostedCall = {
          address: "https://example.test",
          voiceId: "voice",
          first,
          say: (text, onSound) => {
            onSound(toneFor(text));
            return Promise.resolve();
          },
          hear: () => {
            const words = now;
            now = "";
            return earsTrouble === undefined ? Promise.resolve(words) : Promise.reject(earsTrouble);
          },
          think: (_messages, _most, onText) => {
            asked.push("menu");
            onText("[KEYS 2]");
            return Promise.resolve();
          },
          answer: (_prompt, _history, onSentence) => {
            asked.push("answer");
            onSentence("Yes, please.");
            return Promise.resolve({ spoken: "Yes, please.", endCall: false, latencyMs: 1 });
          },
          close: () => undefined,
        };
        const talk = createPhoneConversation({
          store,
          voiceClient: undefined as never,
          openHosted: () => Promise.resolve(hosted),
          first,
          relayHub: undefined,
          call,
          holdMinutes: 0,
          onOutcome: (how) => {
            outcome = how;
          },
          isOpen: () => isOpen,
          sendAudio: async (ulaw) => {
            sent.push(decodeMulaw(ulaw));
            await pause(ulaw.byteLength / 8);
          },
          giveUp: () => {
            isOver = true;
          },
          onGoodbye: () => {
            isOver = true;
          },
          onTurn: (speaker, text) => said.push(`${speaker.replace("Turn", "")}: ${text}`),
          onTrouble: () => undefined,
        });
        const play = async (sound: Int16Array, words = "") => {
          if (words !== "") now = words;
          for (let at = 0; at < sound.length; at += 800) {
            for (let part = at; part < at + 800; part += 160) talk.hear(encodeMulaw(sound.slice(part, part + 160)));
            await pause(100);
          }
        };
        talk.open();
        await run({
          play,
          said,
          sent,
          asked,
          until: async (check, seconds) => {
            for (let i = 0; i < seconds * 10 && !check(); i += 1) await play(quiet(100));
          },
          lines: async () => (await Effect.runPromise(store.listCallTurns("call-1"))).filter(({ speaker }) => speaker === "TurnSystem").map(({ text }) => text),
          isOver: () => isOver,
          outcome: () => outcome,
          breakEars: (cause) => {
            earsTrouble = cause;
          },
        });
        isOpen = false;
        talk.close();
      }),
    );

  test(`gets through a menu and the music to a person, and answers them (${STORY})`, async () => {
    await withTalk(async ({ play, until, said, sent, asked, lines }) => {
      const keys: string[] = [];
      await play(quiet(300));
      await play(madeSpeech(MENU, TALKERS.menu.made), MENU);
      await until(() => sent.length > 0, 4);
      await play(quiet(700));
      createOldKeyReader((key) => keys.push(key))(concatPcm16([...sent, quiet(100)]));
      expect(keys).toEqual(["2"]);
      await play(holdTune(7));
      expect(asked).toEqual(["menu"]);
      await play(quiet(300));
      await play(madeSpeech(ANNA, TALKERS.desk.made), ANNA);
      await until(() => said.includes(`Agent: ${OPENING}`), 3);
      await play(quiet(5500));
      const more = "Do you want to cancel it today?";
      await play(madeSpeech(more, TALKERS.desk.made), more);
      await until(() => said.includes("Agent: Yes, please."), 3);
      expect(said).toEqual([`Caller: ${ANNA}`, `Agent: ${OPENING}`, `Caller: ${more}`, "Agent: Yes, please."]);
      expect(await lines()).toEqual([recordingInWords(MENU), "A menu: pressed 2", "On hold", "Somebody is there"]);
    });
  }, LONG);

  test(`asks a person to say it again when the ears fail once, and hangs up with a goodbye the second time (${STORY})`, async () => {
    await withTalk(async ({ play, until, said, breakEars, isOver }) => {
      await play(quiet(300));
      await play(madeSpeech(ANNA, TALKERS.desk.made), ANNA);
      await until(() => said.includes(`Agent: ${OPENING}`), 3);
      await play(quiet(5500));
      breakEars(new HostedTrouble("NO_ANSWER", "no answer"));
      await play(madeSpeech("What is your number?", TALKERS.desk.made));
      await until(() => said.length > 2, 3);
      expect(said.at(-1)).toBe("Agent: Sorry, I did not catch that. Could you say it again?");
      await play(quiet(4500));
      await play(madeSpeech("Your member number, please.", TALKERS.desk.made));
      await until(isOver, 5);
      expect(said.at(-1)).toBe("Agent: I am sorry, I have to hang up now. Goodbye.");
      expect(isOver()).toBe(true);
    });
  }, LONG);
});

describe("what comes out of a call that nobody took", () => {
  test(`names what the recording said when the line closes behind it, and never calls that a person (${STORY})`, async () => {
    await withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        const closed = "We are closed. We open on Monday at nine.";
        const call = { destination: NUMBER, voiceId: "voice", mode: "MacContinuity", objective: ERRAND, transport: "mac-continuity" } as const;
        for (const [callId, outcome] of [["hung-up", THEY_HUNG_UP_OUTCOME], ["dead", LINE_DEAD_OUTCOME]] as const) {
          await ensureLiveCallRecord(store, { ...call, callId, status: "CallLive" });
          await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnSystem", text: recordingInWords(closed) }));
          await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnSystem", text: "On hold" }));
          await ensureLiveCallRecord(store, { ...call, callId, status: "CallCompleted", outcome, ended: true });
          const note = await writeCallNote({ store, callId, access: () => undefined });
          expect(note).toEqual({ ending: "NobodyPickedUp", answer: `Only a recording answered: “${closed}”`, proof: null });
        }
        await ensureLiveCallRecord(store, { ...call, callId: "menu", status: "CallCompleted", outcome: MENU_ENDED_OUTCOME, ended: true });
        expect(await writeCallNote({ store, callId: "menu", access: () => undefined })).toEqual({ ending: "NobodyPickedUp", answer: `${MENU_ENDED_OUTCOME}.`, proof: null });
        expect(describeCallEnds(await Effect.runPromise(store.listCalls(5)), [])).toEqual({ "hung-up": "TheyHungUp", dead: "TheyHungUp", menu: "TheyHungUp" });
      }),
    );
  });
});
