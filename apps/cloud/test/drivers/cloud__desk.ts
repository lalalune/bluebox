// spec/cloud/desk.md, "Story: Stop everything with one switch"
import type { DeskSwitch } from "@bluebox/core";
import type { Driver, Options } from "../../gen/cloud__desk.conformance.ts";
import { setDeskSwitch, setFreeLimit, setHouseLimit } from "../../src/money/desk.vibe";
import { deskState, readDesk } from "../../src/money/gate.vibe";
import { addAccount, run, startCloud } from "../cloud.ts";

const cloud = await startCloud();
const db = cloud.env.DB;
await addAccount(cloud.env, "acc_desk", "desk@example.com");

const SERVICE_SWITCHES = { Links: "linksOpen", Speaking: "speakingOpen", Listening: "listeningOpen", FreeCalls: "freeOpen", Calls: "callsOpen" } as const;
const REFUSALS = ["desk:STOPPED", "desk:NOT_OPEN", "desk:HOUSE_LIMIT", "CHECK constraint failed"];

let line = 0;

async function turn(name: DeskSwitch, on: boolean): Promise<"accepted" | "refused"> {
  return (await run(setDeskSwitch(db, name, on))) ? "accepted" : "refused";
}

async function write(kind: "hold" | "finish", service: string, amount: number, unspent: number, day: number) {
  line += 1;
  try {
    await db
      .prepare(
        `INSERT INTO wallet_lines (account_id, seq, kind, at, day, amount, hold_id, unspent, service)
         VALUES ('acc_desk', ?, ?, 1, ?, ?, ?, ?, ?)`,
      )
      .bind(line, kind, day, amount, line, unspent, service)
      .run();
    return "accepted";
  } catch (error) {
    if (REFUSALS.some((reason) => String(error).includes(reason))) {
      return "refused";
    }
    throw error;
  }
}

export const driver: Driver = {
  async reset() {
    await db.batch([
      db.prepare("DELETE FROM wallet_lines"),
      db.prepare("DELETE FROM desk"),
      db.prepare("INSERT INTO desk (id) VALUES (1)"),
    ]);
  },
  async dispatch(_key, event) {
    switch (event.type) {
      case "stop":
        return turn("stopped", true);
      case "resume":
        return turn("stopped", false);
      case "setSignups":
        return turn("signupsOpen", event.signupsOpen);
      case "openService":
        return turn(SERVICE_SWITCHES[event.service], true);
      case "closeService":
        return turn(SERVICE_SWITCHES[event.service], false);
      case "setDayLimit":
        return (await run(setHouseLimit(db, event.limit))) ? "accepted" : "refused";
      case "setFreeLimit":
        return (await run(setFreeLimit(db, event.limit))) ? "accepted" : "refused";
      case "start":
        return write("hold", event.service, event.amount, 0, event.day);
      case "giveBack": {
        const setAside = await db
          .prepare("SELECT COALESCE(SUM(amount - unspent), 0) AS open FROM wallet_lines WHERE day = ?")
          .bind(event.day)
          .first<{ readonly open: number }>();
        if (setAside === null || event.amount > setAside.open) {
          return "refused";
        }
        const { dayTotal } = await run(readDesk(db));
        const written = await write("finish", "Speaking", 0, event.amount, event.day);
        return dayTotal === (await run(readDesk(db))).dayTotal ? "refused" : written;
      }
    }
  },
  async observe() {
    return deskState(await run(readDesk(db)));
  },
};

export const options: Options = { keys: ["desk"], walks: 4, steps: 15 };
