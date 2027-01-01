// spec/cloud/money.md, "Story: Pay first, then use"
import { Effect } from "effect";
import type { Driver, Options } from "../../gen/cloud__money.conformance.ts";
import { changeWallet, finish, hold, readWallet, release, setWallet, type Held } from "../../src/money/wallet.vibe";
import { addAccount, codeOf, run, startCloud } from "../cloud.ts";

const cloud = await startCloud();
const db = cloud.env.DB;
await db.prepare("UPDATE desk SET speaking_open = 1, day_limit = 1000000000000").run();

const LETTER_PRICE = 100;
const secondsOn = (day: number) => day * 86_400;

const accounts = new Set<string>();
const held = new Map<string, Held>();
let round = 0;
let today = 0;
let deskDay = 0;

async function accountOf(key: string): Promise<string> {
  const id = `acc_${String(round)}_${key}`;
  if (!accounts.has(id)) {
    accounts.add(id);
    await addAccount(cloud.env, id, `${id}@example.com`);
  }
  return id;
}

function jobOf(accountId: string, holdId: number): Held {
  return (
    held.get(`${accountId}:${String(holdId)}`) ?? {
      accountId,
      projectId: "prj_walk",
      service: "Speaking",
      meter: "SpokenLetters",
      mostUnits: 0,
      holdId,
      amount: 0,
      day: 0,
    }
  );
}

export const driver: Driver = {
  reset() {
    round += 1;
    today = 0;
  },
  async dispatch(key, event) {
    const accountId = await accountOf(key);
    const now = secondsOn("day" in event ? event.day : today);
    switch (event.type) {
      case "recordPayment": {
        const code = await codeOf(
          changeWallet(db, accountId, now, () => ({
            event,
            otherwise: "BAD_REQUEST",
            line: () => ({ kind: "payment", amount: 0, day: event.day, paymentId: event.id }),
          })),
        );
        return code === "done" ? "accepted" : "refused";
      }
      case "hold": {
        if (event.day < deskDay) {
          await db.prepare("UPDATE desk SET day = 0").run();
        }
        const job = await Effect.runPromise(
          Effect.match(hold(db, { ...jobOf(accountId, 0), mostUnits: event.amount / LETTER_PRICE }, now), {
            onFailure: () => undefined,
            onSuccess: (started) => started,
          }),
        );
        if (job === undefined) {
          return "refused";
        }
        today = event.day;
        deskDay = event.day;
        held.set(`${accountId}:${String(job.holdId)}`, job);
        return "accepted";
      }
      case "finish":
        return (await codeOf(finish(db, jobOf(accountId, event.holdId), event.charge / LETTER_PRICE, now))) === "done"
          ? "accepted"
          : "refused";
      case "release":
        return (await codeOf(release(db, jobOf(accountId, event.holdId), now, { lost: event.lost }))) === "done" ? "accepted" : "refused";
      case "stop":
      case "resume":
      case "freeze":
      case "unfreeze":
      case "setDayLimit":
        return (await run(setWallet(db, accountId, event, now))) ? "accepted" : "refused";
    }
  },
  async observe(key) {
    return run(readWallet(db, await accountOf(key)));
  },
};

export const options: Options = { walks: 4, steps: 15 };
