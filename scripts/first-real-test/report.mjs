import { inPlainWords } from "./providers.mjs";
import { quietBefore } from "./sound.mjs";
import { Problem } from "./terminal.mjs";

export const TRIES = 20;
export const LIMITS = {
  voice: { middle: 300, late: 800 },
  brain: { middle: 600, late: 1_500 },
  ears: { middle: 900, late: 2_000 },
  gap: { middle: 1_500, late: 3_000 },
  rightWords: 90,
  priceOverCost: 1.32,
};
export const READY_VOICES = [
  { id: "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4", name: "Skylar", about: "woman, American" },
  { id: "47c38ca4-5f35-497b-b1a3-415245fb35e1", name: "Daniel", about: "man, American" },
  { id: "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc", name: "Jacqueline", about: "woman, American" },
];
export const CALLER = "Sam";
export const TASK = "Get a cleaning at the dentist next week. Not on Monday. Any time of day is fine.";
const LEAST_BYTES_A_LETTER = 960;

export const inMs = (ms) => (Number.isFinite(ms) ? `${Math.round(ms).toLocaleString("en")} ms` : "never");
export const inCents = (micros) => `${(micros / 10_000).toFixed(2)} cents`;

export function middleOf(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return { middle: sorted[Math.floor((sorted.length - 1) / 2)], late: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)], most: sorted.at(-1) };
}

export function createReport({ terminal, program, room, result }) {
  const { say, write } = terminal;
  const note = (text) => {
    result.notes.push(text);
    say(`  -    ${text}`);
  };
  const check = (step, what, value, wanted, isRight) => {
    result.checks.push({ step, what, value, wanted, isRight, counts: true });
    say(`  ${isRight ? "ok  " : "NO  "} ${what}: ${value}${isRight ? "" : `. It should be: ${wanted}`}`);
  };
  const leaveOut = (name) => {
    result.checks = result.checks.map((one) => (one.step === name ? { ...one, counts: false } : one));
  };
  const guarded = async (who, what, run) => {
    try {
      return await run();
    } catch (cause) {
      throw cause instanceof Problem ? cause : new Problem(`${what}: ${inPlainWords(who, cause)}`);
    }
  };
  const many = async (who, what, run) => {
    const answers = [];
    write(`  ${what}, ${String(TRIES)} times `);
    for (let at = 0; at < TRIES; at += 1) {
      answers.push(
        await guarded(who, `Try ${String(at + 1)} of ${String(TRIES)}`, () => run(at)).catch((cause) => {
          say("");
          throw cause;
        }),
      );
      write(".");
    }
    say("");
    return answers;
  };
  const checkTimes = (step, what, times, { middle, late }) => {
    const seen = middleOf(times);
    check(
      step,
      what,
      `${inMs(seen.middle)} in the middle, ${inMs(seen.late)} for the slow ones, ${inMs(seen.most)} at most`,
      `${inMs(middle)} in the middle and ${inMs(late)} for the slow ones`,
      seen.middle <= middle && seen.late <= late,
    );
    return seen;
  };
  const checkSound = (text, pcm) => {
    const samples = room.samplesOf(pcm);
    const rate = program.core.CLOUD_LIMITS.speechSampleRate;
    if (pcm.byteLength % 2 !== 0 || pcm.byteLength < text.length * LEAST_BYTES_A_LETTER) throw new Problem("Cartesia sent a sound that is too short for its sentence. Start again. If it happens twice, tell the builder.");
    if (quietBefore(samples, rate) >= (samples.length * 1_000) / rate - 20) throw new Problem("Cartesia sent only silence. Start again. If it happens twice, tell the builder.");
    return samples;
  };
  const keepSound = (name, text, pcm) => {
    result.sounds.push({ name, text, file: room.toFile(checkSound(text, pcm), program.core.CLOUD_LIMITS.speechSampleRate) });
  };
  return { note, check, leaveOut, guarded, many, checkTimes, checkSound, keepSound };
}
