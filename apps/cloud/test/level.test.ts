// spec/cloud/voices.md, "Story: Speak with my own copied voice / The ready voices are equally loud"
import { describe, expect, test } from "vitest";
import { levelOfReadyVoices } from "../gen/cloud__voices.ts";
import { madeLouderBy } from "../src/speech/level.ts";
import { READY_VOICES, readyVoices } from "../src/voices/ready.ts";

const HALF_A_TENTH = 0.05;

const tone = (tenths: number, count = 4_800) => new Uint8Array(Int16Array.from({ length: count }, (_, at) => 32_768 * 10 ** (tenths / 200) * Math.SQRT2 * Math.sin(at / 9)).buffer);
const samplesOf = (sound: Uint8Array) => new Int16Array(new Uint8Array(sound).buffer);

function tenthsOf(sound: Uint8Array): number {
  const samples = samplesOf(sound);
  return 200 * Math.log10(Math.sqrt(samples.reduce((sum, each) => sum + each ** 2, 0) / samples.length) / 32_768);
}

function inParts(sound: Uint8Array, sizes: readonly number[], change: (part: Uint8Array) => Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let at = 0, turn = 0; at < sound.byteLength; turn += 1) {
    const size = sizes[turn % sizes.length] ?? 1;
    parts.push(change(sound.subarray(at, at + size)));
    at += size;
  }
  return new Uint8Array(Buffer.concat(parts));
}

describe("The loudness of the ready voices", () => {
  test("comes out at one level, however loud the voice service made each of them", () => {
    const voices = readyVoices({ CLOUD_VOICE_KIND: "cartesia" });
    expect(voices).toHaveLength(READY_VOICES.length);
    const before = READY_VOICES.map(({ loudness }) => loudness);
    expect(Math.max(...before) - Math.min(...before)).toBeGreaterThan(70);
    for (const [at, { name, louderBy }] of voices.entries()) {
      expect(Math.abs(tenthsOf(madeLouderBy(louderBy ?? 0)(tone(before[at] ?? 0))) - levelOfReadyVoices), name).toBeLessThan(HALF_A_TENTH * 10);
    }
  });

  test("is the same when the sound comes in odd pieces, and nothing gets lost", () => {
    const sound = tone(-221);
    const whole = madeLouderBy(31)(sound);
    expect(whole.byteLength).toBe(sound.byteLength);
    for (const sizes of [[1], [3, 1, 2], [997], [sound.byteLength]]) expect(Buffer.from(inParts(sound, sizes, madeLouderBy(31))).equals(Buffer.from(whole)), sizes.join()).toBe(true);
  });

  test("never turns over at the edge, and an own voice is not touched", () => {
    const edge = new Uint8Array(Int16Array.from([32_767, -32_768, 30_000, -30_000, 0]).buffer);
    expect([...samplesOf(madeLouderBy(60)(edge))]).toEqual([32_767, -32_768, 32_767, -32_768, 0]);
    expect(madeLouderBy(0)(edge)).toBe(edge);
  });
});
