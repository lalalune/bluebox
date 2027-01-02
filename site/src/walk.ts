import { atOnce } from "./atonce.ts";
import { pageOf, pageOfKey, roomOf, SIGN_UP, type PageInfo } from "./pages.ts";
import type { PhoneHandle } from "./phone/Phone.tsx";
import type { World } from "./phone/scenes.ts";
import { closeMenu, go, href, openMenu, placeNow } from "./place.ts";
import type { Stand } from "./room.ts";
import { sound } from "./sound.ts";

const loadScenes = () => import("./phone/scenes.ts");
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

const PATIENCE_MS = 10_000;

export interface Screen {
  readonly room: (id: string) => void;
  readonly over: (on: boolean) => void;
  readonly covered: (on: boolean) => void;
  readonly lifted: (on: boolean) => void;
  readonly wanted: () => void;
  readonly again: () => void;
  readonly plain: (on: boolean) => void;
  readonly world: (world: World | null) => void;
  readonly ring: (on: boolean) => void;
  readonly up: () => void;
}

export class Walk {
  private phone: PhoneHandle | null = null;
  private menu: HTMLElement | null = null;
  private walls: HTMLElement | null = null;
  private readonly waiting: ((phone: PhoneHandle | null) => void)[] = [];
  private missing = false;
  private roomUp: (() => void) | null = null;
  private ownStand: (() => Stand | null) | null = null;
  private opener: HTMLElement | null = null;
  private here: { path: string; menu: boolean; room: string | null; over: boolean;  plain: boolean; busy: boolean };
  private pressed = "";
  private nines = 0;
  private stray = false;
  private under: string;

  constructor(
    first: PageInfo,
    private readonly screen: Screen,
  ) {
    const { path, kind } = first;
    const isPhone = kind === "phone";
    this.here = { path: isPhone ? "" : path, menu: false, room: isPhone ? null : roomOf(first), over: false, plain: false, busy: false };
    this.under = isPhone ? "/" : path;
  }

  readonly holdPhone = (phone: PhoneHandle | null) => {
    this.phone = phone;
  };
  readonly holdMenu = (menu: HTMLElement | null) => {
    this.menu = menu;
  };
  readonly holdWalls = (walls: HTMLElement | null) => {
    this.walls = walls;
  };

  readonly standsAt = (where: () => Stand | null) => {
    this.ownStand = where;
  };
  get place(): Stand | null {
    return this.ownStand?.() ?? null;
  }
  private readonly stand = (): Stand => {
    if (this.place) return this.place;
    const at = this.menu?.getBoundingClientRect();
    return { x: at ? at.left + at.width / 2 : innerWidth / 2, y: at ? at.top + at.height / 2 : 0, w: 26, a: 0 };
  };

  private lift(on: boolean) {
    atOnce(() => this.screen.lifted(on));
  }

  private take() {
    this.screen.wanted();
    if (this.missing) this.screen.again();
    this.missing = false;
    return new Promise<PhoneHandle | null>((done) => {
      if (this.phone) done(this.phone);
      else this.waiting.push(done);
    });
  }
  readonly phoneIsUp = () => {
    this.screen.up();
    const { phone } = this;
    if (phone) for (const done of this.waiting.splice(0)) done(phone);
  };
  readonly phoneFell = () => {
    this.phone = null;
    this.missing = true;
    for (const done of this.waiting.splice(0)) done(null);
  };
  private showPlain(on: boolean) {
    this.here.plain = on;
    this.screen.plain(on);
  }

  private mount(id: string) {
    return new Promise<void>((done) => {
      const late = setTimeout(() => this.roomUp?.(), PATIENCE_MS);
      this.roomUp = () => {
        clearTimeout(late);
        this.roomUp = null;
        done();
      };
      this.ownStand = null;
      this.screen.ring(false);
      this.screen.room(id);
    });
  }
  readonly roomIsUp = () => this.roomUp?.();
  readonly roomFell = () => {
    this.ownStand = () => ({ x: innerWidth / 2, y: innerHeight * 0.68, w: 240, a: 0 });
    this.roomIsUp();
  };

  readonly settle = async () => {
    const { here } = this;
    if (here.busy) return;
    here.busy = true;
    await Promise.resolve();
    try {
      for (;;) {
        const { path, menu } = placeNow();
        const to = pageOf(path);
        const open = menu || to.kind === "phone";
        if (here.path === path && here.menu === menu && here.over === open) break;
        const key = this.pressed;
        this.pressed = "";
        if (open) await this.lay(to, menu, key);
        else if (!(await this.enter(to, key))) continue;
        here.path = path;
        here.menu = menu;
        if (to.kind !== "phone") this.under = path;
      }
    } finally {
      here.busy = false;
    }
  };

  private async lay(to: PageInfo, menu: boolean, key: string) {
    const { here, screen } = this;
    const phone = await this.take();
    if (!phone) {
      this.lift(true);
      atOnce(() => {
        screen.over(true);
        this.showPlain(true);
      });
      here.over = true;
      screen.covered(true);
      return;
    }
    const { MENU, SHORT, LOST } = await loadScenes();
    const scene = menu ? MENU : (SHORT[to.path] ?? LOST);
    const arriving = here.path === "" && here.room === null;
    const lit = to.path === "/" ? "" : to.key;
    this.stray = false;
    if (here.over && !here.plain) {
      phone.show(scene, lit || key || "5");
      phone.keys();
    } else {
      phone.show(scene, lit, true);
      if (key) phone.hit(key);
      this.lift(true);
      atOnce(() => screen.over(true));
      await phone.open(arriving || here.plain ? null : this.stand, true);
      here.over = true;
      this.showPlain(false);
      screen.covered(true);
    }
    if (!arriving) phone.focus(lit);
  }

  private async enter(to: PageInfo, key: string) {
    const { here, screen } = this;
    const id = roomOf(to);
    if (here.room !== id) {
      const began = performance.now();
      const phone = await this.take();
      if (phone && !here.plain) {
        const goodbye = (await loadScenes()).LEAVING[to.key];
        if (here.over) {
          if (goodbye) phone.show(goodbye, to.key);
        } else {
          if (goodbye) phone.show(goodbye, "", true);
          this.lift(true);
          atOnce(() => screen.over(true));
          await phone.open(this.stand, false);
          here.over = true;
          atOnce(() => screen.covered(true));
        }
      }
      here.room = id;
      await this.mount(id);
      await frame();
      await frame();
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      await wait(Math.max(60, (calm ? 200 : key ? 900 : 300) - (performance.now() - began)));
      const wants = placeNow();
      if (wants.menu || pageOf(wants.path).kind === "phone" || roomOf(pageOf(wants.path)) !== id) return false;
    }
    if (here.over) await this.putDown(to.path);
    const back = here.path === to.path ? this.opener : null;
    this.opener = null;
    (back?.isConnected ? back : this.walls)?.focus({ preventScroll: true });
    return true;
  }

  private async putDown(path: string) {
    const { here, screen } = this;
    atOnce(() => {
      screen.covered(false);
      screen.over(false);
    });
    this.lift(true);
    if (this.phone && !here.plain) {
      await this.phone.close(this.stand, true, () => {
        here.over = false;
        this.lift(false);
        sound.thunk();
      });
    } else this.lift(false);
    here.over = false;
    this.showPlain(false);
    screen.world(null);
    if (path === "/call" && here.path !== path) {
      screen.ring(true);
      sound.ring(0.4);
      setTimeout(() => screen.ring(false), 420);
    }
  }


  readonly dial = (key: string) => {
    if (key === "#") return location.assign(href(SIGN_UP));
    sound.natural();
    const { path, menu } = placeNow();
    const here = pageOf(path);
    const phoneOpen = menu || here.kind === "phone";
    const to = pageOfKey(key);
    this.pressed = key;
    if (phoneOpen) this.phone?.hit(key);
    if (to && to.path !== path) {
      this.nines = 0;
      go(to.path);
      return;
    }
    if (!phoneOpen) {
      openMenu();
      if (to) return;
    }
    void this.joke(key, to, phoneOpen, here.kind !== "phone" || menu);
  };

  private async joke(key: string, to: PageInfo | undefined, phoneOpen: boolean, isMenu: boolean) {
    const phone = await this.take();
    if (!phone) return;
    const { NOWHERE, OVER, SHORT } = await loadScenes();
    if (!to) {
      const scene = NOWHERE[key];
      if (!scene) return;
      if (!phoneOpen) await wait(900);
      this.stray = true;
      phone.show(scene, key);
      phone.focus(key);
      return;
    }
    const scene = SHORT[to.path];
    if (key === "9") phone.show(OVER[this.nines++ % OVER.length], key);
    else if (isMenu) closeMenu();
    else if (this.stray && scene) {
      this.stray = false;
      phone.show(scene, key);
      phone.focus(key);
    } else phone.again();
  }

  readonly hangUp = () => {
    if (placeNow().menu) closeMenu();
    else go(this.under);
  };
  readonly toggleMenu = (from: HTMLElement) => {
    const { path, menu } = placeNow();
    if (menu || pageOf(path).kind === "phone") return this.hangUp();
    this.opener = from;
    openMenu();
  };

  readonly onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    const target = event.target as HTMLElement;
    const { path, menu } = placeNow();
    const phoneOpen = menu || pageOf(path).kind === "phone";
    if (target.closest?.("input, textarea, select, [contenteditable]") && !(phoneOpen && event.key === "Escape")) return;
    if (/^[0-9*#]$/.test(event.key)) {
      if (event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      this.dial(event.key);
      return;
    }
    if (!phoneOpen) return;
    event.stopPropagation();
    if (event.key === "Escape") return this.hangUp();
    const at = target.closest<HTMLElement>("[data-key]");
    if (event.key === " " && at instanceof HTMLAnchorElement) {
      event.preventDefault();
      at.click();
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key];
    if (!step || !this.phone) return;
    event.preventDefault();
    const all = "123456789*0#";
    const next = at ? all[all.indexOf(at.dataset.key ?? "") + step] : "1";
    if (next) this.phone?.focus(next);
  };
}
