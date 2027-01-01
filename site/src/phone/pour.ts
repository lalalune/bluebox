import { SIDE } from "../Handset.tsx";
import type { Stand } from "../room.ts";
import type { Pool } from "./pool.ts";

export interface Parts {
  readonly stage: HTMLElement;
  readonly side: HTMLElement;
  readonly top: HTMLElement;
  readonly pad: HTMLElement;
  readonly pool: Pool | null;
}

const FROM_SIDE = {
  wide: SIDE.wide, tall: SIDE.tall, middle: [977, 360], pitch: 144, row: 53, key: 97,
  keys: { "1": [796, 279], "2": [936, 281], "3": [1079, 281], "4": [811, 324], "5": [958, 324], "6": [1103, 326], "7": [822, 374], "8": [977, 380], "9": [1129, 383], "*": [832, 441], "0": [997, 443], "#": [1155, 445] },
} as const;
const FROM_TOP = {
  wide: 1413, tall: 1073, middle: [880, 612], pitch: 143, row: 103, key: 104,
  keys: { "1": [724, 462], "2": [863, 460], "3": [1002, 458], "4": [727, 561], "5": [871, 557], "6": [1014, 554], "7": [733, 662], "8": [880, 661], "9": [1025, 657], "*": [737, 771], "0": [890, 769], "#": [1040, 766] },
} as const;
const TILT = FROM_SIDE.row / FROM_SIDE.pitch / (FROM_TOP.row / FROM_TOP.pitch);
export const TOP_WIDE = 260;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const between = (a: number, b: number, t: number) => a + (b - a) * t;
const glide = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const spring = (t: number) => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;

const ORDER: Readonly<Record<string, number>> = { "5": 0, "8": 0, "2": 1, "4": 1, "6": 1, "0": 1, "1": 2, "3": 2, "7": 2, "9": 2, "*": 3, "#": 3 };

export function pour({ stage, side, top, pad, pool }: Parts, to: 0 | 1, stand: () => Stand, keys: boolean, seconds: number): Promise<void> {
  const box = stage.getBoundingClientRect();
  const room = pad.getBoundingClientRect();
  const all = [...pad.children] as HTMLElement[];
  const [one, two] = all as [HTMLElement, HTMLElement];
  const size = one.offsetWidth;
  const end = { x: room.left + (two.offsetLeft - one.offsetLeft) + size / 2, y: room.top + room.height / 2, pitch: two.offsetLeft - one.offsetLeft };
  const homes = all.map((el) => ({ el, key: (el.dataset.key ?? "5") as keyof typeof FROM_TOP.keys, x: room.left + el.offsetLeft + size / 2, y: room.top + el.offsetTop + el.offsetHeight / 2, more: Math.max(0, el.offsetWidth - size) }));

  const pose = (v: number) => {
    const from = stand();
    const p = glide(clamp(v / 0.84));
    const scale = from.w / SIDE.wide;
    const [ox, oy] = [(FROM_SIDE.middle[0] - SIDE.wide / 2) * scale, (FROM_SIDE.middle[1] - SIDE.tall / 2) * scale];
    const start = { x: from.x + ox * Math.cos(from.a) - oy * Math.sin(from.a), y: from.y + ox * Math.sin(from.a) + oy * Math.cos(from.a), pitch: FROM_SIDE.pitch * scale };
    const at = { x: between(start.x, end.x, p), y: between(start.y, end.y, p), pitch: start.pitch * (end.pitch / start.pitch) ** p, a: between(from.a, 0, p) };
    const turn = glide(clamp(v / 0.5));
    const face = smooth(0.16, 0.4, v);
    const put = (el: HTMLElement, picture: typeof FROM_SIDE | typeof FROM_TOP, high: number, seen: number) => {
      const w = (at.pitch / picture.pitch) * picture.wide;
      el.style.transformOrigin = `${(picture.middle[0] / picture.wide) * 100}% ${(picture.middle[1] / picture.tall) * 100}%`;
      const [mx, my] = [((picture.middle[0] / picture.wide) - 0.5) * TOP_WIDE, ((picture.middle[1] / picture.tall) - 0.5) * TOP_WIDE * (picture.tall / picture.wide)];
      el.style.transform = `translate3d(${(at.x - mx).toFixed(2)}px,${(at.y - my).toFixed(2)}px,0) rotate(${at.a.toFixed(4)}rad) scale(${(w / TOP_WIDE).toFixed(4)},${((w / TOP_WIDE) * high).toFixed(4)})`;
      el.style.opacity = seen.toFixed(3);
    };
    const gone = 1 - smooth(0.5, 0.84, v);
    put(side, FROM_SIDE, between(1, 1 / TILT, turn), (1 - smooth(0.3, 0.46, v)) * gone);
    put(top, FROM_TOP, between(TILT, 1, turn), face * gone);

    const reach = Math.hypot(Math.max(at.x - box.left, box.right - at.x), Math.max(at.y - box.top, box.bottom - at.y)) + 80;
    const radius = reach * clamp((v - 0.16) / 0.84) ** 1.9;
    pool?.gate(at.x - box.left, at.y - box.top, Math.max(0.01, radius));
    stage.style.setProperty("--come", smooth(0.72, 1, v).toFixed(3));
    if (!keys) return;
    for (const { el, key, x, y, more } of homes) {
      const late = 0.1 + 0.05 * (ORDER[key] ?? 0);
      const t = clamp((v - late) / 0.66);
      const e = spring(t);
      const spot = (picture: typeof FROM_SIDE | typeof FROM_TOP, high: number) => {
        const k = at.pitch / picture.pitch;
        return [(picture.keys[key][0] - picture.middle[0]) * k, (picture.keys[key][1] - picture.middle[1]) * k * high] as const;
      };
      const [a, b] = [spot(FROM_SIDE, between(1, 1 / TILT, turn)), spot(FROM_TOP, between(TILT, 1, turn))];
      const [px, py] = [between(a[0], b[0], face), between(a[1], b[1], face)];
      const sx = at.x + px * Math.cos(at.a) - py * Math.sin(at.a);
      const sy = at.y + px * Math.sin(at.a) + py * Math.cos(at.a);
      const small = ((between(FROM_SIDE.key, FROM_TOP.key, face) / FROM_TOP.pitch) * at.pitch) / size;
      const nx = between(sx, x, e);
      const ny = between(sy, y, e);
      const flat = between(between(0.62, 1, turn), 1, clamp(e));
      el.style.transform = `translate3d(${(nx - x).toFixed(1)}px,${(ny - y).toFixed(1)}px,0) scale(${between(small, 1, e).toFixed(4)},${(between(small, 1, e) * flat).toFixed(4)})`;
      el.style.opacity = String(smooth(0.04, 0.14, v));
      el.style.setProperty("--ivory", smooth(-1.3 * size, -0.35 * size, Math.hypot(nx - at.x, ny - at.y) - radius).toFixed(3));
      if (more) el.style.clipPath = t < 1 ? `inset(0 ${(more * (1 - glide(t))).toFixed(0)}px 0 0 round ${(size * 0.3).toFixed(0)}px)` : "";
    }
  };

  return new Promise((done) => {
    let began = 0;
    let still = 2;
    const step = (now: number) => {
      if (still-- > 0) {
        began = now;
        return void requestAnimationFrame(step);
      }
      const t = clamp((now - began) / 1000 / seconds);
      pose(to ? t : 1 - t);
      if (t < 1) return void requestAnimationFrame(step);
      delete stage.dataset.pours;
      for (const { el } of homes) {
        el.style.transform = el.style.clipPath = "";
        el.style.opacity = to ? "" : "0";
        el.style.removeProperty("--ivory");
      }
      if (to) side.style.opacity = "0";
      top.style.opacity = "0";
      pool?.gate(0, 0, to ? Infinity : 0);
      done();
    };
    stage.dataset.pours = "";
    pose(to ? 0 : 1);
    requestAnimationFrame(step);
  });
}
