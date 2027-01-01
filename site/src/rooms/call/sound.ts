import { quietly } from "../../quietly.ts";
import { VOICES } from "./script.ts";

export class Sound {
  private ctx: AudioContext | undefined;
  private out: GainNode | undefined;
  private voice: GainNode | undefined;
  private ear: AnalyserNode | undefined;
  private readonly heard = new Uint8Array(1024);
  private readonly files = new Map<string, Promise<ArrayBuffer | undefined>>();
  private readonly clips = new Map<string, AudioBuffer>();
  private playing = new Set<AudioScheduledSourceNode>();
  private silent = true;
  asked = false;

  constructor(private readonly heardOf: () => void = () => undefined) {}

  load() {
    for (const name of VOICES) {
      if (this.files.has(name)) continue;
      this.files.set(name, fetch(`/${name.startsWith("plumber") ? "slide" : "sound"}/${name}.m4a`).then((r) => (r.ok ? r.arrayBuffer() : undefined)).catch(() => undefined));
    }
  }

  wake() {
    if (!this.asked) {
      this.asked = true;
      this.heardOf();
    }
    this.ready();
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }

  ready() {
    if (this.ctx || typeof AudioContext === "undefined") return;
    const ctx = (this.ctx = new AudioContext());
    const squeeze = ctx.createDynamicsCompressor();
    this.out = ctx.createGain();
    this.out.gain.value = this.silent ? 0 : 0.9;
    this.out.connect(squeeze).connect(ctx.destination);
    this.voice = ctx.createGain();
    this.ear = ctx.createAnalyser();
    this.ear.fftSize = 1024;
    this.voice.connect(this.ear);
    this.voice.connect(this.out);
    this.load();
    for (const [name, file] of this.files) {
      void file.then((data) => data && ctx.decodeAudioData(data).then((clip) => this.clips.set(name, clip))).catch(() => undefined);
    }
  }

  mute(silent: boolean) {
    this.silent = silent;
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(silent ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }

  level() {
    if (!this.ear || this.ctx?.state !== "running" || this.playing.size === 0) return -1;
    this.ear.getByteTimeDomainData(this.heard);
    let sum = 0;
    for (const v of this.heard) sum += (v - 128) * (v - 128);
    return Math.min(1, Math.sqrt(sum / this.heard.length) / 34);
  }

  wave(into: Float32Array) {
    const { ear, heard } = this;
    if (!ear || this.ctx?.state !== "running" || this.playing.size === 0) return false;
    ear.getByteTimeDomainData(heard);
    let top = 6;
    for (const v of heard) top = Math.max(top, Math.abs(v - 128));
    const spare = heard.length >> 2;
    let from = 0;
    while (from < spare && !(heard[from] < 128 && heard[from + 1] >= 128)) from++;
    if (from === spare) from = 0;
    const each = (heard.length - spare) / into.length;
    for (let i = 0; i < into.length; i++) {
      const at = from + Math.floor(i * each);
      const wide = Math.ceil(each) + 3;
      let sum = 0;
      for (let k = 0; k < wide; k++) sum += heard[Math.min(heard.length - 1, at + k)] - 128;
      into[i] = sum / wide / top;
    }
    return true;
  }

  hush() {
    for (const one of this.playing) {
      quietly(() => one.stop());
    }
    this.playing.clear();
  }

  private keep(node: AudioScheduledSourceNode) {
    this.playing.add(node);
    node.onended = () => this.playing.delete(node);
  }

  play(name: string, from = 0, to?: number, loud = 1) {
    const { ctx, voice } = this;
    const clip = this.clips.get(name);
    if (!this.asked || !ctx || !voice || !clip) return;
    const node = ctx.createBufferSource();
    node.buffer = clip;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const length = (to ?? clip.duration) - from;
    gain.gain.setValueAtTime(from > 0 ? 0 : loud, now);
    gain.gain.linearRampToValueAtTime(loud, now + 0.012);
    gain.gain.setValueAtTime(loud, now + Math.max(0.02, length - 0.06));
    gain.gain.linearRampToValueAtTime(0, now + length);
    node.connect(gain).connect(voice);
    node.start(now, from, length);
    this.keep(node);
  }

  private tone(freq: number, to: number, at: number, length: number, loud: number, type: OscillatorType = "sine") {
    const { ctx, out } = this;
    if (!this.asked || !ctx || !out) return;
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(loud, t + 0.008);
    gain.gain.setValueAtTime(loud, t + length * 0.7);
    gain.gain.linearRampToValueAtTime(0, t + length);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + length + 0.02);
    this.keep(osc);
  }

  private noise(length: number, loud: number, freq: number, q: number) {
    const { ctx, out } = this;
    if (!this.asked || !ctx || !out) return;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = loud;
    node.connect(filter).connect(gain).connect(out);
    node.start();
    this.keep(node);
  }

  ring(length: number) {
    this.tone(440, 440, 0, length, 0.09);
    this.tone(480, 480, 0, length, 0.09);
  }
  swoosh() {
    this.noise(0.26, 0.7, 700, 0.8);
  }
  crunch() {
    this.noise(0.28, 1.6, 900, 0.7);
    this.tone(120, 38, 0, 0.26, 0.6);
  }
  thud() {
    this.tone(96, 44, 0, 0.13, 0.32);
  }
  boing() {
    this.tone(420, 90, 0, 0.42, 0.16, "triangle");
  }
  click() {
    this.noise(0.05, 0.9, 2400, 1.4);
    this.tone(480, 480, 0.12, 0.2, 0.1);
    this.tone(620, 620, 0.12, 0.2, 0.1);
  }
  ding() {
    this.tone(880, 880, 0, 0.5, 0.14);
    this.tone(1318, 1318, 0.09, 0.9, 0.14);
  }

  close() {
    this.hush();
    void this.ctx?.close();
    this.ctx = undefined;
  }
}
