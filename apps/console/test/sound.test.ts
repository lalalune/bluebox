// spec/console/index.md, "Story: Make my own voice in the browser"; spec/console/index.md, "Story: Type words and hear them in my voice"
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { hintFor } from "../src/voice/recorder.ts";
import { fromPcm, loudness, toPcm, wavFile } from "../src/voice/sound.ts";

describe("Sound made in the page", () => {
  test("samples keep their value as 16-bit sound, and louder than loud is held at the edge", () => {
    const bytes = toPcm(Float32Array.from([0, 0.5, -0.5, 1, -1, 3, -3]));
    expect(bytes).toHaveLength(14);
    const back = fromPcm(bytes);
    for (const [index, wanted] of [0, 0.5, -0.5, 1, -1, 1, -1].entries()) expect(back[index]).toBeCloseTo(wanted, 3);
    expect(fromPcm(bytes.subarray(2, 5))).toHaveLength(1);
  });

  test("only a file with a copied voice says that AI made it, and the sizes inside are right", async () => {
    const parts = [new Uint8Array([1, 0]), new Uint8Array([2, 0, 3, 0])];
    for (const madeByAi of [true, false]) {
      const file = wavFile(parts, madeByAi);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = new TextDecoder("latin1").decode(bytes);
      expect(new DataView(bytes.buffer).getUint32(4, true)).toBe(bytes.length - 8);
      expect(text.includes("AI-made speech")).toBe(madeByAi);
      const data = text.indexOf("data");
      expect(new DataView(bytes.buffer).getUint32(data + 4, true)).toBe(6);
      expect([...bytes.slice(data + 8)]).toEqual([1, 0, 2, 0, 3, 0]);
    }
  });

  test("both example sounds on the first page say inside that AI made them, in the same words as a saved file", async () => {
    const [note] = /AI-made speech\.[^\0]*/.exec(new TextDecoder("latin1").decode(await wavFile([], true).arrayBuffer())) ?? [];
    for (const name of ["example-original.wav", "example-copy.wav"]) {
      const text = fs.readFileSync(path.resolve(import.meta.dirname, "../public", name), "latin1");
      expect(text.slice(0, text.indexOf("data")), name).toContain(`ICMT`);
      expect(text.slice(0, text.indexOf("data")), name).toContain(note);
    }
  });

  test("every sound that a page plays is there when the pages are published, and no other one", () => {
    const home = path.resolve(import.meta.dirname, "..");
    const pages = fs.globSync("src/**/*.{ts,tsx}", { cwd: home }).map((file) => fs.readFileSync(path.join(home, file), "utf8"));
    const played = pages.flatMap((page) => [...page.matchAll(/["'`]\/([\w-]+\.wav)["'`]/g)].map(([, sound]) => sound));
    expect(fs.globSync("*.wav", { cwd: path.join(home, "public") }).sort()).toEqual([...new Set(played)].sort());
  });

  test("the hint follows what the microphone hears", () => {
    const speech = Array.from({ length: 15 }, (_, index) => (index % 4 === 0 ? 0.002 : 0.08));
    expect(hintFor([0.1], 0.4)).toBe("start");
    expect(hintFor(speech, 10)).toBe("good");
    expect(hintFor(speech.map((level) => level / 20), 10)).toBe("louder");
    expect(hintFor(speech.map(() => 0.05), 10)).toBe("noisy");
    expect(hintFor(speech, 76)).toBe("ending");
    expect(loudness(new Float32Array(0))).toBe(0);
  });
});
