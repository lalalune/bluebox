import { useSyncExternalStore } from "react";
import { quietly } from "./quietly.ts";

const STORE = "bluebox-sound";
const kept = () => {
  try {
    return localStorage.getItem(STORE) === "off" ? false : null;
  } catch {
    return null;
  }
};
let wish: boolean | null = kept();
let context: AudioContext | null = null;
let out: GainNode | null = null;
const listeners = new Set<() => void>();

const wake = () => {
  if (!context) {
    context = new AudioContext();
    out = context.createGain();
    out.connect(context.createDynamicsCompressor()).connect(context.destination);
  }
  void context.resume();
};

export const sound = {
  get wish() {
    return wish;
  },
  get on() {
    return wish === true;
  },
  set(on: boolean) {
    wish = on;
    quietly(() => (on ? localStorage.removeItem(STORE) : localStorage.setItem(STORE, "off")));
    if (on) wake();
    else void context?.suspend();
    for (const tell of listeners) tell();
  },
  natural() {
    if (wish === null) this.set(true);
    else if (wish) wake();
  },
  audio() {
    return wish && context && out ? { context, out } : null;
  },
  ring(long = 0.4) {
    for (let at = 0; at < long; at += 0.052) {
      tone(1290, 1280, 0.12, 0.05, at, "triangle");
      tone(1612, 1604, 0.1, 0.04, at + 0.026, "triangle");
    }
  },
  thunk() {
    tone(150, 48, 0.16, 0.4);
    tone(1290, 1284, 0.5, 0.02, 0.01, "triangle");
  },
};

function tone(from: number, to: number, long: number, loud: number, at = 0, type: OscillatorType = "sine") {
  const now = sound.audio();
  if (!now) return;
  const start = now.context.currentTime + at;
  const voice = now.context.createOscillator();
  const gain = now.context.createGain();
  voice.type = type;
  voice.frequency.setValueAtTime(from, start);
  voice.frequency.exponentialRampToValueAtTime(to, start + long);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(loud, start + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0008, start + long);
  voice.connect(gain).connect(now.out);
  voice.start(start);
  voice.stop(start + long + 0.02);
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
export const useSound = () => useSyncExternalStore(subscribe, () => wish, () => null);
