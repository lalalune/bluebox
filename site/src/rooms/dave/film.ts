import type { Shot, Title } from "./stage.ts";

export const FACE = '"Bluebox Poster", "Futura-CondensedExtraBold", Futura, Impact, "Arial Narrow", sans-serif';

const tight = (g: CanvasRenderingContext2D, size: number) => { g.font = `900 ${String(size)}px ${FACE}`; if ("letterSpacing" in g) g.letterSpacing = `${String(-size * 0.012)}px`; g.textBaseline = "alphabetic"; };
const cap = (g: CanvasRenderingContext2D) => g.measureText("D").actualBoundingBoxAscent;
const rim = (w: number) => Math.max(20, Math.min(56, w * 0.034));

const tablet = (w: number, h: number) => w / h > 0.6;
const HOLD_TITLE: Title = {
  at: 0.17,
  draw(g, w, h, side) {
    const m = rim(w), rows = side === "L" ? ["Dave made his own"] : tablet(w, h) ? ["Dave made his", "own phone calls."] : ["Dave", "made his", "own phone", "calls."];
    tight(g, 100); const widest = Math.max(...rows.map((r) => g.measureText(r).width));
    const size = Math.min(((w - m * 2) / widest) * 100, h * (side === "P" ? (tablet(w, h) ? 0.118 : 0.076) : h < 620 ? 0.19 : 0.235));
    tight(g, size); const top = Math.max(side === "L" ? h * 0.095 : 104, 68), line = size * (side === "L" ? 0.9 : 0.88), first = top + cap(g);
    const wide = g.measureText(rows[0]).width, x = side === "L" ? (w - wide) / 2 : m;
    rows.forEach((r, i) => g.fillText(r, x, first + i * line));
    if (side === "L") { g.fillText("phone", x, first + line); g.fillText("calls.", x + wide - g.measureText("calls.").width, first + line); }
  },
};
const END_TITLE: Title = {
  at: 0.12,
  over: true,
  draw(g, w, h, side) {
    const m = rim(w), rows = side === "P" && tablet(w, h) ? ["Don’t be Dave."] : ["Don’t", "be Dave."], top = Math.max(side === "L" ? h * 0.115 : 108, 74);
    tight(g, 100); const widest = Math.max(...rows.map((r) => g.measureText(r).width));
    const room = h < 620 ? h - top - 20 : h - Math.min(128, Math.max(84, h * 0.13)) - 300 - top;
    const size = side === "L" ? Math.min(((w * (h < 620 ? 0.46 : 0.5) - m) / widest) * 100, h * 0.27, room / 1.66) : Math.min(((w - m * 2) / widest) * 100, h * 0.15);
    tight(g, size); const first = top + cap(g);
    rows.forEach((r, i) => g.fillText(r, m, first + i * size * 0.88));
  },
};

const shot = (name: string, more: Partial<Shot>): Shot => ({ off: `/dave/s/${name}*-off.webp`, on: `/dave/s/${name}*-on.webp`, depth: `/dave/s/${name}*-depth.webp`, keep: { L: [0.5, 0.5], P: [0.5, 0.5] }, focus: 0.4, travel: [0.016, 0.01, 0.06], lamp: [0.6, -0.8], cone: [0.86, -0.12, 0.5, 0.7], haze: 0, warm: true, ...more });
export const SHOTS = {
  hold: shot("hero", { keep: { L: [0.5, 0.38], P: [0.5, 0.45] }, focus: 0.45, travel: [0.016, 0.009, 0.036], haze: 0.5, title: HOLD_TITLE, close: { L: [0.5, 0.4], P: [0.55, 0.42] } }),
  jaw: shot("jaw", { off: "/dave/s/jaw*-on.webp", keep: { L: [0.5, 0.58], P: [0.5, 0.52] }, focus: 0.3, travel: [0.014, 0.008, 0.05], haze: 0.22, cone: [0.9, -0.1, 0.45, 0.6] }),
  wake: shot("wake", { keep: { L: [0.5, 0.55], P: [0.5, 0.8] }, focus: 0.1, travel: [0.016, 0.009, 0.06], warm: false, haze: 0.22, cone: [0.62, 0.72, 0.3, 0.1] }),
  thumb: shot("thumb", { keep: { L: [0.5, 0.52], P: [0.5, 0.49] }, focus: 0.35, travel: [0.016, 0.009, 0.05], title: END_TITLE, ink: [0.93, 0.86, 0.72] }),
} as const;
export type ShotName = keyof typeof SHOTS;

export interface Line { readonly who: "lady" | "kyle"; readonly says: string; readonly file: string; readonly long: number; readonly big?: boolean;
  readonly tight?: boolean;
  readonly part?: readonly [number, number] }
const L = (file: string, long: number, says: string, more: Partial<Line> = {}): Line => ({ who: file.split("-")[0] as Line["who"], file, long, says, ...more });
export const SAID = {
  dear: L("lady-r1", 1.71, "Your call is important to us!"),
  number: L("lady-r2", 1.32, "You are caller\nnumber… one!", { part: [0, 4] }),
  one: L("lady-r3", 0.84, "You are caller\nnumber… one!", { part: [4, 5] }),
  hello: L("kyle-k2", 0.43, "Hello?", { big: true }),
} as const;
export const NOTES = {
  hung: { small: "Talk time: 2 seconds", says: "Kyle\nhung up." },
} as const;
export type Note = keyof typeof NOTES;

export interface Cue {
  readonly at: number;
  readonly line?: Line | null;
  readonly shot?: ShotName;
  readonly run?: "jaw";
  readonly fx?: "clack" | "click" | "switch" | "ring" | "bell" | "knock" | "gone";
  readonly loud?: number;
  readonly hit?: number;
  readonly voice?: string;
  readonly key?: string;
  readonly music?: "ear" | "room" | null;
  readonly pill?: string;
  readonly flag?: string;
  readonly note?: Note | null;
}
export interface Beat { readonly name: string; readonly shot: ShotName; readonly cues: readonly Cue[]; readonly end: number }
export const DIAL = "5550142";
export const SENT = 1.85;
const JAW = 3.95, LANDS = JAW + 0.333;
export const BEATS: readonly Beat[] = [
  { name: "Dave, on hold", shot: "hold", end: 4.7, cues: [{ at: 0, music: "ear", pill: "hold" }, { at: 0.42, fx: "switch" }, { at: 2.6, line: SAID.dear }] },
  { name: "Somebody picks up", shot: "jaw", end: 6.7, cues: [
    { at: 0, music: "ear", pill: "hold" }, { at: 0.45, line: SAID.number }, { at: 1.85, line: SAID.one },
    { at: 3.0, line: null, fx: "click", music: null, pill: "Somebody picked up" }, { at: 3.4, line: SAID.hello },
    { at: JAW, run: "jaw" }, { at: LANDS, fx: "clack", hit: 1 }, { at: LANDS + 0.17, fx: "clack", loud: 0.5, hit: 0.35 }, { at: LANDS + 0.24, fx: "clack", loud: 0.3 }, { at: LANDS + 0.3, fx: "clack", loud: 0.18 },
    { at: 5.15, line: null, fx: "gone", note: "hung", pill: "again" },
  ] },
  { name: "The blue phone", shot: "wake", end: 5.0, cues: [
    { at: 0, music: null, pill: "Bluebox" }, { at: 0.3, flag: "type" }, { at: SENT, flag: "sent", fx: "switch", pill: "Calling the gym" },
    ...[...DIAL].map((key, i) => ({ at: SENT + 0.4 + i * 0.125, key })), { at: 3.5, fx: "ring" as const, flag: "rings" },
  ] },
  { name: "Don’t be Dave", shot: "thumb", end: 1e9, cues: [{ at: 0, music: null, pill: "member" }, { at: 0.55, fx: "switch", flag: "dark" }, { at: 1.5, fx: "bell", flag: "title", music: "room" }, { at: 3.0, voice: "announcer-l2", flag: "legal" }] },
];
export const LONG = BEATS.slice(0, -1).reduce((sum, b) => sum + b.end, 0);
export const held = (now = Date.now(), since = new Date(1997, 0, 3, 14, 13, 0).getTime()) => {
  const s = Math.max(0, Math.floor((now - since) / 1000)), two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600).toLocaleString("en-US")}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
