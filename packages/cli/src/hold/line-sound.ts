// spec/call/hold.md, "Story: Wait on hold and get through a menu"
export const KEEPER_RATE = 16_000;

const REACH = 12;
const LOWEST_RATE = 8000;
const HIGHEST_RATE = 192_000;

export interface LineEvent {
  readonly type?: string;
  readonly rate?: number;
  readonly sound?: string;
}

export function createSteadyRate(from: number, to: number): (sound: Float32Array) => Int16Array {
  const step = from / to;
  const wide = Math.max(1, step);
  const reach = Math.ceil(REACH * wide);
  const weights = new Map<number, Float64Array>();
  const weightsAt = (shift: number): Float64Array => {
    const name = Math.round(shift * 64);
    const known = weights.get(name);
    if (known !== undefined) return known;
    const made = Float64Array.from({ length: reach * 2 }, (_, i) => {
      const away = i - reach + 1 - name / 64;
      const turn = (Math.PI * away * 0.9) / wide;
      return (away === 0 ? 1 : Math.sin(turn) / turn) * (0.5 + 0.5 * Math.cos((Math.PI * away) / (reach + 1)));
    });
    const whole = made.reduce((sum, weight) => sum + weight, 0);
    const steady = made.map((weight) => weight / whole);
    weights.set(name, steady);
    return steady;
  };
  let kept = new Float32Array(reach);
  let next = reach;
  return (sound) => {
    const line = new Float32Array(kept.length + sound.length);
    line.set(kept);
    line.set(sound, kept.length);
    const out: number[] = [];
    for (; Math.floor(next) + reach < line.length; next += step) {
      const at = Math.floor(next);
      const weight = weightsAt(next - at);
      let sum = 0;
      for (let i = 0; i < weight.length; i += 1) sum += (line[at - reach + 1 + i] ?? 0) * (weight[i] ?? 0);
      out.push(Math.round(Math.max(-1, Math.min(1, sum)) * 32_767));
    }
    const drop = Math.max(0, Math.floor(next) - reach);
    kept = line.slice(drop);
    next -= drop;
    return Int16Array.from(out);
  };
}

export function createLineReader(onSound: (pcm: Int16Array) => void): (event: LineEvent) => boolean {
  let rate = 0;
  let change: ((sound: Float32Array) => Int16Array) | undefined;
  return (event) => {
    if (event.type !== "line") return false;
    const source = event.rate ?? 0;
    if (typeof event.sound !== "string" || source < LOWEST_RATE || source > HIGHEST_RATE) return true;
    if (change === undefined || source !== rate) {
      rate = source;
      change = createSteadyRate(source, KEEPER_RATE);
    }
    const bytes = new Uint8Array(Buffer.from(event.sound, "base64"));
    onSound(change(new Float32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4))));
    return true;
  };
}
