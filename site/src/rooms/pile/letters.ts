export type Mesh = { data: Float32Array; count: number };
export type Place = (x: number, v: number) => [number, number];

const WIDTHS: Record<string, number> = {
  A: 1.1, C: 0.96, E: 0.86, F: 0.84, G: 1.02, H: 1.02, I: 0.42, K: 1.06, L: 0.8, M: 1.3, N: 1.06, O: 1.02, P: 0.98, R: 1.03, T: 0.92, V: 1.08, $: 0.98, "9": 0.98, S: 0.98, W: 1.36, X: 1.06, ".": 0.4, " ": 0.36,
};

export type Glyph = { char: string; x: number; w: number };
export type SetLine = { text: string; glyphs: Glyph[]; stem: number };

export function setLine(text: string, width: number, gap: number, thin = false): SetLine {
  const chars = [...text];
  const units = chars.reduce((sum, c) => sum + (WIDTHS[c] ?? 1), 0);
  const unit = (width - gap * (chars.length - 1)) / units;
  let x = 0;
  const glyphs = chars.map((char) => {
    const w = (WIDTHS[char] ?? 1) * unit;
    const glyph = { char, x, w };
    x += w + gap;
    return glyph;
  });
  return { text, glyphs, stem: thin ? unit * 0.3 : unit * 0.31 + width * 0.0042 };
}

export class Pen {
  data = new Float32Array(3 * 6 * 4000);
  at = 0;
  private place: Place = (x, v) => [x, v];
  private h = 1;
  piece = 22;

  clear() {
    this.at = 0;
  }
  private point(x: number, y: number) {
    const v = y / this.h;
    const [px, py] = this.place(x, v);
    const d = this.data;
    d[this.at++] = px;
    d[this.at++] = py;
    d[this.at++] = v;
  }
  quad(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(cx - dx)) / this.piece));
    for (let i = 0; i < n; i++) {
      const s = i / n;
      const t = (i + 1) / n;
      const x0 = ax + (bx - ax) * s, y0 = ay + (by - ay) * s;
      const x1 = ax + (bx - ax) * t, y1 = ay + (by - ay) * t;
      const x2 = dx + (cx - dx) * t, y2 = dy + (cy - dy) * t;
      const x3 = dx + (cx - dx) * s, y3 = dy + (cy - dy) * s;
      this.point(x0, y0); this.point(x1, y1); this.point(x2, y2);
      this.point(x0, y0); this.point(x2, y2); this.point(x3, y3);
    }
  }
  box(x0: number, y0: number, x1: number, y1: number) {
    this.quad(x0, y0, x1, y0, x1, y1, x0, y1);
  }
  ring(x0: number, y0: number, x1: number, y1: number, s: number, t: number, r: [number, number, number, number], open?: { side: "left" | "right"; from: number; to: number }, skip = "") {
    const round = Math.min((x1 - x0) * 0.5, (y1 - y0) * 0.5, s * 1.35);
    const wide = Math.min((x1 - x0) * 0.5, s * 1.35);
    let tall = Math.min((y1 - y0) * 0.5, Math.max(round, t * 1.35));
    if (open) tall = Math.min(tall, Math.max(t * 0.9, Math.min(open.from - y0, y1 - open.to)));
    const outer: number[] = [];
    const inner: number[] = [];
    const steps = 16;
    const corner = (cx: number, cy: number, sx: number, sy: number, from: number, k: number) => {
      const rx = wide * k, ry = tall * k;
      const ix = Math.max(rx - s, wide * 0.12 * k), iy = Math.max(ry - t, tall * 0.12 * k);
      for (let i = 0; i <= steps; i++) {
        const a = from + (i / steps) * (Math.PI / 2);
        const c = Math.cos(a), n = Math.sin(a);
        outer.push(cx - sx * rx + rx * c, cy - sy * ry + ry * n);
        inner.push(cx - sx * (s + ix) + ix * c, cy - sy * (t + iy) + iy * n);
      }
    };
    const start = outer.length;
    corner(x1, y1, 1, 1, 0, r[1]);
    corner(x0, y1, -1, 1, Math.PI / 2, r[0]);
    corner(x0, y0, -1, -1, Math.PI, r[3]);
    corner(x1, y0, 1, -1, Math.PI * 1.5, r[2]);
    const n = (outer.length - start) / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (skip && skip.includes((i + 1) % (steps + 1) === 0 ? "htfb"[Math.floor(i / (steps + 1))] : "1234"[Math.floor(i / (steps + 1))])) continue;
      const side = (i + 1) % (steps + 1) === 0 ? Math.floor(i / (steps + 1)) : -1;
      const ox = outer[i * 2], oy = outer[i * 2 + 1], px = outer[j * 2], py = outer[j * 2 + 1];
      const ix = inner[i * 2], iy = inner[i * 2 + 1], jx = inner[j * 2], jy = inner[j * 2 + 1];
      if (open && ((side === 3 && open.side === "right") || (side === 1 && open.side === "left"))) {
        const low = open.from, high = open.to;
        const [ob, ib, ot, it] = side === 3 ? [oy, iy, py, jy] : [py, jy, oy, iy];
        if (low > Math.min(ob, ib)) this.quad(Math.min(ox, ix), low, Math.max(ox, ix), low, Math.max(ox, ix), side === 3 ? ob : ib, Math.min(ox, ix), side === 3 ? ib : ob);
        if (high < Math.max(ot, it)) this.quad(Math.min(ox, ix), high, Math.max(ox, ix), high, Math.max(ox, ix), side === 3 ? ot : it, Math.min(ox, ix), side === 3 ? it : ot);
        continue;
      }
      if (side === 0) this.quad(jx, jy, ix, iy, ox, oy, px, py);
      else if (side === 2) this.quad(ox, oy, px, py, jx, jy, ix, iy);
      else this.quad(ox, oy, px, py, jx, jy, ix, iy);
    }
  }

  letter(char: string, w: number, h: number, s: number, t: number, place: Place) {
    this.place = place;
    this.h = h;
    const c = w / 2;
    const gap = Math.max(h * 0.14, Math.min(6, h * 0.2));
    switch (char) {
      case "A": {
        const a = s * 0.98, ap = s * 0.6;
        this.quad(0, 0, a, 0, c + ap, h, c - ap, h);
        this.quad(w - a, 0, w, 0, c + ap, h, c - ap, h);
        const b = Math.max(h * 0.15, t * 0.5);
        this.box(w * 0.2, b, w * 0.8, b + t * 0.9);
        break;
      }
      case "V": {
        const a = s * 1.02, ap = s * 0.6;
        this.quad(c - ap, 0, c + ap, 0, a, h, 0, h);
        this.quad(c - ap, 0, c + ap, 0, w, h, w - a, h);
        break;
      }
      case "C":
        this.ring(0, 0, w, h, s, t, [1, 1, 1, 1], { side: "right", from: h * 0.5 - gap, to: h * 0.5 + gap });
        break;
      case "G":
        this.ring(0, 0, w, h, s, t, [1, 1, 1, 1], { side: "right", from: h * 0.42, to: h * 0.67 });
        this.box(w * 0.52, h * 0.52 - t * 0.8, w, h * 0.52);
        this.box(w - s, h * 0.325, w, h * 0.52);
        break;
      case "O":
        this.ring(0, 0, w, h, s, t, [1, 1, 1, 1]);
        break;
      case "E":
      case "F":
        this.box(0, 0, s, h);
        this.box(s * 0.9, h - t, w, h);
        this.box(s * 0.9, h * 0.5 - t * 0.46, w * 0.92, h * 0.5 + t * 0.46);
        if (char === "E") this.box(s * 0.9, 0, w, t);
        break;
      case "H":
        this.box(0, 0, s, h);
        this.box(w - s, 0, w, h);
        this.box(s * 0.9, h * 0.5 - t * 0.55, w - s * 0.9, h * 0.5 + t * 0.55);
        break;
      case "I":
        this.box((w - s) / 2, 0, (w + s) / 2, h);
        break;
      case "K":
        this.box(0, 0, s, h);
        this.quad(s * 0.85, h * 0.3, s * 0.85 + 0.01, h * 0.3, w, h, w - s * 1.22, h);
        this.quad(s * 0.85, h * 0.3, w, h, w - s * 1.22, h, s * 0.85, h * 0.66);
        this.quad(w - s * 1.2, 0, w + s * 0.04, 0, s * 1.75, h * 0.72, s * 0.95, h * 0.5);
        break;
      case "L":
        this.box(0, 0, s, h);
        this.box(s * 0.9, 0, w, t);
        break;
      case "M": {
        const a = s * 0.88, m = s * 0.5;
        this.box(0, 0, a, h);
        this.box(w - a, 0, w, h);
        this.quad(c - m, h * 0.1, c + m, h * 0.1, a * 1.12, h, 0, h);
        this.quad(c - m, h * 0.1, c + m, h * 0.1, w, h, w - a * 1.12, h);
        break;
      }
      case "W": {
        const a = s * 0.94, m = s * 0.46;
        this.quad(w * 0.27 - m, 0, w * 0.27 + m, 0, a, h, 0, h);
        this.quad(w * 0.73 - m, 0, w * 0.73 + m, 0, w, h, w - a, h);
        this.quad(w * 0.27 - m, 0, w * 0.27 + m, 0, c + m, h * 0.92, c - m, h * 0.92);
        this.quad(w * 0.73 - m, 0, w * 0.73 + m, 0, c + m, h * 0.92, c - m, h * 0.92);
        break;
      }
      case "X":
        this.quad(0, 0, s * 1.2, 0, w, h, w - s * 1.2, h);
        this.quad(w - s * 1.2, 0, w, 0, s * 1.2, h, 0, h);
        break;
      case "N":
        this.box(0, 0, s * 0.96, h);
        this.box(w - s * 0.96, 0, w, h);
        this.quad(w - s * 1.16, 0, w, 0, s * 1.16, h, 0, h);
        break;
      case "P":
        this.box(0, 0, s, h);
        this.ring(0, h * 0.36, w, h, s, t, [0, 1, 1, 0]);
        break;
      case "R":
        this.box(0, 0, s, h);
        this.ring(0, h * 0.4, w * 0.98, h, s, t * 0.95, [0, 1, 1, 0]);
        this.quad(w - s * 1.08, 0, w + s * 0.06, 0, w * 0.5 + s * 0.62, h * 0.46, w * 0.5 - s * 0.5, h * 0.46);
        break;
      case "T":
        this.box(0, h - t, w, h);
        this.box((w - s) / 2, 0, (w + s) / 2, h);
        break;
      case "9":
        this.ring(0, h * 0.38, w, h, s, t, [1, 1, 1, 1]);
        this.ring(0, 0, w, h * 0.8, s, t, [1, 1, 1, 1], { side: "left", from: h * 0.29, to: h * 9 }, "h12");
        break;
      case "S":
      case "$": {
        const m = h * 0.5, g = char === "$" ? h * 0.075 : 0;
        this.ring(0, m - t * 0.46, w, h - g, s, t * 0.92, [1, 1, 1, 1], { side: "right", from: m, to: h * 0.71 }, "f4");
        this.ring(0, g, w, m + t * 0.46, s, t * 0.92, [1, 1, 1, 1], { side: "left", from: h * 0.29, to: m }, "h2");
        const k = Math.min(c, s * 1.35);
        this.box(k, m - t * 0.46, w - k, m + t * 0.46);
        if (char === "$") { const b = s * 0.36; this.box(c - b, 0, c + b, g + t * 0.5); this.box(c - b, h - g - t * 0.5, c + b, h); }
        break;
      }
      case ".": {
        const r = Math.min(w * 0.5, s * 0.72);
        const ry = Math.min(r, h * 0.3);
        for (let i = 0; i < 56; i++) {
          const a = (i / 56) * Math.PI * 2, b = ((i + 1) / 56) * Math.PI * 2;
          this.point(c, ry);
          this.point(c + Math.cos(a) * r, ry + Math.sin(a) * ry);
          this.point(c + Math.cos(b) * r, ry + Math.sin(b) * ry);
        }
        break;
      }
    }
  }
}

export function linePath(text: string, width: number, height: number, gap: number, up?: ArrayLike<number>, hang = false) {
  const pen = new Pen();
  pen.piece = 1e6;
  const line = setLine(text, width, gap);
  line.glyphs.forEach((g, i) => {
    const tall = up?.[i] ?? 1;
    if (hang && tall < 0.05) return;
    const h = height * Math.max(hang ? 0.05 : 0.12, tall);
    pen.letter(g.char, g.w, h, line.stem, Math.min(line.stem * 0.84, h * 0.25), (x, v) => [g.x + x, (hang ? h : height) - v * h]);
  });
  let d = "";
  for (let i = 0; i < pen.at; i += 9) {
    const p = pen.data;
    d += `M${p[i].toFixed(1)} ${p[i + 1].toFixed(1)}L${p[i + 3].toFixed(1)} ${p[i + 4].toFixed(1)}L${p[i + 6].toFixed(1)} ${p[i + 7].toFixed(1)}Z`;
  }
  return d;
}
