import fs from "node:fs";
import path from "node:path";
import { toErrorMessage, tryParseJsonRecord } from "@bluebox/core";
import { ChatRelayError, type ChatRelayHub } from "@bluebox/phone";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import { Effect } from "effect";
import type { DiscoveredBrain } from "./commands/brain.ts";

const AGENT_REPLY_TIMEOUT_MS = 25_000;
const RELAY_REQUEST_GRACE_MS = 5_000;

export type CallerRelay = Pick<ChatRelayHub, "activeAgentCount" | "submitCallerTurn" | "cancelCallTurns">;

function relayFile(dataDir: string): string {
  return path.join(dataDir, "relay.json");
}

export function readRelayAddress(dataDir: string): string | undefined {
  const url = tryParseJsonRecord(readTextIfExists(relayFile(dataDir)) ?? "")?.url;
  return typeof url === "string" ? url : undefined;
}

export function publishRelay(dataDir: string, url: string, hub: ChatRelayHub): () => void {
  writePrivateFile(relayFile(dataDir), JSON.stringify({ url, callerKey: hub.callerKey, chatKey: hub.chatKey }));
  return () => fs.rmSync(relayFile(dataDir), { force: true });
}

export function connectToRelay(
  dataDir: string,
): CallerRelay & Pick<ChatRelayHub, "pollPendingTurn" | "submitAgentReply"> {
  const ask = <A>(
    keyName: "callerKey" | "chatKey",
    method: "GET" | "POST",
    route: string,
    options: { readonly body?: unknown; readonly waitMs?: number },
  ) =>
    Effect.tryPromise({
      try: async (signal) => {
        const relay = tryParseJsonRecord(readTextIfExists(relayFile(dataDir)) ?? "");
        if (relay === undefined) {
          throw new Error('Bluebox is not running, so there is no call to follow. Start it with "pnpm bluebox serve".');
        }
        const res = await fetch(`${String(relay.url)}/api/relay/${route}`, {
          method,
          headers: { authorization: `Bearer ${String(relay[keyName])}`, "content-type": "application/json" },
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
          signal: AbortSignal.any([signal, AbortSignal.timeout((options.waitMs ?? 0) + RELAY_REQUEST_GRACE_MS)]),
        });
        return { ok: res.ok, status: res.status, body: (await res.json()) as unknown };
      },
      catch: (cause) =>
        new ChatRelayError({ code: "unreachable", detail: `The Bluebox server did not answer: ${toErrorMessage(cause)}` }),
    }).pipe(
      Effect.flatMap((res) =>
        res.ok
          ? Effect.succeed(res.body as A)
          : Effect.fail(
              new ChatRelayError({
                code: res.status === 404 ? "not_found" : res.status === 401 ? "unauthorized" : "bad_request",
                detail: toErrorMessage(res.body),
              }),
            ),
      ),
    );
  const countOrZero = (method: "GET" | "POST", route: string, callId = "") =>
    ask<{ readonly count: number }>("callerKey", method, `${route}?callId=${encodeURIComponent(callId)}`, {}).pipe(
      Effect.map((body) => body.count),
      Effect.catch(() => Effect.succeed(0)),
    );
  return {
    activeAgentCount: (callId) => countOrZero("GET", "agents", callId),
    cancelCallTurns: (callId) => countOrZero("POST", "cancel", callId),
    submitCallerTurn: (turn) => ask("callerKey", "POST", "caller", { body: turn, waitMs: turn.timeoutMs }),
    submitAgentReply: (reply) => ask("chatKey", "POST", "reply", { body: reply }),
    pollPendingTurn: (options) =>
      ask<{ readonly pending: Effect.Success<ReturnType<ChatRelayHub["pollPendingTurn"]>> | null }>(
        "chatKey",
        "GET",
        `next?callId=${encodeURIComponent(options?.callId ?? "")}&waitMs=${String(options?.waitMs ?? 0)}`,
        { waitMs: options?.waitMs },
      ).pipe(Effect.map((body) => body.pending ?? undefined)),
  };
}

export async function askConnectedAgent(turn: {
  readonly relayHub: CallerRelay | undefined;
  readonly brain: DiscoveredBrain;
  readonly callId: string;
  readonly heard: string;
  readonly objective: string;
}): Promise<{ readonly spoken: string; readonly endCall: boolean } | undefined> {
  const { relayHub, callId, heard, objective } = turn;
  const agentOnly = turn.brain.kind === "chat-relay";
  if (relayHub !== undefined && (agentOnly || (await Effect.runPromise(relayHub.activeAgentCount(callId))) > 0)) {
    const answer = await Effect.runPromise(
      relayHub.submitCallerTurn({ callId, heard, objective, timeoutMs: AGENT_REPLY_TIMEOUT_MS }),
    );
    if (answer.status === "replied") return { spoken: answer.reply, endCall: answer.endCall };
  }
  if (agentOnly) {
    throw new Error("No connected agent answered, and no language model is running.");
  }
  return undefined;
}
