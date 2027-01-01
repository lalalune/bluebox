import { atOnce } from "../atonce.ts";
import { myPlace } from "../line.ts";
import { KEYS } from "../pages.ts";
import type { Stand } from "../room.ts";
import { sound as house } from "../sound.ts";
import type { Box, Place, Pool } from "./pool.ts";
import { setPoster, sizeOf } from "./poster.ts";
import { pour } from "./pour.ts";
import { IN_LINE, type Beat, type Scene, type World } from "./scenes.ts";
import { makeSound, notesOf, type Sound } from "./sound.ts";

const wait = (seconds: number) => new Promise<void>((done) => setTimeout(done, seconds * 1000));
const isCalm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface Shown {
  readonly scene: Scene;
  readonly beat: Beat;
  readonly key: string;
}
type Side = "l" | "r" | "both";

export interface Parts {
  readonly stage: HTMLElement;
  readonly side: HTMLElement;
  readonly top: HTMLImageElement;
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  readonly pad: HTMLElement;
  readonly note: HTMLElement;
}
export interface Tell {
  readonly shown: (shown: Shown) => void;
  readonly pulse: (key: string) => void;
  readonly awake: (on: boolean) => void;
  readonly keyless: (on: boolean) => void;
  readonly ink: (world: World) => void;
}

export class Player {
  pool: Pool | null = null;
  private isPlain = false;
  private readonly listeners = new Set<() => void>();
  private parts: Parts | undefined;
  private voice: Sound | null = null;
  private readonly sheet = typeof document === "undefined" ? undefined : document.createElement("canvas");
  private turn = 0;
  private running = false;
  private page: { scene: Scene; key: string; next: number };
  private talking: Side | null = null;
  private loudness = 0;
  private hums = false;

  constructor(
    private current: Shown,
    private readonly tell: Tell,
  ) {
    this.page = { scene: current.scene, key: current.key, next: 0 };
  }

  readonly hold = (parts: Parts) => {
    this.parts = parts;
  };
  empty() {
    this.pool = null;
  }
  fill(pool: Pool | null) {
    this.pool = pool;
    if (this.isPlain === (pool === null)) return;
    this.isPlain = pool === null;
    for (const listener of this.listeners) listener();
  }
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly plain = () => this.isPlain;

  private heard() {
    if (!house.on) return null;
    this.voice ??= makeSound();
    return this.voice;
  }
  hush() {
    this.voice?.hush();
  }
  leave() {
    this.voice?.close();
    this.voice = null;
  }


  private print(beat: Beat, scene: Scene) {
    const { parts, sheet } = this;
    if (!parts || !sheet) throw new Error("Nothing can be printed without a page.");
    const box = parts.stage.getBoundingClientRect();
    const scale = Math.min(2, Math.max(1.5, devicePixelRatio));
    sheet.width = Math.round(box.width * scale);
    sheet.height = Math.round(box.height * scale);
    const ctx = sheet.getContext("2d")!;
    ctx.scale(scale, scale);
    const room = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
    };
    const a = room(parts.left);
    const b = room(parts.right);
    const stacked = b.y > a.y + 10;
    const color = (beat.world ?? scene.world).ink;
    if (stacked && beat.both) {
      setPoster(ctx, beat.both, { x: a.x, y: a.y, w: a.w, h: b.y + b.h - a.y }, { align: "center", color, loud: beat.loud });
      return sheet;
    }
    const keys = parts.pad.children as HTMLCollectionOf<HTMLElement>;
    const rows = beat.rows && !stacked ? keys[3].offsetTop - keys[0].offsetTop : 0;
    const size = rows ? Math.min(sizeOf(ctx, beat.l ?? "", a.w), sizeOf(ctx, beat.r ?? "", b.w)) : undefined;
    const how = (side: Side) => ({ color, alpha: beat.past === side ? 0.34 : 1, loud: beat.loud, rows, size });
    setPoster(ctx, beat.l ?? "", a, { align: stacked ? "center" : "right", ...how("l") });
    const printed = setPoster(ctx, beat.r ?? "", b, { align: stacked ? "center" : "left", ...how("r") });
    if (beat.moves?.some(({ what }) => what === "tip")) this.tippy(printed[0]);
    return sheet;
  }
  private tippy(first: Box | undefined) {
    if (first) this.pool?.tippy(first[0] + first[2] / 2, first[1] + first[3] / 2, (Math.max(first[2], first[3]) / 2) * 1.03, Math.max(0, first[3] - first[2]) / 2);
  }

  placeOf(what: string): readonly [number, number] {
    if (!this.parts) return [0, 0];
    const { stage, pad, left, right } = this.parts;
    const box = stage.getBoundingClientRect();
    const keys = pad.getBoundingClientRect();
    if (what === "l" || what === "r") {
      const side = (what === "l" ? left : right).getBoundingClientRect();
      if (side.width > box.width * 0.6) return [box.width / 2, side.top + side.height / 2 - box.top];
      return [(what === "l" ? keys.left : keys.right) - box.left, keys.top + keys.height * 0.4 - box.top];
    }
    const key = (what && pad.querySelector(`[data-key="${what}"]`)?.getBoundingClientRect()) || keys;
    return [key.left + Math.min(key.width, key.height * 1.5) / 2 - box.left, key.top + key.height / 2 - box.top];
  }

  private layOut({ picture }: Beat): Place {
    const { stage, pad, note } = this.parts!;
    const box = stage.getBoundingClientRect();
    const keys = pad.getBoundingClientRect();
    const text = note.getBoundingClientRect();
    const [one, two, , four] = pad.children as unknown as readonly HTMLElement[];
    const small = [text.left + text.width / 2 - box.left, text.top + text.height / 2 - box.top, text.width / 2 - 10, text.height / 2 - 20] as const;
    const isPhone = keys.width > box.width * 0.8;
    const half = keys.width / 2;
    if (picture?.pin) {
      const { at, key, per, by } = picture.pin;
      const first = [keys.left - box.left + one.offsetWidth / 2, keys.top - box.top + one.offsetHeight / 2] as const;
      const pitch = { column: two.offsetLeft - one.offsetLeft, row: four.offsetTop - one.offsetTop };
      const zoom = pitch[by] / per;
      const frame = [first[0] + key[0] * pitch.column - at[0] * zoom, first[1] + key[1] * pitch.row - at[1] * zoom, picture.wide * zoom, picture.tall * zoom] as const;
      return { frame, hole: isPhone ? [1e4, 2e4] : [half * 1.15, half * (picture.far ?? 2.4)], note: small };
    }
    const [x, y] = isPhone ? [keys.left + half - box.left, keys.top + keys.height * (picture?.narrow ? 0.62 : 0.5) - box.top] : [box.width / 2, box.height / 2];
    const tall = isPhone ? keys.height * (picture?.narrow ? 1.35 : 1.75) : Math.max(box.height, half * 4);
    const wide = picture ? (tall * picture.wide) / picture.tall : tall;
    return { frame: [x - wide / 2, y - tall / 2, wide, tall], hole: isPhone ? [1e4, 2e4] : picture?.narrow === "always" ? [half * 0.96, half * 1.5] : [half * 1.1, half * 2.4], note: small };
  }

  readonly reprint = () => {
    const { pool, parts, current } = this;
    if (!pool || !parts?.stage.clientWidth) return;
    pool.resize(parts.stage.clientWidth, parts.stage.clientHeight);
    pool.reprint(this.print(current.beat, current.scene), this.layOut(current.beat));
  };


  private async run(scene: Scene, key: string, quickly = false) {
    const mine = ++this.turn;
    const live = () => mine === this.turn;
    this.hush();
    this.talking = null;
    this.running = true;
    this.heard()?.warm(scene.beats.flatMap((beat) => beat.say ?? []));
    const beats = isCalm() ? scene.beats.slice(-1) : scene.beats;
    for (const [at, beat] of beats.entries()) {
      const speaker = this.turnTo({ scene, beat, key }, at === 0, quickly && at === 0, live);
      this.talking = beat.say ? (speaker ?? "both") : null;
      if (!(await this.stay(beat, live))) return;
      if (beat.stay === undefined) break;
    }
    this.talking = null;
    this.running = false;
  }

  private turnTo(shown: Shown, isFirst: boolean, quick: boolean, live: () => boolean): Side | null {
    const { pool, current: before } = this;
    const { scene, beat, key } = shown;
    this.current = shown;
    atOnce(() => this.tell.shown(shown));
    const world = beat.world ?? scene.world;
    this.tell.ink(world);
    const speaker = beat.past === "l" ? "r" : beat.past === "r" ? "l" : beat.l && !beat.r ? "l" : null;
    const changed = isFirst || world !== (before.beat.world ?? before.scene.world) || beat.picture?.src !== before.beat.picture?.src;
    const place = this.placeOf(isFirst ? key : (speaker ?? key));
    if (this.parts) pool?.show({ look: world.look, words: this.print(beat, scene), picture: beat.picture?.src ?? null, film: beat.picture?.film, place: this.layOut(beat), from: place, seconds: quick ? 0.001 : changed ? 1.15 : 0.75, bend: quick ? 0 : changed ? 1 : 0.45 });
    if (!isFirst) pool?.drop(place[0], place[1], 30, changed ? 0.5 : 0.22);
    for (const move of beat.moves ?? []) pool?.move(move);
    this.noise(beat, live);
    return speaker;
  }

  private noise({ noise }: Beat, live: () => boolean) {
    if (!noise) return;
    if (noise === "ring") house.ring(0.4);
    else if (noise === "shred") this.heard()?.shred(1.45);
    else if (noise === "tip") {
      this.heard()?.clack(1.86, [0.36, 0.55]);
      setTimeout(() => {
        if (live()) this.pool?.drop(...this.placeOf("r"), 60, 0.7);
      }, 1860);
    } else this.heard()?.[noise]();
  }

  private async stay(beat: Beat, live: () => boolean) {
    const began = performance.now();
    let spoke = false;
    for (const file of beat.say ?? []) {
      const seconds = (await this.heard()?.say(file).catch(() => 0)) ?? 0;
      if (!live()) return false;
      spoke ||= seconds > 0;
      await wait(seconds);
      if (!live()) return false;
    }
    if (beat.stay === undefined) return true;
    if (spoke) this.talking = null;
    await wait(spoke ? (beat.rest ?? 0.5) : Math.max(0, beat.stay - (performance.now() - began) / 1000));
    return live();
  }

  show(wanted: Scene, key: string, quickly?: boolean) {
    const scene = wanted.form && myPlace() !== "" ? IN_LINE : wanted;
    this.page = { scene, key, next: 0 };
    void this.run(scene, key, quickly);
  }
  again() {
    const { scene, key, next } = this.page;
    if (this.running && scene.beats.length > 1) {
      void this.run({ ...scene, beats: scene.beats.slice(-1) }, key);
      return;
    }
    const more = scene.again;
    this.page.next = next + 1;
    void this.run(more?.[next % more.length] ?? scene, key);
  }

  readonly hit = (key: string) => {
    const { pool } = this;
    this.heard()?.tone(key);
    this.tell.pulse(key);
    const [x, y] = this.placeOf(key);
    const [low, high] = notesOf(key);
    pool?.drop(x, y, 44, 1.1);
    pool?.hum(1, x - 40, y, 0.24, low / 60);
    pool?.hum(2, x + 40, y, 0.24, high / 60);
    setTimeout(() => {
      pool?.hum(1, 0, 0, 0, 0);
      pool?.hum(2, 0, 0, 0, 0);
    }, 420);
  };


  readonly look = () => this.parts?.pad.querySelectorAll("[data-glass-host]").forEach((key) => key.dispatchEvent(new Event("glass-measure")));
  private get rests() {
    return isCalm() || !this.pool;
  }
  private unfold() {
    const { stage, pad } = this.parts!;
    stage.style.setProperty("--come", "1");
    for (const key of pad.children) (key as HTMLElement).style.opacity = "";
  }

  async open(stand: (() => Stand) | null, keys: boolean) {
    atOnce(() => {
      this.tell.keyless(!keys);
      this.tell.awake(true);
    });
    this.look();
    if (stand && !this.rests) await pour({ ...this.parts!, pool: this.pool }, 1, stand, keys, keys ? 0.78 : 0.5);
    else {
      this.pool?.gate(0, 0, Infinity);
      this.unfold();
      await wait(this.rests ? 0.2 : 0);
      if (!stand) KEYS.forEach(({ key }, i) => setTimeout(() => this.pool?.drop(...this.placeOf(key), 34, 0.55), 60 + i * 45));
    }
    this.look();
  }
  async close(stand: () => Stand, keys: boolean, landed: () => void) {
    this.turn++;
    this.hush();
    this.talking = null;
    if (this.rests) {
      atOnce(() => this.tell.awake(false));
      await wait(0.2);
      this.pool?.gate(0, 0, 0);
      landed();
      return;
    }
    this.tell.keyless(!keys);
    await pour({ ...this.parts!, pool: this.pool }, 0, stand, keys, keys ? 0.7 : 0.5);
    landed();
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
    this.parts!.side.style.opacity = "0";
    this.tell.awake(false);
  }
  keys() {
    atOnce(() => this.tell.keyless(false));
    this.unfold();
    this.look();
  }

  readonly waves = (now: number) => {
    const { pool, talking } = this;
    const level = house.on ? (this.voice?.level() ?? 0) : 0;
    if (!talking && level < 0.02) {
      if (this.hums) pool?.hum(0, 0, 0, 0, 0);
      this.hums = false;
      return;
    }
    this.hums = true;
    const [x, y] = this.placeOf(talking === "l" || talking === "r" ? talking : "5");
    const amount = level > 0.02 ? level * 0.34 : 0.13 * Math.max(0, Math.sin(now / 171) * 0.6 + Math.sin(now / 373) * 0.6);
    this.loudness += (amount - this.loudness) * 0.12;
    pool?.hum(0, x, y, this.loudness, 11);
  };
}
