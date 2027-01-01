import type { Box } from "./pool.ts";

export interface Room {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const POSTER = '"Bluebox Poster","Futura-CondensedExtraBold","Futura","Impact","Arial Narrow",sans-serif';
const CAP = 0.76;
const LINE = 0.86;
const ONE_VOICE = 1.35;
const SHOUT = 9;
const LEAST = 20;

const tail = (lines: readonly string[], sizes: readonly number[], i: number) => (i ? (/[$¢]/.test(lines[i]) ? sizes[i] * 0.13 : 0) + sizes[i - 1] * (/,/.test(lines[i - 1]) ? 0.19 : /[$¢]/.test(lines[i - 1]) ? 0.13 : 0) : 0);

const head = (lines: readonly string[], sizes: readonly number[]) => (/[$¢]/.test(lines[0]) ? sizes[0] * 0.13 : 0);

const splits = (words: readonly string[]) => {
  const all: string[][] = [];
  const cuts = words.length - 1;
  for (let mask = 0; mask < 1 << cuts; mask++) {
    const lines = [words[0]];
    for (let i = 0; i < cuts; i++) {
      if (mask & (1 << i)) lines.push(words[i + 1]);
      else lines[lines.length - 1] += ` ${words[i + 1]}`;
    }
    if (lines.length <= 6) all.push(lines);
  }
  return all;
};

export function sizeOf(ctx: CanvasRenderingContext2D, text: string, width: number) {
  ctx.font = `900 100px ${POSTER}`;
  return Math.min(...text.split("\n").map((line) => (width * 100) / ctx.measureText(line).width));
}

export function setPoster(
  ctx: CanvasRenderingContext2D,
  text: string,
  room: Room,
  { align, color, alpha = 1, loud, rows = 0, size = Infinity }: { readonly align: "left" | "right" | "center"; readonly color: string; readonly alpha?: number; readonly loud?: number; readonly rows?: number; readonly size?: number },
): Box[] {
  if (!text || room.w < 20 || room.h < 10) return [];
  ctx.font = `900 100px ${POSTER}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  const wide = (line: string) => ctx.measureText(line).width / 100;
  const x = align === "left" ? room.x : align === "right" ? room.x + room.w : room.x + room.w / 2;
  if (rows) {
    const lines = text.split("\n");
    const one = Math.min((rows / CAP) * 0.98, size);
    ctx.font = `900 ${one}px ${POSTER}`;
    const boxes = lines.map((line, i): Box => {
      const foot = room.y + (room.h - rows * lines.length) / 2 + rows * (i + 0.5) + (one * CAP) / 2;
      ctx.fillText(line, x, foot);
      const w = ctx.measureText(line).width;
      return [align === "left" ? x : align === "right" ? x - w : x - w / 2, foot - one * CAP, w, one * CAP];
    });
    ctx.globalAlpha = 1;
    return boxes;
  }
  const most = loud ?? (/[$¢]/.test(text) ? SHOUT : ONE_VOICE);

  let best: { lines: string[]; sizes: number[]; score: number } | undefined;
  for (const lines of text.includes("\n") ? [text.split("\n")] : splits(text.split(" "))) {
    let sizes = lines.map((line) => room.w / wide(line));
    const limit = Math.min(...sizes) * most;
    sizes = sizes.map((size) => Math.min(size, limit, room.h / CAP));
    const tall = sizes.reduce((sum, size, i) => sum + size * (i ? LINE : CAP) + tail(lines, sizes, i), head(lines, sizes));
    const k = Math.min(1, room.h / tall);
    sizes = sizes.map((size) => size * k);
    const inked = lines.reduce((sum, line, i) => sum + wide(line) * sizes[i] * sizes[i], 0);
    const score = inked * (0.55 + 0.45 * (Math.min(...sizes) / Math.max(...sizes)));
    if (!best || score > best.score) best = { lines, sizes, score };
  }
  if (!best) return [];
  const { lines, sizes } = best;
  if (Math.max(...sizes) * CAP < LEAST) {
    ctx.globalAlpha = 1;
    return [];
  }
  const tall = sizes.reduce((sum, size, i) => sum + size * (i ? LINE : CAP) + tail(lines, sizes, i), head(lines, sizes));
  let y = room.y + (room.h - tall) / 2 + head(lines, sizes);
  const boxes = lines.map((line, i): Box => {
    y += sizes[i] * (i ? LINE : CAP) + tail(lines, sizes, i);
    ctx.font = `900 ${sizes[i]}px ${POSTER}`;
    ctx.fillText(line, x, y);
    const w = ctx.measureText(line).width;
    return [align === "left" ? x : align === "right" ? x - w : x - w / 2, y - sizes[i] * CAP, w, sizes[i] * CAP];
  });
  ctx.globalAlpha = 1;
  return boxes;
}
