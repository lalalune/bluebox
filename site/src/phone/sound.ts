import { sound as house } from "../sound.ts";

const ROWS = [697, 770, 852, 941];
const COLUMNS = [1209, 1336, 1477];
const KEYS = "123456789*0#";

export const notesOf = (key: string): readonly [number, number] => {
  const at = Math.max(0, KEYS.indexOf(key));
  return [ROWS[Math.floor(at / 3)], COLUMNS[at % 3]];
};

export interface Sound {
  tone(key: string, seconds?: number): void;
  press(key: string): () => void;
  say(file: string): Promise<number>;
  warm(files: readonly string[]): void;
  shred(after: number): void;
  clack(after: number, bounces: readonly number[]): void;
  creak(after: number): void;
  snore(): void;
  click(): void;
  busy(): void;
  hush(): void;
  level(): number;
  close(): void;
}

export function makeSound(): Sound | null {
  const heardBy = house.audio();
  if (!heardBy) return null;
  const { context, out } = heardBy;
  const ear = context.createAnalyser();
  ear.fftSize = 512;
  ear.connect(out);
  const heard = new Float32Array(ear.fftSize);
  const files = new Map<string, Promise<AudioBuffer>>();
  const load = (file: string) => {
    let known = files.get(file);
    if (!known) {
      known = fetch(`/sound/${file}.m4a`).then((answer) => answer.arrayBuffer()).then((bytes) => context.decodeAudioData(bytes));
      files.set(file, known);
    }
    return known;
  };
  const playing = new Set<AudioScheduledSourceNode>();
  const keep = (node: AudioScheduledSourceNode) => {
    playing.add(node);
    node.onended = () => playing.delete(node);
  };
  let round = 0;

  const beep = (hertz: number, from: number, seconds: number, loud: number, to: AudioNode = out) => {
    const voice = context.createOscillator();
    const gain = context.createGain();
    voice.frequency.value = hertz;
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(loud, from + 0.006);
    gain.gain.setValueAtTime(loud, from + seconds - 0.02);
    gain.gain.linearRampToValueAtTime(0, from + seconds);
    voice.connect(gain).connect(to);
    voice.start(from);
    voice.stop(from + seconds + 0.02);
    return voice;
  };
  const noise = (seconds: number) => {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource();
    source.buffer = buffer;
    return source;
  };

  return {
    tone(key, seconds = 0.17) {
      void context.resume();
      for (const hertz of notesOf(key)) beep(hertz, context.currentTime, seconds, 0.11);
    },
    press(key) {
      const running = context.state === "running";
      void context.resume();
      const from = context.currentTime;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, from);
      gain.gain.linearRampToValueAtTime(0.11, from + 0.005);
      gain.connect(out);
      const voices = notesOf(key).map((hertz) => {
        const voice = context.createOscillator();
        voice.frequency.value = hertz;
        voice.connect(gain);
        voice.start(from);
        return voice;
      });
      let over = false;
      return () => {
        if (over) return;
        over = true;
        const stop = () => {
          const at = Math.max(context.currentTime, from + (running ? 0.12 : 0.17));
          gain.gain.setValueAtTime(0.11, at);
          gain.gain.linearRampToValueAtTime(0, at + 0.02);
          for (const voice of voices) voice.stop(at + 0.03);
        };
        if (context.state === "running") stop();
        else void context.resume().then(stop, stop);
      };
    },
    async say(file) {
      const mine = round;
      const buffer = await load(file);
      if (mine !== round) return 0;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(ear);
      source.start();
      keep(source);
      return buffer.duration;
    },
    warm(names) {
      for (const name of names) load(name).catch(() => files.delete(name));
    },
    shred(after) {
      const at = context.currentTime + after;
      for (const [hertz, loud] of [[96, 0.07], [193, 0.045]] as const) {
        const motor = context.createOscillator();
        const gain = context.createGain();
        motor.type = "sawtooth";
        motor.frequency.setValueAtTime(hertz * 0.55, at);
        motor.frequency.linearRampToValueAtTime(hertz, at + 0.16);
        motor.frequency.setValueAtTime(hertz, at + 1.45);
        motor.frequency.linearRampToValueAtTime(hertz * 0.4, at + 1.75);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(loud, at + 0.05);
        gain.gain.setValueAtTime(loud, at + 1.45);
        gain.gain.linearRampToValueAtTime(0, at + 1.75);
        motor.connect(gain).connect(ear);
        motor.start(at);
        motor.stop(at + 1.8);
        keep(motor);
      }
      const paper = noise(1.5);
      const band = context.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.value = 3200;
      band.Q.value = 0.7;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, at + 0.12);
      for (let i = 0; i < 26; i++) gain.gain.linearRampToValueAtTime(i % 2 ? 0.05 : 0.2, at + 0.14 + i * 0.05);
      gain.gain.linearRampToValueAtTime(0, at + 1.6);
      paper.connect(band).connect(gain).connect(ear);
      paper.start(at + 0.1);
      keep(paper);
    },
    clack(after, bounces) {
      [0, ...bounces].forEach((later, i) => {
        const at = context.currentTime + after + later;
        const loud = 0.5 / (1 + i * 0.9);
        for (const [hertz, part, long] of [[410 + i * 30, 1, 0.07], [1130 + i * 60, 0.55, 0.035], [2300, 0.3, 0.018]] as const) {
          const bone = context.createOscillator();
          const gain = context.createGain();
          bone.type = "triangle";
          bone.frequency.setValueAtTime(hertz * 1.25, at);
          bone.frequency.exponentialRampToValueAtTime(hertz, at + 0.012);
          gain.gain.setValueAtTime(loud * part, at);
          gain.gain.exponentialRampToValueAtTime(0.0008, at + long);
          bone.connect(gain).connect(ear);
          bone.start(at);
          bone.stop(at + long + 0.02);
          keep(bone);
        }
      });
    },
    creak(after) {
      const at = context.currentTime + after;
      const door = context.createOscillator();
      const band = context.createBiquadFilter();
      const gain = context.createGain();
      door.type = "sawtooth";
      door.frequency.setValueAtTime(34, at);
      door.frequency.linearRampToValueAtTime(71, at + 0.2);
      door.frequency.linearRampToValueAtTime(48, at + 0.34);
      band.type = "bandpass";
      band.Q.value = 7;
      band.frequency.setValueAtTime(900, at);
      band.frequency.linearRampToValueAtTime(1700, at + 0.3);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.32, at + 0.03);
      gain.gain.linearRampToValueAtTime(0, at + 0.36);
      door.connect(band).connect(gain).connect(ear);
      door.start(at);
      door.stop(at + 0.4);
      keep(door);
    },
    snore() {
      for (let i = 0; i < 4; i++) {
        const at = context.currentTime + 0.5 + i * 3.4;
        const breath = noise(2.6);
        const band = context.createBiquadFilter();
        band.type = "bandpass";
        band.Q.value = 3;
        band.frequency.setValueAtTime(150, at);
        band.frequency.linearRampToValueAtTime(330, at + 1.1);
        band.frequency.linearRampToValueAtTime(700, at + 1.5);
        band.frequency.linearRampToValueAtTime(420, at + 2.6);
        const gain = context.createGain();
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.5, at + 0.9);
        gain.gain.linearRampToValueAtTime(0.02, at + 1.25);
        gain.gain.linearRampToValueAtTime(0.1, at + 1.7);
        gain.gain.linearRampToValueAtTime(0, at + 2.6);
        const rattle = context.createOscillator();
        rattle.type = "sawtooth";
        rattle.frequency.value = 27;
        const depth = context.createGain();
        depth.gain.setValueAtTime(0.32, at);
        depth.gain.linearRampToValueAtTime(0, at + 1.25);
        rattle.connect(depth).connect(gain.gain);
        rattle.start(at);
        rattle.stop(at + 1.3);
        breath.connect(band).connect(gain).connect(ear);
        breath.start(at);
        keep(breath);
        keep(rattle);
      }
    },
    click() {
      beep(180, context.currentTime, 0.03, 0.25);
      beep(90, context.currentTime + 0.05, 0.04, 0.3);
    },
    busy() {
      for (let i = 0; i < 4; i++) {
        const at = context.currentTime + 0.1 + i * 0.5;
        for (const hertz of [480, 620]) keep(beep(hertz, at, 0.25, 0.06, ear));
      }
    },
    hush() {
      round++;
      for (const node of playing) node.stop();
      playing.clear();
    },
    level() {
      ear.getFloatTimeDomainData(heard);
      let sum = 0;
      for (const each of heard) sum += each * each;
      return Math.min(1, Math.sqrt(sum / heard.length) * 5);
    },
    close() {
      this.hush();
      ear.disconnect();
    },
  };
}
