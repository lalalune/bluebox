import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SPEAKS_RATE = 16_000;
const WAV_HEADER_BYTES = 44;
const LOOP_SECONDS = 30;

export interface Speaker {
  readonly hz: number;
  readonly rooms: readonly number[];
}

export const ANN: Speaker = { hz: 205, rooms: [650, 1_700, 2_700] };

export function speaks({ hz, rooms }: Speaker, seconds: number): Int16Array<ArrayBuffer> {
  const samples = new Float64Array(Math.round(seconds * SPEAKS_RATE));
  for (const room of rooms) {
    let [last, before] = [0, 0];
    const wide = Math.exp((-Math.PI * 110) / SPEAKS_RATE);
    const turn = 2 * wide * Math.cos((2 * Math.PI * room) / SPEAKS_RATE);
    let phase = 0;
    for (let at = 0; at < samples.length; at += 1) {
      phase += (hz * (1 + 0.06 * Math.sin(at / 2_900))) / SPEAKS_RATE;
      const pulse = phase >= 1 ? 1 : 0;
      phase %= 1;
      const now = pulse + turn * last - wide * wide * before;
      [before, last] = [last, now];
      samples[at] = (samples[at] ?? 0) + now;
    }
  }
  const loudest = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 1);
  return Int16Array.from(samples, (sample) => (12_000 * sample) / loudest);
}

export function wavFile(samples: Int16Array<ArrayBuffer>, rate: number): Buffer {
  const file = Buffer.alloc(WAV_HEADER_BYTES + samples.byteLength);
  file.write("RIFF", 0, "latin1");
  file.writeUInt32LE(file.byteLength - 8, 4);
  file.write("WAVEfmt ", 8, "latin1");
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36, "latin1");
  file.writeUInt32LE(samples.byteLength, 40);
  file.set(new Uint8Array(samples.buffer), WAV_HEADER_BYTES);
  return file;
}

export function microphoneOf(speaker: Speaker): readonly string[] {
  const place = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-microphone-")), "speaks.wav");
  fs.writeFileSync(place, wavFile(speaks(speaker, LOOP_SECONDS), SPEAKS_RATE));
  return ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${place}`];
}
