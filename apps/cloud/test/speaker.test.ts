// spec/cloud/voices.md, "Story: Speak with my own copied voice / The whole part has to sound like the person who says the fresh words"
import { describe, expect, test } from "vitest";
import { partOfOneSpeaker } from "../src/voices/speaker.ts";
import type { Span } from "../src/voices/reading.ts";
import { ANN, SPEAKS_RATE, speaks, type Speaker } from "./speaks.ts";

const WORD_SECONDS = 0.6;
const TEXT_SECONDS = 4;

const BEN: Speaker = { hz: 110, rooms: [450, 1_100, 2_300] };
const ANN_IN_A_GOOD_MOOD: Speaker = { hz: 235, rooms: [680, 1_760, 2_760] };

function recorded(text: readonly Speaker[], words: Speaker) {
  const pieces = text.flatMap((voice) => [speaks(voice, TEXT_SECONDS), speaks(words, WORD_SECONDS)]);
  const fresh: Span[] = text.map((_, at) => {
    const from = (at + 1) * TEXT_SECONDS * 1_000 + at * WORD_SECONDS * 1_000;
    return { from, to: from + WORD_SECONDS * 1_000 };
  });
  const samples = new Int16Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    samples.set(piece, at);
    at += piece.length;
  }
  const whole = { from: 0, to: (samples.length * 1_000) / SPEAKS_RATE };
  return { sound: { rate: SPEAKS_RATE, channels: 1, samples: new Uint8Array(samples.buffer) }, fresh, whole };
}

const partOf = (text: readonly Speaker[], words: Speaker) => {
  const { sound, fresh, whole } = recorded(text, words);
  return { part: partOfOneSpeaker(sound, fresh, whole), whole };
};

describe("Who says the fresh words", () => {
  test("may copy all of the part that sounds like them, also in another mood", () => {
    for (const text of [[ANN, ANN, ANN, ANN], [ANN, ANN_IN_A_GOOD_MOOD, ANN, ANN]]) {
      const { part, whole } = partOf(text, ANN);
      expect(part).toEqual(whole);
    }
  });

  test("copies nothing of an old recording of somebody else, whatever else is right", () => {
    expect(partOf([ANN, ANN, ANN, ANN], BEN).part).toBeUndefined();
    expect(partOf([BEN, BEN, BEN, BEN], ANN).part).toBeUndefined();
  });

  test("gets only the longest piece in which nobody else speaks", () => {
    const { part } = partOf([BEN, ANN, ANN, ANN], ANN);
    expect(part).toEqual({ from: TEXT_SECONDS * 1_000, to: 4 * (TEXT_SECONDS + WORD_SECONDS) * 1_000 });
    const { part: early } = partOf([ANN, ANN, ANN, BEN], ANN);
    expect(early?.to).toBeLessThanOrEqual(Math.round(3 * (TEXT_SECONDS + WORD_SECONDS) * 1_000));
  });

  test("copies nothing when the fresh words cannot be heard", () => {
    const { sound, whole } = recorded([ANN, ANN], ANN);
    expect(partOfOneSpeaker(sound, [], whole)).toBeUndefined();
    expect(partOfOneSpeaker(sound, [{ from: 0, to: 20 }], whole)).toBeUndefined();
  });
});
