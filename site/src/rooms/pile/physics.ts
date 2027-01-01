export type Pill = {
  x: number; y: number; a: number;
  vx: number; vy: number; w: number;
  px: number; py: number; pa: number;
  hx: number; r: number;
  mass: number; im: number; ii: number;
  solid: boolean;
  load: number;
  burden: number;
  touching: boolean;
  low: boolean;
  ghost: boolean;
  held: null | { lx: number; ly: number; tx: number; ty: number };
};

export function makePill(length: number, height: number, mass: number): Pill {
  const r = height / 2, hx = Math.max(0, length / 2 - r);
  const inertia = (mass * (length * length + height * height)) / 12;
  return { x: 0, y: -1e4, a: 0, vx: 0, vy: 0, w: 0, px: 0, py: 0, pa: 0, hx, r, mass, im: 1 / mass, ii: 1 / inertia, solid: false, load: 0, burden: 1, touching: false, low: false, ghost: false, held: null };
}

export class Mattress {
  readonly n = 32;
  h = new Float32Array(this.n);
  v = new Float32Array(this.n);
  goal = new Float32Array(this.n);
  x0 = 0; x1 = 1; floor = 0;
  full = 100; least = 0.36;
  most = 10;
  calm = false;

  set(x0: number, x1: number, floor: number, full: number) {
    const was = this.full;
    this.x0 = x0; this.x1 = x1; this.floor = floor; this.full = full;
    for (let i = 0; i < this.n; i++) this.h[i] = this.h[i] ? (this.h[i] / was) * full : full;
  }
  private spot(x: number) {
    return Math.max(0, Math.min(this.n - 1.001, ((x - this.x0) / (this.x1 - this.x0)) * (this.n - 1)));
  }
  heightAt(x: number) {
    const f = this.spot(x), i = Math.floor(f), t = f - i;
    const p0 = this.h[Math.max(0, i - 1)], p1 = this.h[i], p2 = this.h[i + 1], p3 = this.h[Math.min(this.n - 1, i + 2)];
    const a = (p0 + 4 * p1 + p2) / 6, b = (p1 + 4 * p2 + p3) / 6;
    return a + (b - a) * t * t * (3 - 2 * t) * 0.5 + (b - a) * t * 0.5;
  }
  topAt(x: number) {
    return this.floor - this.heightAt(x);
  }
  slopeAt(x: number) {
    return (this.topAt(x + 6) - this.topAt(x - 6)) / 12;
  }
  kick(x: number, width: number, speed: number) {
    for (let i = 0; i < this.n; i++) {
      const at = this.x0 + (i / (this.n - 1)) * (this.x1 - this.x0);
      const d = (at - x) / width;
      this.v[i] -= speed * (0.35 + 0.65 * Math.exp(-d * d));
    }
  }
  step(dt: number, weights: readonly { x: number; half: number; mass: number }[]) {
    const { n, h, v, goal, full } = this;
    let all = 0;
    goal.fill(0);
    const span = (this.x1 - this.x0) / (n - 1);
    for (const w of weights) {
      all += w.mass;
      const soft = span * 1.6;
      const share = (w.mass * n * span) / (2 * w.half + 2 * soft);
      for (let i = 0; i < n; i++) {
        const d = Math.abs(this.x0 + i * span - w.x) - w.half;
        goal[i] += share * (d <= 0 ? 1 : Math.exp(-(d * d) / (2 * soft * soft)));
      }
    }
    const stiff = this.calm ? 90 : 330, damp = this.calm ? 19 : 11;
    for (let i = 0; i < n; i++) {
      const load = (0.62 * all + 0.38 * goal[i]) / this.most;
      const to = full * (1 - (1 - this.least) * Math.min(1.12, 1.18 * (1 - Math.exp(-1.9 * load))));
      const left = h[Math.max(0, i - 1)], right = h[Math.min(n - 1, i + 1)];
      v[i] += (stiff * (to - h[i]) + 1500 * (left + right - 2 * h[i]) - damp * v[i]) * dt;
    }
    const rise = full * (0.55 + 2.4 * Math.max(0, 1 - all / (this.most * 0.42)));
    for (let i = 0; i < n; i++) {
      if (v[i] > rise) v[i] = rise;
      h[i] += v[i] * dt;
      const low = full * 0.2;
      if (h[i] < low) { h[i] = low; if (v[i] < 0) v[i] *= -0.2; }
      if (h[i] > full * 1.16) { h[i] = full * 1.16; if (v[i] > 0) v[i] *= -0.2; }
    }
  }
  get moving() {
    for (let i = 0; i < this.n; i++) if (Math.abs(this.v[i]) > 1.2) return true;
    return false;
  }
}

type Contact = { a: Pill; b: Pill | null; ax: number; ay: number; bx: number; by: number; nx: number; ny: number; depth: number; force: number; before: number; sv: number };

export class World {
  pills: Pill[] = [];
  bed = new Mattress();
  gravity = 2800;
  left = 0; right = 1000;
  ledge = -1e9;
  roof = -1e9;
  lie = 62;
  private press: Pill[] = [];
  onHit: (pill: Pill, speed: number, other: Pill | null, x: number, y: number) => void = () => undefined;
  private contacts: Contact[] = [];
  private hits = new Map<Pill, number>();

  private cross(px: number, py: number, qx: number, qy: number) {
    return px * qy - py * qx;
  }
  private push(a: Pill, b: Pill | null, px: number, py: number, qx: number, qy: number, nx: number, ny: number, depth: number, sv = 0) {
    this.contacts.push({ a, b, ax: px - a.x, ay: py - a.y, bx: b ? qx - b.x : 0, by: b ? qy - b.y : 0, nx, ny, depth, force: 0, before: 0, sv });
  }
  private end(p: Pill, s: number, q: Pill) {
    const ex = p.x + Math.cos(p.a) * p.hx * s, ey = p.y + Math.sin(p.a) * p.hx * s;
    const cx = Math.cos(q.a), cy = Math.sin(q.a);
    const t = Math.max(-q.hx, Math.min(q.hx, (ex - q.x) * cx + (ey - q.y) * cy));
    const sx = q.x + cx * t, sy = q.y + cy * t;
    let dx = ex - sx, dy = ey - sy;
    let d = Math.hypot(dx, dy);
    const reach = p.r + q.r;
    if (d >= reach) return;
    if (d < 1e-4) { dx = 0; dy = -1; d = 1; }
    const nx = dx / d, ny = dy / d;
    this.push(p, q, ex - nx * p.r, ey - ny * p.r, sx + nx * q.r, sy + ny * q.r, nx, ny, reach - d);
  }

  private crossed(p: Pill, q: Pill) {
    const ux = Math.cos(p.a), uy = Math.sin(p.a), wx = Math.cos(q.a), wy = Math.sin(q.a);
    const den = ux * wy - uy * wx;
    if (Math.abs(den) < 1e-3) return false;
    const dx = q.x - p.x, dy = q.y - p.y;
    const s = (dx * wy - dy * wx) / den, t = (dx * uy - dy * ux) / den;
    if (Math.abs(s) >= p.hx || Math.abs(t) >= q.hx) return false;
    const out = Math.abs(den), byP = (p.hx - Math.abs(s)) * out, byQ = (q.hx - Math.abs(t)) * out;
    const [a, b, along, far, vx, vy] = byP < byQ ? [p, q, s, byP, ux, uy] : [q, p, t, byQ, wx, wy];
    const side = along < 0 ? -1 : 1;
    const ex = a.x + vx * a.hx * side, ey = a.y + vy * a.hx * side;
    const mx = -Math.sin(b.a), my = Math.cos(b.a), over = (ex - b.x) * mx + (ey - b.y) * my;
    const nx = over > 0 ? -mx : mx, ny = over > 0 ? -my : my;
    this.push(a, b, ex, ey, ex + nx * far, ey + ny * far, nx, ny, far + a.r + b.r);
    return true;
  }

  private find() {
    this.contacts.length = 0; this.press.length = 0;
    const { pills, bed } = this;
    for (let i = 0; i < pills.length; i++) {
      const p = pills[i];
      if (!p.solid) continue;
      const c = Math.cos(p.a), s = Math.sin(p.a);
      for (let k = -2; k <= 2; k++) {
        const x = p.x + c * p.hx * (k / 2), y = p.y + s * p.hx * (k / 2);
        const slope = bed.slopeAt(x), len = Math.hypot(1, slope);
        const nx = slope / len, ny = -1 / len;
        const depth = p.r - (bed.topAt(x) - y) / len;
        if (depth > 0) this.push(p, null, x - nx * p.r, y - ny * p.r, 0, 0, nx, ny, depth);
        if (k === -2 || k === 2) {
          if (x - p.r < this.left) this.push(p, null, x - p.r, y, 0, 0, 1, 0, this.left - (x - p.r));
          if (!p.held) {
            const lean = Math.max(0, this.ledge - y) * 0.2;
            if (lean > 0) { const over = (x - this.right - lean) * 0.981 + p.r; if (over > 0) this.push(p, null, x + p.r * 0.981, y + p.r * 0.196, 0, 0, -0.981, -0.196, over); }
            else if (x + p.r > this.right) this.push(p, null, x + p.r, y, 0, 0, -1, 0, x + p.r - this.right);
          }
        }
      }
      if (p.held) p.low = false;
      else {
        const top = p.y - Math.abs(s) * p.hx - p.r;
        if (top > this.roof + 2) p.low = true;
        else if (p.low && !p.ghost) this.press.push(p);
      }
      for (let j = i + 1; j < pills.length; j++) {
        const q = pills[j];
        if (!q.solid || q.held || p.held || p.ghost || q.ghost) continue;
        const far = p.hx + p.r + q.hx + q.r;
        if (Math.abs(p.x - q.x) > far || Math.abs(p.y - q.y) > far) continue;
        if (this.crossed(p, q)) continue;
        this.end(p, -1, q); this.end(p, 1, q); this.end(q, -1, p); this.end(q, 1, p);
      }
    }
  }

  step(dt: number, parts = 8) {
    const h = dt / parts;
    const { pills } = this;
    this.hits.clear();
    for (const p of pills) p.touching = false;
    for (let part = 0; part < parts; part++) {
      for (const p of pills) {
        if (!p.solid) continue;
        p.px = p.x; p.py = p.y; p.pa = p.a;
        p.vy += this.gravity * h;
        const v = Math.hypot(p.vx, p.vy);
        if (v > 4200) { p.vx *= 4200 / v; p.vy *= 4200 / v; }
        p.w = Math.max(-14, Math.min(14, p.w));
        p.x += p.vx * h; p.y += p.vy * h; p.a += p.w * h;
      }
      for (const p of pills) {
        if (!p.held || !p.solid) continue;
        const c = Math.cos(p.a), s = Math.sin(p.a);
        const rx = c * p.held.lx - s * p.held.ly, ry = s * p.held.lx + c * p.held.ly;
        const dx = p.held.tx - (p.x + rx), dy = p.held.ty - (p.y + ry);
        const d = Math.hypot(dx, dy);
        if (d < 1e-4) continue;
        const nx = dx / d, ny = dy / d;
        const rn = rx * ny - ry * nx;
        const w = p.im + rn * rn * p.ii;
        const give = 0.0000075 * p.mass ** 0.4 / (h * h);
        const l = d / (w + give);
        p.x += nx * l * p.im; p.y += ny * l * p.im; p.a += rn * l * p.ii;
      }
      this.find();
      for (const c of this.contacts) {
        const { a, b, nx, ny } = c;
        c.before = (a.vx - a.w * c.ay - (b ? b.vx - b.w * c.by : 0)) * nx + (a.vy + a.w * c.ax - (b ? b.vy + b.w * c.bx : 0)) * ny;
        const an = this.cross(c.ax, c.ay, nx, ny), bn = b ? this.cross(c.bx, c.by, nx, ny) : 0;
        const wa = a.im + an * an * a.ii, wb = b ? b.im + bn * bn * b.ii : 0;
        const l = Math.min(c.depth, c.depth > 9 ? 0.8 : 5) / (wa + wb);
        c.force = l;
        a.x += nx * l * a.im; a.y += ny * l * a.im; a.a += an * l * a.ii;
        if (b) { b.x -= nx * l * b.im; b.y -= ny * l * b.im; b.a -= bn * l * b.ii; }
        const tx = -ny, ty = nx;
        const slip = (a.x - a.px - (a.a - a.pa) * c.ay - (b ? b.x - b.px - (b.a - b.pa) * c.by : 0)) * tx + (a.y - a.py + (a.a - a.pa) * c.ax - (b ? b.y - b.py + (b.a - b.pa) * c.bx : 0)) * ty;
        const at = this.cross(c.ax, c.ay, tx, ty), bt = b ? this.cross(c.bx, c.by, tx, ty) : 0;
        const wt = a.im + at * at * a.ii + (b ? b.im + bt * bt * b.ii : 0);
        const lt = -slip / wt;
        const grip = c.depth > 9 ? 0 : 0.5 * l;
        const f = Math.max(-grip, Math.min(grip, lt));
        a.x += tx * f * a.im; a.y += ty * f * a.im; a.a += at * f * a.ii;
        if (b) { b.x -= tx * f * b.im; b.y -= ty * f * b.im; b.a -= bt * f * b.ii; }
      }
      for (const p of pills) {
        if (!p.solid) continue;
        p.vx = (p.x - p.px) / h; p.vy = (p.y - p.py) / h; p.w = (p.a - p.pa) / h;
      }
      for (const c of this.contacts) {
        const { a, b, nx, ny } = c;
        a.touching = true;
        if (b) b.touching = true;
        const vn = (a.vx - a.w * c.ay - (b ? b.vx - b.w * c.by : 0)) * nx + (a.vy + a.w * c.ax - (b ? b.vy + b.w * c.bx : 0)) * ny;
        const speed = -c.before;
        if (speed > 130) {
          const known = this.hits.get(a) ?? 0;
          if (speed > known) { this.hits.set(a, speed); this.onHit(a, speed, b, a.x + c.ax, a.y + c.ay); }
        }
        const want = speed > 160 ? speed * 0.12 : 0;
        const dv = want - vn;
        const an = this.cross(c.ax, c.ay, nx, ny), bn = b ? this.cross(c.bx, c.by, nx, ny) : 0;
        const w = a.im + an * an * a.ii + (b ? b.im + bn * bn * b.ii : 0);
        const l = dv / w;
        a.vx += nx * l * a.im; a.vy += ny * l * a.im; a.w += an * l * a.ii;
        if (b) { b.vx -= nx * l * b.im; b.vy -= ny * l * b.im; b.w -= bn * l * b.ii; }
      }
      for (const p of this.press) {
        const over = Math.min(70, this.roof - (p.y - Math.abs(Math.sin(p.a)) * p.hx - p.r));
        if (p.vy < 0) p.vy *= 1 - 26 * h;
        p.vy += (900 + over * 130) * h;
      }
      const drag = 1 - 0.25 * h, spin = 1 - 2.6 * h;
      for (const p of pills) {
        if (!p.solid) continue;
        p.vx *= drag; p.vy *= drag; p.w *= p.touching ? 1 - 5 * h : spin;
        if (p.touching && !p.held) { const steep = Math.sin(p.a) ** 2; if (steep > 0.25) p.w -= Math.sign(Math.sin(2 * p.a) || 1) * (steep - 0.25) * this.lie * h; }
      }
    }
    const weights: { x: number; half: number; mass: number }[] = [];
    for (const p of pills) {
      const on = p.solid && p.touching && !p.held ? 1 : 0;
      p.load += (on - p.load) * Math.min(1, dt * (on ? 14 : 9));
      if (p.load > 0.01) weights.push({ x: p.x, half: Math.abs(Math.cos(p.a)) * p.hx + p.r * 0.6, mass: p.mass * p.load * p.burden });
    }
    this.bed.step(dt / 2, weights);
    this.bed.step(dt / 2, weights);
  }

  free(p: Pill) {
    return this.pills.every((q) => {
      if (q === p || !q.solid || q.ghost) return true;
      const c = Math.cos(q.a), s = Math.sin(q.a), t = Math.max(-q.hx, Math.min(q.hx, (p.x - q.x) * c + (p.y - q.y) * s));
      return Math.hypot(p.x - q.x - c * t, p.y - q.y - s * t) > p.r + p.hx * 0.8 + q.r + 2;
    });
  }

  get still() {
    if (this.bed.moving) return false;
    for (const p of this.pills) if (p.solid && (p.held || Math.abs(p.vx) + Math.abs(p.vy) > 6 || Math.abs(p.w) > 0.03)) return false;
    return true;
  }
}
