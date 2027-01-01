// spec/call/hold.md, "Story: Wait on hold and get through a menu"
export const LINE_RATE = 8000;
export const MS_A_STEP = 20;

const STEP = (LINE_RATE * MS_A_STEP) / 1000;
const LONG_LOOK = 1024;
const HERTZ_A_BIN = LINE_RATE / LONG_LOOK;
const LOWEST_BIN = Math.round(200 / HERTZ_A_BIN);
const HIGHEST_BIN = Math.round(3600 / HERTZ_A_BIN);
const NEIGHBOURS = 6;
const TONE_OVER_NEIGHBOURS = 4;
const FAINTEST_TONE = 1e-3;
const TONE_DRIFT_HERTZ = 6;
const TONE_DRIFT_SHARE = 0.006;
const STEPS_OF_A_HELD_TONE = 8;
const STEPS_OF_A_HUM = 150;
const LOUDEST_HUM = -40;
const PITCH_LOOK = 256;
const SHORTEST_PITCH_LAG = 10;
const LONGEST_PITCH_LAG = 57;
const QUIETEST = 1e-10;

export interface SoundStep {
  readonly atMs: number;
  readonly loudness: number;
  readonly held: number;
  readonly voiced: number;
  readonly tones: readonly number[];
  readonly shape: Float64Array;
}

interface Tone {
  readonly hertz: number;
  readonly lowest: number;
  readonly highest: number;
  readonly steps: number;
  readonly power: number;
}

function twiddles(size: number) {
  const half = size / 2;
  return {
    cos: Float64Array.from({ length: half }, (_, k) => Math.cos((-2 * Math.PI * k) / size)),
    sin: Float64Array.from({ length: half }, (_, k) => Math.sin((-2 * Math.PI * k) / size)),
    turned: Uint16Array.from({ length: size }, (_, i) => {
      let left = i;
      let out = 0;
      for (let bit = size >> 1; bit > 0; bit >>= 1) {
        if ((left & 1) === 1) out += bit;
        left >>= 1;
      }
      return out;
    }),
  };
}

const TURNS = twiddles(LONG_LOOK);
const FADE = Float64Array.from({ length: LONG_LOOK }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / LONG_LOOK));

function powerOf(sound: Float64Array, power: Float64Array, real: Float64Array, other: Float64Array): void {
  const { cos, sin, turned } = TURNS;
  for (let i = 0; i < LONG_LOOK; i += 1) {
    real[turned[i] ?? 0] = (sound[i] ?? 0) * (FADE[i] ?? 0);
  }
  other.fill(0);
  for (let size = 2; size <= LONG_LOOK; size *= 2) {
    const half = size / 2;
    const stride = LONG_LOOK / size;
    for (let start = 0; start < LONG_LOOK; start += size) {
      for (let k = 0; k < half; k += 1) {
        const c = cos[k * stride] ?? 0;
        const s = sin[k * stride] ?? 0;
        const low = start + k;
        const high = low + half;
        const r = (real[high] ?? 0) * c - (other[high] ?? 0) * s;
        const o = (real[high] ?? 0) * s + (other[high] ?? 0) * c;
        real[high] = (real[low] ?? 0) - r;
        other[high] = (other[low] ?? 0) - o;
        real[low] = (real[low] ?? 0) + r;
        other[low] = (other[low] ?? 0) + o;
      }
    }
  }
  for (let i = 0; i < power.length; i += 1) power[i] = (real[i] ?? 0) ** 2 + (other[i] ?? 0) ** 2;
}

function findTones(power: Float64Array, before: readonly Tone[]): { readonly tones: readonly Tone[]; readonly whole: number } {
  let whole = QUIETEST;
  let loudest = 0;
  for (let bin = LOWEST_BIN; bin <= HIGHEST_BIN; bin += 1) {
    const here = power[bin] ?? 0;
    whole += here;
    if (here > loudest) loudest = here;
  }
  const at = (bin: number) => power[bin] ?? 0;
  const tones: Tone[] = [];
  for (let bin = LOWEST_BIN; bin <= HIGHEST_BIN; bin += 1) {
    const here = at(bin);
    if (here < loudest * FAINTEST_TONE || here < at(bin - 1) || here < at(bin + 1)) continue;
    let around = 0;
    for (let away = 3; away <= NEIGHBOURS; away += 1) around += at(bin - away) + at(bin + away);
    if (here < (TONE_OVER_NEIGHBOURS * around) / ((NEIGHBOURS - 2) * 2)) continue;
    const left = Math.log(at(bin - 1) + QUIETEST);
    const middle = Math.log(here + QUIETEST);
    const right = Math.log(at(bin + 1) + QUIETEST);
    const bend = left - 2 * middle + right;
    const hertz = (bin + (bend === 0 ? 0 : (0.5 * (left - right)) / bend)) * HERTZ_A_BIN;
    let same: Tone | undefined;
    for (const tone of before) {
      const away = Math.abs(tone.hertz - hertz);
      if (away < HERTZ_A_BIN && (same === undefined || away < Math.abs(same.hertz - hertz))) same = tone;
    }
    const lowest = Math.min(same?.lowest ?? hertz, hertz);
    const highest = Math.max(same?.highest ?? hertz, hertz);
    const isHeld = same !== undefined && highest - lowest <= Math.max(TONE_DRIFT_HERTZ, hertz * TONE_DRIFT_SHARE);
    tones.push({
      hertz,
      lowest: isHeld ? lowest : hertz,
      highest: isHeld ? highest : hertz,
      steps: isHeld ? (same?.steps ?? 0) + 1 : 1,
      power: at(bin - 2) + at(bin - 1) + here + at(bin + 1) + at(bin + 2),
    });
  }
  return { tones, whole };
}

function howVoiced(sound: Float64Array): number {
  const from = LONG_LOOK - PITCH_LOOK * 2;
  const half = new Float64Array(PITCH_LOOK);
  let mean = 0;
  for (let i = 0; i < PITCH_LOOK; i += 1) {
    half[i] = ((sound[from + i * 2] ?? 0) + (sound[from + i * 2 + 1] ?? 0)) / 2;
    mean += (half[i] ?? 0) / PITCH_LOOK;
  }
  for (let i = 0; i < PITCH_LOOK; i += 1) half[i] = (half[i] ?? 0) - mean;
  let best = 0;
  for (let lag = SHORTEST_PITCH_LAG; lag <= LONGEST_PITCH_LAG; lag += 1) {
    let both = 0;
    let one = QUIETEST;
    let two = QUIETEST;
    for (let i = lag; i < PITCH_LOOK; i += 1) {
      const a = half[i] ?? 0;
      const b = half[i - lag] ?? 0;
      both += a * b;
      one += a * a;
      two += b * b;
    }
    best = Math.max(best, both / Math.sqrt(one * two));
  }
  return best;
}

const SHAPE_EDGES = Array.from({ length: 18 }, (_, i) => Math.round((300 * (3400 / 300) ** (i / 17)) / HERTZ_A_BIN));

function shapeOf(power: Float64Array): Float64Array {
  const shape = new Float64Array(SHAPE_EDGES.length - 1);
  for (let band = 0; band < shape.length; band += 1) {
    const from = SHAPE_EDGES[band] ?? 0;
    const to = Math.max(from + 1, SHAPE_EDGES[band + 1] ?? 0);
    let sum = QUIETEST;
    for (let bin = from; bin < to; bin += 1) sum += power[bin] ?? 0;
    shape[band] = Math.log(sum / (to - from));
  }
  return shape;
}

export function createSoundSteps(onStep: (step: SoundStep) => void): (sound: Int16Array) => void {
  const line = new Float64Array(LONG_LOOK);
  const power = new Float64Array(LONG_LOOK / 2);
  const real = new Float64Array(LONG_LOOK);
  const other = new Float64Array(LONG_LOOK);
  let waiting = 0;
  let steps = 0;
  let tones: readonly Tone[] = [];

  const step = () => {
    steps += 1;
    let loud = 0;
    for (let i = LONG_LOOK - STEP; i < LONG_LOOK; i += 1) loud += (line[i] ?? 0) ** 2;
    powerOf(line, power, real, other);
    const found = findTones(power, tones);
    ({ tones } = found);
    const loudness = 10 * Math.log10(loud / STEP + QUIETEST);
    const held = tones.filter((tone) => tone.steps >= STEPS_OF_A_HELD_TONE && (tone.steps < STEPS_OF_A_HUM || loudness > LOUDEST_HUM));
    onStep({
      atMs: steps * MS_A_STEP,
      loudness,
      held: Math.min(1, held.reduce((sum, tone) => sum + tone.power, 0) / found.whole),
      voiced: howVoiced(line),
      tones: held.map((tone) => tone.hertz),
      shape: shapeOf(power),
    });
  };

  return (sound) => {
    for (let at = 0; at < sound.length; ) {
      const count = Math.min(STEP - waiting, sound.length - at);
      line.copyWithin(0, count);
      for (let i = 0; i < count; i += 1) line[LONG_LOOK - count + i] = (sound[at + i] ?? 0) / 32768;
      at += count;
      waiting += count;
      if (waiting < STEP) continue;
      waiting = 0;
      step();
    }
  };
}
