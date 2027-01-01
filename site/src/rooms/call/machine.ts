import { getGlassEngine, stepSpring, clamp, type GlassEngine, type GlassView, type Spring } from "../../glass/engine.ts";

import { quietly } from "../../quietly.ts";
import { COWARD, ERRANDS, type Beat, type Errand, type Photo } from "./script.ts";
import type { Sound } from "./sound.ts";
import { breakLines, trace } from "./type.ts";

const RED = "#d3271a";
const BLUE = "#1450f0";
const ORANGE = "#ff9a1f";
const CREAM = "#f4ead5";
const INK = "#0f0c0a";
const YELLOW = "#ffe815";

export type Mode = "rest" | "call" | "answer" | "note" | "end";
export type Resting = "" | "tap" | "bored" | "next";

export interface Scene {
  readonly mode: Mode;
  readonly at: number;
  readonly heard: readonly boolean[];
  readonly name?: string;
  readonly say: string;
}

export interface Parts {
  readonly track: HTMLElement;
  readonly stage: HTMLCanvasElement;
  readonly pill: HTMLElement;
  readonly glass: HTMLCanvasElement;
}

interface Slot {
  readonly text: string;
  readonly bg: string;
  readonly ink: string;
  readonly photo: HTMLImageElement | undefined;
  readonly focus: readonly [number, number, number];
  readonly grow: Spring;
  readonly burst: Spring | undefined;
  readonly under: string;
  lines: string[];
  home: number;
  place: number;
  born: number;
}

type Side = -1 | 1;

const TAU = Math.PI * 2;
const DRAG = { omega: 44, zeta: 1 };
const HOME = { omega: 13, zeta: 0.52 };
const TALK = { omega: 13.5, zeta: 0.74 };
const GROW = { omega: 24, zeta: 0.82 };
const SOFT = { omega: 14, zeta: 0.42 };
const PRESS = { omega: 18, zeta: 0.6 };
const BURST = { omega: 3.4, zeta: 1 };

export const READ = 4200;
const LOOK = 1900;
const WHY = 2;

const PHOTOS: Record<Photo, readonly [string, readonly [number, number, number]]> = {
  skull: ["hold-skull", [0.44, 0.46, 1.02]],
  thumb: ["thumb", [0.52, 0.42, 1]],
  blue: ["bluebox-talks-2", [0.5, 0.42, 1.02]],
  spider: ["hold-spider", [0.52, 0.4, 1]],
  calendar: ["hold-clock", [0.56, 0.62, 1]],
  close: ["legal-wide-2", [0.44, 0.44, 1.02]],
};
const SEAM = 72;

export const plain = (words: string) => words.replaceAll("|", "");
function smooth(from: Float32Array, into: Float32Array) {
  for (let pass = 0; pass < 2; pass++) {
    let sum = 0;
    const last = from.length - 1;
    const old = Float32Array.from(from);
    const at = (i: number) => old[Math.min(last, Math.max(0, i))];
    for (let k = -3; k <= 3; k++) sum += at(k);
    for (let i = 0; i <= last; i++) {
      from[i] = sum / 7;
      sum += at(i + 4) - at(i - 3);
    }
  }
  for (let i = 0; i < from.length; i++) into[i] = into[i] + (from[i] * 1.7 - into[i]) * 0.5;
}
const rand = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s) - 0.5;
};
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];

export class Machine {
  private readonly pen: CanvasRenderingContext2D;
  private readonly engine: GlassEngine | null;
  private readonly view: GlassView | undefined;
  private readonly watch: ResizeObserver;
  private readonly eye: IntersectionObserver;
  private readonly still = window.matchMedia("(prefers-reduced-motion: reduce)");
  private readonly pictures = new Map<Photo, HTMLImageElement>();

  private W = 1;
  private H = 1;
  private dpr = 1;
  private inset = 10;
  private hw = 60;
  private hh = 200;
  private size = 1;
  private padX = 30;
  private padY = 30;

  private readonly p: Spring = { x: 1, v: 0 };
  private goal = 1;
  private pace = HOME;
  private readonly press: Spring = { x: 0, v: 0 };
  private readonly lag: Spring = { x: 0, v: 0 };
  private readonly kick: Spring = { x: 0, v: 0 };
  private readonly shake: Spring = { x: 0, v: 0 };
  private readonly hover: Spring = { x: 0, v: 0 };
  private readonly slosh: Spring = { x: 0, v: 0 };
  private readonly turn: Spring = { x: 1, v: 0 };
  private readonly wave = new Float32Array(SEAM + 1);
  private readonly fresh = new Float32Array(SEAM + 1);
  private readonly seam = new Float32Array(SEAM + 1);
  private level = 0;
  private shakes = 0;
  private finger = 0.5;
  private mouse = { x: 0, y: 0, in: false };

  private left: Slot[] = [];
  private right: Slot[] = [];
  private mode: Mode = "rest";
  private at = 0;
  private cowards = 0;
  private readonly heard = ERRANDS.map(() => false);
  private auto = true;
  private taps = 0;
  private frozen: Mode | undefined;
  private opened = false;
  private talking = false;
  private ringing = false;
  private picked = false;
  private seen = true;
  private idle = 0;
  private asks = 0;
  private clock = 0;

  private drag: { id: number; x: number; long: number; from: number; begin: number; low: number; trail: { x: number; t: number }[]; moved: boolean } | undefined;
  private run = 0;
  private timers = new Set<number>();
  private raf = 0;
  private last = 0;
  private gone = false;
  private moved = true;

  constructor(
    private readonly parts: Parts,
    private readonly sound: Sound,
    private readonly tell: (scene: Scene) => void,
    private readonly how = "",
  ) {
    this.pen = parts.stage.getContext("2d", { alpha: false })!;
    this.load(ERRANDS[0]);

    this.engine = getGlassEngine();
    const ctx = parts.glass.getContext("2d");
    if (this.engine && ctx) {
      this.view = this.glass(parts.glass, ctx);
      this.engine.add(this.view);
    } else parts.pill.dataset.flat = "";

    this.measure();
    this.left = [this.slot("BLUE|BOX", BLUE, CREAM, -1, 1)];
    this.right = [this.slot(this.errand.errand, RED, CREAM, 1, 0)];
    this.watch = new ResizeObserver(() => {
      this.measure();
      this.relay();
      if (this.view) this.view.dirty = true;
      this.wake();
    });
    this.watch.observe(parts.track);

    const { pill, track } = parts;
    track.addEventListener("pointerdown", this.onDown);
    track.addEventListener("pointermove", this.onMove);
    track.addEventListener("pointerup", this.onUp);
    track.addEventListener("pointercancel", this.onUp);
    pill.addEventListener("keydown", this.onKey);
    track.addEventListener("click", this.onTrack);
    track.addEventListener("pointermove", this.onHover);
    track.addEventListener("pointerleave", this.onLeave);
    this.eye = new IntersectionObserver((seen) => {
      this.seen = seen[seen.length - 1].isIntersecting;
      if (this.view) {
        this.view.visible = this.seen;
        this.view.dirty = true;
      }
      this.wake();
    });
    this.eye.observe(track);
    this.wake();
  }

  destroy() {
    this.gone = true;
    this.stop();
    clearTimeout(this.idle);
    this.watch.disconnect();
    this.eye.disconnect();
    if (this.view) this.engine?.remove(this.view);
    cancelAnimationFrame(this.raf);
    const { pill, track } = this.parts;
    track.removeEventListener("pointerdown", this.onDown);
    track.removeEventListener("pointermove", this.onMove);
    track.removeEventListener("pointerup", this.onUp);
    track.removeEventListener("pointercancel", this.onUp);
    pill.removeEventListener("keydown", this.onKey);
    track.removeEventListener("click", this.onTrack);
    track.removeEventListener("pointermove", this.onHover);
    track.removeEventListener("pointerleave", this.onLeave);
  }


  private get errand() {
    return ERRANDS[this.at];
  }

  private load(errand: Errand | undefined) {
    for (const { photo } of errand?.beats ?? []) {
      if (!photo || this.pictures.has(photo)) continue;
      const img = new Image();
      img.src = `/slide/${PHOTOS[photo][0]}.jpg`;
      img.onload = () => this.wake();
      this.pictures.set(photo, img);
    }
  }

  private say(mode: Mode, say: string, name?: string) {
    this.mode = mode;
    const { pill } = this.parts;
    pill.dataset.mode = mode;
    pill.setAttribute("aria-valuetext", `${name ? `${name}: ` : ""}${say}`);
    this.tell({ mode, at: this.at, heard: [...this.heard], say, ...(name === undefined ? {} : { name }) });
  }

  private open() {
    this.opened = true;
    this.say("rest", "");
    const asked = this.how !== "";
    if (this.still.matches || asked) {
      this.p.x = this.goal = 0;
      this.rest("");
      if (asked) {
        this.stop();
        this.later(700, () => void this.call(this.how === "why" ? WHY : 0));
      }
      return;
    }
    this.p.x = this.goal = 1;
    this.turn.x = 0;
    this.later(320, () => {
      this.pace = { omega: 7.5, zeta: 0.8 };
      this.goal = 0;
      this.wake();
    });
    this.later(1200, () => {
      this.push(-1, this.errand.pull, BLUE, CREAM, 0.8);
      this.hint();
    });
  }

  freeze(on: boolean) {
    if (on) {
      if (this.frozen || !this.opened) return;
      this.release();
      this.stop();
      clearTimeout(this.idle);
      this.frozen = this.mode;
    } else if (!this.opened) this.open();
    else if (this.frozen) {
      const { frozen } = this;
      this.frozen = undefined;
      if (frozen === "answer") this.later(1600, () => this.next());
      else if (frozen !== "end") this.rest(frozen === "call" ? "next" : "");
    }
  }

  private rest(say: Resting) {
    this.stop();
    this.mode = "rest";
    this.goal = 0;
    this.pace = HOME;
    if (this.newest(this.right)?.text !== this.errand.errand) this.push(1, this.errand.errand, RED, CREAM, 0);
    if (this.newest(this.left)?.text !== this.errand.pull) this.push(-1, this.errand.pull, BLUE, CREAM, 0.8);
    this.say("rest", say);
    if (say === "next" && this.auto && !this.still.matches) this.later(LOOK, () => void this.call());
    else this.hint();
    this.wake();
  }

  private hint() {
    if (this.still.matches) return;
    this.later(3400, () => {
      if (this.mode !== "rest" || this.drag) return;
      if (!document.hidden) {
        if (this.auto && ++this.asks >= 3) {
          this.bored();
          return;
        }
        this.pace = HOME;
        this.p.v += 1.15;
        this.wake();
      }
      this.hint();
    });
  }

  private bored() {
    this.stop();
    this.asks = 0;
    this.say("rest", "bored");
    this.later(1300, () => void this.call());
  }

  private stop() {
    this.run++;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.talking = this.ringing = false;
    this.sound.hush();
  }

  private later(ms: number, then: () => void) {
    const run = this.run;
    const timer = window.setTimeout(() => {
      this.timers.delete(timer);
      if (run === this.run && !this.gone) then();
    }, ms);
    this.timers.add(timer);
  }

  private wait(ms: number) {
    return new Promise<void>((done) => this.later(ms, done));
  }

  private call = async (from = 0) => {
    this.stop();
    const { errand } = this;
    this.goal = 1;
    this.pace = TALK;
    this.sound.crunch();
    this.shakes = 1;
    this.shake.v += 34;
    this.kick.v += 26;
    this.picked = false;
    this.load(errand);
    this.say("call", errand.before ? "Looking for a plumber who picks up." : "It's ringing.");
    this.auto = true;
    this.asks = this.taps = 0;
    if (this.sound.asked) navigator.vibrate?.(18);
    if (from > 0) {
      const before = errand.beats[from - 1].show;
      this.push(-1, before[before.length - 1][1], BLUE, CREAM, 0.13);
      await this.wait(500);
      await this.talk(errand, from);
      return;
    }
    if (errand.before) {
      let from = 0;
      for (const [ms, word] of errand.before) {
        await this.wait(ms - from);
        from = ms;
        if (this.newest(this.left)?.text !== word) this.push(-1, word, BLUE, CREAM, 0.8);
        this.kick.v += 9;
        this.wake();
      }
      await this.wait(850);
      this.push(-1, "CALL|ING", BLUE, CREAM, 0.8);
      this.say("call", "It's ringing.");
    } else await this.wait(260);
    this.ringing = true;
    this.sound.ring(0.95);
    this.wake();
    await this.wait(950);
    this.ringing = false;
    await this.wait(380);
    await this.talk(errand, 0);
  };

  private async talk(errand: Errand, from: number) {
    this.picked = true;
    for (const beat of errand.beats.slice(from)) await this.line(beat);
    this.finish();
  }

  private async line(beat: Beat) {
    const side: Side = beat.who === "blue" ? -1 : 1;
    const place = beat.photo ? (this.W < 640 ? 0.52 : 0.5) : side < 0 ? 0.87 : 0.13;
    this.goal = place;
    this.pace = TALK;
    this.say("call", beat.say, beat.name);
    this.talking = true;
    if (beat.voice) this.sound.play(beat.voice.file, beat.voice.from, beat.voice.to);
    if (beat.photo) this.cut(beat.photo, place);
    let from = 0;
    for (const [ms, words] of beat.show) {
      if (ms > from) await this.wait(ms - from);
      from = ms;
      this.push(side, words, side < 0 ? BLUE : ORANGE, side < 0 ? CREAM : INK, place);
      this.sound.thud();
      this.kick.v += (rand(this.clock * 9.7) > 0 ? 1 : -1) * 13;
      this.wake();
    }
    await this.wait(Math.max(0, beat.takes - from));
    this.talking = false;
    if (beat.photo) this.goal = 0;
    this.wake();
    await this.wait(beat.then);
  }

  private finish() {
    const { errand } = this;
    const last = this.at === ERRANDS.length - 1;
    this.sound.ding();
    this.goal = 1;
    this.pace = TALK;
    this.push(-1, errand.answer, CREAM, INK, 1, true);
    this.kick.v += 16;
    this.heard[this.at] = true;
    this.load(ERRANDS[this.at + 1]);
    this.later(500, () => {
      this.right = [this.slot(ERRANDS[last ? 0 : this.at + 1].errand, RED, CREAM, 1, 0)];
    });
    this.say(last ? "end" : "answer", errand.kicker);
    this.parts.pill.setAttribute("aria-valuetext", `${plain(errand.answer)}. ${errand.kicker}`);
    if (!last && !this.still.matches) this.later(READ, () => this.next());
    this.wake();
  }

  private next() {
    if (this.mode === "end") this.auto = false;
    this.at = (this.at + 1) % ERRANDS.length;
    this.sound.swoosh();
    this.kick.v += 10;
    this.rest(this.auto ? "next" : "");
  }

  pick(at: number) {
    this.stop();
    this.sound.wake();
    this.at = at;
    this.rest("next");
    this.stop();
    this.later(this.still.matches ? 300 : 850, () => void this.call());
  }

  private coward() {
    this.stop();
    const [word, line] = COWARD[this.cowards++ % COWARD.length];
    this.goal = 0;
    this.pace = HOME;
    this.push(1, word, INK, YELLOW, 0);
    this.sound.boing();
    this.say("note", line);
    this.later(1900, () => this.rest(""));
    this.wake();
  }

  hangUp() {
    if (this.mode !== "call") return;
    this.stop();
    const keys = document.activeElement?.matches(":focus-visible") ?? false;
    this.parts.pill.focus({ preventScroll: true, focusVisible: keys });
    this.sound.click();
    this.goal = 0;
    this.pace = HOME;
    this.push(1, "RUDE.", INK, YELLOW, 0);
    this.kick.v += 14;
    this.say("note", this.picked ? `${this.errand.them} was just getting started.` : "Nobody had picked up. Still rude.");
    this.auto = false;
    this.later(2100, () => {
      this.at = (this.at + 1) % ERRANDS.length;
      this.rest("");
    });
    this.wake();
  }

  go() {
    this.sound.wake();
    if (this.mode === "answer" || this.mode === "end") this.next();
    else if (this.mode === "rest" || this.mode === "note") void this.call();
  }


  private newest(slots: readonly Slot[]) {
    return slots[slots.length - 1];
  }

  private slot(text: string, bg: string, ink: string, side: Side, place: number, burst = false, photo?: Photo): Slot {
    const slot: Slot = {
      text,
      bg,
      ink,
      photo: photo ? this.pictures.get(photo) : undefined,
      focus: photo ? PHOTOS[photo][1] : [0.5, 0.5, 1],
      grow: { x: 1, v: 0 },
      burst: burst ? { x: this.still.matches ? 1 : 0, v: 0 } : undefined,
      under: this.newest(side < 0 ? this.left : this.right)?.bg ?? bg,
      lines: [text],
      home: 1,
      place,
      born: this.clock,
    };
    this.fit(slot, side, place);
    return slot;
  }

  private fit(slot: Slot, side: Side, place: number) {
    const [a, b] = this.zone(side, place);
    slot.home = Math.max(60, b - a);
    const text = this.W < this.H ? slot.text : plain(slot.text);
    slot.lines = breakLines(text, slot.home, this.H - this.padY * 2, this.W > this.H ? (this.mode === "call" ? 6 : 9.2) : 7);
  }

  private relay() {
    for (const slot of this.left) this.fit(slot, -1, 1);
    for (const slot of this.right) this.fit(slot, 1, 0);
  }

  private push(side: Side, text: string, bg: string, ink: string, place: number, burst = false) {
    const slots = side < 0 ? this.left : this.right;
    const slot = this.slot(text, bg, ink, side, place, burst);
    if (!this.still.matches && slots.length > 0) slot.grow.x = 0;
    else slots.length = 0;
    slots.push(slot);
    this.wake();
  }

  private cut(photo: Photo, place: number) {
    const slot = this.slot("", INK, CREAM, 1, place, false, photo);
    if (!this.still.matches) slot.grow.x = 0;
    this.right.push(slot);
  }


  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.drag) return;
    this.sound.wake();
    if (this.frozen) return;
    if (this.mode === "call") {
      this.kick.v += 16;
      this.wake();
      return;
    }
    e.preventDefault();
    clearTimeout(this.idle);
    this.parts.pill.focus({ preventScroll: true, focusVisible: false });
    const from = this.mode === "answer" || this.mode === "end" ? 1 : 0;
    if (this.mode === "note") this.rest("");
    if (from === 0) this.stop();
    const box = this.parts.track.getBoundingClientRect();
    const long = this.parts.pill.contains(e.target as Node) ? this.travel : Math.max(110, Math.min(this.travel, box.right - e.clientX - this.hw));
    this.drag = { id: e.pointerId, x: e.clientX, long, from, begin: this.p.x, low: this.p.x, trail: [], moved: false };
    quietly(() => this.parts.track.setPointerCapture(e.pointerId));
    this.parts.pill.dataset.held = "";
    this.follow(e);
    this.wake();
  };

  private onMove = (e: PointerEvent) => {
    const { drag } = this;
    if (!drag || e.pointerId !== drag.id) return;
    this.follow(e);
    const to = drag.begin + (e.clientX - drag.x) / drag.long;
    if (Math.abs(to - drag.begin) > 0.02) drag.moved = true;
    drag.low = Math.min(drag.low, to);
    this.goal = to < 0 ? to / (1 - to * 9) : to > 1 ? 1 + (to - 1) / (1 + (to - 1) * 9) : to;
    this.pace = DRAG;
    drag.trail.push({ x: to, t: e.timeStamp });
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0].t > 90) drag.trail.shift();
    if (drag.from === 0 ? to >= 0.985 && drag.low < 0.4 : to <= 0.015) this.arrive();
    this.wake();
  };

  private follow(e: PointerEvent) {
    const box = this.parts.track.getBoundingClientRect();
    this.finger = clamp((e.clientY - box.top) / box.height);
  }

  private onUp = (e: PointerEvent) => {
    const { drag } = this;
    this.sound.wake();
    if (!drag || e.pointerId !== drag.id) return;
    const first = drag.trail[0];
    const last = drag.trail[drag.trail.length - 1];
    const speed = first && last && last.t > first.t ? ((last.x - first.x) * drag.long) / (last.t - first.t) : 0;
    this.release();
    this.pace = HOME;
    if (drag.from === 1) {
      if (e.type === "pointerup" || drag.moved) this.next();
      return;
    }
    const pushed = drag.low < 0.4;
    if (e.type === "pointerup" && pushed && (this.goal >= 0.86 || (this.goal > 0.6 && speed > 0.7))) {
      void this.call();
      return;
    }
    if (drag.moved && pushed && this.goal > 0.12) {
      this.coward();
      return;
    }
    this.goal = 0;
    if (!drag.moved && e.type === "pointerup") this.tap();
    else this.hint();
    this.wake();
  };

  private release() {
    const { drag } = this;
    this.drag = undefined;
    delete this.parts.pill.dataset.held;
    if (drag && this.parts.track.hasPointerCapture(drag.id)) this.parts.track.releasePointerCapture(drag.id);
  }

  private arrive() {
    const from = this.drag?.from;
    this.release();
    if (from === 1) this.next();
    else void this.call();
  }

  private onKey = (e: KeyboardEvent) => {
    const { key } = e;
    if (key === "Escape") {
      this.hangUp();
      return;
    }
    if (this.mode === "call" || this.frozen) return;
    const over = this.mode === "answer" || this.mode === "end";
    const full = key === "Enter" || key === " " || key === "End" || (over && key.startsWith("Arrow"));
    const step = key === "ArrowRight" || key === "ArrowUp" ? 0.125 : key === "ArrowLeft" || key === "ArrowDown" ? -0.125 : 0;
    if (!full && !step) return;
    e.preventDefault();
    clearTimeout(this.idle);
    if (full) {
      if (!e.repeat) this.go();
      return;
    }
    if (this.mode === "note") this.rest("");
    this.stop();
    this.sound.wake();
    this.pace = TALK;
    this.goal = clamp(this.goal + step);
    if (this.goal >= 0.98) this.go();
    else {
      this.idle = window.setTimeout(() => {
        if (this.gone || this.drag || this.mode !== "rest") return;
        if (this.goal > 0.01) this.coward();
        else this.hint();
      }, 1500);
    }
    this.wake();
  };

  private onTrack = (e: MouseEvent) => {
    if (e.detail === 0 && !this.frozen) this.go();
  };

  private tap() {
    if (++this.taps > 1) {
      this.bored();
      return;
    }
    this.stop();
    if (!this.still.matches) {
      this.pace = HOME;
      this.p.v += 2.1;
    }
    this.say("rest", "tap");
    this.hint();
    this.wake();
  }

  private onHover = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const box = this.parts.track.getBoundingClientRect();
    this.mouse = { x: e.clientX - box.left, y: e.clientY - box.top, in: true };
    this.wake();
  };
  private onLeave = () => {
    this.mouse.in = false;
    this.wake();
  };


  private get travel() {
    return Math.max(1, this.W - 2 * (this.inset + this.hw));
  }
  private centre(p: number) {
    return this.inset + this.hw + p * this.travel;
  }
  private zone(side: Side, p: number): [number, number] {
    const c = this.centre(p);
    const way = side < 0 ? p : 1 - p;
    const off = this.hw * (0.3 + 0.8 * clamp((way - 0.9) * 10) + 0.7 * clamp((0.1 - way) * 12));
    return side < 0 ? [this.padX, c - off] : [c + off, this.W - this.padX];
  }

  private measure() {
    const { track, stage, pill } = this.parts;
    this.W = track.clientWidth;
    this.H = track.clientHeight;
    const small = this.W < 640;
    this.inset = small ? 7 : 10;
    this.hh = this.H / 2 - this.inset;
    this.hw = small ? 42 : Math.round(clamp(this.W * 0.068, 62, 104));
    this.padX = small ? 20 : Math.round(this.hw * 0.5);
    this.padY = small ? 26 : Math.round(clamp(this.H * 0.062, 26, 60));
    this.size = clamp(this.H / 460, 0.3, 1);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(5.2e6 / (this.W * this.H)));
    stage.width = Math.round(this.W * this.dpr);
    stage.height = Math.round(this.H * this.dpr);
    pill.style.width = `${this.hw * 2}px`;
    pill.style.height = `${this.hh * 2}px`;
    pill.style.top = `${this.inset}px`;
    track.style.setProperty("--round", `${this.hw + this.inset}px`);
    track.style.setProperty("--pill", `${(this.hw + this.inset) * 2}px`);
    track.style.setProperty("--pad", `${this.padX}px`);
  }

  wake = () => {
    if (this.gone) return;
    if (this.engine && this.view) this.engine.drive(this.step);
    else if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  };

  private loop = (now: number) => {
    this.raf = 0;
    const dt = this.last ? Math.min((now - this.last) / 1000, 1 / 30) : 1 / 60;
    this.last = now;
    if (this.step(dt)) this.raf = requestAnimationFrame(this.loop);
    else this.last = 0;
  };

  private step = (dt: number) => {
    if (this.gone) return false;
    const still = this.still.matches;
    this.moved = true;
    this.clock += dt;
    let moving = false;
    const spring = (s: Spring, goal: number, how: { omega: number; zeta: number }) => {
      if (still) {
        s.x = goal;
        s.v = 0;
      } else moving = stepSpring(s, goal, how, dt) || moving;
    };
    const before = this.p.x;
    spring(this.p, this.goal, this.pace);
    const speed = clamp(((this.p.x - before) * this.travel) / Math.max(dt, 0.001) / 2600, -1, 1);
    spring(this.press, this.drag ? 1 : 0, PRESS);
    spring(this.lag, speed, SOFT);
    spring(this.kick, 0, { omega: 21, zeta: 0.2 });
    spring(this.shake, 0, { omega: 46, zeta: 0.16 });
    spring(this.hover, this.mouse.in && !this.drag && this.mode !== "call" ? 1 : 0, PRESS);
    if (!still) this.slosh.v -= speed * dt * 58;
    spring(this.slosh, 0, { omega: 8.4, zeta: 0.13 });
    const { mode } = this;
    spring(this.turn, (mode === "rest" || mode === "note") && this.p.x < 0.1 ? 1 : 0, { omega: 15, zeta: 0.6 });
    for (const slots of [this.left, this.right]) {
      for (const slot of slots) {
        spring(slot.grow, 1, GROW);
        if (slot.burst) spring(slot.burst, 1, BURST);
      }
    }
    this.left = this.settle(this.left);
    this.right = this.settle(this.right);
    let loud = 0;
    if (this.talking && !still) {
      const real = this.sound.level();
      loud = real >= 0 ? real : 0.45 + 0.9 * rand(Math.floor(this.clock * 11));
    }
    this.level += (loud - this.level) * Math.min(1, dt * 26);
    this.liquid(still);
    if (!still && (this.talking || this.ringing || this.level > 0.01 || (this.mode === "call" && this.newest(this.right)?.photo))) moving = true;
    this.draw();
    return moving;
  };

  private settle(slots: Slot[]) {
    const last = this.newest(slots);
    if (slots.length > 1 && last && last.grow.x > 0.995 && Math.abs(last.grow.v) < 0.05) return [last];
    return slots.length > 4 ? slots.slice(-4) : slots;
  }

  private draw() {
    const { pen, dpr } = this;
    const c = this.centre(this.p.x);
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (Math.abs(this.shake.x) > 0.02) pen.translate(this.shake.x * 9 * this.shakes, this.shake.x * 4 * this.shakes);
    this.side(-1, c);
    this.side(1, c);
    const { pill } = this.parts;
    pill.style.transform = `translate3d(${(c - this.hw).toFixed(2)}px,0,0)`;
    pill.setAttribute("aria-valuenow", String(Math.round(clamp(this.p.x) * 100)));
  }

  private liquid(still: boolean) {
    const { hw, wave, seam, clock } = this;
    const heard = this.talking && !still && this.sound.wave(this.fresh);
    if (heard) smooth(this.fresh, wave);
    const lag = this.lag.x * 0.75;
    const slosh = clamp(this.slosh.x, -1.4, 1.4) * 0.34;
    for (let i = 0; i <= SEAM; i++) {
      const v = i / SEAM;
      const round = Math.sin(v * Math.PI);
      let o = 0.2 * Math.sin(v * TAU + 0.4) - lag * round + slosh * Math.sin(v * TAU - 0.5);
      if (this.level > 0.01 || this.ringing) {
        const loud = this.ringing ? 0.5 : Math.min(1, this.level * 1.5);
        const at = heard ? wave[i] : Math.sin(v * 31 + clock * 24) * 0.6 + Math.sin(v * 53 - clock * 37) * 0.4;
        o += at * loud * 0.6;
      }
      seam[i] = hw * 0.74 * Math.tanh((o * Math.min(1, round * 2.6)) / 0.74);
    }
  }

  private along(c: number) {
    const { pen, H, seam } = this;
    for (let i = 0; i <= SEAM; i++) pen.lineTo(c + seam[i], (i / SEAM) * H);
  }

  private side(side: Side, c: number) {
    const { pen, W, H } = this;
    const slots = side < 0 ? this.left : this.right;
    const stands = this.mode === "answer" || this.mode === "end";
    const seam = stands ? c + this.hw * 1.9 * clamp((this.p.x - 0.8) * 5) : c;
    const [x0, x1] = side < 0 ? [-40, seam + this.hw] : [seam, W + 40];
    if (x1 <= x0) return;
    const [z0, z1] = this.zone(side, this.p.x);
    const room = Math.max(0, z1 - z0);
    const shares: number[] = [];
    let rest = 1;
    for (let k = slots.length - 1; k >= 0; k--) {
      const share = k === 0 ? rest : rest * clamp(slots[k].grow.x, 0, 1.06);
      shares[k] = share;
      rest = Math.max(0, rest - share);
    }
    let from = side < 0 ? z0 : z1;
    slots.forEach((slot, k) => {
      const wide = room * shares[k];
      const first = k === 0;
      const last = k === slots.length - 1;
      const a = side < 0 ? from : from - wide;
      const b = side < 0 ? from + wide : from;
      from = side < 0 ? b : a;
      const bx0 = side < 0 ? (first ? x0 : a) : last ? x0 - this.hw : a;
      const bx1 = side < 0 ? (last ? x1 : b) : first ? x1 : b;
      if (bx1 - bx0 < 0.3) return;
      pen.save();
      pen.beginPath();
      if (side > 0 && last) {
        pen.moveTo(bx1, -40);
        pen.lineTo(seam, -40);
        this.along(seam);
        pen.lineTo(seam, H + 40);
        pen.lineTo(bx1, H + 40);
        pen.closePath();
      } else pen.rect(bx0, -40, bx1 - bx0 + (last ? 0 : 0.5), H + 80);
      pen.clip();
      pen.fillStyle = slot.bg;
      if (slot.burst && slot.burst.x < 0.99) {
        pen.fillStyle = slot.under;
        pen.fillRect(bx0, -40, bx1 - bx0 + 1, H + 80);
        const far = Math.hypot(W, H);
        for (const [n, color] of [RED, "#f2571d", ORANGE, "#ffc861", CREAM].entries()) {
          const r = far * (slot.burst.x * 1.75 - n * 0.14);
          if (r <= 0) continue;
          pen.fillStyle = color;
          pen.beginPath();
          pen.arc(c, H / 2, r, 0, TAU);
          pen.fill();
        }
      } else pen.fillRect(bx0, -40, bx1 - bx0 + 1, H + 80);
      if (slot.photo) this.photo(slot);
      else if (slot.text) {
        const gap = 5;
        const t0 = a + (side < 0 && !first ? gap : side > 0 && !last ? gap : 0);
        const t1 = b - (side < 0 && !last ? gap : side > 0 && !first ? gap : 0);
        this.words(slot, t0, t1, side, c, k);
      }
      pen.restore();
    });
  }

  private photo(slot: Slot) {
    const { W, H } = this;
    const newest = this.newest(this.right) === slot;
    const placed = this.centre(slot.place);
    const left = newest ? Math.min(placed, this.centre(this.p.x)) : this.centre(0);
    const tall = W < H && slot.photo === this.pictures.get("thumb");
    if (!tall) {
      this.crop(slot, left, 0, W - left, H, slot.focus);
      return;
    }
    const half = Math.round(H * 0.53);
    this.crop(slot, left, 0, W - left, half - 3, [0.645, 0.27, 1.05]);
    this.crop(slot, left, half + 3, W - left, H - half - 3, [0.4, 0.69, 1.5]);
  }

  private crop(slot: Slot, left: number, top: number, wide: number, high: number, [fx, fy, near]: readonly [number, number, number]) {
    const img = slot.photo;
    if (!img?.complete || !img.naturalWidth) return;
    const { pen } = this;
    const push = 1 + Math.min(0.09, (this.clock - slot.born) * 0.028) * (this.still.matches ? 0 : 1);
    const k = Math.max(wide / img.naturalWidth, high / img.naturalHeight) * near * push;
    const w = img.naturalWidth * k;
    const h = img.naturalHeight * k;
    const x = clamp(left + wide / 2 - w * fx, left + wide - w, left);
    const y = clamp(top + high / 2 - h * fy, top + high - h, top);
    pen.save();
    pen.beginPath();
    pen.rect(left - this.hw, top, wide + this.hw * 2, high);
    pen.clip();
    pen.drawImage(img, x, y, w, h);
    pen.restore();
  }

  private words(slot: Slot, x0: number, x1: number, side: Side, c: number, k: number) {
    const width = x1 - x0;
    if (width < Math.max(14, this.hw * 0.2)) return;
    const { pen, H, padY, clock, size } = this;
    const squeeze = clamp(1 - width / slot.home);
    const edge = c + side * this.hw * 0.97;
    const reach = Math.max(90, width * 0.32);
    const press = this.press.x * this.hw * 0.34 * size;
    const lag = this.lag.x * Math.min(120, width * 0.2);
    const bow = squeeze ** 2 * Math.min(34, this.W * 0.03, width * 0.26) * size;
    const crack = clamp((squeeze - 0.52) / 0.4) * Math.min(26, width * 0.14) * size;
    const kick = this.kick.x * Math.min(1, width / 260) * 20 * size;
    const hum = this.level * Math.min(16, width * 0.024) + (this.ringing ? 7 : 0);
    const { mouse } = this;
    const pull = this.hover.x * Math.min(40, this.W * 0.03) * size;
    const near = Math.min(210, this.W * 0.16) * size;
    const still = this.still.matches;
    const finger = this.finger;
    const warp = (x: number, y: number, v: number, i: number) => {
      if (still) return x;
      let o = 0;
      const d = Math.max(0, (x - edge) * side);
      const close = Math.exp(-d / reach);
      const bell = (v - finger) / 0.24;
      if (press > 0.2) o += side * press * Math.exp(-bell * bell) * close;
      o -= lag * Math.sin(v * Math.PI) * (0.35 + 0.65 * close);
      if (bow > 0.3) o += bow * Math.sin(v * TAU * 1.5 + k * 2);
      if (crack > 0.3) o += crack * rand(i * 3.1 + Math.floor(v * 7.99) * 1.7);
      if (kick) o += kick * Math.sin(v * TAU + i * 0.55);
      if (hum > 0.2) o += hum * Math.sin(v * TAU * 2 + i * 1.3 + clock * 46);
      if (pull > 0.4) {
        const dx = x - mouse.x;
        const dy = y - mouse.y;
        o += (pull * 1.65 * dx * Math.exp(-(dx * dx + dy * dy) / (near * near))) / (near * 0.5);
      }
      const room = Math.max(3, o * side > 0 ? (side > 0 ? this.W - 10 - x : x - 10) : 1e4);
      return room > 9e3 ? x + o : x + room * Math.tanh(o / room);
    };
    pen.fillStyle = slot.ink;
    pen.beginPath();
    trace(pen, slot.lines, x0, padY, x1, H - padY, warp);
    pen.fill();
  }


  private arrow(pen: CanvasRenderingContext2D, x: number, y: number) {
    const turn = this.turn.x;
    if (Math.abs(turn) < 0.03) return;
    const k = Math.min(this.hw * 1.24, 122) / 100;
    pen.save();
    pen.translate(x - clamp(this.lag.x + this.slosh.x * 0.5, -1, 1) * this.hw * 0.42, y);
    pen.scale(k * turn, k * Math.min(1.1, Math.abs(turn)));
    pen.fillStyle = CREAM;
    pen.beginPath();
    for (const [px, py] of [[-50, -13], [0, -13], [0, -42], [50, 0], [0, 42], [0, 13], [-50, 13]] as const) pen.lineTo(px, py);
    pen.fill();
    pen.restore();
  }

  private glass(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): GlassView {
    const blue = rgb(BLUE);
    let box: DOMRect | undefined;
    return {
      canvas,
      ctx,
      dirty: true,
      visible: false,
      parts: ["bend"],
      step: () => {
        const { moved } = this;
        this.moved = false;
        return moved;
      },
      lens: (refresh) => {
        if (refresh || !box) box = this.parts.track.getBoundingClientRect();
        const { hw, hh, inset } = this;
        const mx = Math.round(hw * 1.4);
        const my = inset;
        const c = this.centre(this.p.x);
        const speed = Math.min(1, Math.abs(this.lag.x));
        const width = hw * 2 + mx * 2;
        const height = hh * 2 + my * 2;
        const unit = (hw * 2) / 80;
        return {
          left: -mx,
          top: -my,
          width,
          height,
          unit,
          cx: width / 2,
          cy: height / 2,
          hx: hw * (1 + 0.05 * this.press.x + 0.1 * speed),
          hy: hh * (1 - 0.012 * speed),
          radius: 999,
          bodyX: 0,
          bevel: 40,
          shadow: 0.3,
          shadowSoftness: 30,
          shadowOffset: 0,
          strength: 1,
          tune: { rim: 2, rimWidth: 2.4, inner: 1.2, fresnel: 2.4, reflection: 0, caustic: 2 },
          color: [1, 1, 1],
          surface: blue,
          edgeClear: 0,
          refraction: {
            paint: (back) => {
              const k = this.dpr;
              const { stage } = this.parts;
              const x = c - hw - mx;
              back.drawImage(stage, x * k, 0, width * k, this.H * k, 0, 0, width, height);
              if (x < 0) back.drawImage(stage, 0, 0, 1, this.H * k, 0, 0, -x + 1, height);
              this.arrow(back, width / 2, this.H / 2);
              const over = x + width - this.W;
              if (over > 0) back.drawImage(stage, stage.width - 1, 0, 1, this.H * k, width - over - 1, 0, over + 1, height);
            },
            front: false,
            bezel: { depth: hw, bend: hw * -0.95, zoom: 1.25, split: 0.09, shine: 1 },
            refract: 0,
            magnify: 0,
            dispersion: 0,
            blurCenter: 0,
            blurEdge: 0,
            frost: 0,
          },
          cursorLight: true,
          pointerLight: true,
          screenX: box.left + c,
          screenY: box.top + this.H / 2,
        };
      },
      drawn: () => {
        this.parts.pill.dataset.glass = "";
      },
      lost: () => {
        delete this.parts.pill.dataset.glass;
        this.parts.pill.dataset.flat = "";
      },
    };
  }
}
