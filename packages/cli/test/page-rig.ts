// spec/console/calls.md, "Story: Call somebody from my own phone"
import type { ConsoleSnapshot } from "@bluebox/core";
import { createChatRelayHub, createTestApprovalDesk, type BlueboxStoreHandle, type PersonPrompt } from "@bluebox/phone";
import { Effect } from "effect";
import { createCliTransports } from "../src/context.ts";
import { createHomeCalls } from "../src/home-calls.ts";
import { createCliVoiceClient, createLiveConsoleApiHandler, withBlueboxStore } from "../src/index.ts";
import { consoleRequest } from "./call-rig.ts";
import { REPO_ROOT } from "./harness.ts";

export interface Answer {
  readonly status: number | undefined;
  readonly body: Record<string, unknown>;
}

export interface OwnPage {
  readonly store: BlueboxStoreHandle;
  readonly close: () => Promise<void>;
  readonly ask: (method: string, route: string, body?: unknown) => Promise<Answer>;
  readonly act: (action: string, payload?: Record<string, unknown>) => Promise<Answer>;
  readonly look: () => Promise<ConsoleSnapshot>;
  readonly visit: (route: string, searchParams: Record<string, string>, headers?: Record<string, string>) => Promise<{ readonly status: number | undefined; readonly text: string }>;
}

export function onOwnPage(dataDir: string, person: PersonPrompt, run: (page: OwnPage) => Promise<void>): Promise<void> {
  return withBlueboxStore(dataDir, async (store) => {
    const approvals = createTestApprovalDesk(person, store);
    const voiceClient = createCliVoiceClient({ dataDir });
    const quiet = { writeOut: () => undefined, writeErr: () => undefined };
    const home = createHomeCalls({ store, approvals, ctx: { rootDir: REPO_ROOT, cwd: REPO_ROOT, json: false, io: quiet }, say: () => undefined });
    const api = createLiveConsoleApiHandler({
      store,
      voiceClient,
      home,
      approvals,
      relayHub: await Effect.runPromise(createChatRelayHub()),
      transports: createCliTransports(dataDir, voiceClient),
      getBaseUrl: () => "http://127.0.0.1:4290",
    });
    const ask: OwnPage["ask"] = async (method, route, body) => {
      const { pathname, searchParams } = new URL(`/api/console/${route}`, "http://127.0.0.1:4290");
      const response = await api({ ...consoleRequest(dataDir), method, pathname, searchParams: Object.fromEntries(searchParams), rawBody: body === undefined ? "" : JSON.stringify(body) });
      return { status: response?.status, body: JSON.parse(String(response?.body)) as Record<string, unknown> };
    };
    try {
      await run({
        store,
        close: home.close,
        ask,
        act: (action, payload) => ask("POST", "action", { action, payload }),
        look: async () => (await ask("GET", "snapshot")).body as unknown as ConsoleSnapshot,
        visit: async (route, searchParams, headers = {}) => {
          const response = await api({ ...consoleRequest(dataDir), headers: { host: "127.0.0.1:4290", ...headers }, method: "GET", pathname: `/api/console/${route}`, searchParams });
          return { status: response?.status, text: String(response?.body) };
        },
      });
    } finally {
      await home.close();
    }
  });
}
