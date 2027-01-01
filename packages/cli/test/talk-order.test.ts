// spec/call/talk.md, "Story: Talk in a call like somebody who listens"
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import { withBlueboxStore } from "../src/index.ts";
import { createTalkOrder, type AnswerAsk, type TalkOrder, type WhenToBegin } from "../src/talk-order.ts";
import { FREE_TABLE, latestCall, person, spokenOn, until, withFakeMac, type FakeMac } from "./call-rig.ts";
import { toneFor } from "./cloud-rig.ts";
import { REPO_ROOT, pause, withTmpDir } from "./harness.ts";

const OPENING = "Hi, I'm an AI, calling for Dave. Do you have a free table?";
const onMac = describe.skipIf(process.platform !== "darwin");
const pythonWithNumpy = spawnSync("python3", ["-c", "import numpy, sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim();

interface Given {
  readonly id: string;
  readonly words: string;
  readonly when: WhenToBegin;
}

interface Asked extends Omit<AnswerAsk, "hello"> {
  readonly done: (endCall?: boolean) => Promise<void>;
}

function talkWith(answersThem = true) {
  const given: Given[] = [];
  const dropped: string[] = [];
  const asked: Asked[] = [];
  const written: string[] = [];
  let hungUp = 0;
  const order = createTalkOrder({
    opening: { words: OPENING, answersThem },
    speak: (words, when) => {
      given.push({ id: String(given.length + 1), words, when });
      return String(given.length);
    },
    drop: (id) => dropped.push(id),
    answer: (ask) =>
      new Promise((resolve) => {
        asked.push({
          ...ask,
          done: async (endCall = false) => {
            resolve({ endCall });
            await pause(0);
          },
        });
      }),
    theySaid: (words) => written.push(`They: ${words}`),
    weSaid: (words) => written.push(`We: ${words}`),
    hangUp: () => {
      hungUp += 1;
    },
  });
  const last = () => given.at(-1)?.id ?? "";
  return { order, given, dropped, asked, written, last, hungUp: () => hungUp };
}

function sayTheOpening(order: TalkOrder, id = "1"): void {
  order.open(false);
  order.take({ type: "sounding", id });
  order.take({ type: "spoke", id });
}

describe('the AI sentence is first, and one answer goes to everything that was said since the last one (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', () => {
  test('a goodbye, a request to repeat and answers wait until the AI sentence was said to its end (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', () => {
    const { order, given, asked } = talkWith(false);
    order.heard("Next line, this call is recorded.");
    order.say("One moment, please.");
    order.sayInstead("I am sorry, I have to hang up now. Goodbye.", true);
    expect(given.map(({ words }) => words)).toEqual([OPENING]);
    order.take({ type: "unsaid", id: "1" });
    expect(given.map(({ words }) => words)).toEqual([OPENING, OPENING]);
    order.take({ type: "sounding", id: "2" });
    expect(given).toHaveLength(2);
    expect(asked).toEqual([]);
    order.take({ type: "spoke", id: "2" });
    expect(given.slice(2).map(({ words }) => words)).toEqual(["One moment, please.", "I am sorry, I have to hang up now. Goodbye."]);
  });

  test('new words throw away an answer that is being made or waits for its sound, and the next one is for all of them (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    const { order, given, dropped, asked, written, last, hungUp } = talkWith();
    sayTheOpening(order);
    order.heard("Hello, who is this?");
    order.heard("What is two plus three?");
    expect(asked.map(({ heard }) => heard)).toEqual(["Hello, who is this?", "Hello, who is this? What is two plus three?"]);
    asked[0]?.say("I am calling about a table.");
    await asked[0]?.done(true);
    expect(given).toHaveLength(1);
    asked[1]?.say("That is five.");
    expect(given.at(-1)).toEqual({ id: "2", words: "That is five.", when: "wait-for-quiet" });
    await asked[1]?.done();
    order.heard("Thank you. Goodbye.");
    expect(dropped).toEqual(["2"]);
    expect(asked.at(-1)?.heard).toBe("Hello, who is this? What is two plus three? Thank you. Goodbye.");
    order.take({ type: "unsaid", id: "2" });
    asked.at(-1)?.say("That is five.");
    asked.at(-1)?.say("Goodbye.");
    await asked.at(-1)?.done(true);
    expect(hungUp()).toBe(0);
    order.take({ type: "sounding", id: "3" });
    order.take({ type: "sounding", id: last() });
    expect(hungUp()).toBe(1);
    expect(written).toEqual([`We: ${OPENING}`, "They: Hello, who is this?", "They: What is two plus three?", "They: Thank you. Goodbye.", "We: That is five. Goodbye."]);
  });

  test('a sentence that is being spoken is finished, the rest of that answer is dropped, and only what was said is written down (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    const { order, dropped, asked, written } = talkWith();
    sayTheOpening(order);
    order.heard("When do you want to come?");
    asked[0]?.say("On Friday at seven.");
    asked[0]?.say("For four people.");
    await asked[0]?.done();
    order.take({ type: "sounding", id: "2" });
    order.heard("Friday is full.");
    expect(dropped).toEqual(["3"]);
    expect(asked.at(-1)?.heard).toBe("Friday is full.");
    order.take({ type: "unsaid", id: "3" });
    order.take({ type: "spoke", id: "2" });
    expect(written).toEqual([`We: ${OPENING}`, "They: When do you want to come?", "We: On Friday at seven.", "They: Friday is full."]);
  });

  test('an answer that they talk over waits for their words, and after mere noise it is made again and said (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    const { order, given, asked } = talkWith();
    sayTheOpening(order);
    order.heard("Do you want a table?");
    asked[0]?.say("Yes, please.");
    await asked[0]?.done();
    order.theyStopped();
    order.take({ type: "unsaid", id: "2" });
    expect(asked).toHaveLength(1);
    order.heardNothing();
    expect(asked[1]?.heard).toBe("Do you want a table?");
    asked[1]?.say("Yes, please.");
    expect(given.at(-1)?.when).toBe("now");
    order.theyStopped();
    order.theyStopped();
    order.heard("We have one at six.");
    expect(asked).toHaveLength(2);
    order.heard("Or at eight.");
    expect(asked[2]?.heard).toBe("Do you want a table? We have one at six. Or at eight.");
  });

  test('in 400 talks with everything in a mixed order the AI sentence is always first, and nothing is answered late, twice or never (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      let dice = seed;
      const roll = (sides: number) => {
        dice = (dice * 48_271) % 2_147_483_647;
        return dice % sides;
      };
      const { order, given, dropped, asked, written } = talkWith(roll(2) === 0);
      const waits: string[] = [];
      let sounding: string | undefined;
      const begun: string[] = [];
      const answers: string[] = [];
      let count = 0;
      let seen = 0;
      let madeUpTo = 0;
      const turn = async (action: number) => {
        if (action === 0) {
          count += 1;
          order.heard(`w${String(count)}.`);
        } else if (action === 1) order.open(roll(2) === 0);
        else if (action === 2) order.say("One moment, please.");
        else if (action === 3 && madeUpTo < asked.length) {
          const ask = asked[madeUpTo];
          madeUpTo += 1;
          ask?.say(`Answer to ${ask.heard}`);
          await ask?.done();
        }
        while (seen < given.length) {
          waits.push(given[seen]?.id ?? "");
          seen += 1;
        }
        if (action < 4) return;
        if (sounding !== undefined) {
          order.take({ type: "spoke", id: sounding });
          sounding = undefined;
          return;
        }
        const id = waits.shift();
        if (id === undefined) return;
        if (dropped.includes(id) || roll(5) === 0) {
          order.take({ type: "unsaid", id });
          return;
        }
        sounding = id;
        begun.push(given[Number(id) - 1]?.words ?? "");
        order.take({ type: "sounding", id });
      };
      for (let step = 0; step < 60; step += 1) await turn(roll(7));
      for (let step = 0; step < 60; step += 1) await turn(step % 2 === 0 ? 3 : step === 1 ? 1 : 5);
      answers.push(...begun.filter((words) => words.startsWith("Answer to ")));
      const answered = answers.flatMap((words) => words.match(/w\d+/g) ?? []);
      expect(begun.length === 0 || begun[0] === OPENING, `seed ${String(seed)}: ${begun.join(" | ")}`).toBe(true);
      expect(begun.filter((words) => words === OPENING).length, `seed ${String(seed)}`).toBeLessThanOrEqual(1);
      expect(new Set(answered).size, `seed ${String(seed)}: ${begun.join(" | ")}`).toBe(answered.length);
      expect(answered, `seed ${String(seed)}`).toEqual([...answered].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
      if (answered.length > 0) expect(answered.at(-1), `seed ${String(seed)}: ${begun.join(" | ")}`).toBe(`w${String(count)}`);
      expect(written.filter((line) => line.startsWith("They")).length).toBe(count);
    }
  }, 60_000);
});

async function wordsOf(mac: FakeMac): Promise<readonly string[]> {
  return withBlueboxStore(mac.dir, async (store) => {
    const turns = await Effect.runPromise(store.listCallTurns((await latestCall(store))?.callId ?? ""));
    return turns.map(({ speaker, text }) => `${speaker === "TurnAgent" ? "We" : "They"}: ${text}`);
  });
}

async function theySay(mac: FakeMac, words: string, thenWaitMs: number): Promise<void> {
  mac.set("caller-says", words);
  await until(() => !fs.existsSync(path.join(mac.dir, "caller-says")), 3000);
  await pause(thenWaitMs);
}

const answerOfTheBrain = (heard: string): string =>
  [/two plus three/i.test(heard) ? "That is five." : "", /goodbye/i.test(heard) ? "Goodbye, take care. [END_CALL]" : ""].join(" ").trim() || "I am calling about a table.";

onMac('the real call of December 31 again, with the same words, ears and slow voices (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', () => {
  test.each([1000, 2000, 3000])(
    'with a voice that needs %i ms the AI sentence comes first, two plus three is answered and nothing is said twice (spec/call/talk.md, "Story: Talk in a call like somebody who listens")',
    async (voice) => {
      await withFakeMac(async (mac) => {
        mac.cloud.reply = answerOfTheBrain;
        const call = mac.startCall(person(true).ask, "--objective", "Book a table");
        await until(mac.onCall, 15_000);
        mac.cloud.delays = { ears: 1000, brain: 300, brainWord: 5, voice };
        mac.set("slow-voice", "1.5");
        await theySay(mac, "Yeah.", 900);
        await theySay(mac, "Next line, this call is recorded.", 700);
        await theySay(mac, "Hello, who is this?", 1700);
        await theySay(mac, "What is two plus three?", 1500);
        await theySay(mac, "Thank you. Goodbye.", 0);
        expect(await call).toMatchObject({ code: 0 });
        const spoken = spokenOn(mac);
        expect(spoken[0]).toBe(FREE_TABLE);
        expect(spoken.filter((words) => words.includes("five"))).toEqual(["That is five."]);
        expect(spoken.at(-1)).toBe("Goodbye, take care.");
        expect(new Set(spoken).size).toBe(spoken.length);
        const written = await wordsOf(mac);
        expect(written.filter((line) => line.startsWith("We"))[0]).toBe(`We: ${FREE_TABLE}`);
        expect(written.join(" ")).toContain("They: What is two plus three?");
        expect(written.filter((line) => line.startsWith("We")).join(" ")).toBe(`We: ${FREE_TABLE} ${written.filter((line) => line.startsWith("We")).slice(1).join(" ")}`);
      });
    },
    60_000,
  );

  test('when the same words come one after the other while the first answer still waits for its sound, that answer is never said and one answer is for all of them (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.reply = answerOfTheBrain;
      const call = mac.startCall(person(true).ask, "--objective", "Book a table");
      await mac.greet();
      mac.cloud.delays = { ears: 300, brain: 300, brainWord: 5, voice: 3000 };
      await theySay(mac, "Hello, who is this?", 900);
      await theySay(mac, "What is two plus three?", 900);
      await theySay(mac, "Thank you. Goodbye.", 0);
      expect(await call).toMatchObject({ code: 0 });
      expect(spokenOn(mac)).toEqual([FREE_TABLE, "That is five.", "Goodbye, take care."]);
      expect((await wordsOf(mac)).filter((line) => line.startsWith("We"))).toEqual([`We: ${FREE_TABLE}`, "We: That is five. Goodbye, take care."]);
    });
  }, 60_000);

  test('an answer that is ready while they still talk is not said over them, and one answer covers both (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    await withFakeMac(async (mac) => {
      mac.cloud.reply = (heard) => `You said: ${heard}`;
      const call = mac.startCall(person(true).ask, "--objective", "Book a table");
      await mac.greet();
      mac.set("talking", "yes");
      await theySay(mac, "We have a table at six", 1200);
      expect(spokenOn(mac)).toEqual([FREE_TABLE]);
      mac.set("caller-says", "or one at eight");
      mac.set("talking", undefined);
      await until(() => spokenOn(mac).length > 1, 8000);
      await pause(1500);
      expect(spokenOn(mac)).toEqual([FREE_TABLE, "You said: We have a table at six or one at eight"]);
      mac.hangUpFarSide();
      await call;
    });
  }, 60_000);
});

describe.skipIf(pythonWithNumpy === "")('the real sound bridge keeps the order (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', () => {
  test('a dropped sentence is never begun, one that has begun is finished, and an answer waits while the other side talks (spec/call/talk.md, "Story: Talk in a call like somebody who listens")', async () => {
    await withTmpDir(async (dir) => {
      const heard: { readonly type: string; readonly id?: string; readonly at: number }[] = [];
      const child = spawn(pythonWithNumpy, [path.join(REPO_ROOT, "packages/voice/native/bluebox_mac_duplex.py"), "duplex", "--bridge", "--input-device", "default", "--output-device", "Test Speakers"], {
        env: { ...process.env, BLUEBOX_DATA_DIR: dir, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: path.join(REPO_ROOT, "packages/voice/test/fake-sound-card") },
        stdio: ["pipe", "pipe", "inherit"],
      });
      const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      createInterface({ input: child.stdout }).on("line", (line) => heard.push({ ...(JSON.parse(line) as { type: string; id?: string }), at: performance.now() }));
      const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
      const sound = (id: string, letters: number) => send({ type: "sound", id, pcm: toneFor("x".repeat(letters)).toString("base64") });
      const of = (type: string) => heard.filter((event) => event.type === type).map(({ id }) => id);
      try {
        await vi.waitFor(() => expect(of("ready")).toHaveLength(1), { timeout: 20_000, interval: 5 });
        await pause(1000);
        send({ type: "speak", id: "1", text: "They talk now", rate: 24_000, waitForQuiet: true });
        sound("1", 10);
        send({ type: "said", id: "1" });
        send({ type: "speak", id: "2", text: "Too late", rate: 24_000 });
        send({ type: "speak", id: "3", text: "New", rate: 24_000 });
        send({ type: "drop", id: "2" });
        await vi.waitFor(() => expect(of("unsaid")).toEqual(["1", "2"]), { timeout: 5000 });
        expect(of("utterance")).toHaveLength(1);
        expect(heard.findIndex(({ type }) => type === "utterance")).toBeLessThan(heard.findIndex(({ type }) => type === "unsaid"));
        sound("3", 40);
        await vi.waitFor(() => expect(of("sounding")).toEqual(["3"]), { timeout: 5000 });
        send({ type: "drop", id: "3" });
        send({ type: "said", id: "3" });
        await vi.waitFor(() => expect(of("spoke")).toEqual(["3"]), { timeout: 10_000 });
        expect(of("unsaid")).toEqual(["1", "2"]);
      } finally {
        child.kill("SIGTERM");
        await gone;
      }
    });
  }, 60_000);
});
