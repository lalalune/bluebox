// spec/console/index.md, "Story: Make my own voice in the browser"
import { CLOUD_LIMITS } from "@bluebox/core";
import { askBeforeLeaving } from "./leaving.ts";
import { loudness, readClip, type Clip } from "./sound.ts";
import { createStore } from "./store.ts";

export type Trouble = "blocked" | "missing" | "taken" | "unable" | "unreadable" | "large";
export type Hint = "waking" | "start" | "good" | "louder" | "noisy" | "ending";

export interface Ready extends Clip {
  readonly sentenceId: string;
}

export type Recording =
  | { readonly at: "idle" }
  | { readonly at: "asking" }
  | { readonly at: "recording"; readonly seconds: number; readonly level: number; readonly hint: Hint }
  | { readonly at: "reading" }
  | { readonly at: "ready"; readonly clip: Ready }
  | { readonly at: "trouble"; readonly trouble: Trouble };

const LOOK_EVERY_MS = 200;
const MOST = CLOUD_LIMITS.voiceClipMostSeconds;
const LARGEST_FILE_BYTES = 60_000_000;
const QUIET = 0.012;
const NOISY = 0.03;

const WHY: Readonly<Record<string, Trouble>> = {
  NotAllowedError: "blocked",
  SecurityError: "blocked",
  NotFoundError: "missing",
  OverconstrainedError: "missing",
  NotReadableError: "taken",
  AbortError: "taken",
};

let turn = 0;
let stopNow: () => void = () => undefined;

export const recording = createStore<Recording>({ at: "idle" }, () => {
  if (recording.get().at !== "ready") forgetRecording();
});

function show(next: Recording): void {
  askBeforeLeaving("recording", next.at === "recording" || next.at === "reading" || (next.at === "ready" && next.clip.wrong === null));
  recording.show(next);
}

function asPhone(kind: "auto" | "playback" | "play-and-record"): void {
  if ("audioSession" in navigator) Object.assign(navigator.audioSession as object, { type: kind });
}

export function forgetRecording(): void {
  turn += 1;
  stopNow();
  stopNow = () => undefined;
  const last = recording.get();
  if (last.at === "ready") URL.revokeObjectURL(last.clip.address);
  if (last.at !== "idle") show({ at: "idle" });
}

export function hintFor(levels: readonly number[], seconds: number): Hint {
  if (MOST - seconds <= 15) return "ending";
  if (seconds < 1.5) return "start";
  const lately = levels.slice(-15);
  const [loudest, calmest] = [Math.max(...lately), Math.min(...lately)];
  if (loudest < QUIET) return "louder";
  return lately.length === 15 && calmest > NOISY && loudest < calmest * 3 ? "noisy" : "good";
}

async function read(sound: Blob, sentenceId: string, mine: number): Promise<void> {
  show({ at: "reading" });
  const clip = await readClip(sound).catch(() => null);
  if (mine !== turn) {
    if (clip !== null) URL.revokeObjectURL(clip.address);
    return;
  }
  show(clip === null ? { at: "trouble", trouble: "unreadable" } : { at: "ready", clip: { ...clip, sentenceId } });
}

export function readFile(file: File, sentenceId: string): void {
  forgetRecording();
  if (file.size > LARGEST_FILE_BYTES) {
    show({ at: "trouble", trouble: "large" });
    return;
  }
  void read(file, sentenceId, turn);
}

export async function startRecording(sentenceId: string): Promise<void> {
  forgetRecording();
  const mine = turn;
  if (typeof MediaRecorder === "undefined" || !("mediaDevices" in navigator)) {
    show({ at: "trouble", trouble: "unable" });
    return;
  }
  show({ at: "asking" });
  asPhone("play-and-record");
  const context = new AudioContext();
  const close = (stream?: MediaStream) => {
    for (const track of stream?.getTracks() ?? []) track.stop();
    void context.close();
    asPhone("auto");
  };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true },
    });
  } catch (cause) {
    close();
    if (mine === turn) {
      show({ at: "trouble", trouble: (cause instanceof DOMException ? WHY[cause.name] : undefined) ?? "unable" });
    }
    return;
  }
  if (mine !== turn) {
    close(stream);
    return;
  }

  const meter = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(meter);
  void context.resume();
  const heard = new Float32Array(meter.fftSize);
  const levels: number[] = [];
  const parts: Blob[] = [];
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 192_000 });
  let soundSince: number | undefined;
  recorder.ondataavailable = ({ data }) => {
    parts.push(data);
    if (data.size > 0) soundSince ??= performance.now();
    if (recorder.state !== "recording" || soundSince === undefined) return;
    meter.getFloatTimeDomainData(heard);
    levels.push(loudness(heard));
    const seconds = (performance.now() - soundSince) / 1000;
    if (seconds >= MOST) {
      recorder.stop();
      return;
    }
    show({ at: "recording", seconds, level: Math.min(1, (levels.at(-1) ?? 0) * 7), hint: hintFor(levels, seconds) });
  };
  recorder.onstop = () => {
    close(stream);
    if (mine === turn) void read(new Blob(parts, { type: recorder.mimeType }), sentenceId, mine);
  };
  stopNow = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  recorder.start(LOOK_EVERY_MS);
  show({ at: "recording", seconds: 0, level: 0, hint: "waking" });
}

export function stopRecording(): void {
  stopNow();
}
