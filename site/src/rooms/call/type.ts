export type Warp = (x: number, y: number, v: number, i: number) => number;

type Poly = number[];

const STEM = 0.36;
const BAR = 0.33;
const GAP = 0.1;
const SPACE = 0.52;

const STEPS = 36;

class Ribbon {
  readonly points: number[] = [];
  private x = 0;
  private y = 0;
  constructor(private readonly step: number) {}
  m(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.points.push(x, y);
    return this;
  }
  l(x: number, y: number) {
    const n = Math.max(1, Math.ceil(Math.abs(y - this.y) / this.step));
    const { x: x0, y: y0 } = this;
    for (let k = 1; k <= n; k++) this.points.push(x0 + ((x - x0) * k) / n, y0 + ((y - y0) * k) / n);
    this.x = x;
    this.y = y;
    return this;
  }
  a(x: number, y: number, first: "h" | "v") {
    const { x: x0, y: y0 } = this;
    for (let k = 1; k <= 16; k++) {
      const c = Math.cos((k * Math.PI) / 32);
      const s = Math.sin((k * Math.PI) / 32);
      if (first === "v") this.points.push(x + (x0 - x) * c, y0 + (y - y0) * s);
      else this.points.push(x0 + (x - x0) * s, y + (y0 - y) * c);
    }
    this.x = x;
    this.y = y;
    return this;
  }
  c(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    const { x: x0, y: y0 } = this;
    for (let k = 1; k <= 24; k++) {
      const t = k / 24;
      const q = 1 - t;
      this.points.push(
        q * q * q * x0 + 3 * q * q * t * x1 + 3 * q * t * t * x2 + t * t * t * x,
        q * q * q * y0 + 3 * q * q * t * y1 + 3 * q * t * t * y2 + t * t * t * y,
      );
    }
    this.x = x;
    this.y = y;
    return this;
  }
}

class Glyph {
  readonly polys: Poly[] = [];
  readonly L: number;
  readonly R: number;
  readonly C: number;
  readonly T: number;
  readonly B: number;
  readonly ry: number;
  readonly rs: number;
  readonly step: number;
  constructor(
    readonly w: number,
    readonly h: number,
    readonly s: number,
    readonly t: number,
  ) {
    this.L = s / 2;
    this.R = w - s / 2;
    this.C = w / 2;
    this.T = t / 2;
    this.B = h - t / 2;
    this.ry = Math.min((this.R - this.L) * 0.62, h * 0.2);
    this.rs = Math.min((this.R - this.L) * 0.55, h * 0.16);
    this.step = h / STEPS;
  }
  pen() {
    return new Ribbon(this.step);
  }
  lo(y: number) {
    return Math.max(this.h * y, this.T + this.ry + 1.5);
  }
  hi(y: number) {
    return Math.min(this.h * y, this.B - this.ry - 1.5);
  }
  rect(x0: number, y0: number, x1: number, y1: number) {
    const n = Math.max(1, Math.ceil(Math.abs(y1 - y0) / this.step));
    const p: Poly = [];
    for (let k = 0; k <= n; k++) p.push(x1, y0 + ((y1 - y0) * k) / n);
    for (let k = n; k >= 0; k--) p.push(x0, y0 + ((y1 - y0) * k) / n);
    this.polys.push(p);
  }
  diag(x0: number, y0: number, x1: number, y1: number, width = this.s) {
    const n = Math.max(1, Math.ceil(Math.abs(y1 - y0) / this.step));
    const p: Poly = [];
    for (let k = 0; k <= n; k++) p.push(x0 + ((x1 - x0) * k) / n + width / 2, y0 + ((y1 - y0) * k) / n);
    for (let k = n; k >= 0; k--) p.push(x0 + ((x1 - x0) * k) / n - width / 2, y0 + ((y1 - y0) * k) / n);
    this.polys.push(p);
  }
  ink(line: Ribbon, closed = false) {
    const p = line.points;
    const n = p.length / 2;
    const a = this.s / 2;
    const b = this.t / 2;
    const right: Poly = [];
    const left: Poly = [];
    for (let i = 0; i < n; i++) {
      const before = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
      const after = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
      const tx = p[after * 2] - p[before * 2];
      const ty = p[after * 2 + 1] - p[before * 2 + 1];
      const nx = ty;
      const ny = -tx;
      const len = Math.sqrt(a * a * nx * nx + b * b * ny * ny) || 1;
      const ox = (a * a * nx) / len;
      const oy = (b * b * ny) / len;
      right.push(p[i * 2] + ox, p[i * 2 + 1] + oy);
      left.push(p[i * 2] - ox, p[i * 2 + 1] - oy);
    }
    if (closed) {
      const back: Poly = [];
      for (let i = n - 1; i >= 0; i--) back.push(left[i * 2], left[i * 2 + 1]);
      this.polys.push(right, back);
      return;
    }
    for (let i = n - 1; i >= 0; i--) right.push(left[i * 2], left[i * 2 + 1]);
    this.polys.push(right);
  }
  ring(y0: number, y1: number, ry = this.ry) {
    const { L, R, C } = this;
    this.ink(this.pen().m(C, y0).a(R, y0 + ry, "h").l(R, y1 - ry).a(C, y1, "v").a(L, y1 - ry, "h").l(L, y0 + ry).a(C, y0, "v"), true);
  }
}

const bowl = (g: Glyph, y0: number, y1: number) => {
  const c = g.L + (g.R - g.L) * 0.3;
  g.ink(g.pen().m(g.L, y0).l(c, y0).a(g.R, y0 + g.rs, "h").l(g.R, y1 - g.rs).a(c, y1, "v").l(g.L, y1));
};

const GLYPHS: Record<string, readonly [number, (g: Glyph) => void]> = {
  A: [1.04, (g) => {
    g.diag(g.C - g.s * 0.16, 0, g.L, g.h);
    g.diag(g.C + g.s * 0.16, 0, g.R, g.h);
    const y = g.h * 0.68;
    const x = g.C - g.s * 0.16 + (g.L - g.C + g.s * 0.16) * 0.68;
    g.rect(x, y, g.w - x, y + g.t * 0.85);
  }],
  B: [1, (g) => {
    g.rect(0, 0, g.s, g.h);
    bowl(g, g.T, g.h * 0.49);
    bowl(g, g.h * 0.49, g.B);
  }],
  C: [1, (g) => g.ink(g.pen().m(g.R, g.lo(0.36)).l(g.R, g.T + g.ry).a(g.C, g.T, "v").a(g.L, g.T + g.ry, "h").l(g.L, g.B - g.ry).a(g.C, g.B, "v").a(g.R, g.B - g.ry, "h").l(g.R, g.hi(0.64)))],
  D: [1, (g) => {
    g.rect(0, 0, g.s, g.h);
    const c = g.L + (g.R - g.L) * 0.25;
    g.ink(g.pen().m(g.L, g.T).l(c, g.T).a(g.R, g.T + g.ry, "h").l(g.R, g.B - g.ry).a(c, g.B, "v").l(g.L, g.B));
  }],
  E: [0.84, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.rect(0, 0, g.w, g.t);
    g.rect(0, g.h * 0.48 - g.t / 2, g.w * 0.94, g.h * 0.48 + g.t / 2);
    g.rect(0, g.h - g.t, g.w, g.h);
  }],
  F: [0.82, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.rect(0, 0, g.w, g.t);
    g.rect(0, g.h * 0.5 - g.t / 2, g.w * 0.92, g.h * 0.5 + g.t / 2);
  }],
  G: [1.02, (g) => {
    g.ink(g.pen().m(g.R, g.lo(0.33)).l(g.R, g.T + g.ry).a(g.C, g.T, "v").a(g.L, g.T + g.ry, "h").l(g.L, g.B - g.ry).a(g.C, g.B, "v").a(g.R, g.B - g.ry, "h").l(g.R, g.h * 0.5));
    g.rect(g.C, g.h * 0.5, g.w, g.h * 0.5 + g.t);
  }],
  H: [1, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.rect(g.w - g.s, 0, g.w, g.h);
    g.rect(0, g.h * 0.48 - g.t / 2, g.w, g.h * 0.48 + g.t / 2);
  }],
  I: [STEM, (g) => g.rect(0, 0, g.w, g.h)],
  J: [0.92, (g) => g.ink(g.pen().m(g.L, g.h * 0.66).l(g.L, g.B - g.ry).a(g.C, g.B, "v").a(g.R, g.B - g.ry, "h").l(g.R, 0))],
  K: [1.02, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.diag(g.R, 0, g.L + g.s * 0.5, g.h * 0.6);
    g.diag(g.L + g.s * 0.62, g.h * 0.36, g.R, g.h);
  }],
  L: [0.8, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.rect(0, g.h - g.t, g.w, g.h);
  }],
  M: [1.4, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.rect(g.w - g.s, 0, g.w, g.h);
    g.diag(g.L, 0, g.C, g.h * 0.74, g.s * 0.84);
    g.diag(g.R, 0, g.C, g.h * 0.74, g.s * 0.84);
  }],
  N: [1.08, (g) => {
    g.rect(0, 0, g.s, g.h);
    g.rect(g.w - g.s, 0, g.w, g.h);
    g.diag(g.L, 0, g.R, g.h, g.s * 0.84);
  }],
  O: [1, (g) => g.ring(g.T, g.B)],
  P: [0.98, (g) => {
    g.rect(0, 0, g.s, g.h);
    bowl(g, g.T, g.h * 0.55);
  }],
  Q: [1, (g) => {
    g.ring(g.T, g.B);
    g.diag(g.C, g.h * 0.76, g.w - g.s * 0.3, g.h, g.s * 0.8);
  }],
  R: [1, (g) => {
    g.rect(0, 0, g.s, g.h);
    const y = g.h * 0.5;
    bowl(g, g.T, y);
    const c = g.L + (g.R - g.L) * 0.3;
    g.ink(g.pen().m(c, y).a(g.R, y + g.rs, "h").l(g.R, g.h));
  }],
  S: [0.98, (g) => g.ink(g.pen().m(g.R, g.lo(0.31)).l(g.R, g.T + g.ry).a(g.C, g.T, "v").a(g.L, g.T + g.ry, "h").l(g.L, g.lo(0.29)).c(g.L, g.h * 0.5, g.R, g.h * 0.48, g.R, g.h * 0.7).l(g.R, g.B - g.ry).a(g.C, g.B, "v").a(g.L, g.B - g.ry, "h").l(g.L, g.hi(0.68)))],
  T: [0.88, (g) => {
    g.rect(0, 0, g.w, g.t);
    g.rect(g.C - g.s / 2, 0, g.C + g.s / 2, g.h);
  }],
  U: [1, (g) => g.ink(g.pen().m(g.L, 0).l(g.L, g.B - g.ry).a(g.C, g.B, "v").a(g.R, g.B - g.ry, "h").l(g.R, 0))],
  V: [1.02, (g) => {
    g.diag(g.L, 0, g.C - g.s * 0.14, g.h);
    g.diag(g.R, 0, g.C + g.s * 0.14, g.h);
  }],
  W: [1.5, (g) => {
    const s = g.s * 0.86;
    g.diag(s / 2, 0, g.w * 0.31, g.h, s);
    g.diag(g.C, 0, g.w * 0.33, g.h, s);
    g.diag(g.C, 0, g.w * 0.67, g.h, s);
    g.diag(g.w - s / 2, 0, g.w * 0.69, g.h, s);
  }],
  X: [1.02, (g) => {
    g.diag(g.L, 0, g.R, g.h);
    g.diag(g.R, 0, g.L, g.h);
  }],
  Y: [1.02, (g) => {
    g.diag(g.L, 0, g.C, g.h * 0.58);
    g.diag(g.R, 0, g.C, g.h * 0.58);
    g.rect(g.C - g.s / 2, g.h * 0.52, g.C + g.s / 2, g.h);
  }],
  Z: [0.92, (g) => {
    g.rect(0, 0, g.w, g.t);
    g.rect(0, g.h - g.t, g.w, g.h);
    g.diag(g.R, g.t * 0.5, g.L, g.h - g.t * 0.5);
  }],
  "0": [1, (g) => g.ring(g.T, g.B)],
  "1": [0.64, (g) => {
    g.rect(g.w - g.s, 0, g.w, g.h);
    g.rect(0, g.h * 0.09, g.w - g.s / 2, g.h * 0.09 + g.t * 0.8);
  }],
  "2": [0.98, (g) => {
    g.ink(g.pen().m(g.L, g.lo(0.32)).l(g.L, g.T + g.ry).a(g.C, g.T, "v").a(g.R, g.T + g.ry, "h").l(g.R, g.lo(0.3)).c(g.R, g.h * 0.55, g.L, g.h * 0.6, g.L, g.h * 0.86).l(g.L, g.h - g.t * 0.5));
    g.rect(0, g.h - g.t, g.w, g.h);
  }],
  "3": [0.98, (g) => {
    const y = g.h * 0.48;
    g.ink(g.pen().m(g.L, g.lo(0.3)).l(g.L, g.T + g.ry).a(g.C, g.T, "v").a(g.R, g.T + g.ry, "h").l(g.R, y - g.rs).a(g.C * 0.8, y, "v"));
    g.ink(g.pen().m(g.C * 0.8, y).a(g.R, y + g.rs, "h").l(g.R, g.B - g.ry).a(g.C, g.B, "v").a(g.L, g.B - g.ry, "h").l(g.L, g.hi(0.7)));
  }],
  "4": [1.04, (g) => {
    g.rect(g.w - g.s * 1.2, 0, g.w - g.s * 0.2, g.h);
    g.diag(g.w - g.s * 0.75, 0, g.L, g.h * 0.68, g.s * 0.9);
    g.rect(0, g.h * 0.66, g.w, g.h * 0.66 + g.t);
  }],
  "5": [0.98, (g) => {
    g.rect(0, 0, g.w * 0.95, g.t);
    g.rect(0, 0, g.s, g.h * 0.5);
    g.ink(g.pen().m(g.L, g.h * 0.44).a(g.C, g.h * 0.4, "v").a(g.R, g.h * 0.4 + g.rs, "h").l(g.R, g.B - g.ry).a(g.C, g.B, "v").a(g.L, g.B - g.ry, "h").l(g.L, g.hi(0.7)));
  }],
  "7": [0.92, (g) => {
    g.rect(0, 0, g.w, g.t);
    g.diag(g.R, g.t * 0.5, g.C - g.s * 0.2, g.h);
  }],
  "9": [1, (g) => {
    g.ring(g.T, g.h * 0.58);
    g.ink(g.pen().m(g.R, g.h * 0.28).l(g.R, g.B - g.ry).a(g.C, g.B, "v").a(g.L, g.B - g.ry, "h").l(g.L, g.hi(0.73)));
  }],
  "$": [1.02, (g) => {
    const T = g.T + g.h * 0.06;
    const B = g.B - g.h * 0.06;
    g.ink(g.pen().m(g.R, Math.max(g.h * 0.33, T + g.ry + 1.5)).l(g.R, T + g.ry).a(g.C, T, "v").a(g.L, T + g.ry, "h").l(g.L, Math.max(g.h * 0.31, T + g.ry)).c(g.L, g.h * 0.5, g.R, g.h * 0.49, g.R, g.h * 0.68).l(g.R, B - g.ry).a(g.C, B, "v").a(g.L, B - g.ry, "h").l(g.L, Math.min(g.h * 0.66, B - g.ry - 1.5)));
    g.rect(g.C - g.s * 0.36, 0, g.C + g.s * 0.36, g.h * 0.12);
    g.rect(g.C - g.s * 0.36, g.h * 0.88, g.C + g.s * 0.36, g.h);
  }],
  "?": [0.94, (g) => {
    g.ink(g.pen().m(g.L, g.lo(0.28)).l(g.L, g.T + g.ry).a(g.C, g.T, "v").a(g.R, g.T + g.ry, "h").l(g.R, g.lo(0.28)).c(g.R, g.h * 0.48, g.C, g.h * 0.44, g.C, g.h * 0.64).l(g.C, g.h * 0.75));
    const d = Math.min(g.s * 1.15, g.h * 0.16);
    g.rect(g.C - g.s / 2, g.h - d, g.C + g.s / 2, g.h);
  }],
  "!": [STEM, (g) => {
    g.rect(0, 0, g.w, g.h * 0.75);
    g.rect(0, g.h - Math.min(g.s * 1.15, g.h * 0.16), g.w, g.h);
  }],
  ".": [STEM, (g) => g.rect(0, g.h - Math.min(g.s * 1.15, g.h * 0.16), g.w, g.h)],
  ",": [STEM, (g) => {
    const d = Math.min(g.s * 1.15, g.h * 0.16);
    g.rect(0, g.h - d * 1.5, g.w, g.h - d * 0.5);
    g.diag(g.w * 0.72, g.h - d * 0.55, g.w * 0.4, g.h, g.w * 0.56);
  }],
  ":": [STEM, (g) => {
    const d = Math.min(g.s * 1.15, g.h * 0.16);
    g.rect(0, g.h * 0.3, g.w, g.h * 0.3 + d);
    g.rect(0, g.h - d, g.w, g.h);
  }],
  "'": [STEM * 0.9, (g) => g.rect(0, 0, g.w, Math.min(g.h * 0.2, g.s * 2.2))],
  "-": [0.56, (g) => g.rect(0, g.h * 0.48 - g.t / 2, g.w, g.h * 0.48 + g.t / 2)],
};

export function units(text: string) {
  let sum = 0;
  let last = false;
  for (const c of text) {
    if (c === " ") {
      sum += SPACE;
      last = false;
      continue;
    }
    sum += (GLYPHS[c]?.[0] ?? 0) + (last ? GAP : 0);
    last = true;
  }
  return sum;
}

export function breakLines(text: string, width: number, height: number, slim: number): string[] {
  const parts = text.split(/(?<= )|\|/);
  let best: string[] = [parts.join("")];
  for (let n = 1; n <= parts.length; n++) {
    best = split(parts, n);
    const u = width / Math.max(...best.map(units));
    if ((height * (1 - 0.035 * (n - 1))) / n / u <= slim) break;
  }
  return best;
}

function split(parts: readonly string[], n: number): string[] {
  if (n <= 1) return [parts.join("").trim()];
  let best: string[] = [];
  let score = Infinity;
  for (let k = 1; k <= parts.length - n + 1; k++) {
    const lines = [parts.slice(0, k).join("").trim(), ...split(parts.slice(k), n - 1)];
    const longest = Math.max(...lines.map(units));
    if (longest < score) {
      score = longest;
      best = lines;
    }
  }
  return best;
}

export function trace(ctx: CanvasRenderingContext2D, lines: readonly string[], x0: number, y0: number, x1: number, y1: number, warp?: Warp) {
  const width = x1 - x0;
  const height = y1 - y0;
  if (width < 1 || height < 1) return;
  const n = lines.length;
  const lead = n > 1 ? height * 0.035 : 0;
  const h = (height - lead * (n - 1)) / n;
  let i = 0;
  lines.forEach((line, row) => {
    const u = width / units(line);
    const top = y0 + row * (h + lead);
    let x = x0;
    let last = false;
    for (const c of line) {
      if (c === " ") {
        x += SPACE * u;
        last = false;
        continue;
      }
      const spec = GLYPHS[c];
      if (!spec) continue;
      if (last) x += GAP * u;
      last = true;
      const w = spec[0] * u;
      const g = new Glyph(w, h, STEM * u, Math.min(BAR * u, h * 0.17));
      spec[1](g);
      for (const p of g.polys) {
        for (let k = 0; k < p.length; k += 2) {
          const py = top + p[k + 1];
          const px = x + p[k];
          const at = warp ? warp(px, py, (py - y0) / height, i) : px;
          if (k === 0) ctx.moveTo(at, py);
          else ctx.lineTo(at, py);
        }
        ctx.closePath();
      }
      i++;
      x += w;
    }
  });
}
