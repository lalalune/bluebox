// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"; spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { CLOUD_ADDRESS } from "@bluebox/core";
import type { BlueboxStoreHandle } from "@bluebox/phone";
import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ONE_MOMENT, SAY_AGAIN, SORRY_GOODBYE, askInOneBreath, openHostedCall } from "../src/hosted-call.ts";
import { createBridgeVoice } from "../src/hosted-mac.ts";
import { NO_KEY_MESSAGE } from "../src/hosted.ts";
import { withBlueboxStore } from "../src/index.ts";
import { createSentenceCutter } from "../src/sentences.ts";
import {
  CALLER,
  FREE_TABLE,
  NUMBER,
  OPENING,
  answerEverything,
  cli,
  latestCall,
  person,
  spokenOn,
  talkativeBrain,
  until,
  withDataDir,
  withFakeMac,
  withHostedDir,
  withPhoneCompany,
  withServer,
} from "./call-rig.ts";
import { KEY, MY_VOICE, toneFor, withCloud } from "./cloud-rig.ts";
import { REPO_ROOT, later, pause, serveIn, withTmpDir } from "./harness.ts";

const MAIN = path.join(REPO_ROOT, "packages/cli/src/main.ts");
const onMac = describe.skipIf(process.platform !== "darwin");

afterEach(() => {
  vi.unstubAllEnvs();
});

function typeKey(args: readonly string[], typed: string): Promise<{ readonly code: number | null; readonly out: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MAIN, "key", ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const read = (chunk: Buffer) => {
      out += chunk.toString("utf8");
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("close", (code) => resolve({ code, out }));
    child.stdin.end(typed);
  });
}

async function turnsOf(store: BlueboxStoreHandle) {
  const turns = await Effect.runPromise(store.listCallTurns((await latestCall(store))?.callId ?? ""));
  return turns.map(({ speaker, text }) => `${speaker.replace("Turn", "")}: ${text}`);
}

describe('one key brings the voice, the ears and the brain (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', () => {
  test('a key is typed in once, does not show, is kept for this person only and is never printed (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    await withCloud((cloud) =>
      withDataDir(async (dir) => {
        const place = ["--data-dir", dir, "--cloud", cloud.url];
        const file = path.join(dir, "cloud-key.json");
        const inCommand = await typeKey(["add", KEY, ...place], "");
        expect(inCommand).toMatchObject({ code: 2, out: expect.stringContaining("Never put the key into the command") as string });
        expect(inCommand.out).not.toContain(KEY);
        expect((await typeKey(["add", ...place], "hello\n")).out).toContain("This is not a Bluebox key.");
        const wrong = await typeKey(["add", ...place], `${KEY.replace("test_only", "gone_away")}\n`);
        expect(wrong).toMatchObject({ code: 1, out: expect.stringContaining("This key does not work. Nothing was saved.") as string });
        expect(fs.existsSync(file)).toBe(false);

        const added = await typeKey(["add", ...place], `${KEY}\n`);
        expect(added).toMatchObject({ code: 0, out: expect.stringContaining("Your key works and is saved on this computer.") as string });
        expect(added.out).toContain(`Me (${MY_VOICE})`);
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        const status = await cli(["key", "status", "--data-dir", dir]);
        const outputs = [added.out, status.out, (await cli(["doctor", "--data-dir", dir, "--json"])).out, (await cli(["setup", "--data-dir", dir, "--json"])).out];
        expect(status.out).toContain(`Your key works at ${cloud.url}.`);
        for (const out of outputs) expect(out).not.toContain(KEY);

        expect(await cli(["key", "remove", "--data-dir", dir])).toMatchObject({ code: 0 });
        expect(fs.existsSync(file)).toBe(false);
        expect((await cli(["key", "status", "--data-dir", dir])).out).toContain(NO_KEY_MESSAGE);
      }),
    );
  }, 60_000);

  test('at a real terminal the letters of the key do not show (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    await withCloud((cloud) =>
      withDataDir(async (dir) => {
        const script = `
import os, pty, sys
seen = b""
pid, screen = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:-1])
while b"does not show" not in seen:
    seen += os.read(screen, 1024)
os.write(screen, sys.argv[-1].encode() + b"\\r")
while True:
    try:
        part = os.read(screen, 1024)
    except OSError:
        break
    if not part:
        break
    seen += part
os.waitpid(pid, 0)
sys.stdout.write(seen.decode())`;
        const { stdout } = await promisify(execFile)("python3", ["-c", script, process.execPath, MAIN, "key", "add", "--data-dir", dir, "--cloud", cloud.url, KEY]);
        expect(stdout).toContain("Your key works and is saved on this computer.");
        expect(stdout).not.toContain(KEY.slice(8));
      }),
    );
  }, 60_000);

  test('without a key nothing calls, practices, speaks or talks, and no engine on this computer steps in (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    let askedLocal = 0;
    const local = talkativeBrain();
    local.on("request", () => {
      askedLocal += 1;
    });
    await withServer(local, (port) =>
      withDataDir(async (dir) => {
        vi.stubEnv("BLUEBOX_LLM_URL", `http://127.0.0.1:${String(port)}`);
        vi.stubEnv("BLUEBOX_VOICE_PORT", String(port));
        const asked = person(true);
        const refused = await cli(["call", "live", "--to", NUMBER, "--data-dir", dir], asked.ask);
        expect(refused).toEqual({ code: 1, out: `error: ${NO_KEY_MESSAGE}\n`, seen: expect.any(Function) as () => string });
        expect(NO_KEY_MESSAGE).toContain(`${CLOUD_ADDRESS}/account`);
        for (const line of [
          ["call", "live", "--to", NUMBER, "--dry-run"],
          ["call", "live", "--to", NUMBER, "--mode", "Carrier", "--sip-host", "127.0.0.1", "--sip-user", "t"],
          ["call", "rehearse", "--caller-turn", "Hello?"],
          ["voice", "speak", "Hello"],
          ["voice", "list"],
          ["brain", "status"],
          ["talk", "--once", "--say", "Hello"],
          ["talk"],
        ]) {
          expect(await cli([...line, "--data-dir", dir], asked.ask), line.join(" ")).toMatchObject({ code: 1, out: expect.stringContaining(NO_KEY_MESSAGE) as string });
        }
        expect(asked.questions).toEqual([]);
        expect(askedLocal).toBe(0);
        await withBlueboxStore(dir, async (store) => {
          expect((await Effect.runPromise(store.listCalls(5))).filter(({ mode }) => mode !== "Rehearsal")).toEqual([]);
        });
        await serveIn(dir, [], ({ output }) => {
          expect(output()).toContain("listening on");
          return vi.waitFor(() => expect(output()).toContain(NO_KEY_MESSAGE), { timeout: 5000 });
        });
      }),
    );
  }, 90_000);

  test('the engines of this computer need --local each time (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    for (const line of [
      ["serve", "--spawn-voice"],
      ["call", "live", "--to", NUMBER, "--llm-url", "http://127.0.0.1:9"],
      ["talk", "--llm-url", "http://127.0.0.1:9"],
      ["talk", "--once", "--voice-url", "http://127.0.0.1:9"],
      ["voice", "speak", "Hi", "--voice-port", "9"],
      ["mcp", "--stdio", "--voice-port", "9"],
      ["brain", "start"],
    ]) {
      expect(await cli(line), line.join(" ")).toMatchObject({ code: 2, out: expect.stringContaining("--local") as string });
    }
  }, 30_000);

  test('speaking, listening and practicing use the newest own voice and mark the sound as made by AI (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    await withHostedDir(async (dir) => {
      const file = path.join(dir, "said.wav");
      expect((await cli(["voice", "speak", "Nice to meet you.", "--out", file, "--data-dir", dir])).code).toBe(0);
      const wav = fs.readFileSync(file);
      expect(wav.length).toBeGreaterThan(toneFor("Nice to meet you.").length);
      expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
      expect(wav.toString("latin1")).toContain("This sound was made by AI (Bluebox).");
      expect((await cli(["voice", "transcribe", "--file", file, "--data-dir", dir])).out).toContain("Hello, who is this?");
      const practice = await cli(["call", "rehearse", "--caller-turn", "We only have 3pm.", "--data-dir", dir]);
      expect(practice).toMatchObject({ code: 0, out: expect.stringContaining("Reply 1 is here.") as string });
      expect(await cli(["voice", "speak", "Hi", "--voice", "voice_of_somebody", "--data-dir", dir])).toMatchObject({ code: 1 });
      expect((await cli(["voice", "clone", "--data-dir", dir])).out).toContain(`Copy your voice on ${CLOUD_ADDRESS}/voice`);
    });
  }, 60_000);

  test('an answer is cut into sentences while it arrives, and the sign to hang up is never spoken (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', () => {
    const cut = (...parts: readonly string[]) => {
      const said: string[] = [];
      const cutter = createSentenceCutter((sentence) => said.push(sentence));
      const during = parts.map((part) => {
        cutter.add(part);
        return said.length;
      });
      return { ...cutter.finish(), said, during };
    };
    expect(cut("We open at nine", ". Do you", " want a table? Tell", " me.")).toMatchObject({
      said: ["We open at nine.", "Do you want a table?", "Tell me."],
      during: [0, 1, 2, 2],
      endCall: false,
    });
    expect(cut("Thanks a lot, bye! [END", "_CALL]")).toMatchObject({ said: ["Thanks a lot, bye!"], spoken: "Thanks a lot, bye!", endCall: true });
    expect(cut("Ask Dr. Lee at 9 a.m. or at 3.5 miles. Sure.").said).toEqual(["Ask Dr. Lee at 9 a.m. or at 3.5 miles.", "Sure."]);
    expect(cut("**Hi.** It is _open_ now, all day.").said).toEqual(["Hi. It is open now, all day."]);
    expect(cut("[END_CALL]")).toMatchObject({ said: [], spoken: "", endCall: true });
  });
});

onMac('a call over my own phone uses the hosted voice, ears and brain (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  test('it says first that it is an AI, answers sentence by sentence and never gives the key away (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.reply = () => "We open at nine. Shall I book a table? Thank you, goodbye. [END_CALL]";
      const calling = mac.startCall(person(true).ask, "--objective", "Book a table");
      await mac.greet();
      mac.set("caller-says", "When do you want to come");
      const call = await calling;
      expect(call).toMatchObject({ code: 0, out: expect.stringContaining("finished (") as string });
      expect(spokenOn(mac)).toEqual([FREE_TABLE, "We open at nine.", "Shall I book a table?", "Thank you, goodbye."]);
      expect(call.out).toMatch(/First sound \d+ ms after their last word/);
      await withBlueboxStore(mac.dir, async (store) => {
        expect((await turnsOf(store)).sort()).toEqual(
          ["Caller: Hello", `Agent: ${FREE_TABLE}`, "Caller: When do you want to come", "Agent: We open at nine. Shall I book a table? Thank you, goodbye."].sort(),
        );
        expect(await latestCall(store)).toMatchObject({ status: "CallCompleted", outcome: "completed", voiceId: MY_VOICE });
      });
      const bridgeSaw = ["bridge-args", "bridge-env"].map((file) => fs.readFileSync(path.join(mac.dir, file), "utf8"));
      expect(bridgeSaw[0]).toContain("--bridge");
      expect(bridgeSaw[1]).toContain(`BLUEBOX_DATA_DIR=${mac.dir}\n`);
      for (const text of [...bridgeSaw, call.out]) expect(text).not.toContain(KEY);
    });
  }, 60_000);

  test('no money, no voice or no answer before the call means that nobody is asked and nobody is called (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const asked = person(true);
      const { voices } = mac.cloud;
      mac.cloud.refuse = (route) => (route === "/tts/bytes" ? "NO_MONEY" : undefined);
      expect(await mac.startCall(asked.ask)).toMatchObject({ code: 1, out: expect.stringContaining("Nobody was called. There is not enough money left.") as string });
      for (const closed of ["/v1/chat/completions", "/v1/audio/transcriptions"]) {
        mac.cloud.refuse = (route) => (route === closed ? "NOT_OPEN" : undefined);
        expect(await mac.startCall(asked.ask)).toMatchObject({ code: 1, out: expect.stringContaining("Nobody was called. This is not open yet.") as string });
      }
      mac.cloud.refuse = () => undefined;
      mac.cloud.voices = [];
      expect(await mac.startCall(asked.ask)).toMatchObject({ code: 1, out: expect.stringContaining("You have no voice yet.") as string });
      mac.cloud.voices = voices;
      expect(await mac.startCall(asked.ask, "--voice", "voice_of_somebody")).toMatchObject({ code: 1, out: expect.stringContaining('no voice with the id "voice_of_somebody"') as string });
      expect(asked.questions).toEqual([]);
      expect(mac.steps()).toEqual([]);
    });
  }, 60_000);

  test('when the money runs out in a call, the other person hears a goodbye that was fetched before, and Bluebox hangs up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    for (const route of ["/v1/audio/transcriptions", "/v1/chat/completions", "/tts/bytes"]) {
      await withFakeMac(async (mac) => {
        const call = mac.startCall(person(true).ask);
        await until(() => spokenOn(mac).length === 1, 15_000);
        await pause(500);
        mac.cloud.refuse = (asked) => (asked === route ? "NO_MONEY" : undefined);
        mac.set("caller-says", "Do you still have a table");
        const done = await call;
        expect(done, route).toMatchObject({ code: 1, out: expect.stringContaining("The call ended early. There is not enough money left.") as string });
        expect(spokenOn(mac)[0]).toBe(OPENING);
        expect(spokenOn(mac).at(-1)).toBe(SORRY_GOODBYE);
        expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
        expect(mac.cloud.of("/tts/bytes").filter(({ text }) => text === SORRY_GOODBYE)).toHaveLength(1);
        await withBlueboxStore(mac.dir, async (store) => {
          expect(await latestCall(store)).toMatchObject({ status: "CallCompleted", outcome: expect.stringContaining("because the money ran out: There is not enough money left.") as string });
        });
      });
    }
  }, 120_000);

  test('a passing failure makes Bluebox ask again, one during their first hello is answered by the opening, and the second one in a row ends the call (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const call = mac.startCall(person(true).ask);
      await until(() => mac.steps().includes(`dial tel:${NUMBER}`), 15_000);
      mac.cloud.refuse = (route) => (route === "/v1/audio/transcriptions" ? "BREAK" : undefined);
      await mac.greet();
      expect(spokenOn(mac)).toEqual([OPENING]);
      mac.set("caller-says", "Who is this");
      await until(() => spokenOn(mac).includes(SAY_AGAIN), 15_000);
      expect(spokenOn(mac)).toEqual([OPENING, SAY_AGAIN]);
      await pause(1500);
      expect(mac.onCall()).toBe(true);
      mac.cloud.refuse = () => undefined;
      mac.set("caller-says", "I said who is this");
      await until(() => spokenOn(mac).length > 2, 15_000);
      await pause(1500);
      expect(mac.onCall()).toBe(true);

      mac.cloud.refuse = (route) => (route === "/v1/chat/completions" ? "PROVIDER_FAILED" : undefined);
      mac.set("caller-says", "Are you there");
      await until(() => spokenOn(mac).filter((text) => text === SAY_AGAIN).length === 2, 15_000);
      await pause(1000);
      mac.set("caller-says", "Hello, are you there");
      expect(await call).toMatchObject({ code: 1, out: expect.stringContaining("The call ended early.") as string });
      expect(spokenOn(mac).at(-1)).toBe(SORRY_GOODBYE);
      expect(spokenOn(mac).filter((text) => text === OPENING)).toHaveLength(1);
      expect(mac.onCall()).toBe(false);
    });
  }, 60_000);
});

onMac('nobody waits long on a real line for a service that hangs (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  test('words that come while an answer hangs join it in the next one: it is announced, asked again and then ended with a goodbye (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const call = mac.startCall(person(true).ask);
      await mac.greet();
      mac.cloud.refuse = (route) => (route === "/v1/chat/completions" ? "SILENT" : undefined);
      const startedAt = performance.now();
      mac.set("caller-says", "Do you have a table");
      await pause(1200);
      mac.set("caller-says", "Hello are you there");
      await until(() => spokenOn(mac).includes(ONE_MOMENT), 8000);
      expect(performance.now() - startedAt).toBeLessThan(3500);
      await until(() => spokenOn(mac).includes(SAY_AGAIN), 8000);
      expect(performance.now() - startedAt).toBeLessThan(7000);
      expect(mac.cloud.of("/v1/chat/completions").at(-1)?.text).toBe("Do you have a table Hello are you there");
      await pause(700);
      const askedAgainAt = performance.now();
      mac.set("caller-says", "Do you have a table");
      await until(() => !mac.onCall(), 15_000);
      expect(performance.now() - askedAgainAt).toBeLessThan(8000);
      expect(await call).toMatchObject({ code: 1, out: expect.stringContaining("The call ended early.") as string });
      expect(spokenOn(mac)).toEqual([OPENING, ONE_MOMENT, SAY_AGAIN, ONE_MOMENT, SORRY_GOODBYE]);
      expect(mac.onCall()).toBe(false);
    });
  }, 60_000);

  test('ears that hang are asked once, and after a good turn a failure counts as the first one again (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.reply = (_heard, asked) => `Reply ${String(asked)} is here.`;
      const call = mac.startCall(person(true).ask);
      await mac.greet();
      const hang = async (words: string, times: number) => {
        mac.cloud.refuse = (route) => (route === "/v1/audio/transcriptions" ? "SILENT" : undefined);
        const startedAt = performance.now();
        mac.set("caller-says", words);
        await until(() => spokenOn(mac).filter((text) => text === SAY_AGAIN).length === times, 10_000);
        expect(performance.now() - startedAt).toBeLessThan(5500);
        expect(mac.cloud.of("/v1/audio/transcriptions").filter(({ text }) => text === words)).toHaveLength(1);
        mac.cloud.refuse = () => undefined;
        await pause(700);
      };
      await hang("At nine", 1);
      mac.set("caller-says", "I said at nine");
      await until(() => spokenOn(mac).includes("Reply 1 is here."), 8000);
      await pause(700);
      await hang("At ten", 2);
      expect(mac.onCall()).toBe(true);
      expect(spokenOn(mac)).toEqual([OPENING, ONE_MOMENT, SAY_AGAIN, "Reply 1 is here.", ONE_MOMENT, SAY_AGAIN]);
      mac.hangUpFarSide();
      await call;
    });
  }, 60_000);
});

describe('a call over my own phone account uses them too (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  test('the answer is heard on the line, and when the money runs out it says goodbye and hangs up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withPhoneCompany(answerEverything, (company) =>
      withHostedDir(async (dir, cloud) => {
        cloud.reply = () => "We open at nine. Do you need more?";
        const call = cli(
          ["call", "live", "--to", NUMBER, "--mode", "Carrier", "--sip-host", "127.0.0.1", "--sip-port", String(company.port), "--sip-user", "t", "--data-dir", dir],
          person(true).ask,
        );
        await withBlueboxStore(dir, async (store) => {
          await vi.waitFor(async () => expect(await turnsOf(store)).toEqual([`Agent: ${OPENING}`]), { timeout: 15_000 });
          await pause(OPENING.length * 25 + 500);
          await company.speakToBluebox();
          await vi.waitFor(async () => expect(await turnsOf(store)).toHaveLength(3), { timeout: 20_000 });
          expect((await turnsOf(store)).slice(1)).toEqual(["Caller: Hello, who is this?", "Agent: We open at nine. Do you need more?"]);
          await until(() => cloud.of("/tts/bytes").some(({ text }) => text === "Do you need more?"), 5000);
          await pause(1500);
          expect(company.methods()).not.toContain("BYE");
          cloud.refuse = (route) => (route === "/v1/chat/completions" ? "NO_MONEY" : undefined);
          await company.speakToBluebox();
          expect(await call).toMatchObject({ code: 1, out: expect.stringContaining("not enough money") as string });
          expect(company.methods().at(-1)).toBe("BYE");
          expect((await turnsOf(store)).at(-1)).toBe(`Agent: ${SORRY_GOODBYE}`);
        });
      }),
    );
  }, 60_000);
});

const pythonWithNumpy = spawnSync("python3", ["-c", "import numpy, sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();
const REAL_WAITS = { ears: 300, brain: 150, brainWord: 6, voice: 100 };
const LONG_ANSWER = "We open at nine in the morning. On Sunday we stay closed all day, so please come on another day. Do you want me to write down a table for you?";

describe('the answer starts soon after the last word (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', () => {
  test('with real waiting times the first sound comes after the first sentence, over connections that are already open (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async ({ annotate }) => {
    await withHostedDir(async (dir, cloud) => {
      const call = await openHostedCall({ dataDir: dir, voiceId: "", callerName: CALLER, begin: (service) => askInOneBreath(service, CALLER, "Book a table"), goodbyes: [] });
      cloud.delays = REAL_WAITS;
      cloud.reply = () => LONG_ANSWER;
      const openBefore = new Set(cloud.asks.map(({ line }) => line));
      const wav = Buffer.from("When do you open").toString("base64");
      const firstSounds: number[] = [];
      for (let turn = 0; turn < 5; turn += 1) {
        const lastWordAt = performance.now();
        const done = later<{ readonly ms: number; readonly whole: number }>();
        let ms = 0;
        let said = 0;
        const voice = createBridgeVoice({
          hosted: call,
          send: (message) => {
            if (message.type === "sound" && ms === 0) ms = performance.now() - lastWordAt;
            if (message.type === "said") said += 1;
            if (said === 3) done.resolve({ ms, whole: performance.now() - lastWordAt });
          },
          onHeard: ({ text }) => void call.answer("Be brief.", [{ role: "user", content: text }], (sentence) => voice.speak(sentence)).catch(done.reject),
          onTrouble: done.reject,
          onFirstSound: () => undefined,
        });
        await pause(210);
        voice.take({ type: "pause", id: "1", audioMs: 720, quietMs: 210, wav });
        await pause(180);
        voice.take({ type: "utterance", id: "1", audioMs: 900, quietMs: 390 });
        const { whole, ms: first } = await done.promise;
        firstSounds.push(first);
        expect(whole).toBeGreaterThan(first + 100);
      }
      call.close();
      const middle = [...firstSounds].sort((a, b) => a - b)[2] ?? 0;
      await annotate(`Last word to first sound: ${firstSounds.map((ms) => String(Math.round(ms))).join(", ")} ms`);
      expect(Math.min(...firstSounds)).toBeGreaterThanOrEqual(740);
      expect(middle).toBeLessThan(1000);
      expect(cloud.of("/v1/audio/transcriptions").filter(({ text }) => text === "When do you open")).toHaveLength(5);
      expect(cloud.asks.filter(({ line }) => !openBefore.has(line))).toEqual([]);
      expect(cloud.mostAtOnce()).toBeLessThanOrEqual(4);
    });
  }, 60_000);

  test('when the ears fail during a short pause, they are asked once more with the same sound (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    const heard = later<string>();
    let asked = 0;
    const voice = createBridgeVoice({
      hosted: {
        say: () => Promise.resolve(),
        hear: (sound) => {
          asked += 1;
          return asked === 1 ? Promise.reject(new Error("the line broke")) : Promise.resolve(Buffer.from(sound).toString("utf8"));
        },
      },
      send: () => undefined,
      onHeard: ({ text }) => heard.resolve(text),
      onTrouble: heard.reject,
      onFirstSound: () => undefined,
    });
    voice.take({ type: "pause", id: "1", quietMs: 210, wav: Buffer.from("At nine").toString("base64") });
    voice.take({ type: "utterance", id: "1", quietMs: 390 });
    expect(await heard.promise).toBe("At nine");
    expect(asked).toBe(2);
  });

  test('a long sentence with many pauses is not sent to the ears again and again, and ears that hang are not asked twice (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    const asked: string[] = [];
    let isHanging = false;
    const heard: string[] = [];
    const troubles: unknown[] = [];
    const voice = createBridgeVoice({
      hosted: {
        say: () => Promise.resolve(),
        hear: async (sound) => {
          asked.push(Buffer.from(sound).toString("utf8"));
          if (!isHanging) return Buffer.from(sound).toString("utf8");
          await pause(1200);
          throw new Error("no answer");
        },
      },
      send: () => undefined,
      onHeard: ({ text }) => heard.push(text),
      onTrouble: (cause) => troubles.push(cause),
      onFirstSound: () => undefined,
    });
    const wav = (words: string) => Buffer.from(words).toString("base64");
    for (const [id, words] of ["one", "one two", "one two three", "one two three four"].entries()) voice.take({ type: "pause", id: String(id), quietMs: 210, wav: wav(words) });
    voice.take({ type: "utterance", id: "3", quietMs: 390 });
    await vi.waitFor(() => expect(heard).toEqual(["one two three four"]));
    expect(asked).toEqual(["one", "one two", "one two three four"]);
    isHanging = true;
    voice.take({ type: "pause", id: "4", quietMs: 210, wav: wav("five") });
    voice.take({ type: "utterance", id: "4", quietMs: 390 });
    await vi.waitFor(() => expect(troubles).toHaveLength(1), { timeout: 4000 });
    expect(asked.filter((words) => words === "five")).toHaveLength(1);
  });

  test.skipIf(pythonWithNumpy === "")('sound is given to the phone line only a moment ahead, so a stop cuts the voice at once (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withTmpDir(async (dir) => {
      const given = path.join(dir, "given");
      const card = fs.readFileSync(path.join(REPO_ROOT, "packages/voice/test/fake-sound-card/sounddevice.py"), "utf8");
      fs.mkdirSync(path.join(dir, "bin"));
      fs.writeFileSync(path.join(dir, "sounddevice.py"), card.replace("Test Speakers", "BlackHole 2ch"));
      fs.writeFileSync(path.join(dir, "bin/bluebox-audio-tap"), "");
      fs.writeFileSync(path.join(dir, "bin/bluebox-audio-route"), `#!/bin/sh\n[ $# = 2 ] && exit 0\nexec /bin/cat > "${given}"\n`, { mode: 0o755 });
      const child = spawn(
        pythonWithNumpy,
        [path.join(REPO_ROOT, "packages/voice/native/bluebox_mac_duplex.py"), "duplex", "--bridge", "--input-device", "default", "--output-device", "BlackHole 2ch"],
        { env: { ...process.env, BLUEBOX_DATA_DIR: dir, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: dir }, stdio: ["pipe", "ignore", "inherit"] },
      );
      const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
      send({ type: "speak", id: "1", text: "Many seconds", rate: 24_000 });
      send({ type: "sound", id: "1", pcm: toneFor("x".repeat(400)).toString("base64") });
      send({ type: "said", id: "1" });
      const secondsGiven = () => (fs.existsSync(given) ? fs.statSync(given).size / 4 / 48_000 : 0);
      await until(() => secondsGiven() > 0, 10_000);
      await pause(1000);
      expect(secondsGiven()).toBeGreaterThan(0.8);
      const stoppedAt = performance.now();
      child.kill("SIGTERM");
      await gone;
      expect(performance.now() - stoppedAt).toBeLessThan(900);
      const atTheEnd = secondsGiven();
      expect(atTheEnd).toBeLessThan(2.5);
      await pause(300);
      expect(secondsGiven()).toBe(atTheEnd);
    });
  }, 30_000);

  test.skipIf(pythonWithNumpy === "")('the whole way through the real sound bridge: a voice is heard, answered and played (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async ({ annotate }) => {
    await withHostedDir(async (dir, cloud) => {
      cloud.delays = REAL_WAITS;
      cloud.reply = () => LONG_ANSWER;
      const child = spawn(process.execPath, [MAIN, "talk", "--data-dir", dir], {
        env: { ...process.env, BLUEBOX_VOICE_PYTHON: pythonWithNumpy, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: path.join(REPO_ROOT, "packages/voice/test/fake-sound-card") },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
        });
      }
      const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      await until(() => (out.match(/\[VOICE\]/g) ?? []).length === 3, 20_000);
      child.kill("SIGINT");
      await gone;
      expect(out).toContain("Hello, who is this?");
      expect(out).toContain(`[REPLY]`);
      const ms = Number(/First sound (\d+) ms after your last word/.exec(out)?.[1]);
      await annotate(`Last word to first sound with the real bridge (it waits 550 ms for more words): ${String(ms)} ms`);
      expect(ms).toBeGreaterThan(780);
      expect(ms).toBeLessThan(1200);
      expect(out).not.toContain(KEY);
    });
  }, 60_000);
});
