const POINTS = 16;
const GRAVITY = 1700;
const SLACK = 1.12;
const STEP = 1 / 60;
const EVERY = 3;
const LOOP = 6;
const LOOPS = 56;

interface Dot {
  x: number;
  y: number;
  px: number;
  py: number;
}

interface Spot {
  readonly x: number;
  readonly y: number;
}

interface Pose {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

interface Film {
  readonly fronts: string[];
  readonly backs: string[];
  readonly moves: string[];
  readonly turns: string[];
}

function rope(from: Spot, to: Spot): Dot[] {
  return Array.from({ length: POINTS }, (_, at) => {
    const part = at / (POINTS - 1);
    const x = from.x + (to.x - from.x) * part;
    const y = from.y + (to.y - from.y) * part + Math.sin(part * Math.PI) * 80;
    return { x, y, px: x, py: y };
  });
}

function step(dots: Dot[], from: Spot, to: Spot, each: number, rounds = 10): void {
  for (const dot of dots) {
    const vx = (dot.x - dot.px) * 0.985;
    const vy = (dot.y - dot.py) * 0.985;
    dot.px = dot.x;
    dot.py = dot.y;
    dot.x += vx;
    dot.y += vy + GRAVITY * STEP * STEP;
  }
  for (let round = 0; round < rounds; round += 1) {
    dots.forEach((dot, at) => {
      if (at === 0) Object.assign(dot, from);
      if (at === POINTS - 1) Object.assign(dot, to);
      const next = dots[at + 1];
      if (next === undefined) return;
      const far = Math.hypot(next.x - dot.x, next.y - dot.y) || 1;
      const pull = (far - each) / far / 2;
      const dx = (next.x - dot.x) * pull;
      const dy = (next.y - dot.y) * pull;
      if (at > 0) {
        dot.x += dx;
        dot.y += dy;
      }
      if (at < POINTS - 2) {
        next.x -= dx;
        next.y -= dy;
      }
    });
  }
}

interface Coil {
  readonly front: string;
  readonly back: string;
}

function coilOf(dots: readonly Dot[]): Coil {
  const lengths = [0];
  dots.forEach((dot, at) => {
    const next = dots[at + 1];
    if (next !== undefined) lengths.push((lengths[at] ?? 0) + Math.hypot(next.x - dot.x, next.y - dot.y));
  });
  const whole = lengths[POINTS - 1] ?? 1;
  const at = (part: number) => {
    const far = part * whole;
    const seg = Math.min(POINTS - 2, Math.max(0, lengths.findIndex((length) => length > far) - 1));
    const a = dots[seg] ?? { x: 0, y: 0 };
    const b = dots[seg + 1] ?? a;
    const before = dots[Math.max(0, seg - 1)] ?? a;
    const after = dots[Math.min(POINTS - 1, seg + 2)] ?? b;
    const inside = (far - (lengths[seg] ?? 0)) / ((lengths[seg + 1] ?? 1) - (lengths[seg] ?? 0) || 1);
    const tx = (b.x - before.x) * (1 - inside) + (after.x - a.x) * inside;
    const ty = (b.y - before.y) * (1 - inside) + (after.y - a.y) * inside;
    const long = Math.hypot(tx, ty) || 1;
    return { x: a.x + (b.x - a.x) * inside, y: a.y + (b.y - a.y) * inside, tx: tx / long, ty: ty / long };
  };
  const spot = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  let front = "";
  let back = "";
  for (let loop = 0; loop < LOOPS; loop += 1) {
    const edge = Math.min(1, (loop + 0.5) / 4, (LOOPS - loop - 0.5) / 4);
    const wide = 11 * edge;
    const deep = 8.5 * edge;
    const a = at(loop / LOOPS);
    const b = at((loop + 0.5) / LOOPS);
    const c = at((loop + 1) / LOOPS);
    const half = (from: typeof a, to: typeof a, side: number) =>
      `M${spot(from.x - from.ty * wide * side, from.y + from.tx * wide * side)}C${spot(from.x - from.ty * wide * side + from.tx * deep * side, from.y + from.tx * wide * side + from.ty * deep * side)} ${spot(to.x + to.ty * wide * side + to.tx * deep * side, to.y - to.tx * wide * side + to.ty * deep * side)} ${spot(to.x + to.ty * wide * side, to.y - to.tx * wide * side)}`;
    front += half(a, b, 1);
    back += half(b, c, -1);
  }
  return { front, back };
}

function floats(at: number): Pose {
  const turn = (at / LOOP) * Math.PI * 2;
  return { x: Math.sin(turn) * 10, y: Math.cos(turn * 2) * 9, r: Math.sin(turn) * 4 - 8 };
}

function gripAt(grip: Spot, middle: Spot, pose: Pose): Spot {
  const lean = (pose.r * Math.PI) / 180;
  const dx = grip.x - middle.x;
  const dy = grip.y - middle.y;
  return { x: middle.x + pose.x + dx * Math.cos(lean) - dy * Math.sin(lean), y: middle.y + pose.y + dx * Math.sin(lean) + dy * Math.cos(lean) };
}

function turnOf(pose: Pose, middle: Spot): string {
  return `${pose.r.toFixed(2)} ${String(Math.round(middle.x))} ${String(Math.round(middle.y))}`;
}

function film(dots: Dot[], grip: Spot, middle: Spot, to: Spot, seconds: number, poseAt: (at: number) => Pose): Film {
  const each = (Math.hypot(to.x - grip.x, to.y - grip.y) * SLACK) / (POINTS - 1);
  const shown: Film = { fronts: [], backs: [], moves: [], turns: [] };
  const frames = Math.round(seconds / STEP);
  for (let frame = 0; frame <= frames; frame += 1) {
    const pose = poseAt(frame * STEP);
    step(dots, gripAt(grip, middle, pose), to, each);
    if (frame % EVERY !== 0) continue;
    const coil = coilOf(dots);
    shown.fronts.push(coil.front);
    shown.backs.push(coil.back);
    shown.moves.push(`${pose.x.toFixed(1)} ${pose.y.toFixed(1)}`);
    shown.turns.push(turnOf(pose, middle));
  }
  return shown;
}

function sprung(from: Pose, push: Pose): (at: number) => Pose {
  const rest = floats(0);
  const hand = { x: from.x - rest.x, y: from.y - rest.y, r: from.r - rest.r, vx: push.x, vy: push.y, vr: push.r };
  return () => {
    hand.vx += (-70 * hand.x - 7 * hand.vx) * STEP;
    hand.vy += (-70 * hand.y - 7 * hand.vy) * STEP;
    hand.vr += (-60 * hand.r - 6 * hand.vr) * STEP;
    hand.x += hand.vx * STEP;
    hand.y += hand.vy * STEP;
    hand.r += hand.vr * STEP;
    return { x: rest.x + hand.x, y: rest.y + hand.y, r: rest.r + hand.r };
  };
}

function kicked(hard: number): (at: number) => Pose {
  return sprung(floats(0), { x: 260 * hard, y: -520 * hard, r: -160 * hard });
}

function play(root: HTMLElement, name: string, shown: Film): void {
  const set = (what: string, values: readonly string[]) => {
    for (const one of root.querySelectorAll(`[data-film="${name}-${what}"]`)) one.setAttribute("values", values.join(";"));
  };
  set("front", shown.fronts);
  set("back", shown.backs);
  set("move", shown.moves);
  set("turn", shown.turns);
}

function begin(root: HTMLElement, name: string): void {
  for (const one of root.querySelectorAll<SVGAnimationElement>(`[data-film^="${name}-"]`)) one.beginElement();
}

interface Laid {
  readonly grip: Spot;
  readonly middle: Spot;
  readonly to: Spot;
  readonly rest: readonly Dot[];
  readonly coil: Coil;
}

export function cordOf(root: HTMLElement | null): (() => void) | undefined {
  const base = root?.querySelector<HTMLElement>('[data-part="base"]') ?? null;
  const handset = root?.querySelector<SVGSVGElement>('[data-part="handset"]') ?? null;
  const carrier = handset?.parentElement ?? null;
  if (root === null || base === null || handset === null || carrier === null) return undefined;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let kicks = 0;
  let laid: Laid | null = null;
  let held: { readonly px: number; readonly py: number; readonly x: number; readonly y: number; pose: Pose; readonly dots: Dot[] } | null = null;

  const show = (coil: Coil) => {
    for (const path of root.querySelectorAll<SVGPathElement>("[data-cord]")) path.setAttribute("d", path.dataset.cord === "back" ? coil.back : coil.front);
  };

  const lay = () => {
    if (held !== null) return;
    const box = root.getBoundingClientRect();
    const low = base.getBoundingClientRect();
    const wide = Math.min(336, box.width * 0.5);
    const tall = (wide * 220) / 680;
    const left = box.width - wide - Math.max(12, box.width * 0.04);
    const top = 76;
    for (const [name, value] of [["x", left], ["y", top], ["width", wide], ["height", tall]] as const) handset.setAttribute(name, String(Math.round(value)));
    const grip = { x: left + wide * 0.85, y: top + tall * 0.82 };
    const middle = { x: left + wide / 2, y: top + tall / 2 };
    const to = { x: low.left - box.left + low.width * 0.86, y: low.top - box.top + low.height * 0.5 };
    const plug = root.querySelector('[data-part="plug"]');
    plug?.setAttribute("cx", to.x.toFixed(1));
    plug?.setAttribute("cy", to.y.toFixed(1));
    const dots = rope(grip, to);
    film(dots, grip, middle, to, LOOP, floats);
    const rest = dots.map((dot) => ({ ...dot }));
    const idle = film(dots, grip, middle, to, LOOP, floats);
    laid = { grip, middle, to, rest, coil: { front: idle.fronts[0] ?? "", back: idle.backs[0] ?? "" } };
    show(laid.coil);
    if (calm) return;
    play(root, "idle", idle);
    play(root, "big", film(rest.map((dot) => ({ ...dot })), grip, middle, to, 2.4, kicked(1)));
    play(root, "small", film(rest.map((dot) => ({ ...dot })), grip, middle, to, 1.2, kicked(0.2)));
    begin(root, "idle");
  };

  const onSubmit = () => {
    kicks += 1;
    base.dataset.kick = kicks % 2 === 0 ? "a" : "b";
    begin(root, "big");
  };
  const onInput = () => begin(root, "small");

  const onDown = (event: PointerEvent) => {
    if (laid === null) return;
    event.preventDefault();
    handset.setPointerCapture(event.pointerId);
    for (const one of root.querySelectorAll<SVGAnimationElement>("[data-film]")) one.endElement();
    const pose = floats(0);
    held = { px: event.clientX, py: event.clientY, x: pose.x, y: pose.y, pose, dots: laid.rest.map((dot) => ({ ...dot })) };
    root.dataset.held = "";
  };

  const onMove = (event: PointerEvent) => {
    if (laid === null || held === null) return;
    const x = held.x + event.clientX - held.px;
    const y = held.y + event.clientY - held.py;
    const lean = Math.max(-40, Math.min(40, (x - held.pose.x) * 2.5));
    held.pose = { x, y, r: held.pose.r * 0.8 + (lean - 8) * 0.2 };
    const each = (Math.hypot(laid.to.x - laid.grip.x, laid.to.y - laid.grip.y) * SLACK) / (POINTS - 1);
    const from = gripAt(laid.grip, laid.middle, held.pose);
    step(held.dots, from, laid.to, each, 3);
    step(held.dots, from, laid.to, each, 3);
    carrier.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turnOf(held.pose, laid.middle)})`);
    show(coilOf(held.dots));
  };

  const onUp = () => {
    if (laid === null || held === null) return;
    const { pose, dots } = held;
    held = null;
    delete root.dataset.held;
    carrier.removeAttribute("transform");
    if (calm) {
      show(laid.coil);
      return;
    }
    play(root, "free", film(dots, laid.grip, laid.middle, laid.to, 2.6, sprung(pose, { x: 0, y: 0, r: 0 })));
    show(laid.coil);
    begin(root, "free");
  };

  const watch = new ResizeObserver(lay);
  watch.observe(root);
  watch.observe(base);
  root.addEventListener("submit", onSubmit, true);
  root.addEventListener("input", onInput, true);
  handset.addEventListener("pointerdown", onDown);
  handset.addEventListener("pointermove", onMove);
  handset.addEventListener("pointerup", onUp);
  handset.addEventListener("pointercancel", onUp);
  return () => {
    watch.disconnect();
    root.removeEventListener("submit", onSubmit, true);
    root.removeEventListener("input", onInput, true);
    handset.removeEventListener("pointerdown", onDown);
    handset.removeEventListener("pointermove", onMove);
    handset.removeEventListener("pointerup", onUp);
    handset.removeEventListener("pointercancel", onUp);
  };
}
