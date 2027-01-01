// spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"
import fs from "node:fs";
import path from "node:path";
import { Effect } from "effect";

const pause = (ms: number) => Effect.runPromise(Effect.sleep(`${ms} millis`));
const [folder = "", ...args] = process.argv.slice(2);
const rate = Number(args.at(-1));
const speaking = path.join(folder, "speaking");
const from = Date.now();
fs.writeFileSync(speaking, "");
const parts: Buffer[] = [];
for await (const part of process.stdin as AsyncIterable<Buffer>) parts.push(part);
const bytes = new Uint8Array(Buffer.concat(parts));
const pcm = Int16Array.from(new Float32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4)), (sample) => Math.round(Math.max(-1, Math.min(1, sample)) * 32_767));
await pause(Math.max(0, from + (pcm.length / rate) * 1000 - Date.now()));
const sound = path.join(folder, "voices", `bluebox-${String(from)}.pcm`);
fs.writeFileSync(sound, pcm);
fs.appendFileSync(path.join(folder, "heard"), `${JSON.stringify({ sound, rate, from, to: Date.now() })}\n`);
fs.rmSync(speaking, { force: true });
