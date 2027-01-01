// spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out / The Call window of the Mac is pressed only for the number of this call, and waits no longer than a minute"
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { withBlueboxStore } from "../src/index.ts";
import { NUMBER, OPENING, latestCall, person, spokenOn, until, withClock, withFakeMac, type FakeMac } from "./call-rig.ts";
import { pause } from "./harness.ts";

const onMac = describe.skipIf(process.platform !== "darwin");
const PRESS_CALL = "Press Call in the small window at the top right of your Mac within a minute, or nobody is called.";

async function shownOn(mac: FakeMac): Promise<readonly string[]> {
  return withBlueboxStore(mac.dir, async (store) =>
    (await Effect.runPromise(store.listCallTurns((await latestCall(store))?.callId ?? ""))).map(({ speaker, text }) => `${speaker}: ${text}`),
  );
}

onMac('the small window in which macOS asks before the iPhone calls (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
  test('nobody presses Call: the person reads what to do, and after a minute the window is taken away, the microphone is back and the waiting cost nothing (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', async () => {
    await withClock((sinceStart) =>
      withFakeMac(async (mac) => {
        mac.set("banner", "yes");
        mac.set("call-hidden", "yes");
        const call = mac.startCall(person(true).ask, "--auto-ui");
        await until(mac.bannerShown, 15_000);
        const askedBefore = mac.cloud.asks.length;
        const read = async () => (await shownOn(mac)).includes(`TurnSystem: ${PRESS_CALL}`);
        for (let look = 0; look < 60 && !(await read()); look += 1) await pause(500);
        expect(await shownOn(mac)).toEqual([`TurnSystem: ${PRESS_CALL}`]);
        sinceStart(50);
        await pause(1500);
        expect(mac.bannerShown()).toBe(true);
        sinceStart(75);
        expect(await call).toMatchObject({ code: 1, out: expect.stringContaining("Nobody was called, because nobody pressed Call in the small window on your Mac within a minute.") as string });
        expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "banner closed", "mic Room Mic"]);
        expect(mac.microphone()).toBe("Room Mic");
        expect(spokenOn(mac)).toEqual([]);
        expect(mac.cloud.asks).toHaveLength(askedBefore);
        expect(await withBlueboxStore(mac.dir, latestCall)).toMatchObject({ status: "CallKilled", outcome: "stopped: nobody pressed Call on this Mac within a minute" });
      }),
    );
  }, 90_000);

  test('a window for another number is not pressed and the person is told, and the right one is pressed when it comes late (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("banner", "yes");
      mac.set("another-number", "yes");
      const call = mac.startCall(person(true).ask, "--auto-ui");
      await until(mac.bannerShown, 15_000);
      const told = async () => (await shownOn(mac)).some((line) => line.includes("is for another number, so Bluebox did not press it"));
      for (let look = 0; look < 60 && !(await told()); look += 1) await pause(500);
      expect(await told()).toBe(true);
      expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`]);
      mac.set("another-number", undefined);
      await until(mac.onCall, 10_000);
      expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "call pressed"]);
      await until(() => spokenOn(mac).length > 0, 10_000);
      expect(spokenOn(mac)).toEqual([OPENING]);
      mac.hangUpFarSide();
      expect((await call).code).toBe(0);
    });
  }, 90_000);
});
