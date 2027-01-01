// spec/call/talk.md, "Story: Talk in a call like somebody who listens"
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { Duration, Effect } from "effect";

const [dir = "", ...args] = process.argv.slice(2);
const pause = (ms: number) => Effect.runPromise(Effect.sleep(Duration.millis(ms)));
const place = (name: string) => path.join(dir, name);
const has = (name: string) => fs.existsSync(place(name));
const tell = (event: Readonly<Record<string, unknown>>) => process.stdout.write(`${JSON.stringify(event)}\n`);

interface Order {
  readonly type: string;
  readonly id?: string;
  readonly text?: string;
  readonly onlyIfQuiet?: boolean;
  readonly waitForQuiet?: boolean;
}
interface Speech {
  readonly order: Order;
  hasSound: boolean;
  isWhole: boolean;
  isDropped: boolean;
  hasBegun: boolean;
}

const speeches: Speech[] = [];
const isHosted = args.includes("--bridge");

async function until(ready: () => boolean): Promise<void> {
  while (!ready()) await pause(5);
}

async function playToTheEnd(speech: Speech): Promise<void> {
  speech.hasBegun = true;
  fs.appendFileSync(place("said"), `${JSON.stringify(speech.order)}\n`);
  if (isHosted) tell({ type: "sounding", id: speech.order.id, text: speech.order.text });
  await until(() => speech.isWhole);
  await pause(300);
  if (has("slow-voice")) await pause(Number(fs.readFileSync(place("slow-voice"), "utf8")) * 1000);
}

async function isTalkedOver(speech: Speech): Promise<boolean> {
  const { onlyIfQuiet = false, waitForQuiet = false } = speech.order;
  if (!has("talking") || (!waitForQuiet && !onlyIfQuiet)) return false;
  if (!waitForQuiet) return true;
  await until(() => !has("talking") || speech.isDropped);
  await pause(120);
  return true;
}

async function speakInOrder(): Promise<void> {
  for (let at = 0; ; at += 1) {
    await until(() => speeches.length > at);
    const speech = speeches[at];
    if (speech === undefined) continue;
    const { id, text } = speech.order;
    await until(() => speech.hasSound || speech.isWhole || speech.isDropped);
    if (speech.isDropped || (await isTalkedOver(speech))) {
      speech.hasBegun = true;
      tell({ type: "unsaid", id, text });
    } else if (!speech.hasSound) {
      speech.hasBegun = true;
      tell({ type: "error", stage: "speak", id, text, detail: "No sound came for this sentence" });
    } else {
      await playToTheEnd(speech);
      tell(isHosted ? { type: "spoke", id, text } : { type: "spoke", text: "" });
    }
  }
}

function takeOrder(order: Order): void {
  if (order.type === "speak") {
    speeches.push({ order, hasSound: !isHosted, isWhole: !isHosted, isDropped: false, hasBegun: false });
    return;
  }
  const speech = speeches.find((one) => one.order.id === order.id);
  if (speech === undefined) return;
  if (order.type === "sound") speech.hasSound = true;
  else if (order.type === "said") speech.isWhole = true;
  else if (order.type === "drop") speech.isDropped ||= !speech.hasBegun;
}

function passOnWhatTheySaid(): void {
  if (!has("caller-says")) return;
  const words = fs.readFileSync(place("caller-says"));
  tell(isHosted ? { type: "utterance", audioMs: 900, quietMs: 390, wav: words.toString("base64") } : { type: "heard", audioMs: 900, text: words.toString("utf8") });
  fs.rmSync(place("caller-says"));
}

process.on("SIGTERM", () => undefined);
fs.writeFileSync(place("bridge-args"), `${args.join(" ")}\n`);
fs.writeFileSync(place("bridge-env"), Object.entries(process.env).map(([name, value = ""]) => `${name}=${value}\n`).join(""));
createInterface({ input: process.stdin }).on("line", (line) => takeOrder(JSON.parse(line) as Order));
void speakInOrder();
tell({ type: "ready" });
await pause(500);
while (fs.existsSync(dir)) {
  passOnWhatTheySaid();
  if (fs.existsSync(dir)) fs.appendFileSync(place("events.log"), "speaking\n");
  await pause(50);
}
process.exit(0);
