// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { Effect } from "effect";

interface Order {
  readonly type: string;
  readonly id: string;
  readonly text: string;
  readonly rate: number;
  readonly pcm: string;
  readonly onlyIfQuiet?: boolean;
  readonly waitForQuiet?: boolean;
}

interface Speech {
  readonly order: Order;
  readonly parts: Buffer[];
  isWhole: boolean;
  isDropped: boolean;
}

const pause = (ms: number) => Effect.runPromise(Effect.sleep(`${ms} millis`));
const RATE = 8_000;
const PIECE_BYTES = (RATE / 10) * 4;
const TALKS_ABOVE = 0.01;
const TALKED_JUST_NOW_MS = 380;
const LOOK_MS = 10;

const args = process.argv.slice(2);
const valueOf = (name: string) => args[args.indexOf(name) + 1] ?? "";
const tapBin = valueOf("--tap-bin");
const tell = (event: Readonly<Record<string, unknown>>) => process.stdout.write(`${JSON.stringify(event)}\n`);
const speeches: Speech[] = [];
let isSpeaking = false;
let talkedAt = Number.NEGATIVE_INFINITY;
let waiting: Buffer = Buffer.alloc(0);

async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await pause(LOOK_MS);
}

function isTalking(): boolean {
  return performance.now() - talkedAt < TALKED_JUST_NOW_MS;
}

async function isTalkedOver({ onlyIfQuiet = false, waitForQuiet = false }: Order): Promise<boolean> {
  if (!isTalking() || (!waitForQuiet && !onlyIfQuiet)) return false;
  if (waitForQuiet) await until(() => !isTalking());
  return true;
}

async function play({ order, parts }: Speech, isWhole: () => boolean): Promise<void> {
  const speaker = spawn(path.join(path.dirname(tapBin), "bluebox-audio-route"), ["--far-end", valueOf("--output-device"), String(order.rate)], {
    stdio: ["pipe", "ignore", "inherit"],
  });
  const isSaid = new Promise((resolve) => speaker.once("exit", resolve));
  for (let part = 0; ; part += 1) {
    await until(() => isWhole() || parts.length > part);
    const pcm = parts[part];
    if (pcm === undefined) break;
    const samples = new Int16Array(new Uint8Array(pcm).buffer, 0, Math.floor(pcm.length / 2));
    speaker.stdin.write(new Uint8Array(Float32Array.from(samples, (sample) => sample / 32_768).buffer));
  }
  speaker.stdin.end();
  await isSaid;
}

async function speak(speech: Speech): Promise<void> {
  const { order, parts } = speech;
  const { id, text } = order;
  await until(() => speech.isWhole || speech.isDropped || parts.length > 0);
  if (speech.isDropped || (await isTalkedOver(order))) {
    tell({ type: "unsaid", id, text });
  } else if (parts.length === 0) {
    tell({ type: "error", stage: "speak", id, text, detail: "No sound came for this sentence" });
  } else {
    isSpeaking = true;
    tell({ type: "sounding", id, text });
    await play(speech, () => speech.isWhole);
    isSpeaking = false;
    tell({ type: "spoke", id, text });
  }
}

const tap = spawn(tapBin, [], { stdio: ["ignore", "pipe", "inherit"] });
tap.stdout.on("data", (part: Buffer) => {
  waiting = Buffer.concat([waiting, part]);
  for (; waiting.length >= PIECE_BYTES; waiting = waiting.subarray(PIECE_BYTES)) {
    const piece = new Uint8Array(waiting.subarray(0, PIECE_BYTES));
    if (new Float32Array(piece.buffer).some((sample) => Math.abs(sample) > TALKS_ABOVE)) talkedAt = performance.now();
    if (!isSpeaking) tell({ type: "line", rate: RATE, sound: Buffer.from(piece).toString("base64") });
  }
});
process.on("SIGTERM", () => {
  tap.kill("SIGTERM");
  process.exit(0);
});
createInterface({ input: process.stdin }).on("line", (row) => {
  const order = JSON.parse(row) as Order;
  if (order.type === "speak") speeches.push({ order, parts: [], isWhole: false, isDropped: false });
  const speech = speeches.find((one) => one.order.id === order.id);
  if (speech === undefined) return;
  if (order.type === "sound") speech.parts.push(Buffer.from(order.pcm, "base64"));
  if (order.type === "said") speech.isWhole = true;
  if (order.type === "drop") speech.isDropped = true;
});
tell({ type: "ready" });
for (let number = 0; ; number += 1) {
  await until(() => speeches.length > number);
  const speech = speeches[number];
  if (speech !== undefined) await speak(speech);
}
