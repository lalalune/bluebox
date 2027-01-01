import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect } from "effect";
import { PORTS, SERVICE } from "./town.ts";
import { thinOut, wordsHeard, type Voice } from "./whole-call-words.ts";

type Part =
  | { readonly what: "quiet"; readonly ms: number }
  | { readonly what: "says"; readonly words: string; readonly by: "desk" | "menu" | "announcer" }
  | { readonly what: "music"; readonly seconds: number }
  | { readonly what: "beep" }
  | { readonly what: "hears" };

export interface OtherSide {
  readonly ringsMs: number;
  readonly isPickedUp: boolean;
  readonly parts: readonly Part[];
}

const PRETEND_MAC = path.resolve(import.meta.dirname, "../../../packages/cli/test/pretend-mac.ts");
const LOOKS = 240;
const LINE_RATE = 8_000;
const OF_THE_LAST_CALL = ["events", "call-window", "on-the-line", "picked-up", "speaking", "heard", "voices"];

function samplesIn(file: Buffer): Int16Array {
  return new Int16Array(new Uint8Array(file).buffer, 0, Math.floor(file.length / 2));
}

export function readRecording(wav: Buffer): { readonly samples: Int16Array; readonly rate: number } {
  return { samples: samplesIn(wav.subarray(wav.indexOf("data", 12, "latin1") + 8)), rate: wav.readUInt32LE(24) };
}

export class PretendHome {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-whole-call-"));
  readonly address = `http://127.0.0.1:${String(PORTS.bluebox)}`;
  #program: ChildProcess | undefined;
  #output = "";
  #voices: readonly Voice[] = [];

  get output(): string {
    return this.#output;
  }

  async wake(): Promise<void> {
    const env = { ...process.env, BLUEBOX_CLOUD: SERVICE };
    const program = spawn(process.execPath, [PRETEND_MAC, this.dir, "serve", "--port", String(PORTS.bluebox)], { env, stdio: ["ignore", "pipe", "pipe"] });
    this.#program = program;
    for (const stream of [program.stdout, program.stderr]) stream.on("data", (part: Buffer) => (this.#output += part.toString("utf8")));
    for (let look = 0; look < LOOKS; look += 1) {
      const isUp = await fetch(`${this.address}/health`).then(({ ok }) => ok).catch(() => false);
      if (isUp) return;
      await Effect.runPromise(Effect.sleep("250 millis"));
    }
    throw new Error(`The program at home did not start.\n${this.#output}`);
  }

  async sleep(): Promise<void> {
    const program = this.#program;
    if (program !== undefined && program.exitCode === null && program.signalCode === null) {
      const ended = new Promise<void>((resolve) => program.once("exit", () => resolve()));
      program.kill("SIGTERM");
      await ended;
    }
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  read(name: string): string {
    const file = path.join(this.dir, name);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
  }

  key(): string {
    return (JSON.parse(this.read("bluebox/cloud-key.json")) as { readonly key: string }).key;
  }

  letNextCallGo(other: OtherSide): void {
    for (const name of OF_THE_LAST_CALL) fs.rmSync(path.join(this.dir, name), { recursive: true, force: true });
    this.#voices = [];
    fs.writeFileSync(path.join(this.dir, "plan.json"), JSON.stringify(other));
  }

  events(): readonly string[] {
    return this.read("events").split("\n").filter((row) => row !== "");
  }

  lineIsOpen(): boolean {
    return ["on-the-line", "call-window"].some((name) => fs.existsSync(path.join(this.dir, name)));
  }

  closeTheLine(): void {
    for (const name of ["on-the-line", "call-window", "picked-up"]) fs.rmSync(path.join(this.dir, name), { force: true });
  }

  wordsIn(samples: Int16Array, rate: number): string {
    const folder = path.join(this.dir, "voices");
    const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((file) => file.endsWith(".json")) : [];
    if (files.length > this.#voices.length) {
      this.#voices = files.map((file) => ({
        ...(JSON.parse(fs.readFileSync(path.join(folder, file), "utf8")) as Omit<Voice, "thin">),
        thin: thinOut(samplesIn(fs.readFileSync(path.join(folder, file.replace(/json$/, "pcm")))), LINE_RATE),
      }));
    }
    return wordsHeard(samples, rate, this.#voices);
  }
}
