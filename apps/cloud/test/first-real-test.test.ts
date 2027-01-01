// spec/cloud/brain.md, "Story: Let my calls think with the same key"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ACCOUNT, KEYS, QUESTION, startFirstHour, type FirstHour } from "./fake-first-hour.ts";

interface SoundRoom {
  readonly forTheEars: (samples: Int16Array) => Uint8Array;
}

interface Sounds {
  readonly SENTENCES: readonly { readonly file: string; readonly says: string }[];
  readonly readFilmVoice: (name: string) => Int16Array;
  readonly wrongWords: (said: string, heard: string) => number;
  readonly createSoundRoom: (tools: object) => SoundRoom;
}

type Answers = Readonly<Record<string, readonly string[]>>;

const root = path.resolve(import.meta.dirname, "../../..");
const SCRIPT = path.join(root, "scripts/first-real-test.mjs");
const load = (name: string) => import(pathToFileURL(path.join(root, name)).href) as Promise<unknown>;
const { SENTENCES, readFilmVoice, wrongWords, createSoundRoom } = (await load("scripts/first-real-test/sound.mjs")) as Sounds;
const { READY_VOICES } = (await load("scripts/first-real-test/report.mjs")) as { readonly READY_VOICES: readonly { readonly id: string; readonly name: string }[] };
const { encodePcm16ToWav } = (await load("packages/voice/dist/src/index.js")) as {
  readonly encodePcm16ToWav: (samples: Int16Array, rate: number, channels: number) => Uint8Array;
};
const { createSteadyRate } = (await load("packages/cli/src/hold/line-sound.ts")) as { readonly createSteadyRate: unknown };
const ACROSS_THE_LINE = "Hi, I'm an AI calling for Sam. Could Sam get a cleaning next week on any day but Monday?";
const NUMBER = "+14155550123";
const HEADER_BYTES = 44;
const PERSON_AT_A_TERMINAL = `
import json, os, pty, sys
answers, give_up_at, *command = sys.argv[1:]
answers = {asked.encode(): list(given) for asked, given in json.loads(answers).items()}
pid, line = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
seen, at = b"", 0
while True:
    try:
        piece = os.read(line, 65536)
    except OSError:
        break
    if not piece:
        break
    seen += piece
    if give_up_at and give_up_at.encode() in seen:
        give_up_at = ""
        os.write(line, b"\\x03")
    if not seen.endswith(b": "):
        continue
    asked = [(words != b"Type yes or no", seen.rfind(words), words) for words in answers if seen.rfind(words) >= at]
    if not asked:
        continue
    given = answers[max(asked)[2]]
    at = len(seen)
    os.write(line, (given.pop(0) if len(given) > 1 else given[0]).encode() + b"\\r")
sys.stdout.write(seen.decode())
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;
const PRETEND_BLUEBOX = `
import fs from "node:fs";
const { BLUEBOX_CLOUD: cloud, BLUEBOX_KEY: key } = process.env;
const ask = (bearer) => fetch(cloud + "/v1/voices", { headers: { authorization: "Bearer " + bearer } });
const [mine, strange] = [await ask(key), await ask("bbx_key_somebody_else_12345")];
const line = { args: process.argv.slice(2), voices: (await mine.json()).data.length, strange: strange.status, env: JSON.stringify(process.env) };
fs.appendFileSync(process.env.FIRST_TEST_LOG, JSON.stringify(line) + "\\n");
`;
const EVERYTHING: Answers = {
  "Start?": ["yes"],
  "Paste your Cartesia key": [KEYS.cartesia],
  "Drag the file of your voice": [""],
  "Cloudflare account ID": [ACCOUNT],
  "Paste your Cloudflare token": [KEYS.cloudflare],
  "Paste your Cerebras key": [""],
  "would you let it call for you": ["yes"],
  "make the first real call now": ["no"],
};

const fingerprint = (sound: Uint8Array) => createHash("sha256").update(sound).digest("hex");

describe("The first test with real keys", () => {
  const room = createSoundRoom({ createSteadyRate, encodePcm16ToWav });
  const known = new Map(SENTENCES.map(({ file, says }) => [fingerprint(room.forTheEars(readFilmVoice(file)).subarray(HEADER_BYTES)), says]));
  let hour: FirstHour;
  let folder = "";

  beforeEach(async () => {
    hour = await startFirstHour(READY_VOICES);
    hour.hear = (file) => {
      const samples = file.subarray(HEADER_BYTES);
      return samples.every((byte) => byte === 0) ? "" : (known.get(fingerprint(samples)) ?? ACROSS_THE_LINE);
    };
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "first real test "));
  });

  afterEach(async () => {
    await hour.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const run = (command: string, args: readonly string[], vars: Readonly<Record<string, string>> = hour.vars) =>
    new Promise<{ readonly worked: boolean; readonly shown: string }>((resolve) => {
      const env = { ...process.env, ...vars, TMPDIR: folder };
      execFile(command, args, { env, maxBuffer: 64_000_000 }, (error, stdout, stderr) => resolve({ worked: error === null, shown: stdout + stderr })).stdin?.end();
    });
  const page = () => fs.readFileSync(path.join(folder, "page.html"), "utf8");
  const sitAndAnswer = async (answers: Answers = {}, vars: Readonly<Record<string, string>> = {}, giveUpAt = "") => {
    const seen = await run(
      "python3",
      ["-c", PERSON_AT_A_TERMINAL, JSON.stringify({ ...EVERYTHING, ...answers }), giveUpAt, process.execPath, SCRIPT, "--page", path.join(folder, "page.html")],
      { ...hour.vars, ...vars },
    );
    const written = fs.readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => path.join(folder, name));
    const files = written.filter((name) => fs.statSync(name).isFile()).map((name) => fs.readFileSync(name, "latin1"));
    for (const key of Object.values(KEYS)) {
      expect(seen.shown).not.toContain(key);
      for (const file of files) expect(file).not.toContain(key);
    }
    expect(hour.strangers).toEqual([]);
    return seen;
  };
  const askedOf = (who: string) => hour.asked.filter((line) => line.startsWith(who));

  test("goes through voice, brain, ears and one whole call, says Go with numbers, and then leads through a call to an own phone", async () => {
    const voice = path.join(folder, "my voice.wav");
    fs.writeFileSync(voice, encodePcm16ToWav(Int16Array.from({ length: 160_000 }, (_, at) => 9_000 * Math.sin(at / 7)), 16_000, 1));
    fs.writeFileSync(path.join(folder, "bluebox.mjs"), PRETEND_BLUEBOX);
    const { worked, shown } = await sitAndAnswer(
      {
        "Drag the file of your voice": [`${voice.replaceAll(" ", "\\ ")} `],
        "Is this your own voice": ["yes"],
        "Is training on your data": ["yes"],
        "Paste your Cerebras key": [KEYS.cerebras],
        "Paste your Cloudflare token": [KEYS.cerebras, KEYS.cloudflare],
        "make the first real call now": ["yes"],
        "The number of your second phone": [NUMBER],
        "The same number again": [NUMBER],
        "Is this a phone of your own": ["yes"],
        "Your first name": ["Sam"],
        "Ready?": ["yes", "no"],
        "Type yes or no": ["yes"],
      },
      { FIRST_TEST_PROGRAM: path.join(folder, "bluebox.mjs"), FIRST_TEST_LOG: path.join(folder, "log.txt") },
    );
    expect(worked, shown).toBe(true);
    expect(shown).toContain("GO. The real call worked.");
    expect(shown).toContain("Answers that say at the end how many tokens they used, so that we are paid: 20 of 20");
    expect(shown).toContain(`Hi, I'm an AI, calling for Sam. ${QUESTION}`);
    expect(shown).toContain("That is a key of Cerebras. It was sent nowhere.");
    expect(shown).toContain("Publish with --brain cerebras.");
    expect(hour.cartesia.deleted).toHaveLength(1);
    expect(hour.own).toEqual([]);
    expect(hour.cartesia.spoken.filter(({ transcript }) => String(transcript).startsWith("Hi, it is me."))).toHaveLength(4);
    expect(hour.brain.asked.filter(({ model }) => model !== "gpt-oss-120b")).toHaveLength(20);
    const result = page();
    expect(result).toContain("PRETEND. Nothing here is real.");
    expect(result).toContain(">Go.</h1>");
    expect(result.match(/<audio/g)).toHaveLength(5);
    expect(result).not.toContain(NUMBER);
    const calls = fs
      .readFileSync(path.join(folder, "log.txt"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { readonly args: readonly string[]; readonly voices: number; readonly strange: number; readonly env: string });
    expect(calls.map(({ args }) => args.slice(0, 3).join(" "))).toEqual(["call live --to"]);
    expect(calls[0]?.args).toEqual(expect.arrayContaining([NUMBER, "--mode", "MacContinuity", "--dry-run"]));
    for (const { voices, strange, env } of calls) {
      expect({ voices, strange }).toEqual({ voices: 3, strange: 401 });
      for (const key of Object.values(KEYS)) expect(env).not.toContain(key);
    }
  }, 120_000);

  test("stops at the first problem in plain words, and asks nobody after it", async () => {
    const stops = async (why: string, answers: Answers = {}) => {
      const { worked, shown } = await sitAndAnswer(answers);
      expect(worked, shown).toBe(false);
      expect(shown).toContain(why);
      expect(shown).toContain("NOT YET.");
      expect(shown).not.toContain("make the first real call now");
      expect(page()).toContain(">Not yet.</h1>");
      expect(askedOf("cloudflare")).toEqual([]);
      return shown;
    };
    expect(await stops("No key came that fits.", { "Paste your Cartesia key": [KEYS.cerebras, "sk_car_short", "sk_live_not-a-real-key-of-anybody"] })).toContain("That is a key of Cerebras. It was sent nowhere.");
    expect(hour.asked).toEqual([]);
    await stops("Cartesia does not take this key.", { "Paste your Cartesia key": ["sk_car_wrong_1234567890abcdef"] });
    hour.cartesia.feel("has nothing left");
    await stops("The letters of your Cartesia plan are used up.");
    hour.cartesia.feel("says nothing");
    await stops("Cartesia sent a sound that is too short");
    hour.cartesia.feel("well");
    hour.archive(READY_VOICES[1]?.id ?? "");
    await stops("The ready voice Daniel is not there any more.");
  }, 120_000);

  test("a copied voice is never left behind without saying so", async () => {
    const voice = path.join(folder, "voice.wav");
    fs.writeFileSync(voice, encodePcm16ToWav(Int16Array.from({ length: 160_000 }, (_, at) => 9_000 * Math.sin(at / 7)), 16_000, 1));
    const copies = { "Drag the file of your voice": [voice], "Is this your own voice": ["yes"], "Is training on your data": ["yes"] };
    const refused = await sitAndAnswer({ ...copies, "Is training on your data": ["no"] });
    expect(refused.shown).toContain("Nothing of your voice was sent.");
    expect(hour.cartesia.deleted).toEqual([]);
    expect(askedOf("cartesia POST /voices/clone")).toEqual([]);
    hour.slowAfterACopy();
    const interrupted = await sitAndAnswer(copies, {}, "Time to copy your voice");
    expect(interrupted.worked).toBe(false);
    expect(interrupted.shown).toContain("You stopped it.");
    expect(hour.cartesia.deleted).toHaveLength(1);
    expect(hour.own).toEqual([]);
    hour.cartesia.feel("well");
    hour.keepCopies();
    const { worked, shown } = await sitAndAnswer(copies);
    expect(worked).toBe(false);
    expect(shown).toContain("The copy could not be deleted. Delete it by hand");
    expect(page()).toContain("Delete this by hand at Cartesia");
  }, 60_000);

  test("without the number of tokens at the end nobody pays, so that brain is not used", async () => {
    hour.brain.feel("forgets to count");
    const none = await sitAndAnswer({ "Paste your Cerebras key": [KEYS.cerebras] });
    expect(none.worked).toBe(false);
    expect(none.shown).toContain("Bluebox charges nothing, and you would pay for every call yourself. Do not open.");
    expect(askedOf("cloudflare").some((line) => line.includes("nova"))).toBe(false);
    hour.brain.feel("well");
    hour.onlyCerebrasCounts();
    const one = await sitAndAnswer({ "Paste your Cerebras key": [KEYS.cerebras] });
    expect(one.worked, one.shown).toBe(true);
    expect(one.shown).toContain("Publish with --brain cerebras.");
    expect(one.shown).toContain("GO. Voice, brain and ears work, and a call earns money.");
  }, 120_000);

  test("when Cerebras does not work, the person decides whether to go on with the spare brain", async () => {
    const wrong = { "Paste your Cerebras key": ["csk-wrong1234567890abcdefghij"] };
    const stopped = await sitAndAnswer({ ...wrong, "Go on with the spare brain": ["no"] });
    expect(stopped.worked).toBe(false);
    expect(stopped.shown).toContain("Try 1 of 20: Cerebras does not take this key.");
    expect(askedOf("cloudflare")).toEqual([]);
    const spare = await sitAndAnswer({ ...wrong, "Go on with the spare brain": ["yes"] });
    expect(spare.worked, spare.shown).toBe(true);
    expect(spare.shown).toContain("Publish with --brain cloudflare.");
    expect(askedOf("cloudflare").some((line) => line.includes("whisper"))).toBe(true);
    expect(askedOf("cloudflare").some((line) => line.includes("deepgram"))).toBe(false);
    expect(page()).toContain("Cerebras is left out.");
  }, 120_000);

  test("says Not yet when the ears get a time wrong, or when the person does not like the call", async () => {
    const { hear } = hour;
    hour.hear = (audio) => hear(audio).replace("nine forty", "9:50");
    const wrong = await sitAndAnswer();
    expect(wrong.worked).toBe(false);
    expect(wrong.shown).toContain("Important words and numbers that were missed: 2. It should be: none");
    hour.hear = (audio) => hear(audio).replace("nine forty", "9:40");
    const disliked = await sitAndAnswer({ "would you let it call for you": ["no"] });
    expect(disliked.worked).toBe(false);
    expect(disliked.shown).toContain("Words heard right: 100 of 100");
    expect(disliked.shown).toContain("You read and heard the call and did not like it.");
    expect(disliked.shown).not.toContain("make the first real call now");
  }, 120_000);

  test("sends nothing without a person, with half of the stand-ins, or for the plan", async () => {
    const piped = await run(process.execPath, [SCRIPT]);
    expect(piped).toMatchObject({ worked: false, shown: expect.stringContaining("Run this in a terminal window") as string });
    const half = await run(process.execPath, [SCRIPT], { CLOUD_VOICE_API: "http://127.0.0.1:9" });
    expect(half).toMatchObject({ worked: false, shown: expect.stringContaining("all three or none") as string });
    const elsewhere = await run(process.execPath, [SCRIPT], { ...hour.vars, CLOUD_BRAIN_API: "https://example.com" });
    expect(elsewhere).toMatchObject({ worked: false, shown: expect.stringContaining("only addresses like") as string });
    const plan = await run(process.execPath, [SCRIPT, "--plan"]);
    expect(plan.worked, plan.shown).toBe(true);
    for (const words of ["Have these ready", "How to stop it", "Never a stranger, a shop, or somebody in your family", "Are you a robot?"]) expect(plan.shown).toContain(words);
    expect(hour.asked).toEqual([]);
    expect(wrongWords("I have Tuesday at nine forty.", "i have tuesday at 9.40")).toBe(0);
    expect(wrongWords("I have Tuesday at nine forty.", "I have Tuesday at 9:15.")).toBe(1);
  }, 30_000);
});
