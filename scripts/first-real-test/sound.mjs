import fs from "node:fs";
import path from "node:path";

export const PHONE_RATE = 8_000;
export const EARS_RATE = 16_000;

const HEARD = path.join(import.meta.dirname, "heard");
const TELEPHONE_CODE = 7;
const BIAS = 33;
const LOUDEST = 8_158;
const TAIL = new Float32Array(400);
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const SAME_WORD = { ...Object.fromEntries(NUMBER_WORDS.map((word, digit) => [word, String(digit)])), forty: "40", ok: "okay" };

export const SENTENCES = [
  { file: "dentist-office", says: "Dentist's office.", must: [] },
  { file: "dentist-hi", says: "Oh. Hi.", must: [] },
  { file: "dentist-monday", says: "Nobody wants Monday. Let me look.", must: ["monday"] },
  { file: "dentist-nine-forty", says: "I have Tuesday at nine forty.", must: ["tuesday", "9", "40"] },
  { file: "dentist-floss", says: "Does Sam floss?", must: ["floss"] },
  { file: "dentist-never", says: "They never do.", must: ["never"] },
  { file: "gym-name", says: "Never Leave Fitness, this is Kyle.", must: [] },
  { file: "gym-why", says: "Can I ask why?", must: ["why"] },
  { file: "gym-two-months", says: "So, we can offer Dave two free months.", must: ["2", "free", "months"] },
  { file: "gym-himself", says: "Okay, for that, Dave has to call us himself.", must: ["himself"] },
  { file: "menu-caller-one", says: "You are caller number one!", must: ["1"] },
  { file: "menu-important", says: "Your call is important to us!", must: ["important"] },
  { file: "landlord", says: "The landlord didn't pick up.", must: ["didnt"] },
  { file: "bad-line-nine-forty", says: "I have Tuesday at nine forty.", must: ["tuesday", "9", "40"] },
];

function fromTelephone(code) {
  const bits = ~code & 0xff;
  const size = ((((bits & 0x0f) << 1) + BIAS) << ((bits >> 4) & 7)) - BIAS;
  return (bits & 0x80 ? -size : size) * 4;
}

function toTelephone(sample) {
  const size = Math.min(LOUDEST, Math.abs(sample) >> 2) + BIAS;
  const step = 26 - Math.clz32(size);
  return ~((sample < 0 ? 0x80 : 0) | (step << 4) | ((size >> (step + 1)) & 0x0f)) & 0xff;
}

function samplesOf(bytes) {
  const whole = new Uint8Array(bytes.byteLength - (bytes.byteLength % 2));
  whole.set(bytes.subarray(0, whole.byteLength));
  return new Int16Array(whole.buffer);
}

export function join(...parts) {
  const whole = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

export function quiet(ms) {
  return new Int16Array(Math.round((PHONE_RATE * ms) / 1_000));
}

export function readFilmVoice(name) {
  const file = fs.readFileSync(path.join(HEARD, `${name}.wav`));
  if (file.readUInt16LE(20) !== TELEPHONE_CODE || file.readUInt32LE(24) !== PHONE_RATE) throw new Error(`${name}.wav is no telephone sound`);
  const at = file.indexOf("data") + 8;
  return Int16Array.from(file.subarray(at, at + file.readUInt32LE(at - 4)), fromTelephone);
}

export function createSoundRoom({ createSteadyRate, encodePcm16ToWav }) {
  const change = (samples, from, to) => {
    const steady = createSteadyRate(from, to);
    return join(steady(Float32Array.from(samples, (sample) => sample / 32_768)), steady(TAIL));
  };
  return {
    overThePhone: (pcm, rate) => Int16Array.from(change(samplesOf(pcm), rate, PHONE_RATE), (sample) => fromTelephone(toTelephone(sample))),
    forTheEars: (samples) => encodePcm16ToWav(change(samples, PHONE_RATE, EARS_RATE), EARS_RATE, 1),
    toFile: (samples, rate) => encodePcm16ToWav(samples, rate, 1),
    samplesOf,
  };
}

export function quietBefore(samples, rate) {
  const step = Math.round(rate / 100);
  for (let at = 0; at + step <= samples.length; at += step) {
    let power = 0;
    for (let i = at; i < at + step; i += 1) power += samples[i] ** 2;
    if (Math.sqrt(power / step) > 300) return Math.round((at * 1_000) / rate);
  }
  return Math.round((samples.length * 1_000) / rate);
}

export function wordsOf(text) {
  return text
    .toLowerCase()
    .replace(/(\d)[.:](\d{2})\b/g, "$1 $2")
    .replace(/\b(\d{1,2})(\d{2})\b/g, "$1 $2")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\ba i\b/g, "ai")
    .trim()
    .split(" ")
    .filter((word) => word !== "")
    .map((word) => SAME_WORD[word] ?? word);
}

export function wrongWords(said, heard) {
  const [wanted, got] = [wordsOf(said), wordsOf(heard)];
  let row = Array.from({ length: got.length + 1 }, (_, at) => at);
  for (const [line, word] of wanted.entries()) {
    const next = [line + 1];
    for (const [at, other] of got.entries()) next.push(Math.min(row[at + 1] + 1, next[at] + 1, row[at] + (word === other ? 0 : 1)));
    row = next;
  }
  return Math.min(wanted.length, row.at(-1));
}
