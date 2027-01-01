// spec/call/quick.md, "Story: Answer at once, and only when they are done / They get through when they talk over Bluebox, and a short mhm does not stop it"
const LOOK_MS = 20;
const GAP_IN_A_WORD_MS = 300;
const A_WORD_MS = 120;
const NEXT_WORD_WITHIN_MS = 900;
const SECOND_WORD_COUNTS_MS = 400;
const OVER_THE_LINE = 4;
const SHARE_OF_THEIR_USUAL_VOICE = 0.04;
const FAINTEST_VOICE = 24;
const FLOOR_RISES = 1.004;
const USUAL_FALLS = 0.9995;
const USUAL_LEARNS = 0.1;
const QUIETEST_PAUSE = 0.12;

export interface TheirVoice {
  readonly push: (sound: Int16Array, learns: boolean) => void;
  readonly voicedMs: () => number;
  readonly quietMs: () => number;
}

export function loudnessOf(sound: Int16Array, from: number, count: number): number {
  let sum = 0;
  for (let i = from; i < from + count; i += 1) sum += (sound[i] ?? 0) ** 2;
  return Math.sqrt(sum / Math.max(1, count));
}

export function createTheirVoice(rate: number): TheirVoice {
  const look = Math.round((rate * LOOK_MS) / 1000);
  let rest = new Int16Array(0);
  let floor = Number.POSITIVE_INFINITY;
  let usual = 0;
  let voicedMs = 0;
  let wordBeforeMs = 0;
  let quietMs = Number.POSITIVE_INFINITY;

  const step = (loudness: number, learns: boolean) => {
    floor = Math.min(loudness, floor * FLOOR_RISES + 0.01);
    const isVoice = loudness > Math.max(FAINTEST_VOICE, floor * OVER_THE_LINE, usual * SHARE_OF_THEIR_USUAL_VOICE);
    if (learns) usual = isVoice ? usual + Math.max(0, loudness - usual) * USUAL_LEARNS : usual * USUAL_FALLS;
    if (isVoice) {
      const goesOn = wordBeforeMs >= A_WORD_MS && quietMs <= NEXT_WORD_WITHIN_MS;
      if (quietMs <= GAP_IN_A_WORD_MS) voicedMs += quietMs + LOOK_MS;
      else voicedMs = goesOn ? SECOND_WORD_COUNTS_MS : LOOK_MS;
      quietMs = 0;
      return;
    }
    quietMs += LOOK_MS;
    if (quietMs <= GAP_IN_A_WORD_MS || voicedMs === 0) return;
    wordBeforeMs = voicedMs;
    voicedMs = 0;
  };

  return {
    push: (sound, learns) => {
      const whole = new Int16Array(rest.length + sound.length);
      whole.set(rest);
      whole.set(sound, rest.length);
      let at = 0;
      for (; at + look <= whole.length; at += look) step(loudnessOf(whole, at, look), learns);
      rest = whole.slice(at);
    },
    voicedMs: () => voicedMs,
    quietMs: () => quietMs,
  };
}

export function pauseBefore(sound: Int16Array, rate: number, atMs: number, farthestMs: number): number {
  const look = Math.round((rate * LOOK_MS) / 1000);
  const last = Math.min(Math.floor((atMs * rate) / 1000), sound.length);
  const first = Math.max(0, last - Math.floor((farthestMs * rate) / 1000));
  const looks = Math.floor((last - first) / look);
  const loud = Array.from({ length: looks }, (_, i) => loudnessOf(sound, first + i * look, look));
  const most = Math.max(0, ...loud);
  const pause = loud.findLastIndex((loudness, i) => loudness <= most * QUIETEST_PAUSE && (loud[i - 1] ?? 0) <= most * QUIETEST_PAUSE);
  return first + Math.max(0, pause < 0 ? loud.indexOf(Math.min(...loud)) : pause) * look;
}
