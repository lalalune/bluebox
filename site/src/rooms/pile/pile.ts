import { answer, JOKES, SAY, type Joke, type Line } from "./jokes.ts";
import { Pen, setLine, type SetLine } from "./letters.ts";
import { World, makePill, type Pill } from "./physics.ts";
import { Renderer, type Glass, type Pic, type Rgb, type Scene, type Shade, type Slab, type Word } from "./render.ts";
import { Sound } from "./sound.ts";

export type Said = { text: string; who: Line["who"]; hang: boolean; door?: boolean } | null;
export type Parts = { stage: HTMLElement; canvas: HTMLCanvasElement; strip: HTMLElement; speech: HTMLElement; input: HTMLInputElement; pills: HTMLElement[] };
export type Hooks = { say: (said: Said) => void; tell: (text: string) => void; end: (over: boolean) => void; wrote: () => void; broken: () => void };

type Where = "away" | "sky" | "pile" | "fly" | "phone" | "done" | "write";
type Rect = readonly [number, number, number, number];
type Item = { id: number; joke: Joke; label: string; lines: Line[]; big: number; shot: number; where: Where; pill: Pill; word: Word | null; back: Word | null; backBox: { hx: number; hy: number }; flip: number; flipTo: number; lit: number; near: boolean; length: number };
type Fly = { item: Item; t: number; long: number; x0: number; y0: number; x1: number; y1: number; a: number; spin: number };
type Balloon = { item: Item; x: number; y: number; vx: number; vy: number; t: number; life: number; seen: number; a: number; go: boolean };
type Call = { item: Item; t: number; at: number; rang: number; next: number; alone: boolean };

const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';
const CREAM: Rgb = [0.985, 0.955, 0.89];
const BLACK: Rgb = [0.07, 0.06, 0.055];
const NONE: Rgb = [0, 0, 0];
const FALL: Record<string, readonly [number, number, number]> = {
  gym: [0.36, -0.2, 0.5], dentist: [0.66, 0.16, 0.78], fee: [0.24, 0.24, 0.95], open: [0.74, -0.22, 1.1], vet: [0.42, 0.14, 1.26],
  landlord: [0.82, 0.3, 1.42], table: [0.18, -0.24, 1.56], insurance: [0.6, -0.12, 1.72], mom: [0.46, 0.1, 2.0],
};
const FIRST = ["gym", "vet"];
const DOWN = 3;
const INK = 0.385;
const ease = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class Pile {
  readonly sound = new Sound();
  private world = new World();
  private draw: Renderer;
  private items: Item[];
  private pen = new Pen();
  private lines: SetLine[] = [];
  private W = 1; private H = 1; private floor = 1; private pad = 12; private small = false; private low = false; private head = 56;
  private tall = 80; private ink = INK; private lid = -1e9; private wall = 1000; private jawSize = 100;
  private view: Record<"night" | "close" | "day", Rect> = { night: [0, 0, 1, 1], close: [0, 0, 1, 1], day: [0, 0, 1, 1] };
  private dave = { x: 0, y: 0, near: 100 }; private hits = 0; private jawless = false; private cut = 0;
  private ruler = document.createElement("canvas").getContext("2d")!;
  private phone = { hx: 100, hy: 50, x: 0, y: 0, a: 0, ox: 0, oy: 0, vx: 0, vy: 0, turn: 0, vturn: 0, fat: 0, vfat: 0, lamp: 0, hop: 0, tilt: 0 };
  private flies: Fly[] = []; private balloons: Balloon[] = []; private queue: Item[] = []; private call: Call | null = null;
  private time = 0; private rest = 0; private clock = 0; private raf = 0; private spare = 0;
  private shake = 0; private dawn = 0;
  private idle = 0; private touched = false; private hinted = false; private over = false; private misses = 0; private moms = 0; private wrote = 0;
  private played = 0; private keys = false; private scrolled = false;
  private said: Said = null; private sayUntil = Infinity; private side = 0;
  private reading = 0;
  private hand: { item: Item; id: number; x: number; y: number; at: number; far: number; trail: { x: number; y: number; t: number }[] } | null = null;
  private resting = true; private lifted = false;
  private quality = 1; private slow = 0; private seen = true; private dirty = 2; private gone = false;
  private off: (() => void)[] = [];
  private ratio = 1;
  cost = 0;

  constructor(private parts: Parts, private hooks: Hooks, private calm: boolean) {
    this.draw = new Renderer(parts.canvas);
    this.items = JOKES.map((joke, id) => ({ id, joke, label: joke.label, lines: joke.call, big: 1, shot: 0, where: "away", pill: makePill(100, 40, joke.mass), word: null, back: null, backBox: { hx: 1, hy: 1 }, flip: 1, flipTo: 1, lit: 0, near: false, length: 100 }));
    this.world.bed.calm = calm;
    this.world.onHit = (pill, speed, other, x) => this.hit(pill, speed, other, x);
    this.layout();
    const bring = (...names: Pic[]) => Promise.all(names.map((name) => this.draw.load(name, `/pile/${name}.webp`).then(() => { this.dirty = 2; }, () => undefined)));
    void bring("night", "body", "hand", "lamp").then(() => { if (!this.gone) void bring("jaw", "gone", "close", "day"); });
    const watch = new ResizeObserver(() => this.layout());
    watch.observe(parts.stage);
    const eye = new IntersectionObserver(([e]) => { this.seen = e.isIntersecting; if (!this.seen) this.sound.rest(); else if (this.sound.on && !this.resting) this.sound.toggle(true); });
    eye.observe(parts.stage);
    this.off.push(() => watch.disconnect(), () => eye.disconnect());
    const lost = (e: Event) => { e.preventDefault(); this.hooks.broken(); };
    parts.canvas.addEventListener("webglcontextlost", lost);
    this.off.push(() => parts.canvas.removeEventListener("webglcontextlost", lost));
    for (const item of this.items) this.listen(item);
    this.write();
    const doc = <K extends keyof DocumentEventMap>(name: K, f: (e: DocumentEventMap[K]) => void) => { document.addEventListener(name, f, { passive: true }); this.off.push(() => document.removeEventListener(name, f)); };
    doc("keydown", (e) => { this.keys = true; if (e.key === "Escape" && this.seen && this.call) this.hangUp(); });
    doc("pointerdown", () => { this.keys = false; });
    doc("scroll", () => { if (window.scrollY > 40) this.scrolled = true; });
    this.start();
    this.clock = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    for (const f of this.off) f();
    this.sound.destroy();
    this.draw.destroy();
  }


  sleep(on: boolean) {
    this.resting = on;
    if (on) this.sound.rest();
    else if (this.sound.on) this.sound.toggle(true);
    this.dirty = 3;
  }
  lift(up: boolean) {
    if (this.lifted && !up && !this.calm) this.phone.vfat += 7;
    this.lifted = up;
    this.dirty = 3;
  }
  get where() { return this.phone.x ? { x: this.phone.x, y: this.phone.y, hx: this.phone.hx, a: this.phone.a } : null; }


  private layout() {
    const { stage, strip } = this.parts;
    const W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H) return;
    const was = { W: this.W, floor: this.floor, tall: this.tall };
    this.W = W; this.H = H; this.small = W < 720;
    const { small, world } = this;
    const low = this.low = H < 440;
    this.pad = small ? 12 : Math.max(24, W * 0.026);
    this.head = small || low ? 50 : 60;
    this.floor = H - strip.offsetHeight - (small ? 4 : 8);
    const { floor, pad, phone } = this;
    phone.hx = (small ? Math.min(W * 0.235, 104, H * 0.15) : Math.min(W * 0.135, 230, H * 0.23)) * 1.08;
    phone.hy = phone.hx * (1120 / 2400);
    const top = this.head + phone.hy * 2 * 0.9 + (small ? 72 : 42);
    world.bed.least = low ? 0.42 : small ? 0.36 : 0.35;
    world.bed.set(pad, W - pad, floor, Math.max(low ? 64 : 150, floor - top));
    const gap = small ? 5 : low ? 3.5 : 9;
    const texts = low && !small ? ["NEVER MAKE A PHONE CALL AGAIN."] : small ? ["NEVER", "MAKE A", "PHONE", "CALL", "AGAIN."] : ["NEVER MAKE", "A PHONE CALL", "AGAIN."];
    this.lines = texts.map((t) => setLine(t, W - 2 * pad, gap, low && !small));
    this.pen.piece = small ? 16 : 26;
    this.wall = small ? W - 4 : W - pad - phone.hx * 2 * 0.95 - 8;
    world.left = 4; world.right = this.wall; world.ledge = -1e9;
    world.gravity = small ? 2300 : 2900;
    this.lid = world.roof = small ? this.head + phone.hy * 1.9 + 16 : -1e9;
    world.lie = small ? 150 : 62;
    this.ink = low ? 0.43 : small ? 0.42 : INK;
    this.words();
    world.bed.most = this.items.reduce((sum, i) => sum + (this.plays(i) ? i.pill.mass : 0), 0);
    this.look();
    if (was.W > 1) {
      for (const item of this.items) {
        const { pill } = item;
        if (item.joke.kind === "call" && !this.plays(item) && (item.where === "pile" || item.where === "sky") && this.hand?.item !== item) {
          item.where = "away";
          pill.solid = false;
        }
        pill.x = clamp((pill.x / was.W) * W, pill.hx * 0.6, this.wall - pill.hx * 0.6);
        pill.y = floor - (was.floor - pill.y) * (this.tall / was.tall);
      }
    }
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.draw.size(W, H, this.ratio * this.quality);
    this.dirty = 3;
  }

  private plays({ joke }: Item) {
    return (joke.kind === "call" || joke.kind === "mom") && !((this.small || this.low) && joke.wide) && !(this.small && this.H < 540 && joke.roomy);
  }

  private look() {
    const { W, H, small, floor, phone: f } = this;
    const y = small ? this.head + f.hy * 2 + 66 : this.low ? 104 : Math.min(this.head + H * 0.165, 215), x = small ? W * 0.3 : W * 0.46;
    const put = (u: number, v: number, x: number, least: number, y: number): Rect => {
      const s = Math.max(least, (W * 1.03) / 960, (floor - y) / (720 - v), (y + 14) / v);
      return [clamp(x - u * s, W * 1.01 - 960 * s, -W * 0.01), y - v * s, 960 * s, 720 * s];
    };
    const night = put(465, 282, x, small ? 0.72 : 1.2, y);
    this.view = { night, close: small ? put(465, 282, x, 1.22, y) : put(440, 104, x, 2, y), day: put(600, 134, small ? W * 0.34 : W * 0.6, small ? 0.9 : 1.2, small ? y - 32 : y) };
    this.dave = { x: night[0] + (465 / 960) * night[2], y, near: small ? W * 0.17 : Math.min(W * 0.11, night[2] * 0.12) };
    this.jawSize = night[2] * (small ? 0.125 : 0.108);
    const jaw = this.items.find((i) => i.joke.kind === "jaw")!;
    const p = makePill(this.jawSize * 1.02, this.jawSize * 0.94, jaw.joke.mass);
    Object.assign(jaw.pill, { hx: p.hx, r: p.r, ii: p.ii, im: p.im }); jaw.length = this.jawSize * 1.02;
  }
  private long(text: string, font: string) { this.ruler.font = font; return this.ruler.measureText(text).width; }

  private words() {
    const { small, W, H } = this;
    const px = Math.min(window.devicePixelRatio || 1, 2) * (W > 900 ? 1 : 1.25);
    const long = (text: string, font: string) => this.long(text, font);
    const mine = this.items.filter((i) => this.plays(i));
    const { ink } = this;
    const wide = mine.reduce((sum, i) => sum + (long(i.label, `700 100px ${FONT}`) / 100) * ink + 1.02, 0);
    const room = this.floor - this.world.bed.full * this.world.bed.least - this.head - (small ? this.phone.hy * 1.9 + 62 : this.low ? 16 : 74);
    const across = small ? W - 8 : this.wall;
    this.tall = clamp(Math.sqrt((Math.max(120, room) * across * (small ? 0.54 : 0.66)) / wide), this.low ? 32 : small ? 36 : 46, small ? 48 : Math.min(104, H * 0.125));
    const size = this.tall * ink;
    const sheet = document.createElement("canvas");
    sheet.width = 2048; sheet.height = 2048;
    const c = sheet.getContext("2d")!;
    c.textBaseline = "alphabetic"; c.fillStyle = "#fff";
    let x = 0, y = 0, row = 0;
    const put = (w: number, h: number, paint: (x: number, y: number) => void): Word => {
      const pw = Math.ceil(w * px) + 24, ph = Math.ceil(h * px) + 24;
      if (x + pw > 2048) { x = 0; y += row; row = 0; }
      const ox = x, oy = y;
      c.save(); c.translate(ox + 12, oy + 12); c.scale(px, px); paint(0, 0); c.restore();
      x += pw; row = Math.max(row, ph);
      return { u: (ox + 12) / 2048, v: (oy + 12) / 2048, w: (w * px) / 2048, h: (h * px) / 2048, hx: w / 2, hy: h / 2 };
    };
    for (const item of this.items) {
      const { joke, label } = item;
      if (joke.kind === "jaw") continue;
      const bold = `700 ${size}px ${FONT}`;
      const w = long(label || SAY.dread, bold) + 4, h = size * 1.3;
      item.word = label ? put(w, h, () => { c.font = bold; c.fillText(label, 2, size * 0.98); }) : null;
      item.length = w - 4 + this.tall * 1.02;
      const fresh = makePill(item.length, this.tall, joke.mass);
      Object.assign(item.pill, { hx: fresh.hx, r: fresh.r, ii: fresh.ii, im: fresh.im });
      if (!joke.done[0]) continue;
      const s = small || this.low ? 17 : clamp(W * 0.0175, 17, 28);
      const first = `800 ${s}px ${FONT}`, then = `500 ${s}px ${FONT}`;
      const a = long(joke.done[0], first), b = joke.done[1] ? long(joke.done[1], then) : 0;
      const two = b > 0;
      const tw = (two ? Math.max(a, b) : a + (b ? s * 0.32 + b : 0)) + 4, th = two ? s * 2.5 : s * 1.3;
      item.back = put(tw, th, () => {
        c.font = first; c.fillText(joke.done[0], two ? (tw - a) / 2 : 2, s * 0.98);
        c.font = then; if (b) c.fillText(joke.done[1], two ? (tw - b) / 2 : 2 + a + s * 0.32, two ? s * 2.2 : s * 0.98);
      });
      item.backBox = { hx: tw / 2 + s * (two ? 1.15 : 1.35), hy: th / 2 + s * (two ? 0.62 : 0.78) };
    }
    this.draw.setWords(sheet);
  }

  start() {
    const { items, world, small } = this;
    this.time = 0; this.idle = 0; this.over = false; this.hinted = false; this.touched = false; this.played = 0; this.reading = 0; this.jawless = false; this.cut = 0; this.hits = 0; this.dawn = this.calm ? 0 : this.dawn;
    this.flies = []; this.balloons = []; this.queue = []; this.call = null; this.hand = null;
    this.say(null);
    this.hooks.end(false);
    this.sound.hold(true);
    const span = this.wall - 8;
    for (const item of items) {
      const p = item.pill;
      const [at, turn] = FALL[item.joke.id] ?? [0.5, 0, 0];
      if (item.where === "write") continue;
      item.where = this.plays(item) ? "sky" : "away";
      item.flip = item.flipTo = 1; item.lit = 0; item.shot = 0;
      const half = item.length / 2;
      Object.assign(p, { x: clamp(at * span, half + 8, span - half), y: -this.tall * 1.4, a: turn * (small ? 0.8 : 1), vx: 0, vy: 0, w: 0, solid: false, load: 0, burden: 1, low: false, held: null });
    }
    world.pills = items.map((i) => i.pill);
    if (this.calm) {
      for (let t = 0; t < 7; t += 1 / 120) { this.time = t; this.drop(); world.step(1 / 120); }
      this.shake = 0; this.time = 0;
    }
    this.dirty = 3;
  }

  private drop() {
    for (const item of this.items) {
      if (item.where !== "sky") continue;
      const [, , when] = FALL[item.joke.id];
      if (this.time < when) continue;
      item.where = "pile";
      item.pill.solid = true;
      item.pill.vy = this.H * 1.25;
      item.pill.w = item.pill.a * -1.2;
    }
  }

  private hit(pill: Pill, speed: number, other: Pill | null, x: number) {
    const hard = speed / 1500;
    if (!other) this.world.bed.kick(x, pill.hx + pill.r + 40, Math.min(1700, speed) * 0.34 * Math.min(1.7, pill.mass) * (this.calm ? 0.1 : 1) * (this.world.bed.full / 500));
    if (!this.calm) this.shake = Math.min(1, this.shake + hard * 0.42 * Math.min(1.8, pill.mass));
    if (hard > 0.12) { if (pill === this.kind("jaw").pill) this.sound.bone(hard); else this.sound.clunk(hard, !other); }
  }


  private spot(e: PointerEvent) {
    const r = this.parts.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private listen(item: Item) {
    const el = this.parts.pills[item.id];
    const on = <K extends keyof HTMLElementEventMap>(name: K, f: (e: HTMLElementEventMap[K]) => void, how?: AddEventListenerOptions) => {
      el.addEventListener(name, f as EventListener, how);
      this.off.push(() => el.removeEventListener(name, f as EventListener));
    };
    let touch: { x: number; y: number; t: number; scrolls: boolean | null } | null = null;
    on("touchstart", (e) => { touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), scrolls: this.scrolled || this.over ? null : false }; }, { passive: true });
    on("touchmove", (e) => {
      if (!touch) return;
      touch.scrolls ??= performance.now() - touch.t < 170 && Math.abs(e.touches[0].clientY - touch.y) > 1.6 * Math.abs(e.touches[0].clientX - touch.x);
      if (!touch.scrolls && e.cancelable) e.preventDefault();
    }, { passive: false });
    on("pointerdown", (e) => {
      if (item.where !== "pile" || this.hand || e.button) return;
      el.setPointerCapture(e.pointerId);
      const { x, y } = this.spot(e);
      const p = item.pill;
      const c = Math.cos(p.a), s = Math.sin(p.a), dx = x - p.x, dy = y - p.y;
      p.held = { lx: clamp(c * dx + s * dy, -p.hx - p.r, p.hx + p.r), ly: clamp(-s * dx + c * dy, -p.r, p.r), tx: x, ty: y };
      this.hand = { item, id: e.pointerId, x, y, at: performance.now(), far: 0, trail: [{ x, y, t: performance.now() }] };
      this.awake(true);
    });
    on("pointermove", (e) => {
      const hand = this.hand;
      if (!hand || hand.item !== item || hand.id !== e.pointerId || !item.pill.held) return;
      const { x, y } = this.spot(e);
      hand.far = Math.max(hand.far, Math.hypot(x - hand.x, y - hand.y));
      item.pill.held.tx = clamp(x, 4, this.W - 4); item.pill.held.ty = clamp(y, 8, this.H);
      const t = performance.now();
      hand.trail.push({ x, y, t });
      while (hand.trail.length > 2 && t - hand.trail[0].t > 90) hand.trail.shift();
      this.awake(true);
    });
    const up = (e: PointerEvent) => {
      const hand = this.hand;
      if (!hand || hand.item !== item || hand.id !== e.pointerId) return;
      this.hand = null;
      item.pill.held = null;
      this.awake(true);
      if (e.type === "pointercancel") return;
      const t = performance.now(), first = hand.trail[0], last = hand.trail[hand.trail.length - 1];
      const long = Math.max(16, t - first.t) / 1000;
      const vx = clamp((last.x - first.x) / long, -3600, 3600), vy = clamp((last.y - first.y) / long, -3600, 3600);
      if (hand.far < 7 && t - hand.at < 450) return this.toss(item, 0, -this.H * 0.9);
      this.release(item, vx, vy);
    };
    on("pointerup", up); on("pointercancel", up);
    on("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      if (item.where !== "pile" || e.repeat) return;
      this.awake(true);
      this.toss(item, 0, -this.H * 0.9);
      if (!this.staysHere(item)) this.focusAfter(item);
    });
    on("click", (e) => { if (e.detail === 0 && item.where === "pile") { this.awake(true); this.toss(item, 0, -this.H * 0.9); } });
    on("pointerenter", (e) => { item.near = e.pointerType === "mouse"; });
    on("pointerleave", () => { item.near = false; });
    on("focus", () => { this.dirty = 2; });
  }

  private awake(byHand = false) {
    this.dirty = 2; this.rest = 0;
    if (byHand) { this.idle = 0; this.touched = true; }
  }

  private staysHere(item: Item) {
    return item.joke.kind === "mom" || (item.joke.kind === "own" && !!answer(item.label, 0).back);
  }

  private focus(item: Item) {
    const el = this.parts.pills[item.id];
    el.hidden = false;
    el.focus({ preventScroll: true });
  }
  private focusAfter(item: Item) {
    const there = this.items.filter((i) => i !== item && i.where === "pile");
    const calls = there.filter((i) => i.joke.kind === "call" || i.joke.kind === "own"), row = calls.length ? calls : there;
    const next = row.find((i) => i.id > item.id) ?? row[0];
    if (next) this.focus(next);
  }

  private kind(kind: Joke["kind"]) { return this.items.find((i) => i.joke.kind === kind)!; }

  private release(item: Item, vx: number, vy: number) {
    const p = item.pill, f = this.phone, d = this.dave;
    const dx = f.x - p.x, dy = f.y - p.y, speed = Math.hypot(vx, vy), far = Math.hypot(dx, dy);
    const toPhone = (vx * dx + vy * dy) / (speed * far + 1);
    const ex = d.x - p.x, ey = d.y - p.y, off = Math.hypot(ex, ey), toDave = (vx * ex + vy * ey) / (speed * off + 1);
    const close = Math.abs(dx) < f.hx * 1.25 + p.hx * 0.4 && Math.abs(dy) < f.hy * 2.1;
    if (speed > 480 && !close && ((off < d.near && toPhone < 0.7) || (toDave > 0.84 && toDave > toPhone))) {
      const t = clamp(off / Math.max(speed, 1100), 0.05, 0.42);
      p.vx = ex / t; p.vy = ey / t - 0.5 * this.world.gravity * t; p.w = clamp(vx * 0.004, -6, 6);
      item.shot = 1; p.ghost = true;
      if (off < d.near * 0.62 + p.r) return this.strike(item);
      this.sound.swoosh();
      return;
    }
    const aimed = speed > this.W * 0.12 + 170 && toPhone > 0.56;
    if (aimed || close || (!this.small && p.x > this.wall - p.r)) return this.toss(item, vx, vy);
    p.vx = vx * 0.8; p.vy = vy * 0.8;
    if (speed > 500) item.shot = 0.7;
    if (speed > 650 && !this.call && item.joke.kind !== "mom") this.say({ text: SAY.missed[this.misses++ % SAY.missed.length], who: "blue", hang: false }, 1.9);
  }

  private strike(item: Item) {
    const p = item.pill, d = this.dave, jaw = this.kind("jaw");
    item.shot = 0;
    const from = p.x < d.x ? -1 : 1;
    if (!this.calm) {
      p.w = from * 5; this.lob(item, from * this.W * 0.2);
      this.shake = 1; this.cut = this.draw.has("close") ? 1.35 : 0;
      this.sound.crack();
      if (!this.jawless && !this.over && this.draw.has("jaw")) {
        this.jawless = true;
        jaw.where = "pile";
        Object.assign(jaw.pill, { x: d.x - this.jawSize * 0.05, y: d.y + this.jawSize * (this.small ? 0.45 : 1.1), a: 0.05, w: -from * 6.6, solid: true, load: 0, low: false, ghost: true, held: null });
        this.lob(jaw, -from * this.W * 0.075);
        jaw.big = this.small ? 1.55 : 2.1;
        this.hooks.tell(SAY.jaw[0]);
      }
    }
    const line = SAY.dave[this.hits++ % SAY.dave.length];
    if (!this.call) this.say({ text: line, who: "blue", hang: false }, 2.6);
    else this.hooks.tell(line);
    this.dirty = 2;
  }

  private lob(item: Item, vx: number) {
    const p = item.pill, tall = p.r + p.hx * 0.6, wide = p.r + p.hx + 20, to = p.x + vx * 0.9;
    let top = p.y;
    for (const { pill: q, where } of this.items) {
      const half = Math.abs(Math.cos(q.a)) * q.hx + q.r;
      if (q === p || where !== "pile" || q.ghost || q.x + half < Math.min(p.x, to) - wide || q.x - half > Math.max(p.x, to) + wide) continue;
      top = Math.min(top, q.y - Math.abs(Math.sin(q.a)) * q.hx - q.r);
    }
    const peak = Math.max(-tall * 0.7, Math.min(p.y - 20, top - tall - 24));
    p.vx = vx; p.vy = -Math.sqrt(2 * this.world.gravity * (p.y - peak));
  }


  private write() {
    const { input } = this.parts;
    const on = <K extends keyof HTMLElementEventMap>(name: K, f: (e: HTMLElementEventMap[K]) => void) => { input.addEventListener(name, f); this.off.push(() => input.removeEventListener(name, f)); };
    on("input", () => {
      const most = (this.small ? this.W - 24 : this.wall * 0.8) - this.tall * 1.1 * this.kind("own").big, font = `700 ${this.tall * this.ink * this.kind("own").big}px ${FONT}`;
      while (input.value.length > 1 && this.long(input.value, font) > most) input.value = input.value.slice(0, -1);
      this.dirty = 2;
    });
    on("blur", () => this.written(false));
    on("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); this.written(true); }
      if (e.key === "Escape") { const own = this.kind("own"); own.where = "away"; input.hidden = true; input.blur(); this.awake(true); }
    });
  }

  mine() {
    const own = this.kind("own"), { input } = this.parts;
    this.awake(true);
    if (own.where === "pile") return this.say({ text: SAY.first, who: "blue", hang: false }, 2.2);
    if (own.where === "fly" || own.where === "phone") return;
    if (own.where !== "write") {
      own.where = "write"; own.label = ""; own.flip = own.flipTo = 1; own.big = Math.max(1, (this.small || this.low ? 19 : 24) / (this.tall * this.ink));
      input.value = "";
      this.words();
      Object.assign(own.pill, { x: this.desk.x, y: this.calm ? this.desk.y : -this.tall, a: this.calm ? 0 : -0.12, vx: 0, vy: 0, w: 0, solid: false, load: 0, low: false, held: null });
      if (this.said && !this.said.hang) this.say(null);
    }
    input.hidden = false;
    input.focus({ preventScroll: true });
  }
  private get desk() {
    const f = this.phone;
    return this.small ? { x: this.W / 2, y: this.head + f.hy * 1.9 + 70 } : { x: (this.wall + this.pad) / 2, y: this.low ? this.head + 40 : Math.max(this.head + this.tall, this.H * 0.27) };
  }

  private written(byKey: boolean) {
    const own = this.kind("own"), { input } = this.parts;
    if (own.where !== "write") return;
    own.label = input.value.replace(/\s+/g, " ").trim() || SAY.fine;
    own.where = "pile";
    input.hidden = true;
    const el = this.parts.pills[own.id];
    el.setAttribute("aria-label", own.label);
    this.words();
    Object.assign(own.pill, { solid: true, vy: this.H * 0.5, w: 0.5 });
    if (byKey) this.focus(own);
    this.awake(true);
    if (!this.call && this.time > this.reading) this.say({ text: SAY.written, who: "blue", hang: false }, 3.4);
  }

  private toss(item: Item, vx: number, vy: number) {
    const p = item.pill;
    item.where = "fly"; p.solid = false; p.held = null; p.load = 0; item.shot = 0;
    const long = clamp(Math.hypot(this.phone.x - p.x, this.phone.y - p.y) / 1500, 0.3, 0.5);
    const x1 = clamp(p.x + vx * long * 0.42, -60, this.W + 60), y1 = clamp(p.y + vy * long * 0.42 - (this.small ? 30 : 70), -this.tall, this.H);
    this.flies.push({ item, t: 0, long: this.calm ? 0.25 : long, x0: p.x, y0: p.y, x1, y1, a: p.a, spin: clamp((this.phone.x - p.x) * 0.004 + vx * 0.0006, -2.6, 2.6) });
    this.sound.swoosh();
    this.said && !this.said.hang && this.say(null);
    this.dirty = 2;
  }


  private say(said: Said, long = Infinity) {
    this.said = said; this.sayUntil = this.time + long;
    this.hooks.say(said);
    this.dirty = 2;
  }

  private land(item: Item) {
    const f = this.phone;
    if (!this.calm) { f.vturn += 3.4; f.vx += 260; f.vfat += 9; this.shake = Math.min(1, this.shake + 0.35); if (!this.small) this.world.bed.kick(f.x, f.hx, 420); }
    if (item.joke.kind === "mom") {
      this.handBack(item, this.moms ? SAY.momAgain[(this.moms - 1) % SAY.momAgain.length] : SAY.mom);
      this.moms++;
      return;
    }
    if (item.joke.kind === "own") {
      const { says, back } = answer(item.label, this.wrote++);
      this.hooks.wrote();
      if (back) return this.handBack(item, says[0]);
      item.lines = says.map((text) => ({ who: "blue", says: text }));
    }
    if (item.joke.kind === "jaw") item.lines = SAY.jaw.map((text) => ({ who: "blue", says: text }));
    if (this.touched && this.call?.alone) this.breakOff();
    item.where = "phone";
    this.sound.gulp();
    this.queue.push(item);
  }

  private breakOff() {
    const { item } = this.call!, p = item.pill, f = this.phone;
    this.call = null;
    this.sound.hush();
    item.where = "pile";
    Object.assign(p, { solid: true, low: true, x: Math.min(this.wall - p.hx * 0.7 - p.r, f.x - f.hx * 0.6), y: f.y + (this.small ? f.hy + p.r + 10 : -f.hy * 0.6), a: 0.16, vx: this.calm ? 0 : -this.W * 0.36, vy: 0, w: this.calm ? 0 : -1.4, load: 0 });
    this.say(null);
  }

  private handBack(item: Item, line: string) {
    const f = this.phone, p = item.pill;
    item.where = "pile";
    Object.assign(p, { solid: true, low: true, x: Math.min(this.wall - p.hx * 0.7 - p.r, f.x - f.hx * 0.6), y: f.y + (this.small ? f.hy + p.r + 10 : -f.hy * 0.6), a: 0.16, vx: this.calm ? 0 : -this.W * 0.42, vy: this.calm ? 0 : this.small ? 60 : -260, w: this.calm ? 0 : -1.6 });
    this.sound.busy();
    f.vturn -= 6;
    if (!this.call) this.say({ text: line, who: "blue", hang: false }, this.over && item.joke.kind === "mom" ? Infinity : 3.2);
    else this.hooks.tell(line);
  }

  private ringing(dt: number) {
    const f = this.phone;
    f.hop += (0 - f.hop) * Math.min(1, dt * 26); f.tilt += (0 - f.tilt) * Math.min(1, dt * 26);
    const hasRead = this.touched && this.time > this.reading - 1.2;
    if (!this.call && this.queue.length && (hasRead || this.time > this.reading) && this.balloons.every((b) => b.go || b.t > 1.9)) {
      const item = this.queue.shift()!;
      this.reading = 0;
      const first = !this.touched && this.played < 2;
      this.call = { item, t: 0, at: -1, rang: 0, next: item.joke.kind !== "call" || first || this.queue.length ? 0.6 : 1.12, alone: !this.touched };
      for (const b of this.balloons) b.go = true;
      this.say(null);
    }
    const call = this.call;
    if (!call) { f.lamp += (0.12 - f.lamp) * Math.min(1, dt * 6); return; }
    call.t += dt;
    const { lines, joke } = call.item;
    if (call.at < 0) {
      const burst = call.t % 0.6 < 0.4;
      if (burst && call.rang <= Math.floor(call.t / 0.6)) { call.rang++; this.sound.ring(0.4); }
      if (burst && !this.calm) {
        f.hop = Math.abs(Math.sin(call.t * 47)) * f.hy * 0.13; f.tilt = Math.sin(call.t * 61) * 0.028;
        f.vx += Math.sin(call.t * 71) * 60; f.vturn += Math.sin(call.t * 53) * 0.5;
      }
      f.lamp = burst ? 0.75 + 0.35 * Math.sin(call.t * 40) : 0.3;
    } else {
      f.lamp += ((lines[call.at]?.who === "blue" ? 0.8 + 0.3 * Math.sin(call.t * 23) * Math.sin(call.t * 7.7) : 0.3) - f.lamp) * Math.min(1, dt * 14);
    }
    if (call.t < call.next) return;
    call.at++; call.t = 0;
    const line = lines[call.at];
    if (line) {
      call.next = this.sound.on && line.seconds ? line.seconds + 0.34 : line.read ?? 1.25 + line.says.length * 0.025;
      if (this.queue.length && !this.sound.on) call.next *= 0.85;
      this.say({ text: line.says, who: line.who, hang: joke.kind === "call" && !line.door, door: line.door });
      this.sound.say(line.file, line.says);
      return;
    }
    this.finish(call.item);
  }

  private finish(item: Item) {
    this.call = null;
    this.say(null);
    if (!this.touched) this.hinted = false;
    if (item.joke.kind !== "call") { item.where = "away"; return; }
    this.sound.ding();
    item.where = "done";
    const f = this.phone, { joke } = item;
    const chars = joke.done[0].length + joke.done[1].length, life = 1.8 + chars * 0.045;
    this.hooks.tell(`${item.label}: ${joke.done.join(" ")}`);
    if (this.left === 0) this.sound.rise();
    if (item.lines.some((line) => line.door)) {
      this.say({ text: item.lines[item.lines.length - 1].says, who: "blue", hang: false, door: true });
      if (this.left === 0) this.reading = this.time + 5;
      return;
    }
    if (this.small) {
      this.reading = this.time + life;
      this.say({ text: joke.done.join(" ").trim(), who: "answer", hang: false }, life);
      return;
    }
    this.balloons.push({ item, x: f.x, y: f.y - f.hy * 0.4, vx: 0, vy: this.calm ? 0 : -this.H * 0.3, t: 0, life, seen: 0, a: 0, go: false });
    if (this.calm) { const at = this.slot(item); const b = this.balloons[this.balloons.length - 1]; b.x = at.x; b.y = at.y; }
    else { f.vfat -= 8; f.vy -= 200; }
  }

  private get left() {
    return this.items.filter((i) => (i.joke.kind === "call" || i.joke.kind === "own") && i.where !== "away" && i.where !== "done").length;
  }

  hangUp() {
    const call = this.call;
    if (!call || call.item.joke.kind !== "call") return;
    this.call = null;
    this.sound.hush(); this.sound.busy();
    this.awake(true);
    const p = call.item.pill, f = this.phone;
    call.item.where = "pile";
    Object.assign(p, { solid: true, x: Math.min(this.wall - p.hx * 0.8 - p.r, f.x - f.hx * 0.7), y: f.y + (this.small ? f.hy + p.r + 10 : -f.hy), a: 0.2, vx: -this.W * 0.25, vy: this.small ? 40 : -120, w: -1, load: 0, low: true });
    if (this.keys) this.focus(call.item);
    this.say({ text: SAY.hungUp, who: "blue", hang: false }, 2.8);
  }

  private slot(item: Item) {
    const { hx, hy } = item.backBox, f = this.phone;
    if (this.small) return { x: clamp(f.x, hx + 10, this.W - hx - 10), y: f.y };
    const y = Math.max(10 + hy, f.y - f.hy * 0.96 - 14 - hy), high = y - hy < this.head - 6;
    return { x: clamp(f.x, hx + 10, this.W - this.pad - hx - (high ? 100 : 0)), y };
  }


  private frame = (now: number) => {
    if (this.gone) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = (now - this.clock) / 1000;
    this.clock = now;
    if (!this.seen) return;
    const dt = clamp(raw, 0, 1 / 24);
    const from = performance.now();
    if (!this.resting) this.step(dt);
    else if (!this.phone.x) this.step(0);
    if (this.dirty > 0) {
      this.dirty--;
      this.paint();
      if (raw > 0.024) this.slow++; else this.slow = Math.max(0, this.slow - 0.5);
      if (this.slow > 36 && this.quality > 0.5 && this.time > 1) {
        this.quality = Math.max(0.5, this.quality - 0.25); this.slow = 0;
        this.draw.size(this.W, this.H, this.ratio * this.quality);
      }
    }
    this.cost += (performance.now() - from - this.cost) * 0.1;
  };

  private step(dt: number) {
    const { world, phone: f } = this;
    this.time += dt;
    if (this.call || this.queue.length || this.flies.length || this.balloons.length || this.time < this.reading) this.idle = 0; else this.idle += dt;
    this.drop();
    const active = this.items.some((i) => i.where === "sky" || i.where === "write") || this.cut > 0 || this.hand || this.flies.length || this.balloons.length || this.call || this.queue.length;
    if (active || !world.still) this.rest = 0; else this.rest += dt;
    if (this.rest < 0.5) {
      this.dirty = Math.max(this.dirty, 1);
      this.spare = Math.min(this.spare + dt * (this.cut > 0 ? 0.5 : 1), 0.05);
      while (this.spare >= 1 / 120) { world.step(1 / 120); this.spare -= 1 / 120; }
    }
    if (this.cut > 0) { this.cut -= dt; this.dirty = 2; }
    for (const item of this.items) {
      if (item.shot <= 0 || item.where !== "pile") continue;
      item.shot -= dt;
      const p = item.pill, d = this.dave;
      if (Math.hypot(p.x - d.x, p.y - d.y) < d.near * 0.62 + p.r && Math.hypot(p.vx, p.vy) > 420) this.strike(item);
    }
    const own = this.kind("own"), old = own.big;
    world.roof = own.where === "write" ? this.desk.y + this.tall * 0.5 * own.big + 8 : this.lid;
    if (own.where === "write") {
      const p = own.pill, at = this.desk, q = 1 - Math.exp(-dt * 16);
      p.vy += (at.y - p.y) * 150 * dt - p.vy * 13 * dt; p.y += p.vy * dt; p.x += (at.x - p.x) * q; p.a += (0 - p.a) * q * 0.6;
      if (this.calm) { p.y = at.y; p.vy = 0; }
      const text = this.parts.input.value, want = this.long(text.length > 2 ? text + "n" : SAY.dread, `700 ${this.tall * this.ink}px ${FONT}`) + this.tall * 1.02;
      own.length += (want - own.length) * q;
      p.hx = Math.max(0, own.length / 2 - p.r);
    } else if (own.big > 1) { own.big = this.calm ? 1 : Math.max(1, own.big - dt * 2.4); if (own.big !== old) this.dirty = 2; }
    const jaw = this.kind("jaw");
    if (jaw.big > 1) { jaw.big = Math.max(1, jaw.big - dt * 0.8); this.dirty = 2; }
    for (const item of this.items) {
      const p = item.pill;
      if (!p.ghost) continue;
      if (item.where !== "pile" || p.held || (item.shot <= 0 && p.vy > 0 && world.free(p))) p.ghost = false;
      else if (item.shot <= 0 && p.touching && p.vy > -60) this.lob(item, clamp((this.wall * 0.5 - p.x) * 0.8, -160, 160));
    }
    const k = 210, c = 15;
    f.vx += (-k * 1.6 * f.ox - c * f.vx) * dt; f.ox += f.vx * dt;
    f.vy += (-k * 1.6 * f.oy - c * f.vy) * dt; f.oy += f.vy * dt;
    f.vturn += (-k * 2 * f.turn - c * 0.8 * f.vturn) * dt; f.turn += f.vturn * dt;
    f.vfat += (-k * 2.2 * f.fat - c * 0.85 * f.vfat) * dt; f.fat += f.vfat * dt;
    if (this.small) {
      f.x = this.W - this.pad - f.hx * 0.93; f.y = this.head + f.hy; f.a = 0;
    } else {
      f.x = this.W - this.pad - f.hx * 0.93;
      const l = world.bed.topAt(f.x - f.hx * 0.7), r = world.bed.topAt(f.x + f.hx * 0.7);
      f.a += (Math.atan2(r - l, f.hx * 1.4) - f.a) * Math.min(1, dt * 20);
      f.y = (l + r) / 2 - f.hy * 0.93;
      world.ledge = f.y - f.hy * 0.55;
    }
    if (Math.abs(f.vx) + Math.abs(f.vy) + Math.abs(f.vturn) * 20 + Math.abs(f.vfat) * 20 > 2) this.dirty = Math.max(this.dirty, 1);
    this.shake *= Math.exp(-dt * 7);
    this.ringing(dt);

    for (const fly of this.flies) {
      fly.t += dt / fly.long;
      const t = Math.min(1, fly.t), p = fly.item.pill, u = 1 - t;
      if (this.calm) continue;
      const tx = f.x - f.hx * 0.05, ty = f.y + f.hy * 0.12;
      p.x = u * u * fly.x0 + 2 * u * t * fly.x1 + t * t * tx; p.y = u * u * fly.y0 + 2 * u * t * fly.y1 + t * t * ty;
      p.a = fly.a + fly.spin * ease(t);
    }
    const landed = this.flies.filter((x) => x.t >= 1);
    if (landed.length) { this.flies = this.flies.filter((x) => x.t < 1); for (const x of landed) this.land(x.item); }

    for (const b of this.balloons) {
      b.t += dt;
      if (b.t > b.life) b.go = true;
      const at = this.slot(b.item);
      if (b.go && !this.calm) { b.vy -= 1500 * dt; b.seen -= dt * 5.5; }
      else if (b.go) b.seen -= dt * 3;
      else {
        b.seen = Math.min(1, b.seen + dt * 5);
        if (!this.calm) {
          b.vx += (34 * (at.x - b.x) - 8.2 * b.vx) * dt;
          b.vy += (34 * (at.y + Math.sin(b.t * 2.1) * 5 - b.y) - 8.2 * b.vy) * dt;
        }
      }
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.a = clamp(b.vx * 0.00016, -0.16, 0.16) + (this.calm ? 0 : Math.sin(b.t * 1.7) * 0.012);
    }
    this.balloons = this.balloons.filter((b) => b.seen > 0 || !b.go);

    for (const item of this.items) {
      const p = item.pill;
      const turned = Math.cos(p.a) < (item.flipTo > 0 ? -0.12 : 0.12) ? -1 : 1;
      if (item.where === "pile") item.flipTo = turned;
      if (item.flip !== item.flipTo) { item.flip = item.flipTo; this.dirty = 2; }
      const lit = this.hand?.item === item ? 1 : item.near && !this.hand ? 0.4 : 0;
      if (Math.abs(lit - item.lit) > 0.01) { item.lit += (lit - item.lit) * Math.min(1, dt * 14); this.dirty = Math.max(this.dirty, 1); }
    }

    if (this.said && this.time > this.sayUntil) { this.say(null); this.hinted = this.hinted && this.touched; }
    const settled = this.time > (this.calm ? 2 : DOWN), writing = own.where === "write";
    const quiet = settled && !this.said && !this.call && !this.queue.length && !this.flies.length && !this.hand && !this.balloons.length && !writing && this.left > 0;
    if (quiet && !this.over && (this.touched || this.played > 0) && (!this.hinted || this.idle > 6)) {
      this.hinted = true;
      this.say({ text: this.touched ? SAY.hint : SAY.turn, who: "blue", hang: false });
    }
    if (this.said?.door && !this.call && this.idle > 6 && this.said.text !== SAY.other) this.say({ ...this.said, text: SAY.other });
    const lonely = !this.touched && this.played < FIRST.length && (this.played === 0 || this.idle > 2.2);
    if (settled && lonely && !this.over && !this.call && !this.queue.length && !this.flies.length && !this.hand && !writing && this.left > 0 && this.balloons.every((b) => b.t > 2.4)) {
      const next = this.items.filter((i) => i.where === "pile" && (i.joke.kind === "call" || i.joke.kind === "own")).sort((a, b) => FIRST.indexOf(b.joke.id) - FIRST.indexOf(a.joke.id) || a.pill.y - b.pill.y)[0];
      if (next) { this.played++; this.toss(next, -this.W * 0.1, -this.H * 1.2); }
    }
    const done = this.over || this.left === 0;
    const dawn = done ? 1 : 0;
    if (Math.abs(dawn - this.dawn) > 0.002) { this.dawn += (dawn - this.dawn) * Math.min(1, dt * (dawn ? 1.3 : 5)); this.dirty = Math.max(this.dirty, 1); }
    if (done && !this.over && this.time > this.reading && !this.balloons.some((b) => !b.go)) {
      this.over = true;
      this.kind("mom").pill.burden = 0.5;
      this.sound.hold(false);
      this.say({ text: SAY.end, who: "blue", hang: false });
      this.hooks.end(true);
    }
  }


  private letters() {
    const { pen, lines, world: { bed } } = this;
    pen.clear();
    let dot = { from: 0, count: 0 };
    const n = lines.length;
    const share = this.small ? 0.032 : 0.03;
    const air = share * (1 - (n - 1) * 0.004), each = (1 - air * (n - 1)) / n;
    lines.forEach((line, k) => {
      const low = (n - 1 - k) * (each + air), high = low + each;
      for (const g of line.glyphs) {
        if (g.char === " ") continue;
        const x0 = this.pad + g.x;
        const h = (bed.heightAt(x0 + g.w * 0.2) + bed.heightAt(x0 + g.w * 0.8)) * 0.5 * each;
        const flat = 1 - Math.min(1, h / (bed.full * each));
        const stem = line.stem * (1 + 0.16 * flat);
        const bar = Math.min(line.stem * 0.84, h * (0.245 + 0.03 * flat));
        const from = pen.at / 3;
        pen.letter(g.char, g.w, h, stem, bar, (x, v) => { const px = x0 + x; return [px, bed.floor - bed.heightAt(px) * (low + (high - low) * v)]; });
        if (g.char === ".") dot = { from, count: pen.at / 3 - from };
      }
    });
    return dot;
  }

  private paint() {
    const { W, small, phone: f, floor } = this;
    const dot = this.letters();
    const heavy: Glass[] = [], shades: Shade[] = [], slabs: Slab[] = [];
    const flying = new Map(this.flies.map((x) => [x.item, x] as const));
    const high = (i: Item) => (i.where === "write" ? 9 : i.where === "fly" || i.pill.ghost ? 5 : i.big > 1 ? 3 : i.lit);
    const order = [...this.items].sort((a, b) => high(a) - high(b));
    let jaw: Scene["jaw"] = null;
    for (const item of order) {
      const el = this.parts.pills[item.id], p = item.pill;
      const there = item.where === "pile" || item.where === "fly";
      if (el.hidden === there) el.hidden = !there;
      if (!there && item.where !== "write") continue;
      const fly = flying.get(item);
      const t = fly ? Math.min(1, fly.t) : 0;
      const size = fly && !this.calm ? 1 - 0.86 * Math.max(0, (t - 0.45) / 0.55) ** 1.7 : 1;
      const seen = fly ? (this.calm ? 1 - t : t > 0.9 ? (1 - t) * 10 : 1) : 1;
      const hx = (p.hx + p.r) * size * item.big, r = p.r * size * item.big;
      const tint = item.joke.glass;
      const word = item.word && { ...item.word, hx: item.word.hx * size * item.big, hy: item.word.hy * size * item.big };
      if (item.joke.kind === "jaw") jaw = { x: p.x, y: p.y, a: p.a, hx: (this.jawSize / 2) * size * item.big, hy: (this.jawSize / 2) * size * item.big * 0.98, seen, front: p.ghost || item.big > 1.02 || !!p.held };
      else heavy.push({ x: p.x, y: p.y, a: p.a, hx, hy: r, r, tint, milk: 0, seen, flip: item.flip, lit: item.lit, word, ink: CREAM });
      if (seen > 0.5) shades.push(item.joke.kind === "jaw" ? { x: p.x - p.r * 0.1, y: p.y + p.r * 0.34, a: p.a, hx: hx * 0.9, hy: r * 0.62, r: r * 0.6, soft: p.r * 0.5, deep: 0.6, tint: NONE } : { x: p.x - p.r * 0.16, y: p.y + p.r * (0.62 + item.lit * 0.75), a: p.a, hx: hx * 0.985, hy: r, r, soft: p.r * (0.62 + item.lit * 0.5), deep: 0.66 - item.lit * 0.2, tint });
      if (item.where === "write") {
        const { input } = this.parts, font = `${(this.tall * this.ink * item.big).toFixed(1)}px`;
        input.style.transform = `translate3d(${(p.x - hx).toFixed(1)}px,${(p.y - r).toFixed(1)}px,0) rotate(${p.a.toFixed(4)}rad)`;
        input.style.width = `${(hx * 2).toFixed(1)}px`; input.style.height = `${(r * 2).toFixed(1)}px`;
        if (input.style.fontSize !== font) input.style.fontSize = font;
        continue;
      }
      el.style.transform = `translate3d(${(p.x - hx).toFixed(1)}px,${(p.y - r).toFixed(1)}px,0) rotate(${p.a.toFixed(4)}rad)`;
      const w = `${(hx * 2).toFixed(1)}px`, h = `${(r * 2).toFixed(1)}px`;
      if (el.style.width !== w) { el.style.width = w; el.style.height = h; }
    }
    const light: Glass[] = this.balloons.map((b) => {
      const grow = this.calm ? 1 : 1 - Math.exp(-b.t * 9) * Math.cos(b.t * 17) * 0.8;
      const { hx, hy } = b.item.backBox, k = Math.max(0.05, grow);
      const word = b.item.back && { ...b.item.back, hx: b.item.back.hx * k, hy: b.item.back.hy * k };
      return { x: b.x, y: b.y, a: b.a, hx: hx * k, hy: hy * k, r: Math.min(hy, small ? 26 : 40) * k, tint: [1, 1, 1] as const, milk: 1, seen: clamp(b.seen, 0, 1), flip: 1, lit: 0, word, ink: BLACK };
    });
    const bottom = f.y + f.hy * (small ? 0.97 : 0.93);
    if (small) {
      const y = bottom + 7;
      slabs.push({ x: W - f.hx + 6, y, hx: f.hx + 8, hy: 7, r: 5, top: [0.957, 0.914, 0.827], foot: [0.7, 0.63, 0.53] }, { x: W - f.hx + 6, y: y + 1.2, hx: f.hx + 8, hy: 2, r: 1, top: [0.86, 0.19, 0.12], foot: [0.68, 0.1, 0.07] });
    }
    if (!this.lifted) shades.push({ x: f.x - 4, y: bottom + (small ? 2 : 4), a: f.a, hx: f.hx * 0.9, hy: 5, r: 5, soft: small ? 7 : 20, deep: small ? 0.5 : 0.75, tint: NONE });

    const sway = this.calm ? 0 : this.shake, sx = Math.sin(this.time * 71) * sway * 7, sy = Math.cos(this.time * 83) * sway * 9;
    const laid = ([x, y, w, h]: Rect): Rect => [x + sx, y + sy, w, h];
    const near = this.cut > 0, wall = near && !this.small ? "close" : (near || this.jawless) && this.draw.has("gone") ? "gone" : "night";
    const fat = clamp(f.fat, -0.25, 0.25);
    const scene: Scene = {
      wall, night: laid(near ? this.view.close : this.view.night), day: laid(this.view.day), mix: near ? 0 : ease(clamp(this.dawn, 0, 1)), floor, top: this.world.bed.topAt(W * 0.35), blur: 0,
      letters: this.pen, dot, shades, slabs, heavy, light, jaw,
      phone: { x: f.x + f.ox, y: f.y + f.oy - fat * f.hy * 0.9, a: f.a + f.turn * 0.12, sx: 1 - fat * 0.5, sy: 1 + fat, hop: f.hop, tilt: f.tilt, lamp: this.lifted ? 0 : f.lamp, hx: this.lifted ? 0 : f.hx, hy: this.lifted ? 0 : f.hy },
    };
    this.draw.draw(scene);

    const box = this.parts.speech;
    const sw = box.offsetWidth, sh = box.offsetHeight;
    if (sw) {
      const above = f.y - f.hy * 0.94 - sh - (small ? 8 : 16);
      const beside = small || above < 10;
      this.side += ((beside ? 1 : 0) - this.side) * (this.calm ? 1 : 0.2);
      const x0 = Math.min(W - this.pad - sw - (above < this.head ? 96 : 0), f.x - sw * 0.5), x1 = Math.max(8, f.x - f.hx * (small ? 0.95 : 0.82) - sw - (small ? 8 : 18));
      const y = small ? Math.max(this.head, f.y - sh * 0.5) : this.side > 0.5 ? Math.max(this.head, above) : Math.max(10, above);
      box.style.transform = `translate3d(${(x0 + (x1 - x0) * this.side).toFixed(1)}px,${y.toFixed(1)}px,0)`;
      box.dataset.side = this.side > 0.5 ? "left" : "top";
      if (Math.abs(this.side - (beside ? 1 : 0)) > 0.01) this.dirty = Math.max(this.dirty, 1);
    }
  }

  get state() {
    return { time: this.time, left: this.left, over: this.over, said: this.said?.text ?? "", cut: this.cut, jawless: this.jawless, dave: this.dave, roof: this.world.roof, quality: this.quality, cost: this.cost, still: this.world.still, wall: this.wall, items: this.items.map((i) => ({ id: i.joke.id, label: i.label, where: i.where, x: i.pill.x, y: i.pill.y, a: i.pill.a })), phone: { x: this.phone.x, y: this.phone.y, hx: this.phone.hx, hy: this.phone.hy }, bed: [...this.world.bed.h].map(Math.round), full: this.world.bed.full };
  }
}
