import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PhoneHandle } from "../src/phone/Phone.tsx";

interface Seen {
  asked: number;
  plain: boolean;
  covered: boolean;
  room: string;
}

async function houseWith(comes: () => boolean) {
  vi.resetModules();
  const { go } = await import("../src/place.ts");
  const { pageOf } = await import("../src/pages.ts");
  const { Walk } = await import("../src/walk.ts");
  const seen: Seen = { asked: 0, plain: false, covered: false, room: "/" };
  const phone = {
    show: vi.fn(),
    again: vi.fn(),
    hit: vi.fn(),
    keys: vi.fn(),
    focus: vi.fn(),
    open: vi.fn(() => Promise.resolve()),
    close: vi.fn((_stand: unknown, _keys: boolean, landed: () => void) => Promise.resolve().then(landed)),
  } satisfies PhoneHandle;
  const fetchIt = () => {
    seen.asked += 1;
    queueMicrotask(() => {
      if (!comes()) return walk.phoneFell();
      walk.holdPhone(phone);
      walk.phoneIsUp();
    });
  };
  let isWanted = false;
  const nothing = () => undefined;
  const walk = new Walk(pageOf("/"), {
    room: (id) => {
      seen.room = id;
      queueMicrotask(walk.roomIsUp);
    },
    over: nothing,
    covered: (on) => void (seen.covered = on),
    lifted: nothing,
    wanted: () => {
      if (!isWanted) fetchIt();
      isWanted = true;
    },
    again: fetchIt,
    plain: (on) => void (seen.plain = on),
    world: nothing,
    ring: nothing,
    up: nothing,
  });
  const press = async (path: string) => {
    go(path);
    await walk.settle();
  };
  return { seen, phone, press, walk };
}

beforeEach(() => {
  vi.stubGlobal("history", { pushState: () => undefined, replaceState: () => undefined, state: null });
  vi.stubGlobal("requestAnimationFrame", (job: () => void) => setTimeout(job, 0));
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});
afterEach(() => vi.unstubAllGlobals());

describe("The keypad is a file, and a file can fail to come", () => {
  test("It failed once: the next press asks again, and the phone opens as if nothing had been", async () => {
    let isBack = false;
    const { seen, phone, press } = await houseWith(() => isBack);
    await press("/how");
    expect(seen).toEqual({ asked: 1, plain: true, covered: true, room: "/" });
    isBack = true;
    await press("/prices");
    expect(seen).toEqual({ asked: 2, plain: false, covered: true, room: "/" });
    expect(phone.open).toHaveBeenCalledTimes(1);
    await press("/how");
    expect([seen.asked, phone.open.mock.calls.length]).toEqual([2, 1]);
  });

  test("It does not come at all: each page stands there in words, and the rooms still open", async () => {
    const { seen, press } = await houseWith(() => false);
    await press("/how");
    expect([seen.plain, seen.covered]).toEqual([true, true]);
    await press("/");
    expect([seen.plain, seen.covered, seen.room]).toEqual([false, false, "/"]);
    await press("/dave");
    expect([seen.plain, seen.covered, seen.room]).toEqual([false, false, "/dave"]);
    await press("/truth");
    expect([seen.plain, seen.covered, seen.room]).toEqual([true, true, "/dave"]);
  });

  test("The pound key signs up: it leaves the house for the program's page and opens no phone", async () => {
    const left: string[] = [];
    vi.stubGlobal("location", { assign: (to: string) => void left.push(to) });
    const { seen, phone, walk } = await houseWith(() => true);
    walk.dial("#");
    expect([left, seen.asked, phone.open.mock.calls.length]).toEqual([["/sign-in"], 0, 0]);
  });
});
