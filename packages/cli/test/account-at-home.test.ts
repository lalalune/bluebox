// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The minutes left are the ones the website counts, and paying stays on the website"
import { expect, test } from "vitest";
import { KEY } from "./cloud-rig.ts";
import { person, withDataDir, withHostedDir } from "./call-rig.ts";
import { onOwnPage } from "./page-rig.ts";

const NOTHING = { plan: null, minutesLeft: null, renewsAt: null, endsAt: null, email: null, freeCall: null };

test("the app shows the plan, the minutes, the day and the address, and never the key or a way to pay", async () => {
  await withHostedDir((dir, cloud) =>
    onOwnPage(dir, person(true).ask, async (page) => {
      const look = () => page.ask("GET", "account");
      const paidUntil = 1_900_000_000_000;
      expect(await look()).toEqual({ status: 200, body: { plan: "Starter", minutesLeft: 120, renewsAt: paidUntil, endsAt: null, email: "rose@example.com", freeCall: null } });
      cloud.isEnding = true;
      cloud.left = 690_000;
      expect((await look()).body).toMatchObject({ minutesLeft: 9, renewsAt: null, endsAt: paidUntil });
      cloud.left = 0;
      cloud.plan = null;
      cloud.isOwnMac = false;
      expect((await look()).body).toEqual({ ...NOTHING, minutesLeft: 0 });
      cloud.freeCall = { answer: "ItIsThere", tries_left: 2 };
      expect((await look()).body).toEqual({ ...NOTHING, minutesLeft: 0, freeCall: { answer: "ItIsThere", triesLeft: 2 } });
      cloud.refuse = () => "NOT_FOUND";
      expect(await look()).toEqual({ status: 200, body: NOTHING });
      cloud.refuse = () => "SIGN_IN";
      const over = await look();
      expect(over).toMatchObject({ status: 409, body: { error: "SIGN_IN", message: expect.stringContaining("Connect it again") as string } });
      expect(JSON.stringify(over)).not.toContain(KEY);
      expect(cloud.asks.every(({ method, route }) => method === "GET" && route === "/v1/left")).toBe(true);
      expect((await page.visit("account", {})).status).toBe(401);
    }),
  );
}, 30_000);

test("without a connected account everything is simply unknown", async () => {
  await withDataDir((dir) => onOwnPage(dir, person(true).ask, async (page) => expect(await page.ask("GET", "account")).toEqual({ status: 200, body: NOTHING })));
}, 30_000);
