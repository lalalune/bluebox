// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The minutes left are the ones the website counts, and paying stays on the website"
import { HomeRules, Plans, type FreeCallView } from "@bluebox/core";
import { kindRefusal, type HomeAnswer } from "./home-calls.ts";
import { HostedTrouble, connectHosted, readFreeCall, readHostedAccess } from "./hosted.ts";

export interface AccountAtHome {
  readonly plan: string | null;
  readonly minutesLeft: number | null;
  readonly renewsAt: number | null;
  readonly endsAt: number | null;
  readonly email: string | null;
  readonly freeCall: FreeCallView | null;
}

const NOTHING_KNOWN: AccountAtHome = { plan: null, minutesLeft: null, renewsAt: null, endsAt: null, email: null, freeCall: null };

function readAccount({ left_micros: left, plan, paid_until: paidUntil, ending, email, free_call: freeCall }: Readonly<Record<string, unknown>>): AccountAtHome {
  const paidUntilMs = typeof plan === "string" && typeof paidUntil === "number" ? paidUntil * 1000 : null;
  return {
    plan: typeof plan === "string" ? plan : null,
    minutesLeft:
      typeof left === "number"
        ? HomeRules.minutesLeft(left, Plans.unitPriceMicros("SpokenLetters"), Plans.unitPriceMicros("HeardSeconds"), Plans.unitPriceMicros("ThoughtTokens"))
        : null,
    renewsAt: ending === true ? null : paidUntilMs,
    endsAt: ending === true ? paidUntilMs : null,
    email: typeof email === "string" ? email : null,
    freeCall: readFreeCall(freeCall),
  };
}

export async function lookAtAccount(dataDir: string): Promise<HomeAnswer<AccountAtHome>> {
  try {
    const access = readHostedAccess(dataDir);
    if (access === undefined) return { ok: true, gives: NOTHING_KNOWN };
    const service = connectHosted(access);
    try {
      return { ok: true, gives: readAccount(await service.ask({ method: "GET", route: "/v1/left" })) };
    } finally {
      service.close();
    }
  } catch (cause: unknown) {
    return cause instanceof HostedTrouble && cause.code === "NOT_FOUND" ? { ok: true, gives: NOTHING_KNOWN } : kindRefusal(cause);
  }
}
