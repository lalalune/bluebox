// spec/cloud/free.md, "Story: Try one real call before I pay"
import { tryParseJsonRecord, type Call, type FreeCallNote } from "@bluebox/core";
import type { CallRecord } from "@bluebox/phone";
import { FREE_CALL_OVER_OUTCOME, MONEY_RAN_OUT_OUTCOME, TROUBLE_OUTCOME } from "./context.ts";
import { HostedTrouble, connectHosted, isOutOfMoney, type HostedAccess } from "./hosted.ts";

export const FREE_CALL_GOODBYE = "I have to hang up now. Thank you for your time, and goodbye.";
export const FREE_FOR_ONE_PLACE = "Your free call was for one place.";
const REPORT_MS = 5_000;

const IS_FREE = "this call is free";

export const MARK_AS_FREE = { free: IS_FREE } as const;

export function whyItEnded(cause: unknown): string {
  if (cause instanceof HostedTrouble && cause.code === "FREE_OVER") return FREE_CALL_OVER_OUTCOME;
  return isOutOfMoney(cause) ? MONEY_RAN_OUT_OUTCOME : TROUBLE_OUTCOME;
}

function marksIn({ metadataJson }: Pick<CallRecord, "metadataJson">): Readonly<Record<string, unknown>> {
  return tryParseJsonRecord(metadataJson) ?? {};
}

export function freeNoteIn(record: Pick<CallRecord, "metadataJson">): FreeCallNote | null {
  const { free, freeWasUsed, freeTriesLeft } = marksIn(record);
  return free === IS_FREE && typeof freeWasUsed === "number" && typeof freeTriesLeft === "number" ? { wasUsed: freeWasUsed === 1, triesLeft: freeTriesLeft } : null;
}

export function hasReachedSomebody(outcome: string, theySpoke: boolean, ending: Call.CallEnding | undefined): boolean {
  return theySpoke && ending !== "NobodyPickedUp" && !outcome.startsWith(TROUBLE_OUTCOME);
}

// spec/cloud/free.md, "Story: Try one real call before I pay / One free call belongs to one email address and one Mac, and only a call that reached somebody uses it up"
export async function sayThatTheFreeCallIsOver(
  record: Pick<CallRecord, "metadataJson">,
  access: HostedAccess | undefined,
  reached: boolean,
): Promise<Readonly<Record<string, number>>> {
  if (marksIn(record).free !== IS_FREE || access === undefined) return {};
  const service = connectHosted(access, () => REPORT_MS);
  try {
    const { used, tries_left: left } = await service.ask({ method: "POST", route: "/v1/free-call/over", type: "application/json", body: JSON.stringify({ reached }) });
    return typeof used === "boolean" && typeof left === "number" ? { freeWasUsed: used ? 1 : 0, freeTriesLeft: left } : {};
  } catch {
    return {};
  } finally {
    service.close();
  }
}
