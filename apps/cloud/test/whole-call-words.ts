const THIN_RATE = 2_000;
const LOOK_SAMPLES = 600;
const LOOKS = 3;
const SURELY_THE_SAME = 0.9;
const NO_DOUBT = 0.95;
const EVERY = 4;
const SOFTEST = 200;

export interface Voice {
  readonly words: readonly string[];
  readonly endsAt: readonly number[];
  readonly thin: Float64Array;
}

export function thinOut(samples: Int16Array, rate: number): Float64Array {
  const size = rate / THIN_RATE;
  const small = Float64Array.from({ length: Math.floor(samples.length / size) }, (_, at) => samples.subarray(at * size, (at + 1) * size).reduce((sum, one) => sum + one, 0) / size);
  return small.map((one, at) => ((small[at - 1] ?? one) + one + (small[at + 1] ?? one)) / 3);
}

function loudestIn(sound: Float64Array, from: number, to: number): number {
  let best = { at: from, power: 0 };
  for (let at = from; at + LOOK_SAMPLES <= to; at += LOOK_SAMPLES / 4) {
    const power = sound.subarray(at, at + LOOK_SAMPLES).reduce((sum, one) => sum + one * one, 0);
    if (power > best.power) best = { at, power };
  }
  return best.at;
}

function placeIn(look: Float64Array, voice: Float64Array): { readonly at: number; readonly like: number } {
  const likenessAt = (at: number, step: number): number => {
    let both = 0;
    let one = 0;
    let two = 0;
    for (let i = 0; i < look.length; i += step) {
      const [a = 0, b = 0] = [look[i], voice[at + i]];
      both += a * b;
      one += a * a;
      two += b * b;
    }
    return both / Math.sqrt(one * two || 1);
  };
  let best = { at: 0, like: 0 };
  for (let at = 0; at + look.length <= voice.length; at += 1) {
    const like = likenessAt(at, EVERY);
    if (like > best.like) best = { at, like };
  }
  return { at: best.at, like: likenessAt(best.at, 1) };
}

export function wordsHeard(samples: Int16Array, rate: number, voices: readonly Voice[]): string {
  const sound = thinOut(samples, rate);
  const third = Math.max(LOOK_SAMPLES, Math.floor(sound.length / LOOKS));
  let best = { like: SURELY_THE_SAME, words: "" };
  for (let from = 0; from + LOOK_SAMPLES <= sound.length && best.like < NO_DOUBT; from += third) {
    const at = loudestIn(sound, from, Math.min(sound.length, from + third));
    const look = sound.slice(at, at + LOOK_SAMPLES);
    if (Math.sqrt(look.reduce((sum, one) => sum + one * one, 0) / LOOK_SAMPLES) < SOFTEST) continue;
    for (const { words, endsAt, thin } of voices) {
      const place = placeIn(look, thin);
      if (place.like <= best.like) continue;
      const begins = (place.at - at) / THIN_RATE;
      const ends = begins + sound.length / THIN_RATE;
      const isHeard = (_: string, word: number) => {
        const middle = ((endsAt[word - 1] ?? 0) + (endsAt[word] ?? 0)) / 2;
        return middle > begins && middle < ends;
      };
      best = { like: place.like, words: words.filter(isHeard).join(" ") };
    }
  }
  return best.words;
}
