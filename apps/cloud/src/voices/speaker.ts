// spec/cloud/voices.md, "Story: Speak with my own copied voice / The whole part has to sound like the person who says the fresh words"
import {
  isSameSpeaker,
  leastReadMillis,
  mostPitchApart,
  mostPitchApartInAStretch,
  mostSoundApart,
  mostSoundApartInAStretch,
} from "../../gen/cloud__voices.ts";
import type { Sound } from "../speech/wav.vibe";
import type { Span } from "./reading.ts";

const RATE = 8_000;
const FRAME = 256;
const HOP = 160;
const BANDS = 16;
const LOWEST_HZ = 150;
const HIGHEST_HZ = 3_600;
const PITCH_LOW = 65;
const PITCH_HIGH = 400;
const PITCH_STEP = 2;
const VOICED = 0.45;
const NEARLY_BEST = 0.9;
const QUIET_SHARE = 300;
const LEAST_FRAMES = 25;
const LEAST_FRESH_FRAMES = 20;
const HALF_STEPS = 12;
const PITCH_ZERO_HZ = 100;
const HUNDREDTHS = 100;

interface Traits {
  readonly frames: number;
  readonly pitch: number;
  readonly shape: readonly number[];
}

/** @throws {never} */
function melOf(hz: number): number {
  return Math.log(1 + hz / 700);
}

const EDGES = Array.from({ length: BANDS + 2 }, (_, at) => {
  const here = melOf(LOWEST_HZ) + ((melOf(HIGHEST_HZ) - melOf(LOWEST_HZ)) * at) / (BANDS + 1);
  return (700 * (Math.exp(here) - 1) * FRAME) / RATE;
});

const WAVES = Array.from({ length: FRAME / 2 }, (_, bin) =>
  bin < (EDGES[0] ?? 0) || bin > (EDGES.at(-1) ?? 0)
    ? undefined
    : Array.from({ length: FRAME }, (__, at) => {
        const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * at) / (FRAME - 1));
        return [window * Math.cos((2 * Math.PI * bin * at) / FRAME), window * Math.sin((2 * Math.PI * bin * at) / FRAME)] as const;
      }),
).flatMap((wave, bin) => (wave === undefined ? [] : [{ bin, real: Float32Array.from(wave, ([real]) => real), other: Float32Array.from(wave, ([, other]) => other) }]));

/** @throws {never} */
function atOneRate({ samples, rate }: Sound, { from, to }: Span): Float32Array {
  const view = new DataView(samples.buffer, samples.byteOffset, samples.byteLength);
  const count = Math.floor(samples.byteLength / 2);
  const [first, last] = [Math.floor((from * rate) / 1_000), Math.min(count, Math.floor((to * rate) / 1_000))];
  const step = rate / RATE;
  return Float32Array.from({ length: Math.max(0, Math.floor((last - first) / step)) }, (_, at) => {
    const start = first + Math.floor(at * step);
    const end = Math.max(start + 1, first + Math.floor((at + 1) * step));
    let sum = 0;
    for (let index = start; index < end; index += 1) sum += view.getInt16(index * 2, true);
    return sum / (end - start);
  });
}

/** @throws {never} */
function likeness(sound: Float32Array, at: number, lag: number): number {
  let [both, here, there] = [0, 1, 1];
  for (let index = 0; index < FRAME; index += PITCH_STEP) {
    const one = sound[at + index] ?? 0;
    const other = sound[at + index + lag] ?? 0;
    both += one * other;
    here += one * one;
    there += other * other;
  }
  return both / Math.sqrt(here * there);
}

/** @throws {never} */
function pitchAt(sound: Float32Array, at: number): number | undefined {
  const shortest = Math.floor(RATE / PITCH_HIGH);
  const scores = Array.from({ length: Math.floor(RATE / PITCH_LOW) - shortest + 1 }, (_, index) => likeness(sound, at, shortest + index));
  const best = Math.max(...scores);
  if (best < VOICED) return undefined;
  const lag = scores.findIndex((score, index) => score >= NEARLY_BEST * best && score >= (scores[index - 1] ?? 0) && score >= (scores[index + 1] ?? 0));
  return HALF_STEPS * Math.log2(RATE / (shortest + lag) / PITCH_ZERO_HZ);
}

/** @throws {never} */
function shapeAt(sound: Float32Array, at: number): readonly number[] {
  const bands = new Float64Array(BANDS).fill(1);
  for (const { bin, real, other } of WAVES) {
    let [x, y] = [0, 0];
    for (let index = 0; index < FRAME; index += 1) {
      const sample = sound[at + index] ?? 0;
      x += sample * (real[index] ?? 0);
      y += sample * (other[index] ?? 0);
    }
    const power = x * x + y * y;
    const above = EDGES.findIndex((edge) => edge >= bin);
    const [low = 0, high = 1] = [EDGES[above - 1], EDGES[above]];
    const share = (bin - low) / (high - low);
    if (above <= BANDS) bands[above - 1] = (bands[above - 1] ?? 0) + power * share;
    if (above >= 2) bands[above - 2] = (bands[above - 2] ?? 0) + power * (1 - share);
  }
  const loud = Array.from(bands, (power) => 10 * Math.log10(power));
  const mean = loud.reduce((sum, value) => sum + value, 0) / BANDS;
  return loud.map((value) => value - mean);
}

/** @throws {never} */
function traitsOf(sounds: readonly Float32Array[]): Traits {
  const pitches: number[] = [];
  const shape = new Float64Array(BANDS);
  for (const sound of sounds) {
    const starts = Array.from({ length: Math.max(0, Math.floor((sound.length - FRAME) / HOP)) }, (_, index) => index * HOP);
    const loudness = starts.map((at) => sound.subarray(at, at + FRAME).reduce((sum, sample) => sum + sample * sample, 0));
    const least = Math.max(0, ...loudness) / QUIET_SHARE;
    for (const [index, at] of starts.entries()) {
      const pitch = (loudness[index] ?? 0) <= least ? undefined : pitchAt(sound, at);
      if (pitch === undefined) continue;
      pitches.push(pitch);
      for (const [band, value] of shapeAt(sound, at).entries()) shape[band] = (shape[band] ?? 0) + value;
    }
  }
  const frames = pitches.length;
  return { frames, pitch: pitches.sort((one, other) => one - other)[Math.floor(frames / 2)] ?? 0, shape: Array.from(shape, (sum) => sum / Math.max(1, frames)) };
}

/** @throws {never} */
function isOneSpeaker(one: Traits, other: Traits, mostPitch: number, mostSound: number): boolean {
  if (other.frames < LEAST_FRAMES) return true;
  const squares = one.shape.reduce((sum, value, band) => sum + (value - (other.shape[band] ?? 0)) ** 2, 0);
  const pitchApart = Math.round(Math.abs(one.pitch - other.pitch) * HUNDREDTHS);
  return isSameSpeaker(pitchApart, Math.round(Math.sqrt(squares / BANDS) * HUNDREDTHS), mostPitch, mostSound);
}

/** @throws {never} */
export function partOfOneSpeaker(sound: Sound, fresh: readonly Span[], { from, to }: Span): Span | undefined {
  const freshTraits = traitsOf(fresh.map((span) => atOneRate(sound, span)));
  if (freshTraits.frames < LEAST_FRESH_FRAMES) return undefined;
  const between = [...fresh, { from: to, to }].map((span, at) => ({ from: fresh[at - 1]?.to ?? from, to: span.from }));
  let best: { readonly part: Span; readonly rests: readonly Span[] } | undefined;
  let start = from;
  let rests: Span[] = [];
  for (const [at, rest] of between.entries()) {
    const fits = isOneSpeaker(freshTraits, traitsOf([atOneRate(sound, rest)]), mostPitchApartInAStretch, mostSoundApartInAStretch);
    if (fits) rests.push(rest);
    const end = fits ? (fresh[at]?.to ?? to) : rest.from;
    if (best === undefined || end - start > best.part.to - best.part.from) best = { part: { from: start, to: end }, rests: [...rests] };
    if (!fits) [start, rests] = [rest.to, []];
  }
  if (best === undefined || best.part.to - best.part.from < leastReadMillis) return undefined;
  const others = traitsOf(best.rests.map((span) => atOneRate(sound, span)));
  return isOneSpeaker(freshTraits, others, mostPitchApart, mostSoundApart) ? best.part : undefined;
}
