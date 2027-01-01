// spec/cloud/free.md, "Story: Try one real call before I pay"
import type { Driver, Options } from "../../gen/cloud__free.conformance.ts";
import { readySeconds } from "../../gen/cloud__free.ts";
import { endIt, freeCallIn, getReady, hearWords, openTheLine, readFree, tidyFree } from "../../src/free/free.vibe";
import { addAccount, codeOf, run, startCloud } from "../cloud.ts";

const cloud = await startCloud();
const db = cloud.env.DB;
await addAccount(cloud.env, "acc_free", "free@example.com");
const WHO = { accountId: "acc_free", mailMark: "a mailbox", macMark: "a Mac" } as const;
const NOON = 1_800_000_000;

const stageNow = async () => freeCallIn(await run(readFree(db, WHO))).stage;
const callId = async () => (await run(readFree(db, WHO))).running?.id ?? "";

async function only(stage: string, work: () => Promise<unknown>): Promise<"accepted" | "refused"> {
  if ((await stageNow()) !== stage) return "refused";
  await work();
  return "accepted";
}

export const driver: Driver = {
  async reset() {
    await db.batch([
      db.prepare("DELETE FROM free_calls"),
      db.prepare("UPDATE desk SET speaking_open = 1, listening_open = 1, free_open = 1"),
    ]);
  },
  async dispatch(_key, event) {
    switch (event.type) {
      case "getReady":
        return (await codeOf(getReady(db, WHO, false, NOON))) === "done" ? "accepted" : "refused";
      case "openTheLine":
        return only("GettingReady", async () => run(openTheLine(db, await callId(), NOON)));
      case "hearWords":
        return only("OnTheLine", async () => run(hearWords(db, await callId(), NOON)));
      case "endIt":
        return (await run(endIt(db, WHO, event.reachedSomebody, NOON))) ? "accepted" : "refused";
      case "letItGo":
        return only("GettingReady", () => run(tidyFree(cloud.env, NOON + readySeconds)));
    }
  },
  async observe() {
    return freeCallIn(await run(readFree(db, WHO)));
  },
};

export const options: Options = { keys: ["free"], walks: 6, steps: 12 };
