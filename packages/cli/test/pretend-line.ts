// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import fs from "node:fs";
import path from "node:path";
import { concatPcm16, resamplePcm16 } from "@bluebox/voice";
import { Effect } from "effect";
import { RATE, TALKERS, chance, holdTune, lineTone, madeSpeech, quiet } from "./hold-sounds.ts";

type Part =
  | { readonly what: "quiet"; readonly ms: number }
  | { readonly what: "says"; readonly words: string; readonly by: keyof typeof TALKERS }
  | { readonly what: "music"; readonly seconds: number }
  | { readonly what: "beep" }
  | { readonly what: "hears" };

interface Plan {
  readonly ringsMs: number;
  readonly isPickedUp: boolean;
  readonly parts: readonly Part[];
}

interface Turn {
  readonly sound: string;
  readonly rate: number;
  readonly to: number;
}

const pause = (ms: number) => Effect.runPromise(Effect.sleep(`${ms} millis`));
const TICK_MS = 20;
const TURN_IS_OVER_MS = 700;
const LONGEST_WAIT_MS = 60_000;
const STAYS_ON_MS = 30_000;

const [folder = ""] = process.argv.slice(2);
const place = (name: string) => path.join(folder, name);
const has = (name: string) => fs.existsSync(place(name));
const clear = (...names: readonly string[]) => names.forEach((name) => fs.rmSync(place(name), { force: true, recursive: true }));
const log = (words: string) => fs.appendFileSync(place("events"), `${words}\n`);

async function until(ready: () => boolean, mostMs = Number.POSITIVE_INFINITY): Promise<boolean> {
  for (const end = performance.now() + mostMs; !ready(); await pause(TICK_MS)) if (performance.now() > end) return false;
  return true;
}

function turns(): readonly Turn[] {
  if (!has("heard")) return [];
  return fs.readFileSync(place("heard"), "utf8").trim().split("\n").map((row) => JSON.parse(row) as Turn);
}

function soundOf(part: Part, number: number): Int16Array {
  if (part.what === "quiet") return quiet(part.ms);
  if (part.what === "music") return holdTune(part.seconds);
  if (part.what === "beep") return lineTone([1000], 700, 20, 1);
  if (part.what === "hears") return quiet(0);
  const { made } = TALKERS[part.by];
  const words = part.words.split(" ");
  const endsAt = words.map((_, at) => madeSpeech(words.slice(0, at + 1).join(" "), made).length / RATE);
  const sound = madeSpeech(part.words, made);
  fs.writeFileSync(place(`voices/${String(number)}.pcm`), sound);
  fs.writeFileSync(place(`voices/${String(number)}.json`), JSON.stringify({ words, endsAt }));
  return sound;
}

function nameOf(part: Part): string {
  if (part.what === "says") return `says ${part.words}`;
  return part.what === "hears" ? "listens" : part.what;
}

async function keysIn({ sound, rate }: Turn): Promise<string> {
  const { createOldKeyReader } = await import("./hold-line.ts");
  let keys = "";
  const pcm = new Int16Array(new Uint8Array(fs.readFileSync(sound)).buffer);
  createOldKeyReader((key) => {
    keys += key;
  })(concatPcm16([resamplePcm16(pcm, rate, RATE), quiet(100)]));
  return keys;
}

process.stderr.write(`BLUEBOX_AUDIO ${String(RATE)}\n`);
process.on("SIGTERM", () => process.exit(0));
fs.mkdirSync(place("voices"), { recursive: true });
const { ringsMs, isPickedUp, parts } = JSON.parse(fs.readFileSync(place("plan.json"), "utf8")) as Plan;
const sounds = parts.map(soundOf);
const crackle = chance(7);
const startedAt = performance.now();
let playing = quiet(0);
let at = 0;
let sent = 0;

async function carryTheSound(): Promise<never> {
  for (;;) {
    const owed = Math.floor(((performance.now() - startedAt) * RATE) / 1000) - sent;
    const piece = Float32Array.from({ length: owed }, (_, i) => ((playing[at + i] ?? 0) + (crackle() - 0.5) * 24) / 32_768);
    at += owed;
    sent += owed;
    process.stdout.write(new Uint8Array(piece.buffer));
    await pause(TICK_MS);
  }
}

const isOn = () => has("on-the-line");

async function listen(taken: number): Promise<number> {
  const isOver = () => turns().length > taken && !has("speaking") && Date.now() - (turns().at(-1)?.to ?? 0) > TURN_IS_OVER_MS;
  if (!(await until(() => !isOn() || isOver(), LONGEST_WAIT_MS))) log("heard nothing");
  const heard = turns();
  for (const turn of heard.slice(taken)) {
    const keys = await keysIn(turn);
    log(keys === "" ? "heard Bluebox talk" : `heard the key ${keys}`);
  }
  return heard.length;
}

async function takeTheCall(): Promise<void> {
  fs.writeFileSync(place("picked-up"), "");
  log("picks up");
  let taken = 0;
  for (const [number, part] of parts.entries()) {
    if (!isOn()) return;
    if (part.what !== "quiet") log(nameOf(part));
    if (part.what === "hears") {
      taken = await listen(taken);
      continue;
    }
    playing = sounds[number] ?? quiet(0);
    at = 0;
    await until(() => !isOn() || at >= playing.length);
  }
  if (await until(() => !isOn(), STAYS_ON_MS)) return;
  clear("on-the-line", "picked-up");
  log("the other side hung up");
}

void carryTheSound();
await until(isOn);
log("rings");
if (!(await until(() => !isOn(), ringsMs))) {
  if (isPickedUp) await takeTheCall();
  else {
    clear("on-the-line");
    log("rang out");
  }
}
