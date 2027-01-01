// spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens / An AI app is connected with one click in Bluebox, and stays connected until the person takes it back"
import path from "node:path";
import { isRecord, tryParseJsonRecord, type AppAnswer, type AppCalls, type ErrandView, type FindView, type StartView } from "@bluebox/core";
import { readTextIfExists } from "@bluebox/voice";
import { readRelayAddress } from "./relay.ts";

const LONGEST_START_MS = 120_000;
const LONGEST_LOOK_MS = 20_000;
export const CLOSED_MESSAGE = 'Bluebox is not open on this computer. Open the Bluebox app, or run "pnpm bluebox serve" in the background, then try again.';
const CLOSED = { ok: false, error: "bluebox_closed", message: CLOSED_MESSAGE } as const;

export function callsOfTheOpenBluebox(dataDir: string): AppCalls {
  const ask = async <A>(method: "GET" | "POST", route: string, body: unknown, longestMs: number, read: (gives: unknown) => A): Promise<AppAnswer<A>> => {
    const address = readRelayAddress(dataDir);
    const key = (readTextIfExists(path.join(dataDir, "console-key")) ?? "").trim();
    if (address === undefined || key === "") return CLOSED;
    let response: Response;
    try {
      response = await fetch(`${address}/api/console/${route}`, {
        method,
        headers: { "x-bluebox-console": key, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(longestMs),
      });
    } catch (cause: unknown) {
      return cause instanceof DOMException ? { ok: false, error: "too_slow", message: "Bluebox took too long to answer. Look with call_status whether the call is on its way before you try again." } : CLOSED;
    }
    const said: unknown = tryParseJsonRecord(await response.text());
    if (response.ok) return { ok: true, gives: read(said) };
    const { error, message } = isRecord(said) ? said : {};
    return { ok: false, error: typeof error === "string" ? error : "failed", message: typeof message === "string" ? message : CLOSED_MESSAGE };
  };
  return {
    find: (asked) => ask("POST", "find", asked, LONGEST_LOOK_MS, (gives) => gives as FindView),
    start: (app, wish) => ask("POST", "call", { ...wish, app }, LONGEST_START_MS, (gives) => gives as StartView),
    dial: (callId) => ask("POST", "dial", { callId }, LONGEST_START_MS, () => null),
    errands: () => ask("GET", "errands", undefined, LONGEST_LOOK_MS, (gives) => (isRecord(gives) && Array.isArray(gives.errands) ? (gives.errands as readonly ErrandView[]) : [])),
    stop: (errandId) => ask("POST", "stop-errand", { errandId }, LONGEST_LOOK_MS, () => null),
  };
}
