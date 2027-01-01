// spec/console/index.md, "Story: Type words and hear them in my voice / A sound that broke off says what it cost, and nobody pays twice without knowing"
import type { WalletView } from "@bluebox/core";
import { Effect } from "effect";
import { callCloud } from "./client.ts";
import { showWallet } from "./state.ts";

type Lines = WalletView["lines"];

const LOOKS = 4;

export function newLines(before: Lines, after: Lines): Lines {
  const last = before[0]?.at ?? 0;
  const known = before.filter(({ at }) => at === last).length;
  const since = after.filter(({ at }) => at >= last);
  return since.slice(0, Math.max(0, since.length - known));
}

export function costOfText(letters: number, added: Lines): number | "never asked" | "still open" {
  const asked = added.find(({ kind, meter, units, projectId }) => kind === "hold" && meter === "SpokenLetters" && units === letters && projectId === null);
  if (asked === undefined) return "never asked";
  const end = added.find(({ kind, at, projectId }) => (kind === "finish" || kind === "release") && at === asked.at && projectId === null);
  if (end === undefined) return "still open";
  return end.kind === "finish" ? end.amount : 0;
}

const lookUp = (letters: number, before: Lines) =>
  Effect.gen(function* () {
    let cost: number | null = null;
    for (let look = 0; look < LOOKS; look += 1) {
      if (look > 0) yield* Effect.sleep("2 seconds");
      const reply = yield* Effect.promise((signal) => callCloud("GET /api/cloud/wallet", { signal }));
      if (reply.ok) showWallet(reply.gives);
      const found = reply.ok ? costOfText(letters, newLines(before, reply.gives.lines)) : "still open";
      if (typeof found === "number") return found;
      cost = found === "never asked" ? 0 : null;
    }
    return cost;
  }).pipe(Effect.timeoutOrElse({ duration: "20 seconds", orElse: () => Effect.succeed(null) }));

export async function lookUpCost(letters: number, before: Lines): Promise<number | null> {
  return await Effect.runPromise(lookUp(letters, before));
}
