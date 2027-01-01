import { pretendCall, type CallReport, type OtherSide, type PretendCall } from "./hold-line.ts";
import { TALKERS, breathing, hasMacVoices, hiss, holdTune, join, lineTone, quiet, speech, sungTune, type Talker } from "./hold-sounds.ts";

export const GYM_ERRAND = "Cancel my gym membership. My member number is 4415 8892.";
export const GYM_MENU = "For opening hours, press one. To cancel or freeze your membership, press two. For everything else, please stay on the line.";
export const IMPORTANT = "Thank you for holding. Your call is important to us. The next available agent will be with you shortly.";
export const RINGING = [440, 480] as const;
export const BUSY = [480, 620] as const;

const ANSWERED_MS = 8000;

export interface Caller {
  readonly macVoices: boolean;
}

export const useVoices: Caller = { macVoices: hasMacVoices };

export async function record(line: OtherSide, words: string, talker: Talker, voices = useVoices): Promise<void> {
  await line.play(speech(words, talker, voices.macVoices), "recording", words);
}

export async function speakAsPerson(line: OtherSide, words: string, talker: Talker, voices = useVoices): Promise<boolean> {
  for (const said of [words, "Hello? Is anybody there?"]) {
    await line.play(speech(said, talker, voices.macVoices), "person", said);
    if ((await line.waitForWords(ANSWERED_MS)) !== undefined) return true;
  }
  line.hangUp();
  return false;
}

export async function playFor(line: OtherSide, sound: Int16Array, ms: number): Promise<void> {
  const stop = line.loop(sound, "music");
  await line.wait(ms);
  stop();
}

export async function sayGoodbye(line: OtherSide): Promise<void> {
  await line.waitForWords(12_000);
  await line.wait(500);
  line.hangUp();
}

export function gym(voices = useVoices): PretendCall {
  return {
    errand: GYM_ERRAND,
    menuAnswer: (said) => (/membership, press two/i.test(said) ? "[KEYS 2]" : "[WAIT]"),
    otherSide: async (line) => {
      await line.wait(700);
      await record(line, "Welcome to Peak Fitness. This call may be recorded.", TALKERS.menu, voices);
      await line.wait(500);
      await record(line, GYM_MENU, TALKERS.menu, voices);
      if ((await line.waitForKeys(8000)) !== "2") {
        line.hangUp();
        return;
      }
      const tune = holdTune(16);
      for (let round = 0; round < 4; round += 1) {
        await playFor(line, tune, 43_000);
        await record(line, IMPORTANT, TALKERS.announcer, voices);
      }
      await playFor(line, tune, 12_000);
      await line.wait(300);
      if (await speakAsPerson(line, "Hello, front desk, this is Anna. How can I help you today?", TALKERS.desk, voices)) await sayGoodbye(line);
    },
  };
}

export function doctor(voices = useVoices): PretendCall {
  return {
    errand: "Move my appointment on Friday to next week.",
    otherSide: async (line) => {
      await line.wait(500);
      if (!(await speakAsPerson(line, "Good morning, Doctor Brown's office. How can I help you?", TALKERS.doctor, voices))) return;
      await line.wait(900);
      await line.play(speech("Sure. What is your name?", TALKERS.doctor, voices.macVoices), "person", "Sure. What is your name?");
      await sayGoodbye(line);
    },
  };
}

export function loopsForEver(voices = useVoices): PretendCall {
  return {
    errand: "Ask where my parcel is.",
    otherSide: async (line) => {
      await line.wait(700);
      const tune = holdTune(16);
      while (!line.isOver()) {
        await record(line, "All of our agents are busy at the moment. Please stay on the line.", TALKERS.menu, voices);
        await playFor(line, tune, 25_000);
        await record(line, IMPORTANT, TALKERS.announcer, voices);
        await playFor(line, tune, 38_000);
      }
    },
  };
}

export function singing(voices = useVoices): PretendCall {
  return {
    errand: "Ask for a quote for a new windscreen.",
    otherSide: async (line) => {
      await line.wait(400);
      await record(line, "All of our agents are busy at the moment. Please stay on the line.", TALKERS.announcer, voices);
      await playFor(line, sungTune(64, 5), 200_000);
      await line.wait(200);
      if (await speakAsPerson(line, "Thanks for waiting, this is Moira speaking. What can I do for you?", TALKERS.doctor, voices)) await sayGoodbye(line);
    },
  };
}

export function breathesOnly(voices = useVoices): PretendCall {
  return {
    errand: "Ask whether the blue bike is still for sale.",
    otherSide: async (line) => {
      const breath = line.loop(breathing(16, 3), "person");
      await line.wait(1000);
      if (await speakAsPerson(line, "Hello?", TALKERS.quietOne, voices)) await sayGoodbye(line);
      breath();
    },
  };
}

export function badLine(voices = useVoices): PretendCall {
  return { ...gym(voices), noise: hiss(20, 9, -42) };
}

export function passedOn(voices = useVoices): PretendCall {
  return {
    errand: "Get my refund for order 77.",
    otherSide: async (line) => {
      await line.wait(500);
      if (!(await speakAsPerson(line, "Good afternoon, this is Dave speaking.", TALKERS.announcer, voices))) return;
      await line.wait(800);
      const words = "One moment please, I will put you through to billing.";
      await line.play(speech(words, TALKERS.announcer, voices.macVoices), "person", words);
      await line.waitForWords(5000);
      await line.wait(1500);
      await line.play(lineTone(RINGING, 2000, 4000, 3), "ringing");
      if (await speakAsPerson(line, "Billing, this is Moira. How can I help?", TALKERS.doctor, voices)) await sayGoodbye(line);
    },
  };
}

export function deadLine(voices = useVoices): PretendCall {
  return {
    errand: "Ask where my parcel is.",
    otherSide: async (line) => {
      await line.wait(400);
      await record(line, "Please stay on the line. An agent will be with you shortly.", TALKERS.menu, voices);
      await playFor(line, holdTune(16), 20_000);
      await line.play(lineTone(BUSY, 500, 500, 30), "tone");
    },
  };
}

export const SCRIPTED = {
  "gym with menu and hold": gym,
  "doctor, a person at once": doctor,
  "a line that loops for ever": loopsForEver,
  "music with singing": singing,
  "breathes and says hello": breathesOnly,
  "a bad line with noise": badLine,
} as const;

const PEOPLE_ONLY = new Set(["person"]);

export interface Measured {
  readonly missed: number;
  readonly falseStarts: number;
  readonly cutIn: number;
  readonly answeredAfterMs: number | undefined;
  readonly noticedAfterMs: number | undefined;
  readonly heardSeconds: number;
  readonly waitedSeconds: number;
}

export function measure(report: CallReport): Measured {
  const [first] = report.voices.filter(({ truth }) => PEOPLE_ONLY.has(truth));
  const words = report.uttered.filter(({ what }) => what === "greeting" || what === "answer" || what === "opening");
  const reply = first === undefined ? undefined : words.find(({ atMs }) => atMs >= first.fromMs);
  const heldTruths = new Set(["music", "recording", "ringing", "tone"]);
  return {
    missed: first !== undefined && reply === undefined ? 1 : 0,
    falseStarts: report.uttered.filter(({ what, over, atMs }) => what !== "goodbye" && (over.some((truth) => heldTruths.has(truth)) || (what !== "keys" && what !== "words" && what !== "opening" && first !== undefined && atMs < first.fromMs))).length,
    answeredAfterMs: reply === undefined || first === undefined ? undefined : reply.atMs - first.toMs,
    cutIn: reply !== undefined && first !== undefined && reply.atMs < first.toMs ? 1 : 0,
    noticedAfterMs: report.noticedMs[0],
    heardSeconds: report.tally.heardSeconds,
    waitedSeconds: report.tally.waitedSeconds,
  };
}

export { join, pretendCall, quiet };
