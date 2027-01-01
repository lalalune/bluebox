export class Sound {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private music: HTMLAudioElement | null = null;
  private voice: HTMLAudioElement | null = null;
  private noise: AudioBuffer | null = null;
  private last = 0;
  on = false;
  waiting = true;

  toggle(on: boolean) {
    this.on = on;
    if (on && !this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      const press = this.ctx.createDynamicsCompressor();
      this.out.connect(press).connect(this.ctx.destination);
      const n = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.5, this.ctx.sampleRate);
      const d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = n;
      this.music = new Audio("/sound/hold-music.m4a");
      this.music.loop = true;
      this.music.volume = 0.16;
    }
    if (this.ctx) void (on ? this.ctx.resume() : this.ctx.suspend());
    if (!on) this.voice?.pause();
    this.hold(this.waiting);
  }
  hold(waiting: boolean) {
    this.waiting = waiting;
    if (!this.music) return;
    if (this.on && waiting) void this.music.play().catch(() => undefined);
    else this.music.pause();
  }
  rest() {
    this.music?.pause();
    this.voice?.pause();
    void this.ctx?.suspend();
  }
  private tone(freq: number, to: number, long: number, loud: number, type: OscillatorType = "sine", late = 0) {
    const { ctx, out } = this;
    if (!ctx || !out || !this.on) return;
    const t = ctx.currentTime + late;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + long);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + long);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + long + 0.02);
  }
  private hiss(freq: number, long: number, loud: number, q = 1) {
    const { ctx, out, noise } = this;
    if (!ctx || !out || !noise || !this.on) return;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(loud, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + long);
    s.connect(f).connect(g).connect(out);
    s.start(0, Math.random() * 0.2, long);
  }
  clunk(hard: number, letters: boolean) {
    const now = performance.now();
    if (now - this.last < 28) return;
    this.last = now;
    const k = Math.min(1, hard), up = 0.92 + Math.random() * 0.2;
    if (letters) { this.tone(118 * up, 42, 0.26, 0.55 * k); this.hiss(260, 0.09, 0.4 * k); }
    this.tone(1240 * up, 1200 * up, 0.16, 0.05 + 0.11 * k); this.tone(2130 * up, 2100 * up, 0.09, 0.07 * k); this.tone(560 * up, 520 * up, 0.12, 0.16 * k);
    this.hiss(3200, 0.03, 0.18 * k);
  }
  bone(hard: number) {
    const now = performance.now();
    if (now - this.last < 40) return;
    this.last = now;
    const k = Math.min(1, hard), up = 0.9 + Math.random() * 0.25;
    this.tone(820 * up, 610 * up, 0.05, 0.3 * k, "triangle"); this.tone(1480 * up, 1200 * up, 0.035, 0.18 * k, "triangle", 0.012); this.hiss(1900, 0.03, 0.3 * k, 2);
  }
  crack() { this.tone(210, 70, 0.22, 0.7); for (let i = 0; i < 5; i++) this.tone(900 - i * 90, 500, 0.05, 0.28 - i * 0.04, "triangle", 0.02 + i * 0.055); this.hiss(1300, 0.12, 0.5, 1.4); }
  swoosh() { this.hiss(900, 0.24, 0.22, 0.7); }
  gulp() { this.tone(300, 70, 0.2, 0.4); this.hiss(420, 0.12, 0.3); }
  ring(long: number) {
    for (let t = 0; t < long; t += 0.052) { this.tone(1290, 1280, 0.12, 0.075, "triangle", t); this.tone(1612, 1604, 0.1, 0.06, "triangle", t + 0.026); }
  }
  ding() { this.tone(1568, 1560, 0.7, 0.13); this.tone(2349, 2340, 0.9, 0.1, "sine", 0.09); }
  busy() { for (let i = 0; i < 3; i++) { this.tone(480, 480, 0.2, 0.12, "square", i * 0.27); this.tone(620, 620, 0.2, 0.08, "square", i * 0.27); } }
  rise() { this.tone(90, 330, 0.5, 0.25, "triangle"); }
  say(file: string | undefined, words = "") {
    this.voice?.pause();
    if (!this.on) return;
    if (!file) return this.mumble(words);
    this.voice = new Audio(file);
    void this.voice.play().catch(() => undefined);
  }
  private mumble(words: string) {
    const parts = words.match(/[aeiouy]+|[.,?!]/gi) ?? [];
    let t = 0.05, high = 190;
    for (const part of parts) {
      if (/[.,?!]/.test(part)) { t += 0.13; high = 190; continue; }
      const f = high * (0.94 + ((part.charCodeAt(0) * 7) % 5) * 0.035);
      this.tone(f, f * 0.93, 0.1, 0.1, "sawtooth", t); this.tone(f * 3.02, f * 2.7, 0.08, 0.05, "triangle", t);
      t += 0.105; high *= 0.985;
    }
  }
  hush() { this.voice?.pause(); }
  destroy() { this.music?.pause(); this.voice?.pause(); void this.ctx?.close(); }
}
