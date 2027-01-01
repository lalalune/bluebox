import type { AccountView, CallsView, CloudCalls, DeskView, WalletView } from "@bluebox/core";
import { Effect } from "effect";
import { useState, useTransition } from "react";
import { createResource } from "../resource.ts";
import { callCloud, type Reply, type Sending } from "./client.ts";

const LOOKS_AFTER_A_CODE_IS_USED = 5;

export const account = createResource<Reply<AccountView> | null>(null, (signal) =>
  callCloud("GET /api/cloud/account", { signal }),
);
export const wallet = createResource<Reply<WalletView> | null>(null, (signal) =>
  callCloud("GET /api/cloud/wallet", { signal }),
);
export const desk = createResource<Reply<DeskView> | null>(null, (signal) => callCloud("GET /api/cloud/desk", { signal }));

export function showAccount(gives: AccountView): void {
  account.set({ ok: true, gives });
}

function aCodeWaits(): boolean {
  const reply = account.get();
  return reply?.ok === true && reply.gives.projects.some(({ links }) => links.some(({ codeWaiting }) => codeWaiting));
}

const lookForTheComputer = Effect.gen(function* () {
  let looks = aCodeWaits() ? LOOKS_AFTER_A_CODE_IS_USED : 0;
  while (looks > 0) {
    yield* Effect.sleep("3 seconds");
    const before = account.get();
    const reply = yield* Effect.promise((signal) => callCloud("GET /api/cloud/account", { signal }));
    if (reply.ok && account.get() === before) showAccount(reply.gives);
    looks = reply.ok && aCodeWaits() ? LOOKS_AFTER_A_CODE_IS_USED : looks - 1;
  }
});

export const arrivals = createResource<null>(null, async (signal) => {
  await Effect.runPromiseExit(lookForTheComputer, { signal });
  return null;
});

export const calls = createResource<Reply<CallsView> | null>(null, (signal) => callCloud("GET /api/cloud/calls", { signal }));

export function showCalls(gives: CallsView): void {
  calls.set({ ok: true, gives });
}

export function showWallet(gives: WalletView): void {
  wallet.set({ ok: true, gives });
}

export function showDesk(gives: DeskView): void {
  desk.set({ ok: true, gives });
}

export interface Work {
  readonly busy: boolean;
  readonly problem: string;
  readonly run: <K extends keyof CloudCalls>(name: K, sending: Sending<K>, then: (gives: CloudCalls[K]["gives"]) => void, form?: HTMLFormElement) => void;
  readonly attempt: (job: () => Promise<string>, form?: HTMLFormElement) => void;
}

export function useWork(): Work {
  const [busy, start] = useTransition();
  const [problem, setProblem] = useState("");

  const attempt: Work["attempt"] = (job) => {
    setProblem("");
    start(async () => {
      setProblem(await job());
    });
  };

  return {
    busy,
    problem,
    attempt,
    run: (name, sending, then, form) => {
      attempt(async () => {
        const reply = await callCloud(name, sending);
        if (!reply.ok) {
          if (reply.refusal.error === "SIGN_IN") account.set({ ok: false, refusal: reply.refusal });
          return reply.refusal.message;
        }
        then(reply.gives);
        return "";
      }, form);
    },
  };
}
