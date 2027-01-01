import { BEATS, LONG, SENT, SHOTS, type Line, type Note, type ShotName } from "./film.ts";
import { sound } from "./sound.ts";
import { NEAREST, Stage } from "./stage.ts";

export interface Scene { readonly beat: number; readonly line: Line | null; readonly lineNo: number; readonly pill: string; readonly flags: readonly string[]; readonly note: Note | null; readonly dialed: string; readonly playing: boolean;
  readonly drawn: boolean;
  readonly dim: boolean }
const RUNS = { jaw: { count: 22, base: "/dave/s/jaw*-run-" } } as const;
const END = BEATS.length - 1;
const FIRST: Scene = { beat: 0, line: null, lineNo: 0, pill: "hold", flags: [], note: null, dialed: "", playing: true, drawn: false, dim: false };
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Director {
  scene: Scene = FIRST;
  t = 0;
  calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly stage: Stage | null;
  private readonly tell: () => void;
  private clock = 0;
  private last = 0;
  private next = 0;
  private shot: ShotName = "hold";
  private shotAt = 0;
  private cutAt = -9;
  private run: { name: keyof typeof RUNS; at: number } | null = null;
  private auto = true;
  private going = -1;
  private touched = -9;
  private lit = 0;
  private dark = 0;
  private titled = 1;
  private px = 0; private py = 0; private mx = 0; private my = 0;
  private raf = 0;
  private waited = 0;
  private over = 0;
  private rest = 0;
  private pulse = -9;
  private hit = { at: -9, much: 0 };
  private glow = 0;
  private lamp = 0;
  light(much: number) { this.lamp = much; }
  private step0 = 0;
  private slow = 0; private frames = 0; private spent = 0;
  private visited = false;
  private resting = true;

  constructor(private readonly canvas: HTMLCanvasElement, tell: () => void) {
    this.tell = tell; this.stage = Stage.on(canvas); if (!this.stage) this.scene = { ...FIRST, drawn: true }; 
    this.size(); this.step0 = this.step;
    const o = { passive: true } as const;
    addEventListener("resize", this.size); addEventListener("pointermove", this.move, o);
    addEventListener("wheel", this.touch, o); addEventListener("touchstart", this.touch, o); addEventListener("touchmove", this.touch, o); addEventListener("keydown", this.keys);
    this.raf = requestAnimationFrame(this.frame);
  }
  stop() {
    cancelAnimationFrame(this.raf); removeEventListener("resize", this.size); removeEventListener("pointermove", this.move); removeEventListener("wheel", this.touch); removeEventListener("touchstart", this.touch); removeEventListener("touchmove", this.touch); removeEventListener("keydown", this.keys);
    sound.music(null); sound.hush();
  }
  sleep(on: boolean) {
    this.resting = on; if (on) sound.hush();
    sound.music(on || !this.scene.playing ? null : this.music);
  }
  get works() { return this.stage !== null; }
  retitle() { this.stage?.retitle(); }

  private readonly size = () => {
    this.stage?.resize(this.canvas.clientWidth, this.canvas.clientHeight);
    const { step } = this; if (this.step0 && step !== this.step0) scrollTo({ top: this.scene.beat * step, behavior: "instant" });
    this.step0 = step;
  };
  private readonly move = (e: PointerEvent) => { if (e.pointerType === "touch") return; this.mx = (e.clientX / innerWidth) * 2 - 1; this.my = (e.clientY / innerHeight) * 2 - 1; };
  private readonly touch = () => { this.touched = performance.now(); this.going = -1; };
  private readonly keys = (e: KeyboardEvent) => {
    if (this.resting || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element | null)?.closest?.("input")) return;
    const button = (e.target as Element | null)?.closest?.("button, a"), b = this.scene.beat;
    const to = e.key === "ArrowDown" || e.key === "PageDown" || (e.key === " " && !e.shiftKey && !button) ? b + 1 : e.key === "ArrowUp" || e.key === "PageUp" || (e.key === " " && !button) ? b - 1 : e.key === "Home" ? 0 : e.key === "End" ? BEATS.length - 1 : null;
    if (to === null) return;
    e.preventDefault(); this.touched = performance.now(); this.go(to);
  };

  private get step() { return document.querySelector<HTMLElement>(".dv-beat")?.offsetHeight || innerHeight; }
  go(to: number, now = this.calm) {
    const b = Math.min(BEATS.length - 1, Math.max(0, to)); this.going = b;
    scrollTo({ top: b * this.step, behavior: now ? "instant" : "smooth" });
  }
  play(playing: boolean) {
    if (playing && this.scene.beat === BEATS.length - 1) { this.visited = false; this.go(0, true); }
    if (playing) this.auto = true; else sound.hush();
    this.set({ playing }); sound.music(playing ? this.music : null);
  }
  private music: "ear" | "room" | null = "ear";
  linger(seconds: number) { this.rest = performance.now() + seconds * 1000; }
  private set(part: Partial<Scene>) { this.scene = { ...this.scene, ...part }; this.tell(); }

  private cut(shot: ShotName, hard: boolean) { this.shot = shot; this.shotAt = this.clock; this.cutAt = hard ? -9 : this.clock; this.waited = 0; if (this.stage) this.set({ drawn: false }); }
  private busy(end: number) {
    const slab = document.querySelector(".dv-slab"); if (!slab) return false;
    return performance.now() < this.rest || slab.querySelector("input:focus") !== null || slab.querySelector(":focus-visible") !== null || (slab.matches(":hover") && this.t < end + 3);
  }
  private enter(b: number) {
    if (b < this.scene.beat && this.scene.beat !== BEATS.length - 1) this.auto = false; else if (b > this.scene.beat) this.auto = true;
    if (!this.scene.playing) this.set({ playing: true });
    const same = BEATS[b].shot === this.shot;
    this.t = 0; this.next = 0; sound.hush();
    if (!same) { this.cut(BEATS[b].shot, false); this.run = null; }
    if (b !== 0) this.visited = true;
    this.lamp = 0;
    const near = [b - 1, b, b + 1].flatMap((k) => (BEATS[k] ? [`/${BEATS[k].shot === "hold" ? "hero" : BEATS[k].shot}`] : []));
    this.stage?.drop((url) => (url.includes("-run-") && !url.endsWith("first.webp") && !(b <= 1 && url.includes("/jaw"))) || (this.stage?.side === "P" && !near.some((n) => url.includes(n))));
    this.set({ beat: b, line: null, flags: [], note: null, dialed: "" });
    if (this.calm) this.fire(1e9, true);
  }
  private fire(until: number, quiet = false) {
    const cues = [...BEATS[this.scene.beat].cues].sort((a, b) => a.at - b.at);
    for (; this.next < cues.length && cues[this.next].at <= until; this.next++) {
      const c = cues[this.next], late = this.t - c.at > 0.5;
      if (c.shot && !quiet) this.cut(c.shot, true);
      if (c.run) this.run = { name: c.run, at: quiet ? -99 : c.at };
      if (c.music !== undefined) { this.music = c.music; if (this.scene.playing && !this.resting) sound.music(c.music); }
      if (c.pill !== undefined) this.set({ pill: c.pill });
      if (c.flag) this.set({ flags: [...this.scene.flags, c.flag] });
      if (c.note !== undefined) this.set({ note: c.note });
      if (c.key) { this.pulse = c.at; this.set({ dialed: this.scene.dialed + c.key }); }
      if (c.hit && !quiet && !late) this.hit = { at: this.clock, much: c.hit };
      if (c.voice && !quiet && !late) sound.say(c.voice);
      if (c.line !== undefined && !quiet) { this.set({ line: c.line, lineNo: this.scene.lineNo + 1 }); if (c.line && !late) sound.say(c.line.file); }
      if (!quiet && !late) { if (c.fx) sound.fx(c.fx, c.loud ?? 1); if (c.key) sound.key(c.key); }
    }
  }

  private readonly frame = (stamp: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (stamp - (this.last || stamp)) / 1000), real = (stamp - (this.last || stamp)) / 1000; this.last = stamp;
    if (this.stage && real > 0 && real < 0.2) this.pace(real);
    const p = scrollY / this.step, b = Math.min(BEATS.length - 1, Math.max(0, Math.round(p)));
    if (b !== this.scene.beat) this.enter(b);
    if (this.resting && this.scene.drawn) return;
    const go = this.scene.playing && !this.calm && this.scene.drawn && !this.resting;
    if (!this.scene.drawn && this.stage) {
      this.waited += real < 1 ? real : 0;
      if (this.waited > 0.6 && !this.scene.dim) this.set({ dim: true });
      if (this.waited > 8) this.set({ drawn: true });
    } else if (this.scene.dim) this.set({ dim: false });
    if (go) { this.t += dt; this.clock += dt; this.fire(this.t); }
    if (this.calm && this.next === 0) this.fire(1e9, true);
    const { end } = BEATS[b];
    if (go && this.auto && this.going !== b + 1 && this.t > end && performance.now() - this.touched > 1200 && document.visibilityState === "visible" && !this.busy(end)) this.go(b + 1);
    this.tick(b, Math.min(this.t, end));
    if (this.stage) this.paint(this.stage, p - b, dt, b);
  };

  private tick(b: number, t: number) {
    const far = Math.min(1, (BEATS.slice(0, b).reduce((sum, x) => sum + x.end, 0) + (b < BEATS.length - 1 ? t : 0)) / LONG), k = Math.round(far * 400);
    if (k === this.over) return;
    const ring = document.querySelector<SVGCircleElement>(".dv-ring circle"); if (!ring) return;
    this.over = k; ring.style.strokeDashoffset = String(1 - k / 400);
  }

  private paint(stage: Stage, off: number, dt: number, b: number) {
    const { t, clock } = this, ease = 1 - Math.exp(-dt * 3.5), has = (f: string) => this.scene.flags.includes(f);
    this.px += (this.mx - this.px) * ease; this.py += (this.my - this.py) * ease;
    let light = 1, mix = 1, blue = 0, title = 1, near = 0;
    const age = clock - this.shotAt;
    if (b === 0 && !this.calm) {
      if (!this.visited) {
        light = smooth(0, 0.22, t);
        mix = t < 0.42 ? 0 : t < 0.47 ? 0.75 : t < 0.56 ? 0.08 : t < 0.61 ? 0.55 : t < 0.74 ? 0.03 : 1;
        if (t > 0.74) light = 1 + 0.22 * Math.exp(-(t - 0.74) * 5);
        const back = Math.min(1, Math.max(0, (t - 1.02) / 1.15)); near = (1 - back ** 1.5) ** 3.6;
      }
      const tired = t % 9.7; if (t > 5 && tired > 6.1 && tired < 6.32) mix = tired < 6.16 || tired > 6.24 ? 0.62 : 0.9;
    }
    if (this.shot === "wake") {
      const awake = has("sent");
      const dial = has("rings") ? 0.86 + (t < 4.45 ? 0.14 * Math.sin(t * 125) : 0) : this.scene.dialed && !this.calm ? 0.5 + 0.5 * Math.exp(-Math.max(0, t - this.pulse) * 11) : 0.82;
      this.lit += ((awake ? dial : 0) - this.lit) * (1 - Math.exp(-dt * 30));
      if (awake && !this.calm) { const s = t - SENT; if (s < 0.09) this.lit = 1; else if (s < 0.17) this.lit = 0.15; }
      if (this.calm) this.lit = 0.8;
      mix = this.lit; blue = this.lit * 0.8;
    } else this.lit = 0;
    if (this.shot === "thumb") {
      const out = has("dark") ? 1 : 0;
      if (b === END && out && !this.calm) { const s = t - 0.55; this.dark = s < 0.06 ? 1 : s < 0.13 ? 0.25 : s < 0.2 ? 1 : s < 0.25 ? 0.4 : 1; } else this.dark = b === END && this.calm ? 1 : out;
      this.glow += ((b === END ? this.lamp : 0) - this.glow) * (this.calm ? 1 : 1 - Math.exp(-dt * 9));
      mix = 1 - this.dark * (1 - this.glow); this.titled += ((has("title") ? 1 : 0) - this.titled) * (this.calm ? 1 : 1 - Math.exp(-dt * 5)); title = b === END ? this.titled : 0;
    }
    if (!this.calm) { const cut = clock - this.cutAt; if (cut < 0.3) light *= cut < 0.07 ? 0 : smooth(0.07, 0.24, cut); }
    let frame: string | undefined;
    if (this.shot === "jaw") {
      const r = RUNS.jaw, url = (i: number) => stage.url(r.base) + String(i).padStart(2, "0") + ".webp";
      let i = this.run?.name === "jaw" ? Math.floor((t - this.run.at) * 30) : -1;
      if (i < 0) frame = stage.url(r.base) + "first.webp";
      else if (i < r.count) { while (i >= 0 && !stage.has(url(i))) i--; frame = i >= 0 ? url(i) : stage.url(r.base) + "first.webp"; }
    }
    const struck = clock - this.hit.at, blow = this.calm || struck > 0.6 ? 0 : this.hit.much * 0.0075 * Math.exp(-struck * 9);
    const jolt = [blow * Math.sin(struck * 71) * 0.5, blow * Math.cos(struck * 58)] as const;
    const slow = this.calm ? 0 : 1, long = 1 - Math.exp(-age / 5.5);
    const look = { shot: SHOTS[this.shot], mix, light, title, time: this.calm ? 0 : clock, blue, frame, near: near < 0.001 ? 0 : near, jolt, push: slow * (long * NEAREST + off * 0.8), x: slow * (this.px * 0.5 + Math.sin(clock * 0.21) * 0.35 + (long - 0.5) * 0.7), y: slow * (this.py * 0.45 + Math.sin(clock * 0.17 + 1) * 0.3 + off * 0.9) };
    stage.settle(!this.scene.drawn);
    const shown = stage.draw(look);
    if (shown && !this.scene.drawn) this.set({ drawn: true });
    if (!this.scene.drawn || (age < 0.3 && !this.calm)) return;
    const early = (n: ShotName) => { const s = SHOTS[n]; return [s.off, s.on, s.depth, ...(n === "jaw" ? [`${RUNS.jaw.base}first.webp`] : [])].map((u) => stage.url(u)).map((u) => stage.want(u)).every(Boolean); };
    const falls = () => { for (let k = 0; k < RUNS.jaw.count; k++) stage.want(stage.url(RUNS.jaw.base) + String(k).padStart(2, "0") + ".webp"); };
    if (b === 0 && early("jaw")) falls(); else if (b === 1) { falls(); early("wake"); } else if (b === 2) early("thumb");
  }

  private pace(real: number) {
    this.frames++; this.spent += real;
    if (this.frames < 45) return;
    const mean = this.spent / this.frames; this.frames = 0; this.spent = 0;
    this.slow = mean > 0.0215 ? this.slow + 1 : 0;
    if (this.slow >= 2 && this.stage && this.stage.scale > 0.8) { this.stage.scale = Math.max(0.8, this.stage.scale * 0.8); this.slow = 0; this.size(); }
  }
}
