import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodeWavToPcm16 } from "@bluebox/voice";

export const RATE = 8000;

export function chance(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

export function join(...parts: readonly Int16Array[]): Int16Array {
  const whole = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

export function quiet(ms: number): Int16Array {
  return new Int16Array(Math.round((RATE * ms) / 1000));
}

function toPcm(sound: Float64Array, peak: number): Int16Array {
  const loudest = sound.reduce((most, value) => Math.max(most, Math.abs(value)), 1e-9);
  return Int16Array.from(sound, (value) => Math.round((value / loudest) * peak * 32_767));
}

export function atLoudness(sound: Int16Array, decibels: number): Int16Array {
  const loud = sound.filter((sample) => Math.abs(sample) > 200);
  const rms = Math.sqrt(loud.reduce((sum, sample) => sum + sample * sample, 0) / Math.max(1, loud.length)) / 32_768;
  const gain = 10 ** (decibels / 20) / Math.max(rms, 1e-6);
  return sound.map((sample) => Math.max(-32_768, Math.min(32_767, Math.round(sample * gain))));
}

const NOTE = (half: number) => 220 * 2 ** (half / 12);
const CHORDS = [
  [0, 4, 7, 11],
  [-3, 0, 4, 7],
  [5, 9, 12, 16],
  [7, 11, 14, 17],
] as const;
const MELODY = [16, 14, 12, 11, 12, 14, 16, 19, 16, 12, 14, 16, 17, 16, 14, 11] as const;

function addNote(into: Float64Array, atSecond: number, seconds: number, hertz: number, loud: number, overtones: readonly number[]): void {
  const from = Math.round(atSecond * RATE);
  const count = Math.round(seconds * RATE);
  for (let i = 0; i < count && from + i < into.length; i += 1) {
    const time = i / RATE;
    const swell = Math.min(1, time / 0.01) * Math.exp((-1.6 * time) / seconds) * Math.min(1, (seconds - time) / 0.03);
    let value = 0;
    overtones.forEach((share, over) => {
      const pitch = hertz * (over + 1);
      if (pitch < RATE / 2 - 200) value += share * Math.sin(2 * Math.PI * pitch * time);
    });
    into[from + i] = (into[from + i] ?? 0) + loud * swell * value;
  }
}

export function holdTune(seconds: number): Int16Array {
  const sound = new Float64Array(Math.round(seconds * RATE));
  const beat = 0.5;
  for (let at = 0; at * beat < seconds; at += 1) {
    const chord = CHORDS[Math.floor(at / 4) % CHORDS.length] ?? CHORDS[0];
    addNote(sound, at * beat, beat * 1.9, NOTE((chord[at % 4] ?? 0) + 12), 0.5, [1, 0.5, 0.25, 0.12]);
    if (at % 4 === 0) for (const half of chord) addNote(sound, at * beat, beat * 4, NOTE(half), 0.3, [1, 0.4, 0.2]);
    addNote(sound, at * beat, beat * 0.95, NOTE((MELODY[at % MELODY.length] ?? 0) + 12), 0.7, [1, 0.6, 0.3, 0.2, 0.1]);
  }
  return atLoudness(toPcm(sound, 0.5), -20);
}

const VOWELS: Readonly<Record<string, readonly [number, number, number]>> = {
  a: [750, 1250, 2500],
  e: [500, 1900, 2550],
  i: [320, 2250, 2950],
  o: [480, 900, 2450],
  u: [340, 950, 2300],
  y: [330, 2100, 2800],
};
const HISSES = /[bcdfghjkpqstvxz]/;

function voiceBox(noise: () => number) {
  const memory = [0, 0, 0, 0, 0, 0];
  let turn = 0;
  let tilt = 0;
  return (hertz: number, breath: number, shape: readonly [number, number, number]): number => {
    turn += hertz / RATE;
    let push = 0;
    if (turn >= 1) {
      turn -= 1;
      push = 1;
    }
    tilt = 0.85 * tilt + push;
    let out = tilt * (1 - breath) + (noise() - 0.5) * (0.04 + breath * 0.9);
    shape.forEach((formant, i) => {
      const width = 70 + formant * 0.04;
      const keep = Math.exp((-Math.PI * width) / RATE);
      const a = memory[i * 2] ?? 0;
      const b = memory[i * 2 + 1] ?? 0;
      const next = out * (1 - keep) + 2 * keep * Math.cos((2 * Math.PI * formant) / RATE) * a - keep * keep * b;
      memory[i * 2 + 1] = a;
      memory[i * 2] = next;
      out = next * 1.6 + out * 0.25;
    });
    return out;
  };
}

export interface MadeVoice {
  readonly hertz: number;
  readonly pace: number;
  readonly seed: number;
}

export function madeSpeech(words: string, voice: MadeVoice): Int16Array {
  const noise = chance(voice.seed);
  const box = voiceBox(noise);
  const out: number[] = [];
  const pieces = words.toLowerCase().match(/[a-z]+|[.,?!]/g) ?? [];
  const letters = Math.max(1, words.length);
  let done = 0;
  let pitch = voice.hertz * 1.15;
  for (const [index, piece] of pieces.entries()) {
    if (/[.,?!]/.test(piece)) {
      const pause = piece === "," ? 0.16 : index === pieces.length - 1 ? 0.02 : 0.3;
      for (let i = 0; i < pause * RATE; i += 1) out.push(0);
      pitch = voice.hertz * 1.15;
      continue;
    }
    const isAsked = pieces[index + 1] === "?";
    const units = piece.match(/[^aeiouy]*[aeiouy]+|[^aeiouy]+$/g) ?? [piece];
    for (const unit of units) {
      done += unit.length;
      const vowel = /[aeiouy]/.exec(unit)?.[0] ?? "e";
      const shape = VOWELS[vowel] ?? [500, 1500, 2500];
      const start = unit.replace(/[aeiouy]+/g, "");
      const hiss = HISSES.test(start) ? 0.05 + 0.02 * noise() : 0;
      const long = ((0.1 + 0.05 * noise() + (unit.length > 3 ? 0.03 : 0)) * 1) / voice.pace;
      const aim = isAsked ? voice.hertz * 1.5 : voice.hertz * (1.12 - 0.3 * (done / letters) + 0.22 * (noise() - 0.4));
      const from = pitch;
      for (let i = 0; i < hiss * RATE; i += 1) out.push(box(1, 0.9, [1500, 2400, 3200]) * 0.35);
      const count = Math.round(long * RATE);
      for (let i = 0; i < count; i += 1) {
        const share = i / count;
        pitch = from + (aim - from) * share + voice.hertz * 0.05 * Math.sin(Math.PI * share);
        const swell = Math.min(1, share / 0.15, (1 - share) / 0.2);
        const jitter = 1 + 0.012 * (noise() - 0.5);
        out.push(box(pitch * jitter, 0.03, shape) * swell);
      }
    }
    for (let i = 0; i < 0.03 * RATE; i += 1) out.push(0);
  }
  return atLoudness(toPcm(Float64Array.from(out), 0.6), -20);
}

export function sungTune(seconds: number, seed: number): Int16Array {
  const noise = chance(seed);
  const box = voiceBox(noise);
  const band = holdTune(seconds);
  const shapes = Object.values(VOWELS);
  const beat = 0.5;
  const voice = new Float64Array(band.length);
  for (let i = 0; i < voice.length; i += 1) {
    const time = i / RATE;
    const note = Math.floor(time / (beat * 2));
    const within = time / (beat * 2) - note;
    if (note % 8 === 7) continue;
    const hertz = NOTE((MELODY[(note * 2) % MELODY.length] ?? 0) - (note % 3 === 0 ? 0 : 12)) * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * time));
    voice[i] = box(hertz, 0.03, shapes[note % shapes.length] ?? [500, 1500, 2500]) * Math.min(1, within / 0.06, (1 - within) / 0.12);
  }
  const singer = atLoudness(toPcm(voice, 0.6), -18);
  return band.map((sample, i) => Math.max(-32_768, Math.min(32_767, Math.round(sample * 0.7 + (singer[i] ?? 0)))));
}

export function breathing(seconds: number, seed: number): Int16Array {
  const noise = chance(seed);
  let soft = 0;
  return Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const time = (i / RATE) % 3.2;
    const swell = time < 1.1 ? Math.sin((Math.PI * time) / 1.1) : time > 1.5 && time < 2.8 ? 0.7 * Math.sin((Math.PI * (time - 1.5)) / 1.3) : 0;
    soft = 0.6 * soft + (noise() - 0.5);
    return Math.round(soft * swell * 1100);
  });
}

export function hiss(seconds: number, seed: number, decibels: number): Int16Array {
  const noise = chance(seed);
  const loud = 10 ** (decibels / 20) * 32_768 * Math.sqrt(12);
  return Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const crackle = noise() > 0.9996 ? (noise() - 0.5) * 9000 : 0;
    const hum = Math.sin((2 * Math.PI * 180 * i) / RATE) * loud * 0.12;
    return Math.round((noise() - 0.5) * loud + hum + crackle);
  });
}

export function lineTone(hertz: readonly number[], onMs: number, offMs: number, times: number): Int16Array {
  const on = Int16Array.from({ length: (RATE * onMs) / 1000 }, (_, i) =>
    Math.round(hertz.reduce((sum, each) => sum + Math.sin((2 * Math.PI * each * i) / RATE), 0) * 3000),
  );
  return join(...Array.from({ length: times }, () => join(on, quiet(offMs))));
}

export const hasMacVoices = process.platform === "darwin" && fs.existsSync("/usr/bin/say");

function macSpeech(words: string, name: string): Int16Array | undefined {
  const folder = path.join(os.tmpdir(), "bluebox-pretend-line");
  const file = path.join(folder, `${crypto.createHash("sha256").update(`${name}|${words}`).digest("hex").slice(0, 24)}.wav`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(folder, { recursive: true });
    const making = `${file}.${String(process.pid)}.wav`;
    try {
      execFileSync("/usr/bin/say", ["-v", name, "-o", making, `--data-format=LEI16@${String(RATE)}`, words], { timeout: 20_000, stdio: "ignore" });
      fs.renameSync(making, file);
    } catch {
      fs.rmSync(making, { force: true });
      return undefined;
    }
  }
  const { samples } = decodeWavToPcm16(new Uint8Array(fs.readFileSync(file))) ?? { samples: new Int16Array(0) };
  const from = samples.findIndex((sample) => Math.abs(sample) > 150);
  const to = samples.findLastIndex((sample) => Math.abs(sample) > 150);
  return to - from < RATE / 5 ? undefined : samples.slice(from, to + 1);
}

export interface Talker {
  readonly name: string;
  readonly made: MadeVoice;
}

export const TALKERS = {
  desk: { name: "Samantha", made: { hertz: 205, pace: 1.05, seed: 11 } },
  menu: { name: "Karen", made: { hertz: 190, pace: 0.95, seed: 23 } },
  announcer: { name: "Daniel", made: { hertz: 118, pace: 0.95, seed: 37 } },
  doctor: { name: "Moira", made: { hertz: 215, pace: 1.1, seed: 41 } },
  quietOne: { name: "Reed (English (US))", made: { hertz: 110, pace: 0.9, seed: 53 } },
} satisfies Readonly<Record<string, Talker>>;

export function speech(words: string, talker: Talker, useMacVoices = hasMacVoices): Int16Array {
  const spoken = useMacVoices ? macSpeech(words, talker.name) : undefined;
  return atLoudness(spoken ?? madeSpeech(words, talker.made), -20);
}
