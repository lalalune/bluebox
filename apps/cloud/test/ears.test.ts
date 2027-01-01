// spec/cloud/ears.md, "Story: Be heard right and at once / Whisper writes down the pieces, and makes up no words in silence"
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { Env } from "../src/env.vibe";
import { hearPiece } from "../src/speech/ears.ts";
import { standIn, type StandIn } from "./stand-in.ts";

type Way = "hears" | "fails" | "is empty" | "is slow" | "hears nobody";

const SOUND = { rate: 8_000, channels: 1, samples: new Uint8Array(16_000).fill(9) };
const NOVA = "@cf/deepgram/nova-3";
const WHISPER = "@cf/openai/whisper-large-v3-turbo";

let ears: StandIn;
let asked: string[] = [];
let nova: Way = "hears";
let whisper: Way = "hears";

const wait = (way: Way) => (way === "is slow" ? Effect.runPromise(Effect.sleep("1600 millis")) : Promise.resolve());

beforeAll(async () => {
  ears = await standIn(async ({ path, body, headers }) => {
    if (path.startsWith(`/${NOVA}`)) {
      asked.push(`${path.slice(NOVA.length + 1)} ${String(headers["content-type"])} ${body.subarray(0, 4).toString("latin1")}`);
      await wait(nova);
      if (nova === "fails") return { status: 500 };
      const transcript = nova === "hears nobody" ? "" : " Seven thirty. ";
      return { body: JSON.stringify(nova === "is empty" ? {} : { results: { channels: [{ alternatives: [{ transcript }] }] } }) };
    }
    const { audio, vad_filter: looksForVoices = false, language } = JSON.parse(body.toString("utf8")) as Readonly<Record<string, unknown>>;
    asked.push(`${path.slice(1) === WHISPER ? "whisper" : path} ${String(language)} ${String(looksForVoices)} ${String(audio).slice(0, 4)}`);
    await wait(whisper);
    if (whisper === "fails") return { status: 500 };
    const isNobody = whisper === "hears nobody" && looksForVoices === true;
    return { body: JSON.stringify(whisper === "is empty" && looksForVoices === true ? {} : { text: isNobody ? "" : whisper === "hears nobody" ? "Thank you." : " 7.30. " }) };
  });
});

afterAll(() => ears.close());

beforeEach(() => {
  asked = [];
  nova = "hears";
  whisper = "hears";
});

const FOR_TESTS = "cloudflare";

const hear = async (picked = FOR_TESTS, language = "en") =>
  hearPiece({ CLOUD_SPEECH_API: ears.url, CLOUD_EARS_KIND: picked } as unknown as Env, SOUND, language, AbortSignal.timeout(10_000));

describe("Hearing one piece", () => {
  test("asks only Whisper for customers, whatever the setting says, once as it is and once for voices", async () => {
    for (const picked of ["", "cartesia", "whisper", "Cloudflare", "another"]) {
      asked = [];
      expect(await hear(picked), picked).toBe("7.30.");
      expect(asked.sort(), picked).toEqual(["whisper en false UklG", "whisper en true UklG"]);
    }
    asked = [];
    whisper = "hears nobody";
    expect(await hear("")).toBe("");
    expect(asked).toHaveLength(2);
    whisper = "fails";
    await expect(hear("")).rejects.toThrow();
    expect(asked.join()).not.toContain("punctuate");
  });
});

describe("Hearing one piece with the setting for tests", () => {
  test("asks Nova alone while it answers, with the sound as a file and the language", async () => {
    expect(await hear()).toBe("Seven thirty.");
    expect(await hear(FOR_TESTS, "")).toBe("Seven thirty.");
    expect(asked).toEqual(["?punctuate=true&language=en audio/wav RIFF", "?punctuate=true&detect_language=true audio/wav RIFF"]);
  });

  test("takes silence as an answer and does not look for words in it", async () => {
    nova = "hears nobody";
    expect(await hear()).toBe("");
    expect(asked).toHaveLength(1);
  });

  test("asks Whisper when Nova fails or gives back nothing, once as it is and once for voices", async () => {
    for (const way of ["fails", "is empty"] as const) {
      asked = [];
      nova = way;
      expect(await hear(), way).toBe("7.30.");
      expect(asked.slice(1).sort(), way).toEqual(["whisper en false UklG", "whisper en true UklG"]);
    }
  });

  test("believes no words that Whisper makes up when there is no voice", async () => {
    nova = "fails";
    whisper = "hears nobody";
    expect(await hear()).toBe("");
    whisper = "is empty";
    expect(await hear()).toBe("7.30.");
  });

  test("does not wait for slow ears: after a second and a quarter the spare is asked, and the first answer counts", async () => {
    nova = "is slow";
    const began = Date.now();
    expect(await hear()).toBe("7.30.");
    expect(Date.now() - began).toBeGreaterThan(1_200);
    expect(Date.now() - began).toBeLessThan(1_590);
    whisper = "fails";
    expect(await hear()).toBe("Seven thirty.");
  });

  test("fails when both fail", async () => {
    nova = "fails";
    whisper = "fails";
    await expect(hear()).rejects.toThrow();
  });
});
