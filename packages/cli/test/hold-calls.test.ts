import { describe, expect, test } from "vitest";
import { BOX_IS_FULL_OUTCOME, HOLD_GOODBYE, LINE_DEAD_OUTCOME, MENU_ENDED_OUTCOME, MESSAGE_GOODBYE, MESSAGE_LEFT_OUTCOME, createHoldKeeper } from "../src/hold/keeper.ts";
import { HostedTrouble } from "../src/hosted.ts";
import {
  BUSY,
  GYM_ERRAND,
  GYM_MENU,
  IMPORTANT,
  SCRIPTED,
  badLine,
  breathesOnly,
  deadLine,
  doctor,
  gym,
  loopsForEver,
  measure,
  passedOn,
  playFor,
  pretendCall,
  record,
  sayGoodbye,
  singing,
  speakAsPerson,
  type Caller,
} from "./hold-calls.ts";
import { FIRST_WORDS, type CallReport, type OtherSide, type PretendCall } from "./hold-line.ts";
import { TALKERS, atLoudness, hasMacVoices, holdTune, join, lineTone, quiet, speech, sungTune } from "./hold-sounds.ts";

const STORY = 'spec/call/hold.md, "Story: Wait on hold and get through a menu"';
const LONG = 120_000;
const MADE: Caller = { macVoices: false };
const VOICES: readonly (readonly [string, Caller])[] = [["a voice made by code", MADE], ...(hasMacVoices ? ([["the voices of this Mac", { macVoices: true }]] as const) : [])];
const NOT_PEOPLE = ["music", "recording", "ringing", "tone"] as const;

function saidOver(report: CallReport): string[] {
  return report.uttered.filter(({ what, over }) => what !== "goodbye" && over.some((truth) => (NOT_PEOPLE as readonly string[]).includes(truth))).map(({ text }) => text);
}

function said(report: CallReport, what: string): string[] {
  return report.uttered.filter((each) => each.what === what).map(({ text }) => text);
}

const linesOf = (report: CallReport) => report.shown.map(({ line }) => line);

describe.each(VOICES.flatMap(([name, voices]) => [true, false].map((hearsLive) => [name, hearsLive ? "live ears" : "ears that get pieces", voices, hearsLive] as const)))("calls with %s and %s", (_name, _ears, voices, hearsLive) => {
  test.each(Object.entries(SCRIPTED))(
    `%s: nobody is missed, nothing is said over music, and the ears rest on hold (${STORY})`,
    async (name, make) => {
      const report = await pretendCall({ ...make(voices), hearsLive });
      const measured = measure(report);
      expect([name, measured.missed, measured.falseStarts, measured.cutIn]).toEqual([name, 0, 0, 0]);
      expect(saidOver(report)).toEqual([]);
      expect(report.troubles).toEqual([]);
      if (make !== loopsForEver) {
        expect(measured.answeredAfterMs).toBeLessThan(1500);
        expect(measured.noticedAfterMs).toBeLessThan(1500);
        expect(said(report, "greeting")).toEqual([FIRST_WORDS]);
        expect(report.uttered.findIndex(({ what }) => what === "greeting")).toBeLessThan(report.uttered.findIndex(({ what }) => what === "errand"));
      }
      if (measured.waitedSeconds > 100) expect(measured.heardSeconds).toBeLessThan(measured.waitedSeconds * 0.5);
    },
    LONG,
  );
});

describe("menus", () => {
  test(`presses the key that fits the errand, once, after the recording has finished (${STORY})`, async () => {
    const report = await pretendCall(gym(MADE));
    expect(report.keysHeard).toBe("2");
    expect(said(report, "keys")).toEqual(["2"]);
    expect(linesOf(report)).toContain("A menu: pressed 2");
    expect(linesOf(report).filter((line) => line.startsWith("On hold"))).toEqual(["On hold", "On hold for 1 minute", "On hold for 2 minutes", "On hold for 3 minutes"]);
    expect(linesOf(report).at(-1)).toBe("Somebody is there");
  }, LONG);

  const oneMenu = (words: string, menuAnswer: PretendCall["menuAnswer"] & object, wait = 12_000): PretendCall => ({
    errand: GYM_ERRAND,
    menuAnswer,
    longestMs: 40_000,
    otherSide: async (line) => {
      await line.wait(500);
      await record(line, words, TALKERS.menu, MADE);
      await line.wait(wait);
      line.hangUp();
    },
  });

  test(`does not press keys that stand next to words, and asks the brain once more (${STORY})`, async () => {
    let asked = 0;
    const report = await pretendCall(
      oneMenu(GYM_MENU, () => {
        asked += 1;
        return asked === 1 ? "Sure! [KEYS 1]" : "[KEYS 2]";
      }),
    );
    expect(report.keysHeard).toBe("2");
    expect(report.prompts[1]?.prompt).toContain("Your last answer was not used");
    expect(report.uttered.map(({ what }) => what)).toEqual(["keys"]);
  }, LONG);

  test(`never types a number that the person did not write, whatever the brain says (${STORY})`, async () => {
    const report = await pretendCall(oneMenu("Please enter your card number followed by the pound key.", () => "[KEYS 4111111111#]"));
    expect(report.keysHeard).toBe("");
    expect(report.uttered).toEqual([]);
    const spoken = await pretendCall(oneMenu("Please say your card number.", () => "four one one one, one one one one"));
    expect(spoken.uttered).toEqual([]);
  }, LONG);

  test(`types the number that stands in the errand, and shows only how long it was (${STORY})`, async () => {
    const report = await pretendCall(oneMenu("Please enter your member number followed by the pound key.", () => "[KEYS 44158892#]"));
    expect(report.keysHeard).toBe("44158892#");
    expect(linesOf(report)).toContain("A menu: typed a number with 9 keys");
    expect(linesOf(report).join(" ")).not.toContain("44158892");
  }, LONG);

  test(`answers a machine that wants words with a few words, without greeting it (${STORY})`, async () => {
    const report = await pretendCall(oneMenu("In a few words, tell me why you are calling.", () => "Cancel my membership"));
    expect(report.uttered.map(({ what, text }) => [what, text])).toEqual([["words", "Cancel my membership"]]);
    expect(linesOf(report)).toContain('A menu: said "Cancel my membership"');
  }, LONG);

  test(`stops asking about a menu that comes back again and again (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: () => "[KEYS 2]",
      longestMs: 200_000,
      otherSide: async (line) => {
        while (!line.isOver()) {
          await line.wait(800);
          await record(line, GYM_MENU, TALKERS.menu, MADE);
          await line.wait(6000);
        }
      },
    });
    expect(report.keysHeard.length).toBeGreaterThanOrEqual(2);
    expect(report.keysHeard.length).toBeLessThanOrEqual(6);
    expect(report.tally.asks).toBeLessThanOrEqual(6);
  }, LONG);

  test(`leaves a message only after the beep, and says first that it is an AI (${STORY})`, async () => {
    const report = await pretendCall({
      errand: "Ask Tom to call me back.",
      otherSide: async (line) => {
        await line.wait(500);
        await record(line, "Tom is not here. Please leave a message after the tone.", TALKERS.announcer, MADE);
        await line.wait(600);
        await line.play(lineTone([1000], 700, 20, 1), "tone");
        await line.wait(40_000);
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand", "goodbye"]);
    expect(report.uttered.at(-1)?.text).toBe(MESSAGE_GOODBYE);
    expect(saidOver(report)).toEqual([]);
    expect(linesOf(report)).toContain("A mailbox answers");
    expect(report.outcome).toBe(MESSAGE_LEFT_OUTCOME);
  }, LONG);
});

describe("people", () => {
  test(`tells everybody who is new that it is an AI, also after the call was passed on (${STORY})`, async () => {
    const report = await pretendCall(passedOn(MADE));
    expect(said(report, "greeting")).toEqual([FIRST_WORDS, FIRST_WORDS]);
    expect(saidOver(report)).toEqual([]);
    expect(linesOf(report)).toContain("It rings");
    const order = report.uttered.map(({ what }) => what);
    expect(order.lastIndexOf("errand")).toBe(order.lastIndexOf("greeting") + 1);
  }, LONG);

  test(`does not say it again to the same person in one talk (${STORY})`, async () => {
    const report = await pretendCall(doctor(MADE));
    expect(said(report, "greeting")).toHaveLength(1);
    expect(said(report, "answer")).toHaveLength(1);
    expect(linesOf(report)).toEqual([]);
  }, LONG);

  test(`stays quiet when a person puts the call on hold, and greets whoever comes back (${STORY})`, async () => {
    const back = "Hello, are you still there?";
    const report = await pretendCall({
      errand: GYM_ERRAND,
      otherSide: async (line) => {
        await line.wait(500);
        if (!(await speakAsPerson(line, "Good morning, front desk, this is Anna speaking.", TALKERS.desk, MADE))) return;
        await line.wait(6000);
        const words = "Can you hold for a moment please?";
        await line.play(speech(words, TALKERS.desk, false), "person", words);
        await line.wait(400);
        await playFor(line, sungTune(24, 2), 70_000);
        await line.wait(300);
        if (await speakAsPerson(line, back, TALKERS.desk, MADE)) await sayGoodbye(line);
      },
    });
    expect(said(report, "greeting")).toHaveLength(2);
    expect(saidOver(report)).toEqual([]);
    const person = report.voices.find(({ words }) => words === back);
    expect(report.uttered.find(({ what, atMs }) => what === "greeting" && atMs > (person?.toMs ?? 0))?.atMs).toBeLessThan((person?.toMs ?? 0) + 1500);
  }, LONG);

  test(`thanks a person who asks to wait only when no music starts (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      answersWith: (words) => (/moment/i.test(words) ? "Sure, take your time." : "I am calling to cancel."),
      otherSide: async (line) => {
        await line.wait(500);
        if (!(await speakAsPerson(line, "Front desk, how can I help?", TALKERS.desk, MADE))) return;
        await line.wait(800);
        const words = "One moment, let me check that.";
        await line.play(speech(words, TALKERS.desk, false), "person", words);
        await line.waitForWords(6000);
        await line.wait(10_000);
        const found = "Okay, I found it. What is your name?";
        await line.play(speech(found, TALKERS.desk, false), "person", found);
        await sayGoodbye(line);
      },
    });
    expect(said(report, "answer")).toEqual(["Sure, take your time.", "I am calling to cancel."]);
    expect(said(report, "greeting")).toHaveLength(1);
  }, LONG);

  test(`hears them at the better sound of a Mac line too, and behind noise and breath (${STORY})`, async () => {
    for (const make of [gym, breathesOnly, badLine]) {
      const report = await pretendCall({ ...make(MADE), isWide: true });
      expect(measure(report)).toMatchObject({ missed: 0, falseStarts: 0 });
      expect(measure(report).answeredAfterMs).toBeLessThan(1500);
    }
  }, LONG);
});

const say = (line: OtherSide, words: string, talker = TALKERS.desk, truth: "person" | "recording" = "person", loudness = -20) =>
  line.play(atLoudness(speech(words, talker, false), loudness), truth, words);

describe("people who are easily taken for machines, and machines that sound like people", () => {
  test(`goes on talking when a person says something that sounds like a menu, and presses nothing for them (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: () => "[KEYS 44158892]",
      answersWith: () => "I would like to cancel, please.",
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, "Front desk, how can I help?");
        await line.waitForWords(6000);
        for (const words of ["Sorry, could you please say that again?", "Okay. Can you say your member number for me?"]) {
          await line.wait(700);
          await say(line, words);
          await line.waitForWords(6000);
        }
        line.hangUp();
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand", "answer", "answer"]);
    expect(report.keysHeard).toBe("");
    expect(linesOf(report)).toEqual([]);
  }, LONG);

  test.each([
    ["Billing department.", "[KEYS 0]"],
    ["Billing department.", "Cancel my membership"],
    ["Thanks for waiting.", "[WAIT]"],
    ["Are you a robot?", "No, I am a customer"],
  ])(`greets a person who comes with "%s" after the music, whatever the brain thinks (%s) (${STORY})`, async (words, menuAnswer) => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: () => menuAnswer,
      otherSide: async (line) => {
        await playFor(line, holdTune(16), 15_000);
        await line.wait(300);
        await say(line, words);
        await sayGoodbye(line);
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand"]);
    expect(report.keysHeard).toBe("");
  }, LONG);

  test.each(["Thank you so much for waiting.", "Hi, this is Anna from Peak Fitness. We will be right with you.", "Thank you for calling. One moment please.", "One moment please while we connect you."])(
    `does not start to talk to a friendly recording between the music: "%s" (${STORY})`,
    async (words) => {
      const report = await pretendCall({
        errand: GYM_ERRAND,
        longestMs: 50_000,
        otherSide: async (line) => {
          await playFor(line, holdTune(16), 15_000);
          await line.wait(200);
          await say(line, words, TALKERS.announcer, "recording");
          await line.wait(1500);
          await playFor(line, holdTune(16), 25_000);
        },
      });
      expect(report.uttered).toEqual([]);
    },
    LONG,
  );

  test(`falls for a recording that asks something only until it has come three times, and still gives up after the waiting time (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      holdMinutes: 5,
      answersWith: () => "Yes, I am here.",
      otherSide: async (line) => {
        while (!line.isOver()) {
          await say(line, "Hello, are you still there? How can we help you today?", TALKERS.announcer, "recording");
          await line.wait(14_000);
        }
      },
    });
    expect(said(report, "greeting")).toHaveLength(1);
    expect(said(report, "answer").length).toBeLessThanOrEqual(4);
    expect(report.outcome).toBe("Waited 5 minutes, nobody came");
    expect(report.endedAtMs).toBeLessThan(370_000);
  }, LONG);

  test(`tells a machine that asks who is calling the same first words, and greets the person who comes after it (${STORY})`, async () => {
    const report = await pretendCall({
      errand: "Ask Tom whether the bike is still for sale.",
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, "Hi. If you record your name and reason for calling, I will see if this person is available.", TALKERS.menu, "recording");
        await line.waitForWords(6000);
        await line.wait(800);
        await say(line, "Thank you. Please stay on the line.", TALKERS.menu, "recording");
        await line.play(lineTone([440, 480], 2000, 4000, 2), "ringing");
        await say(line, "Hello?", TALKERS.announcer);
        await sayGoodbye(line);
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["introduction", "greeting", "errand"]);
    expect(linesOf(report)).toContain("A machine asks who is calling");
    expect(saidOver(report)).toEqual([]);
  }, LONG);

  test(`says nothing when the ears make up a "thank you" from the noise of a quiet hold (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      longestMs: 40_000,
      ears: (words) => (words.includes("important") ? words : "Thank you."),
      otherSide: async (line) => {
        await line.wait(400);
        await record(line, IMPORTANT, TALKERS.menu, MADE);
        await line.wait(6000);
        await say(line, "mm hm mm", TALKERS.quietOne, "recording");
        await line.wait(20_000);
      },
    });
    expect(report.uttered).toEqual([]);
  }, LONG);
});

describe("sound that is hard to hear", () => {
  test(`hears a person who is much softer than the announcement right before (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      otherSide: async (line) => {
        await playFor(line, holdTune(16), 15_000);
        await say(line, IMPORTANT, TALKERS.announcer, "recording", -14);
        await line.wait(500);
        await say(line, "Hello, this is Anna, how can I help?", TALKERS.desk, "person", -34);
        await sayGoodbye(line);
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand"]);
  }, LONG);

  test.each([14, 17])(`talks to somebody behind whom other people talk, %i decibels softer (${STORY})`, async (softer) => {
    const others = join(...["We talked about the party on Sunday and nobody told him about the cake at all", "Two coffees and a water for the table by the window please"].flatMap((words, at) => [speech(words, at === 0 ? TALKERS.menu : TALKERS.announcer, false), quiet(300)]));
    const report = await pretendCall({
      errand: "Book a table for four at seven.",
      longestMs: 60_000,
      otherSide: async (line) => {
        line.loop(atLoudness(others, -20 - softer), "person");
        await line.wait(500);
        if (await speakAsPerson(line, "Hello, Mario's, how can I help you?", TALKERS.desk, MADE)) await sayGoodbye(line);
      },
    });
    expect(report.uttered.slice(0, 2).map(({ what }) => what)).toEqual(["greeting", "errand"]);
  }, LONG);

  test.each([
    ["a song", 9, sungTune(24, 5)],
    ["a tune", 12, holdTune(16)],
  ] as const)(`talks to somebody who picks up where the radio plays %s, %i decibels softer than they talk (${STORY})`, async (_name, softer, music) => {
    const report = await pretendCall({
      errand: "Book a table for four at seven.",
      answersWith: () => "For Dave, please.",
      longestMs: 60_000,
      otherSide: async (line) => {
        line.loop(atLoudness(music, -20 - softer), "music");
        await line.wait(600);
        if (!(await speakAsPerson(line, "Hello, Mario's restaurant, how can I help you?", TALKERS.desk, MADE))) return;
        await line.wait(700);
        await say(line, "Sure, for what name should I book it?");
        await line.waitForWords(7000);
        line.hangUp();
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand", "answer"]);
    expect(report.tally.heardSeconds).toBeLessThan(15);
  }, LONG);
});

describe("menus that are hard to read", () => {
  const cancel = (words: string) => {
    const key = /cancel your membership[^.]*? press (\w+)/i.exec(words)?.[1];
    return key === undefined ? "[WAIT]" : `[KEYS ${{ two: "2", nine: "9" }[key] ?? "0"}]`;
  };

  test(`listens again to a new menu that begins like the old one, and presses the new key (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: cancel,
      longestMs: 60_000,
      otherSide: async (line) => {
        for (const words of ["To cancel your membership press two.", "To cancel your membership for good press nine."]) {
          await line.wait(600);
          await say(line, words, TALKERS.announcer, "recording");
          await line.waitForKeys(8000);
        }
        line.hangUp();
      },
    });
    expect(report.keysHeard).toBe("29");
    expect(report.prompts.map(({ said: words }) => words)).toEqual(["To cancel your membership press two.", "To cancel your membership for good press nine."]);
  }, LONG);

  const short = "To cancel your membership press two.";
  test.each([
    ["music goes on under it", 5000, -12],
    ["it begins again after 0.7 seconds", 700, undefined],
  ] as const)(`presses the key although %s (${STORY})`, async (_name, pause, music) => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: cancel,
      longestMs: 40_000,
      otherSide: async (line) => {
        if (music !== undefined) line.loop(atLoudness(holdTune(16), -20 + music), "music");
        await line.wait(500);
        while (!line.isOver()) {
          await say(line, short, TALKERS.menu, "recording");
          if ((await line.waitForKeys(pause)) !== undefined) line.hangUp();
        }
      },
    });
    expect(report.keysHeard).toBe("2");
    expect(report.voices.length).toBeLessThanOrEqual(5);
  }, LONG);

  test(`waits for a better choice before it presses 0, and says when the menu ended the call (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: (words) => (words.includes("two") ? cancel(words) : "[KEYS 0]"),
      longestMs: 60_000,
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, "For opening hours, press one.", TALKERS.menu, "recording");
        await line.wait(2000);
        await say(line, short, TALKERS.menu, "recording");
        await line.waitForKeys(8000);
        await line.wait(500);
        await line.play(lineTone(BUSY, 500, 500, 20), "tone");
      },
    });
    expect(report.keysHeard).toBe("2");
    expect(report.outcome).toBe(MENU_ENDED_OUTCOME);
    expect(linesOf(report)).not.toContain("It rings");
  }, LONG);

  test(`asks the brain only a few times about talk that is nobody's (${STORY})`, async () => {
    const topics = ["the weather in the mountains", "a new kind of bread", "the best way to clean a bike", "a museum by the river", "a garden on a roof", "the first train of the day", "a cook who paints", "what bees see at night"];
    let told = 0;
    const report = await pretendCall({
      errand: GYM_ERRAND,
      holdMinutes: 5,
      otherSide: async (line) => {
        while (!line.isOver()) {
          await say(line, `Today number ${String(told)} is a long story about ${topics[told % topics.length] ?? ""} and nothing else.`, told % 2 === 0 ? TALKERS.announcer : TALKERS.doctor, "recording");
          told += 1;
          await line.wait(1300);
        }
      },
    });
    expect(told).toBeGreaterThan(30);
    expect(report.outcome).toBe("Waited 5 minutes, nobody came");
    expect(report.tally.asks).toBeLessThanOrEqual(10);
    expect(report.uttered).toEqual([]);
  }, LONG);
});

describe("the end of the wait", () => {
  test(`does not hang up when the music has stopped just before the time is over (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      holdMinutes: 1,
      otherSide: async (line) => {
        await playFor(line, holdTune(16), 59_600);
        await line.wait(500);
        await say(line, "Front desk, this is Anna. How can I help?");
        await sayGoodbye(line);
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand"]);
  }, LONG);

  test.each([
    ["The mailbox is full and cannot accept any messages at this time.", 0, BOX_IS_FULL_OUTCOME, []],
    ["Please leave your message after the tone.", 1000, MESSAGE_LEFT_OUTCOME, ["greeting", "errand", "goodbye"]],
    ["Please leave your message after the tone.", 3500, MESSAGE_LEFT_OUTCOME, ["greeting", "errand", "goodbye"]],
  ] as const)(`tells the truth about a mailbox: "%s", beep after %i ms (${STORY})`, async (words, beepAfterMs, outcome, spoken) => {
    const report = await pretendCall({
      errand: "Ask Tom to call me back.",
      longestMs: 60_000,
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, words, TALKERS.announcer, "recording");
        await line.wait(beepAfterMs);
        if (beepAfterMs > 0) await line.play(lineTone([1000], 1000, 20, 1), "tone");
        await line.wait(40_000);
      },
    });
    expect(report.outcome).toBe(outcome);
    expect(report.uttered.map(({ what }) => what)).toEqual(spoken);
    expect(saidOver(report)).toEqual([]);
    expect(report.recorded).toEqual(outcome === BOX_IS_FULL_OUTCOME ? [words] : []);
  }, LONG);

  test(`waiting costs nothing for voice and thinking, and the ears are open for less than half of the time (${STORY})`, async () => {
    for (const make of [loopsForEver, singing]) {
      const report = await pretendCall(make(MADE));
      const untilSomebody = report.voices.find(({ truth }) => truth === "person")?.fromMs ?? report.endedAtMs;
      expect(report.prompts).toEqual([]);
      expect(report.uttered.filter(({ atMs, what }) => atMs < untilSomebody && what !== "goodbye")).toEqual([]);
      expect(report.tally.heardSeconds).toBeLessThan((report.endedAtMs / 1000) * 0.45);
    }
  }, LONG);

  test(`gives up after 20 minutes with a clear result, and without a word when nobody was ever there (${STORY})`, async () => {
    const report = await pretendCall(loopsForEver(MADE));
    expect(report.outcome).toBe("Waited 20 minutes, nobody came");
    expect(linesOf(report).at(-1)).toBe("Waited 20 minutes, nobody came");
    expect(report.uttered).toEqual([]);
    expect(report.endedAtMs).toBeGreaterThanOrEqual(1_200_000);
    expect(report.endedAtMs).toBeLessThan(1_216_000);
  }, LONG);

  test(`says one goodbye when somebody was there before and never came back (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      holdMinutes: 2,
      otherSide: async (line) => {
        await line.wait(500);
        if (!(await speakAsPerson(line, "Front desk, how can I help?", TALKERS.desk, MADE))) return;
        await line.wait(800);
        await say(line, "I will put you through to billing.");
        await playFor(line, holdTune(16), 200_000);
      },
    });
    expect(report.uttered.map(({ what, text }) => [what, text]).at(-1)).toEqual(["goodbye", HOLD_GOODBYE]);
    expect(said(report, "goodbye")).toHaveLength(1);
    expect(report.outcome).toBe("Waited 2 minutes, nobody came");
  }, LONG);

  test(`waits as long as the person chose (${STORY})`, async () => {
    const report = await pretendCall({ ...loopsForEver(MADE), holdMinutes: 3 });
    expect(report.outcome).toBe("Waited 3 minutes, nobody came");
    expect(report.endedAtMs).toBeLessThan(205_000);
  }, LONG);

  test(`does not hang up on somebody who comes in the last second (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      holdMinutes: 1,
      otherSide: async (line) => {
        await playFor(line, holdTune(16), 58_800);
        await line.wait(200);
        if (await speakAsPerson(line, "Front desk, this is Anna. How can I help?", TALKERS.desk, MADE)) await sayGoodbye(line);
      },
    });
    expect(report.outcome).toBe("");
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand"]);
  }, LONG);

  test(`ends the call when the line is dead, without a word (${STORY})`, async () => {
    const report = await pretendCall(deadLine(MADE));
    expect(report.outcome).toBe(LINE_DEAD_OUTCOME);
    expect(report.uttered).toEqual([]);
    expect(report.endedAtMs).toBeLessThan(45_000);
  }, LONG);
});

describe("trouble", () => {
  const afterOneRecording = (ears: (words: string) => string): PretendCall => ({
    errand: GYM_ERRAND,
    ears,
    otherSide: async (line) => {
      await line.wait(500);
      await record(line, IMPORTANT, TALKERS.menu, MADE);
      await playFor(line, holdTune(16), 20_000);
      await line.wait(300);
      if (await speakAsPerson(line, "Front desk, this is Anna. How can I help?", TALKERS.desk, MADE)) await sayGoodbye(line);
    },
  });

  test(`says nothing on hold when the ears fail once, and still hears the person (${STORY})`, async () => {
    let asked = 0;
    const report = await pretendCall(
      afterOneRecording((words) => {
        asked += 1;
        if (asked === 1) throw new HostedTrouble("NO_ANSWER", "no answer");
        return words;
      }),
    );
    expect(report.troubles).toEqual([]);
    expect(saidOver(report)).toEqual([]);
    expect(said(report, "greeting")).toHaveLength(1);
  }, LONG);

  test(`passes on at once that the money has run out (${STORY})`, async () => {
    const report = await pretendCall(
      afterOneRecording(() => {
        throw new HostedTrouble("NO_MONEY", "no money left");
      }),
    );
    expect(report.troubles[0]).toBeInstanceOf(HostedTrouble);
  }, LONG);

  test(`opens a line that sends no sound at all while it is quiet (${STORY})`, () => {
    let now = 0;
    const did: string[] = [];
    const keeper = createHoldKeeper({
      now: () => now,
      errand: GYM_ERRAND,
      holdMinutes: 0,
      openAfterMs: 2000,
      rate: 8000,
      isTrue: () => true,
      introduce: () => did.push("introduce"),
      hear: () => Promise.resolve(""),
      think: () => Promise.resolve("[WAIT]"),
      greet: (heard) => did.push(`greet${heard} ${String(now)}`),
      answer: () => did.push("answer"),
      say: () => did.push("say"),
      sayGoodbye: () => did.push("sayGoodbye"),
      press: () => did.push("press"),
      show: () => did.push("show"),
      recorded: () => did.push("recorded"),
      theyStopped: () => did.push("theyStopped"),
      heardNothing: () => did.push("heardNothing"),
      finish: () => did.push("finish"),
      trouble: () => did.push("trouble"),
    });
    keeper.tick();
    keeper.pickedUp();
    for (; now < 5000; now += 100) keeper.tick();
    expect(did).toHaveLength(1);
    expect(Number(did[0]?.split(" ")[1])).toBeLessThan(2700);
  });
});

describe("a menu is heard to its end", () => {
  const CHOICES = ["For new trips, press one.", "For flight times, press two.", "To change a trip, press three.", "For lost bags, press four."];
  const bags = (words: string) => (/lost bags, press four/i.test(words) ? "[KEYS 4]" : "[KEYS 3]");

  test.each([500, 1500, 2200])(`waits for every choice although the menu pauses for %i ms between them, and then presses once (${STORY})`, async (pauseMs) => {
    const report = await pretendCall({
      errand: "Ask where my suitcase is.",
      menuAnswer: bags,
      longestMs: 60_000,
      otherSide: async (line) => {
        await line.wait(500);
        for (const words of CHOICES) {
          await say(line, words, TALKERS.menu, "recording");
          await line.wait(words === CHOICES.at(-1) ? 8000 : pauseMs);
        }
        line.hangUp();
      },
    });
    expect(report.keysHeard).toBe("4");
    expect(report.prompts.at(-1)?.said).toBe(CHOICES.join(" "));
    expect(saidOver(report)).toEqual([]);
  }, LONG);

  test(`presses when the menu begins again, although there is hardly a gap (${STORY})`, async () => {
    const report = await pretendCall({
      errand: "Ask where my suitcase is.",
      menuAnswer: bags,
      longestMs: 60_000,
      otherSide: async (line) => {
        await line.wait(500);
        for (let round = 0; round < 3 && !line.isOver(); round += 1) {
          for (const words of CHOICES) {
            await say(line, words, TALKERS.menu, "recording");
            if ((await line.waitForKeys(400)) !== undefined) line.hangUp();
          }
        }
        line.hangUp();
      },
    });
    expect(report.keysHeard).toBe("4");
    expect(report.voices.length).toBeLessThanOrEqual(CHOICES.length + 3);
    expect(report.prompts.at(-1)?.said).toBe(CHOICES.join(" "));
  }, LONG);

  test(`is not misled by a line that begins like the one before (${STORY})`, async () => {
    const report = await pretendCall({
      errand: "Cancel my appointment.",
      menuAnswer: (words) => (words.includes("cancel this appointment") ? "[KEYS 2]" : "[KEYS 1]"),
      longestMs: 40_000,
      otherSide: async (line) => {
        await line.wait(500);
        for (const words of ["Press one to keep this appointment.", "Press two to cancel this appointment.", "Press three to move this appointment."]) {
          await say(line, words, TALKERS.announcer, "recording");
          await line.wait(1500);
        }
        await line.waitForKeys(6000);
        line.hangUp();
      },
    });
    expect(report.keysHeard).toBe("2");
  }, LONG);

  test.each([
    ["a tune", 8, holdTune(16)],
    ["a song", 8, sungTune(24, 5)],
  ] as const)(`gets its key also while %s goes on, %i decibels softer than the menu (${STORY})`, async (_name, softer, music) => {
    const report = await pretendCall({
      errand: "Ask where my suitcase is.",
      menuAnswer: bags,
      longestMs: 40_000,
      otherSide: async (line) => {
        line.loop(atLoudness(music, -20 - softer), "music");
        await line.wait(500);
        for (const words of CHOICES) {
          await say(line, words, TALKERS.menu, "recording");
          await line.wait(400);
        }
        await line.waitForKeys(8000);
        line.hangUp();
      },
    });
    expect(report.keysHeard).toBe("4");
    expect(report.uttered.map(({ what }) => what)).toEqual(["keys"]);
  }, LONG);

  test(`presses no 0 that nobody offered, and says what is wanted when the menu has nothing for it (${STORY})`, async () => {
    const report = await pretendCall({
      errand: "Ask whether they repair phones.",
      menuAnswer: (_, prompt) => (prompt.includes("The recording has said everything now.") && prompt.includes("was not used") ? "Phone repair" : "[KEYS 0]"),
      longestMs: 40_000,
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, "For opening hours, press one. For the way to our shop, press two.", TALKERS.menu, "recording");
        await line.wait(15_000);
        line.hangUp();
      },
    });
    expect(report.keysHeard).toBe("");
    expect(report.uttered.map(({ what, text }) => [what, text])).toEqual([["words", "Phone repair"]]);
    expect(report.uttered[0]?.atMs).toBeGreaterThan((report.voices[0]?.toMs ?? 0) + 4500);
  }, LONG);
});

describe("somebody in a loud place", () => {
  const ROOM = [
    ["We talked about the party on Sunday and nobody told him about the cake at all.", TALKERS.menu],
    ["Two coffees and a water for the table by the window please.", TALKERS.announcer],
    ["I think the train was late again so we took the car.", TALKERS.doctor],
    ["No, that was last year when they painted the whole kitchen green.", TALKERS.quietOne],
  ] as const;
  const talkBehind = (line: OtherSide, people: number, softer: number) => {
    for (const [words, talker] of ROOM.slice(0, people)) {
      void (async () => {
        while (!line.isOver()) {
          await say(line, words, talker, "person", -20 - softer);
          await line.wait(250);
        }
      })();
    }
  };

  test.each([
    [1, 12],
    [2, 14],
    [4, 14],
  ])(`answers the person in front, and nobody of the %i others who talk %i decibels softer (${STORY})`, async (people, softer) => {
    const answered: string[] = [];
    const report = await pretendCall({
      errand: "Book a table for four at seven.",
      answersWith: (words) => {
        answered.push(words);
        return "For Dave, please.";
      },
      longestMs: 60_000,
      otherSide: async (line) => {
        talkBehind(line, people, softer);
        await line.wait(500);
        await say(line, "Good evening, Mario's, how can I help you?");
        if ((await line.waitForWords(5000)) === undefined) line.hangUp();
        await line.wait(500);
        await say(line, "Sure, what name is it for?");
        if ((await line.waitForWords(5000)) === undefined) line.hangUp();
        await line.wait(7000);
        line.hangUp();
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand", "answer"]);
    expect(answered).toHaveLength(1);
    expect(answered[0]).toContain("what name is it for?");
  }, LONG);

  test.each([700, 900, 1100])(`does not talk into a recorded hello that goes on after %i ms (${STORY})`, async (pauseMs) => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      menuAnswer: () => "[KEYS 2]",
      longestMs: 40_000,
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, "Hello!", TALKERS.menu, "recording");
        await line.wait(pauseMs);
        await say(line, GYM_MENU, TALKERS.menu, "recording");
        await line.waitForKeys(8000);
        line.hangUp();
      },
    });
    expect(report.uttered.map(({ what, text }) => [what, text])).toEqual([["keys", "2"]]);
  }, LONG);
});

describe("ears that rest and come back", () => {
  test(`hears an announcement and a person from the first word on after a minute of rest (${STORY})`, async () => {
    const hello = "Thanks for holding, this is Denise, what can I do for you?";
    const report = await pretendCall({
      errand: GYM_ERRAND,
      otherSide: async (line) => {
        await line.wait(400);
        await record(line, IMPORTANT, TALKERS.announcer, MADE);
        await playFor(line, holdTune(16), 60_000);
        await record(line, IMPORTANT, TALKERS.announcer, MADE);
        await playFor(line, holdTune(16), 60_000);
        await say(line, hello);
        await sayGoodbye(line);
      },
    });
    expect(report.earsSent.join(" ")).toBe([IMPORTANT, IMPORTANT, hello].join(" "));
    expect(report.tally.heardSeconds).toBeLessThan(65);
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand"]);
  }, LONG);

  test(`goes on with pieces when the live ears break off in the middle of a sentence, and loses no person (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      liveEarsBreakAtMs: 1600,
      otherSide: async (line) => {
        await line.wait(500);
        await say(line, "Front desk, this is Anna, how can I help you today?");
        await line.waitForWords(5000);
        await line.wait(700);
        await say(line, "Sure, what is your name?");
        await sayGoodbye(line);
      },
    });
    expect(report.uttered.map(({ what }) => what)).toEqual(["greeting", "errand", "answer"]);
    expect(report.troubles).toEqual([]);
  }, LONG);

  test(`takes pieces without a word when live ears are not open at all (${STORY})`, async () => {
    let isFirst = true;
    const report = await pretendCall({
      ...doctor(MADE),
      ears: (words) => {
        if (!isFirst) return words;
        isFirst = false;
        throw new HostedTrouble("NOT_OPEN", "Live listening is not open.");
      },
    });
    expect(report.troubles).toEqual([]);
    expect(measure(report).missed).toBe(0);
  }, LONG);

  test(`answers one word after the ringing sooner than one that comes out of nowhere (${STORY})`, async () => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      otherSide: async (line) => {
        await line.wait(400);
        await record(line, IMPORTANT, TALKERS.announcer, MADE);
        await line.play(lineTone([440, 480], 2000, 4000, 2), "ringing");
        await say(line, "Billing.");
        await sayGoodbye(line);
      },
    });
    const person = report.voices.find(({ truth }) => truth === "person");
    expect(said(report, "greeting")).toHaveLength(1);
    expect((report.uttered[0]?.atMs ?? 0) - (person?.toMs ?? 0)).toBeLessThan(2000);
  }, LONG);
});

describe("somebody who comes when the time is over", () => {
  test.each([300, 3000])(`stays and greets them when they begin %i ms after the goodbye began (${STORY})`, async (afterMs) => {
    const report = await pretendCall({
      errand: GYM_ERRAND,
      holdMinutes: 1,
      otherSide: async (line) => {
        await line.wait(500);
        if (!(await speakAsPerson(line, "Front desk, how can I help?", TALKERS.desk, MADE))) return;
        await line.wait(800);
        await say(line, "I will put you through to billing.");
        const stop = line.loop(holdTune(16), "music");
        while (!line.isOver() && !line.hasSaid("goodbye")) await line.wait(20);
        stop();
        await line.wait(afterMs);
        await say(line, "Billing, this is Moira, how can I help you?", TALKERS.doctor);
        await line.wait(12_000);
        line.hangUp();
      },
    });
    const order = report.uttered.map(({ what }) => what);
    expect(order.slice(order.indexOf("goodbye"))).toEqual(["goodbye", "greeting", "errand"]);
    expect(report.outcome).toBe("");
  }, LONG);
});
