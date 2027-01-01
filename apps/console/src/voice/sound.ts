// spec/console/index.md, "Story: Make my own voice in the browser"; spec/console/index.md, "Story: Type words and hear them in my voice"
import { CLOUD_LIMITS } from "@bluebox/core";

export const SOUND_RATE = CLOUD_LIMITS.speechSampleRate;
const AI_MADE = "AI-made speech. A computer said this with a copied voice.";
const TOO_QUIET = 0.004;

export function toPcm(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, index) => {
    const held = Math.max(-1, Math.min(1, sample));
    view.setInt16(index * 2, Math.round(held * (held < 0 ? 32_768 : 32_767)), true);
  });
  return bytes;
}

export function fromPcm(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: Math.floor(bytes.byteLength / 2) }, (_, index) => view.getInt16(index * 2, true) / 32_768);
}

function chunk(name: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(8 + body.length + (body.length % 2));
  bytes.set(new TextEncoder().encode(name));
  new DataView(bytes.buffer).setUint32(4, body.length, true);
  bytes.set(body, 8);
  return bytes;
}

function join(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

export function wavFile(pcm: readonly Uint8Array[], madeByAi: boolean): Blob {
  const text = (words: string) => new TextEncoder().encode(words);
  const format = new Uint8Array(16);
  const view = new DataView(format.buffer);
  view.setUint16(0, 1, true);
  view.setUint16(2, 1, true);
  view.setUint32(4, SOUND_RATE, true);
  view.setUint32(8, SOUND_RATE * 2, true);
  view.setUint16(12, 2, true);
  view.setUint16(14, 16, true);
  const info = join([text("INFO"), chunk("ICMT", text(`${AI_MADE}\0`)), chunk("ISFT", text("Bluebox\0"))]);
  const body = join([text("WAVE"), chunk("fmt ", format), ...(madeByAi ? [chunk("LIST", info)] : []), chunk("data", join(pcm))]);
  return new Blob([chunk("RIFF", body)], { type: "audio/wav" });
}

export function loudness(samples: Float32Array): number {
  return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / Math.max(1, samples.length));
}

export interface Clip {
  readonly file: Blob;
  readonly address: string;
  readonly seconds: number;
  readonly cut: boolean;
  readonly wrong: "short" | "quiet" | null;
}

export async function readClip(recorded: Blob): Promise<Clip> {
  const reader = new OfflineAudioContext(1, 1, SOUND_RATE);
  const sound = await reader.decodeAudioData(await recorded.arrayBuffer());
  const most = CLOUD_LIMITS.voiceClipMostSeconds * SOUND_RATE;
  const mono = new Float32Array(Math.min(sound.length, most));
  for (let side = 0; side < sound.numberOfChannels; side += 1) {
    const heard = sound.getChannelData(side);
    for (let index = 0; index < mono.length; index += 1) {
      mono[index] = (mono[index] ?? 0) + (heard[index] ?? 0) / sound.numberOfChannels;
    }
  }
  const file = wavFile([toPcm(mono)], false);
  const seconds = mono.length / SOUND_RATE;
  return {
    file,
    address: URL.createObjectURL(file),
    seconds,
    cut: sound.length > most + SOUND_RATE,
    wrong: seconds < CLOUD_LIMITS.voiceClipLeastSeconds ? "short" : loudness(mono) < TOO_QUIET ? "quiet" : null,
  };
}
