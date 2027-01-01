// spec/console/calls.md, "Story: Get Bluebox ready to call"
import { isEarlierCall, phoneIsReady, setUpStep, type SetUpStep } from "../../gen/console__calls.ts";
import type { Account, Errand, Home, PhoneSetUp } from "./home-api.ts";

export interface SetUpFacts {
  readonly home: Home;
  readonly account: Account;
  readonly phone: PhoneSetUp;
}

export function hasKey({ lastFour, problem }: Account): boolean {
  return lastFour !== null && problem !== "SIGN_IN" && problem !== "NO_KEY";
}

export function mayHearAndSpeak({ hasSoundTool, isWhole }: PhoneSetUp): boolean {
  return hasSoundTool && isWhole;
}

export function isPhoneReady(home: Home, phone: PhoneSetUp): boolean {
  return phoneIsReady(phone.mayHangUp, mayHearAndSpeak(phone), home.iPhoneIsSet);
}

export function stepOf({ home, account, phone }: SetUpFacts): SetUpStep {
  return setUpStep(hasKey(account), isPhoneReady(home, phone));
}

export function factsOf({ home, account, phone }: { readonly [K in keyof SetUpFacts]: SetUpFacts[K] | null }): SetUpFacts | undefined {
  return home === null || account === null || phone === null ? undefined : { home, account, phone };
}

export function lastAnswers({ calls, errands }: Home): readonly Errand[] {
  const unproved = new Set(calls.filter((call) => call.unproved).map(({ id }) => id));
  return errands.filter(({ places }) =>
    isEarlierCall(
      places.every(({ state }) => state === "done" || state === "skipped"),
      places.some(({ callId }) => unproved.has(callId)),
    ),
  );
}
