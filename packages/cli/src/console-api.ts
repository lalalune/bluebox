import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import {
  BLUEBOX_VERSION,
  Call,
  DEFAULT_VOICE_ID,
  Pairing,
  Policy,
  REHEARSAL_DEFAULT_DESTINATION,
  Voice,
  formatPhoneDisplay,
  isCallId,
  isLocalRequest,
  isRecord,
  isSameOriginRequest,
  normalizePhoneNumber,
  quoteForShell,
  scrubSecrets,
  sha256Hex,
  timingSafeEqualStrings,
  tryParseJsonRecord,
  type ConsoleAuditEvent,
  type ConsoleSnapshot,
  type ConsoleTranscriptTurn,
  type IssuedToken,
  type OwnLinkView,
} from "@bluebox/core";
import {
  jsonResponse,
  randomOpaqueToken,
  randomUserCode,
  rightsOfPairing,
  type HttpResponseSpec,
  type RawHttpRequest,
} from "@bluebox/mcp";
import {
  NOBODY_WOULD_TALK_MESSAGE,
  approvedText,
  createCallOrchestrator,
  describeFailure,
  sessionFromRecord,
  spendApproval,
  whyNotCalled,
  type ApprovalDesk,
  type BlueboxStoreHandle,
  type CallOrchestratorHandle,
  type CallRecord,
  type CallTransport,
  type ChatRelayHub,
} from "@bluebox/phone";
import {
  inspectVoiceEnvironment,
  isFromThisComputer,
  mapDaemonStatus,
  type VoiceClient,
  type VoiceEnvironmentReport,
} from "@bluebox/voice";
import { Effect } from "effect";
import { lookAtAccount } from "./account-at-home.ts";
import type { AiApps } from "./ai-apps.ts";
import { describeCallLines, describeCallNotes } from "./call-note.ts";
import { inspectSetupStatus, openMacSystemSettingsPane } from "./commands/setup.ts";
import {
  GENERAL_CALL_TASK,
  approvalDeskOf,
  createCliTransports,
  describeStillRunning,
  setAsksFirst,
} from "./context.ts";
import { createErrands, type Errands } from "./errand.ts";
import { findPlaces } from "./find.ts";
import { NOT_A_NAME_MESSAGE, nameInTask, readCallerName, saveCallerName } from "./first-words.ts";
import { describeCallEnds, isTheIPhoneReady, nameNumber, readNames, rememberTheIPhone, type HomeCalls } from "./home-calls.ts";
import { SIGNED_IN_ROUTE, createMacSignIn } from "./mac-key.ts";
import { createPastCalls } from "./past-calls.ts";
import { nameCommand } from "./runner.ts";
import { MOST_SOUND_LETTERS, VOICES_ROUTE, createVoicesAtHome } from "./voices-at-home.ts";

interface ConsoleSessionState {
  counter: number;
  lastNotice: string;
  readonly awaitingReply: Set<string>;
  readonly auditEvents: ConsoleAuditEvent[];
  envCache?: { readonly report: VoiceEnvironmentReport; readonly expiresAt: number };
}

interface CallControls {
  readonly approvals: ApprovalDesk;
  readonly orchestrator: CallOrchestratorHandle;
  readonly home?: HomeCalls;
  readonly errands?: Errands;
}

type ActionOutcome =
  | { readonly ok: true; readonly issuedToken?: IssuedToken }
  | { readonly ok: false; readonly status: 400 | 409; readonly error: string; readonly message: string };

const MAX_CONSOLE_BODY_BYTES = 64 * 1024;
const MAX_ID_LEN = 128;
const MAX_NAME_LEN = 80;
const MAX_TURN_TEXT_LEN = 2000;
const MAX_TASK_LEN = 2000;
const MAX_SNAPSHOT_TRANSCRIPT_CALLS = 25;
const ENV_CACHE_TTL_MS = 5_000;
const CONSOLE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const VALID_CALL_MODES: ReadonlySet<Call.CallMode> = new Set([
  "Rehearsal",
  "MacContinuity",
  "Carrier",
]);
const VALID_DAEMON_STATUSES: ReadonlySet<Voice.DaemonStatus> = new Set([
  "DaemonCold",
  "DaemonWarming",
  "DaemonReady",
  "DaemonDegraded",
]);

function isCallMode(value: string): value is Call.CallMode {
  return VALID_CALL_MODES.has(value as Call.CallMode);
}

function isDaemonStatus(value: string): value is Voice.DaemonStatus {
  return VALID_DAEMON_STATUSES.has(value as Voice.DaemonStatus);
}

function consoleJson(status: number, body: unknown): HttpResponseSpec {
  const answer = jsonResponse(status, body, CONSOLE_SECURITY_HEADERS);
  return { ...answer, body: nameCommand(String(answer.body)) };
}

export function loadConsoleKey(dataDir: string): string {
  const keyPath = path.join(dataDir, "console-key");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(keyPath, randomOpaqueToken(32), { flag: "wx", mode: 0o600 });
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return fs.readFileSync(keyPath, "utf8").trim();
}

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Go is the only yes: a call that the person or an AI app they connected started goes out, and nothing else is asked"
function refuseConsoleRequest(request: RawHttpRequest, consoleKey: string): HttpResponseSpec | undefined {
  if (!isLocalRequest(request.headers)) {
    return consoleJson(403, {
      ok: false,
      error: "forbidden_host",
      message: "The Control Panel only answers on the computer Bluebox runs on.",
    });
  }

  const fetchSite = request.headers["sec-fetch-site"]?.trim().toLowerCase();
  if ((fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") || !isSameOriginRequest(request.headers)) {
    return consoleJson(403, {
      ok: false,
      error: "forbidden_origin",
      message: "Another website cannot use the Control Panel.",
    });
  }

  if (!timingSafeEqualStrings(request.headers["x-bluebox-console"] ?? "", consoleKey)) {
    return consoleJson(401, {
      ok: false,
      error: "console_key_required",
      message: 'The Control Panel is locked. Run "pnpm bluebox console" on this computer to open it.',
    });
  }

  const mostBytes = request.method === "POST" && request.pathname === VOICES_ROUTE ? MOST_SOUND_LETTERS : MAX_CONSOLE_BODY_BYTES;
  if (Buffer.byteLength(request.rawBody, "utf8") > mostBytes) {
    return consoleJson(413, {
      ok: false,
      error: "payload_too_large",
      message: `Console request body exceeds ${String(mostBytes)} byte limit.`,
    });
  }

  return undefined;
}

const OPEN_TO_AGENTS: ReadonlySet<string> = new Set([
  "/health",
  "/SKILL.md",
  "/mcp",
  "/oauth/register",
  "/oauth/token",
  "/oauth/revoke",
  "/api/telephony/twiml",
  "/api/telephony/texml",
]);

function strangerPage(address: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Bluebox: approve this agent on your computer</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:520px;margin:48px auto;padding:0 20px;line-height:1.5}</style>
<h1>Approve this agent on your computer</h1>
<p>Bluebox asks for your yes only on the computer it runs on. On that computer, <a href="${address}">open this page</a>.</p>
</html>`;
}

export function refuseStranger(req: IncomingMessage, res: ServerResponse): boolean {
  const address = new URL(req.url ?? "/", `http://127.0.0.1:${String(req.socket.localPort ?? "")}`);
  if (
    OPEN_TO_AGENTS.has(address.pathname) ||
    address.pathname.startsWith("/.well-known/") ||
    isFromThisComputer(req)
  ) {
    return false;
  }
  const isApproval = address.pathname === "/oauth/authorize" && req.method === "GET";
  res.writeHead(403, {
    "content-type": isApproval ? "text/html; charset=utf-8" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    "x-frame-options": "DENY",
    connection: "close",
    ...CONSOLE_SECURITY_HEADERS,
  });
  res.end(
    isApproval
      ? strangerPage(address.toString().replaceAll("&", "&amp;"))
      : JSON.stringify({
          ok: false,
          error: "only_this_computer",
          message: "Only the computer Bluebox runs on can use this.",
        }),
  );
  return true;
}

function readString(obj: Readonly<Record<string, unknown>> | undefined, key: string): string {
  const value = obj?.[key];
  return typeof value === "string" ? value : "";
}

function readBoundedString(
  obj: Readonly<Record<string, unknown>> | undefined,
  key: string,
  maxLen: number,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly message: string } {
  const raw = readString(obj, key).trim();
  if (raw.length > maxLen) {
    return { ok: false, message: `Field "${key}" exceeds maximum length (${String(maxLen)} chars).` };
  }
  return { ok: true, value: raw };
}

function appendAudit(
  session: ConsoleSessionState,
  category: ConsoleAuditEvent["category"],
  summary: string,
  actor: string,
  notice: string,
): void {
  session.counter += 1;
  session.lastNotice = notice;
  session.auditEvents.unshift({
    id: `evt-${String(session.counter)}`,
    category,
    summary,
    actor,
    timestamp: new Date().toISOString(),
  });
  if (session.auditEvents.length > 50) {
    session.auditEvents.length = 50;
  }
}

function getCachedVoiceEnv(session: ConsoleSessionState, dataDir: string): VoiceEnvironmentReport {
  const now = Date.now();
  if (session.envCache && session.envCache.expiresAt > now) {
    return session.envCache.report;
  }
  const report = inspectVoiceEnvironment(dataDir);
  session.envCache = { report, expiresAt: now + ENV_CACHE_TTL_MS };
  return report;
}

async function syncCallRowToStore(
  store: BlueboxStoreHandle,
  callId: string,
  overrides?: { readonly outcome?: string; readonly objective?: string },
): Promise<void> {
  const callState = await Effect.runPromise(store.callMachine.get());
  const session = Call.findCall(callState.calls, callId);
  if (session.callId === "") {
    return;
  }
  const existing = await Effect.runPromise(store.getCallRecord(callId).pipe(Effect.catch(() => Effect.succeed(undefined))));
  const now = Date.now();
  await Effect.runPromise(
    store
      .upsertCallRecord({
        callId: session.callId,
        idempotencyKey: session.idempotencyKey,
        destination: session.destination,
        voiceId: session.voiceId,
        mode: session.mode,
        status: session.status,
        objective: overrides?.objective ?? existing?.objective ?? "",
        systemPrompt: existing?.systemPrompt ?? "",
        transport:
          existing?.transport ??
          (session.mode === "MacContinuity"
            ? "mac-continuity"
            : session.mode === "Carrier"
              ? "carrier"
              : "rehearsal"),
        remoteCallId: existing?.remoteCallId ?? "",
        recordRequested: session.recordRequested,
        recordingConsent: session.recordingConsent,
        recordingSaved: session.recordingSaved,
        recordingPath: existing?.recordingPath ?? "",
        audioRouteLeased: session.audioRouteLeased,
        needsHangup: session.needsHangup,
        turnCount: session.turnCount,
        outcome: overrides?.outcome ?? existing?.outcome ?? "",
        metadataJson: existing?.metadataJson ?? "{}",
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        endedAt: Call.isTerminalCall(session.status) ? (existing?.endedAt ?? now) : existing?.endedAt,
      })
      .pipe(Effect.catch(() => Effect.void)),
  );
}

function describePreparedCalls(
  dataDir: string,
  records: readonly CallRecord[],
): ConsoleSnapshot["metadata"]["preparedCalls"] {
  const folder = dataDir === path.join(os.homedir(), ".bluebox") ? "" : ` --data-dir ${quoteForShell(dataDir)}`;
  return Object.fromEntries(
    records
      .filter((record) => record.status === "CallPrepared" && record.mode !== "Rehearsal" && isCallId(record.callId))
      .map((record) => [
        record.callId,
        {
          task: approvedText(record) || GENERAL_CALL_TASK,
          command: `pnpm bluebox call live --id ${quoteForShell(record.callId)}${record.mode === "MacContinuity" ? " --auto-ui" : ""}${folder}`,
        },
      ]),
  );
}

async function buildLiveSnapshot(
  store: BlueboxStoreHandle,
  voiceClient: VoiceClient,
  relayHub: ChatRelayHub,
  baseUrl: string,
  session: ConsoleSessionState,
  link: OwnLinkView | null,
  errands: Errands | undefined,
): Promise<ConsoleSnapshot> {
  const [snap, pendingTurns, voiceHealth] = await Promise.all([
    Effect.runPromise(store.getSnapshot(100)),
    Effect.runPromise(relayHub.listPendingTurns()),
    Effect.runPromise(voiceClient.health().pipe(Effect.catch(() => Effect.succeed(undefined)))),
  ]);

  let voiceState = snap.voice;
  if (voiceHealth !== undefined) {
    const mapped = mapDaemonStatus(voiceHealth.status);
    if (mapped !== voiceState.daemonStatus && Voice.canSetDaemonStatus(voiceState, mapped)) {
      voiceState = await Effect.runPromise(
        store.voiceMachine
          .send({ type: "setDaemonStatus", nextStatus: mapped })
          .pipe(Effect.catch(() => Effect.succeed(voiceState))),
      );
    }
  }

  const envReport = getCachedVoiceEnv(session, store.dataDir);
  const ttsList = voiceHealth?.engines.tts ?? [];
  const sttList = voiceHealth?.engines.stt ?? [];
  const paradeeInfo = ttsList.find((e) => e.id.includes("paradee"));
  const kokoroInfo = ttsList.find((e) => e.id.includes("kokoro"));
  const phononInfo = sttList.find((e) => e.id.includes("phonon"));
  const parakeetInfo = sttList.find((e) => e.id.includes("parakeet"));
  const notRunning = voiceHealth === undefined ? "Voice worker is off" : "Not loaded by the voice worker";

  const hostedEngines: ConsoleSnapshot["metadata"]["engines"] = [
    { id: "hosted-voice", label: "Hosted voice", role: "tts", ready: ttsList[0]?.ready === true, detail: ttsList[0]?.detail ?? "No answer" },
    { id: "hosted-ears", label: "Hosted ears", role: "stt", ready: sttList[0]?.ready === true, detail: sttList[0]?.detail ?? "No answer" },
  ];
  const localEngines: ConsoleSnapshot["metadata"]["engines"] = [
    {
      id: "paradee",
      label: "Paradee-8M",
      role: "tts",
      ready: paradeeInfo?.ready === true,
      detail: paradeeInfo?.detail ?? notRunning,
    },
    {
      id: "kokoro",
      label: "Kokoro-82M",
      role: "tts",
      ready: Boolean(kokoroInfo?.ready),
      detail: kokoroInfo?.detail ?? `${notRunning} · model files ${envReport.kokoroCached ? "found" : "not found"}`,
    },
    {
      id: "phonon2",
      label: "Phonon-2 MLX",
      role: "stt",
      ready: Boolean(phononInfo?.ready),
      detail: phononInfo?.detail ?? `${notRunning} · model files ${envReport.phonon2Cached ? "found" : "not found"}`,
    },
    {
      id: "fluidaudio",
      label: "FluidAudio Parakeet-v3",
      role: "stt",
      ready: parakeetInfo?.ready === true,
      detail: parakeetInfo?.detail ?? `${notRunning} · fluidaudiocli ${envReport.fluidAudioBin ? "found" : "not found"}`,
    },
  ];
  const engines = voiceClient.mode === "cloud" ? hostedEngines : localEngines;

  const machineCallIds = new Set(snap.call.calls.map((c) => c.callId));
  const stranded = await Effect.runPromise(store.listStrandedCalls());
  const ownedCalls = [...(await Effect.runPromise(store.listOwnedRunningCalls())), ...stranded]
    .filter((record) => !machineCallIds.has(record.callId))
    .map(sessionFromRecord);
  const callState: Call.CallState = {
    ...snap.call,
    callIds: [...snap.call.callIds, ...ownedCalls.map((c) => c.callId)],
    idempotencyKeys: [...snap.call.idempotencyKeys, ...ownedCalls.map((c) => c.idempotencyKey)],
    calls: [...snap.call.calls, ...ownedCalls],
  };
  const activeCallIds = new Set(callState.calls.filter((c) => Call.isRunningCall(c.status)).map((c) => c.callId));
  for (const callId of session.awaitingReply) {
    if (!activeCallIds.has(callId)) {
      session.awaitingReply.delete(callId);
    }
  }

  const spokenCallIds = new Set(snap.calls.filter((record) => record.turnCount > 0).map((record) => record.callId));
  const callsNeedingTranscripts = callState.calls
    .filter((c) => c.turnCount > 0 || spokenCallIds.has(c.callId) || !Call.isTerminalCall(c.status))
    .slice(-MAX_SNAPSHOT_TRANSCRIPT_CALLS);
  const turnLists = await Promise.all(
    callsNeedingTranscripts.map(async (call) => ({
      callId: call.callId,
      rows: await Effect.runPromise(store.listCallTurns(call.callId)),
    })),
  );

  const transcripts: Record<string, readonly ConsoleTranscriptTurn[]> = {};
  for (const { callId, rows } of turnLists) {
    if (rows.length > 0) {
      transcripts[callId] = rows.map((row) => ({
        turnId: `turn-${String(row.turnId)}`,
        callId: row.callId,
        speaker: row.speaker,
        text: row.text,
        timestamp: new Date(row.createdAt).toISOString(),
      }));
    }
  }

  const awaitingSet = new Set<string>(session.awaitingReply);
  for (const pending of pendingTurns) {
    awaitingSet.add(pending.callId);
  }

  const policyAuditEvents = snap.policy.auditLog
    .slice(-20)
    .reverse()
    .map((entry) => ({
      id: `policy-audit-${String(entry.seq)}`,
      category: "policy" as const,
      summary: `${entry.actionKind} ${formatPhoneDisplay(entry.destination)}: ${entry.permitted ? "permitted" : "blocked"}`,
      actor: "Policy Engine",
      timestamp: `T+${String(entry.timestamp)}`,
    }));

  const auditEvents = [...session.auditEvents, ...policyAuditEvents].slice(0, 40);

  const runningJobs = voiceState.jobs.filter((job) => job.status === "JobActive");
  return {
    mode: "live",
    version: BLUEBOX_VERSION,
    dataDir: store.dataDir,
    baseUrl,
    link,
    voice: { ...voiceState, jobs: runningJobs, jobIds: runningJobs.map((job) => job.jobId) },
    policy: { ...snap.policy, keyring: Policy.emptyKeyring },
    call: callState,
    pairing: { ...snap.pairing, vault: Pairing.emptyTokenVault },
    metadata: {
      engines,
      transcripts,
      awaitingReplyCallIds: Array.from(awaitingSet),
      preparedCalls: describePreparedCalls(store.dataDir, snap.calls),
      names: readNames(store.dataDir),
      callEnds: describeCallEnds(snap.calls, stranded),
      callNotes: describeCallNotes(snap.calls),
      callLines: describeCallLines(snap.calls),
      errands: errands?.view() ?? [],
      callerName: readCallerName(store.dataDir),
      iphoneIsReady: isTheIPhoneReady(store.dataDir, snap.calls),
      pairingRights: Object.fromEntries(
        snap.pairing.sessions
          .filter((session) => session.status === "PairPending")
          .map((session) => [session.sessionId, rightsOfPairing(store.dataDir, session.sessionId) ?? []]),
      ),
      auditEvents,
      integrations: {
        elizaPlugin: "available",
        mcpTransport: "stdio+http",
        agentSkill: "available",
      },
      lastNotice: session.lastNotice,
      counter: Math.max(session.counter, snap.policy.auditLog.length),
    },
  };
}

async function endCall(
  store: BlueboxStoreHandle,
  session: ConsoleSessionState,
  controls: CallControls,
  callId: string,
  how: { readonly kill?: true; readonly complete?: true },
  byHand = false,
): Promise<ActionOutcome> {
  const before = Call.findCall((await Effect.runPromise(store.callMachine.get())).calls, callId);
  if (before.callId !== "" && (Call.isTerminalCall(before.status) || (how.complete && before.status !== "CallLive"))) {
    return { ok: false, status: 409, error: "action_rejected", message: `Call ${callId} is not running.` };
  }
  let nobodySaidYes = "";
  const failure = await Effect.runPromise(
    controls.orchestrator.hangupCall({ callId, ...how }).pipe(
      Effect.catchTag("HangupRequiredError", (notClosed) =>
        Effect.gen(function* () {
          const record = yield* store.getCallRecord(callId);
          if (!byHand || record === undefined) return yield* notClosed;
          const subject = { action: "line-closed" as const, destination: record.destination, text: "", mode: record.mode };
          const answer = yield* controls.approvals.request(subject);
          if (!answer.approved || !spendApproval(answer.approval, subject)) {
            nobodySaidYes = answer.approved ? "Stop was pressed again." : answer.detail;
            return yield* notClosed;
          }
          return yield* controls.orchestrator.hangupCall({ callId, ...how, hangupConfirmed: true });
        }),
      ),
      Effect.as(undefined),
      Effect.catch((err) =>
        Effect.succeed(err._tag === "CallNotFoundError" ? `Unknown callId "${callId}".` : describeFailure(err)),
      ),
    ),
  );
  if (failure !== undefined) {
    appendAudit(session, "call", `Call ${callId} could not be ended`, "Call Guard", failure);
    return nobodySaidYes === ""
      ? { ok: false, status: 409, error: "not_ended", message: failure }
      : { ok: false, status: 409, error: "person_required", message: nobodySaidYes };
  }
  session.awaitingReply.delete(callId);
  return { ok: true };
}

async function handlePolicyAction(
  store: BlueboxStoreHandle,
  controls: CallControls,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<ActionOutcome | undefined> {
  switch (action) {
    case "setAsksFirst": {
      if (typeof payload?.asks !== "boolean") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected boolean field \"asks\"." };
      }
      const { asks } = payload;
      const switched = await setAsksFirst(store, controls.approvals, asks);
      if (!switched.ok) {
        appendAudit(session, "policy", "Nobody said yes to calls without a question", "Policy Guard", switched.reason);
        return { ok: false, status: 409, error: "person_required", message: switched.reason };
      }
      const words = asks ? "Bluebox asks before each call" : "Bluebox calls without asking first";
      appendAudit(session, "policy", words, "Human Operator", words);
      return { ok: true };
    }
    case "stopEverything": {
      const result = await Effect.runPromise(controls.orchestrator.emergencyKillAll("killed"));
      for (const callId of result.killedCallIds) {
        session.awaitingReply.delete(callId);
      }
      if (result.stillRunning.length > 0) {
        const message = describeStillRunning(result.stillRunning);
        appendAudit(session, "policy", "Stop pressed; a call could not be ended", "Policy Guard", message);
        return { ok: false, status: 409, error: "still_on_the_line", message };
      }
      const words = `Stop pressed; ${String(result.killedCallIds.length)} call(s) ended`;
      appendAudit(session, "policy", words, "Human Operator", words);
      return { ok: true };
    }
    case "iphoneIsReady": {
      rememberTheIPhone(store.dataDir);
      return { ok: true };
    }
    case "setCallerName": {
      const name = saveCallerName(store.dataDir, readString(payload, "name"));
      if (name === "") return { ok: false, status: 400, error: "invalid_name", message: NOT_A_NAME_MESSAGE };
      appendAudit(session, "policy", `Calls are made for ${name}`, "Human Operator", `Bluebox now says that it calls for ${name}`);
      return { ok: true };
    }
    case "setRequireDisclosure": {
      if (typeof payload?.required !== "boolean") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected boolean field \"required\"." };
      }
      const required = payload.required;
      const cur = await Effect.runPromise(store.policyMachine.get());
      if (cur.requireDisclosure === required) {
        return { ok: true };
      }
      if (!Policy.enabled(cur, { type: "setRequireDisclosure", required })) {
        return { ok: false, status: 409, error: "action_rejected", message: "Disclosure policy cannot be updated right now." };
      }
      await Effect.runPromise(store.policyMachine.send({ type: "setRequireDisclosure", required }));
      appendAudit(
        session,
        "policy",
        `AI sentence in practice calls ${required ? "enabled" : "disabled"}`,
        "Human Operator",
        `Real calls always say it. In practice calls it is ${required ? "on" : "off"}`,
      );
      return { ok: true };
    }
    case "saveNumber": {
      const destCheck = readBoundedString(payload, "destination", 64);
      if (!destCheck.ok) {
        return { ok: false, status: 400, error: "invalid_payload", message: destCheck.message };
      }
      const destination = normalizePhoneNumber(destCheck.value) ?? destCheck.value;
      const problem = whyNotCalled(destination)?.detail;
      if (problem !== undefined) return { ok: false, status: 400, error: "invalid_phone", message: problem };
      const nameCheck = readBoundedString(payload, "name", MAX_NAME_LEN);
      if (!nameCheck.ok) {
        return { ok: false, status: 400, error: "invalid_payload", message: nameCheck.message };
      }
      if (Policy.canSaveNumber(await Effect.runPromise(store.policyMachine.get()), destination)) {
        await Effect.runPromise(store.policyMachine.send({ type: "saveNumber", destination }));
        appendAudit(session, "policy", `Saved ${formatPhoneDisplay(destination)}`, "Human Operator", `Saved ${formatPhoneDisplay(destination)}`);
      }
      if (nameCheck.value !== "") nameNumber(store.dataDir, destination, nameCheck.value);
      return { ok: true };
    }
    case "forgetNumber":
    case "allowCallsAgain": {
      const destCheck = readBoundedString(payload, "destination", 64);
      if (!destCheck.ok || destCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty destination." };
      }
      const destination = normalizePhoneNumber(destCheck.value) ?? destCheck.value;
      const cur = await Effect.runPromise(store.policyMachine.get());
      if (!Policy.enabled(cur, { type: action, destination })) {
        return { ok: false, status: 409, error: "action_rejected", message: `${formatPhoneDisplay(destination)} is not on this list.` };
      }
      await Effect.runPromise(store.policyMachine.send({ type: action, destination }));
      if (action === "forgetNumber") nameNumber(store.dataDir, destination, "");
      const words = action === "forgetNumber" ? `Removed ${formatPhoneDisplay(destination)}` : `${formatPhoneDisplay(destination)} may be called again`;
      appendAudit(session, "policy", words, "Human Operator", words);
      return { ok: true };
    }
    default:
      return undefined;
  }
}

// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"
async function voiceNamedForACall(store: BlueboxStoreHandle, voiceClient: VoiceClient, named: string): Promise<string> {
  if (named === "") return DEFAULT_VOICE_ID;
  if (voiceClient.mode === "cloud") {
    const theirs = await Effect.runPromise(voiceClient.listVoices().pipe(Effect.catch(() => Effect.succeed([]))));
    return theirs.some(({ id }) => id === named) ? named : DEFAULT_VOICE_ID;
  }
  const { voices } = await Effect.runPromise(store.voiceMachine.get());
  return voices.find((voice) => voice.voiceId === named && voice.active)?.voiceId ?? DEFAULT_VOICE_ID;
}

async function handleCallAction(
  store: BlueboxStoreHandle,
  voiceClient: VoiceClient,
  relayHub: ChatRelayHub,
  controls: CallControls,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<ActionOutcome | undefined> {
  switch (action) {
    case "prepareCall": {
      const rawMode = readString(payload, "mode").trim() || "Rehearsal";
      if (!isCallMode(rawMode)) {
        return {
          ok: false,
          status: 400,
          error: "invalid_mode",
          message: "Use Rehearsal, MacContinuity, or Carrier.",
        };
      }
      const destCheck = readBoundedString(payload, "destination", 64);
      if (!destCheck.ok) {
        return { ok: false, status: 400, error: "invalid_payload", message: destCheck.message };
      }
      const normalized =
        destCheck.value === "" && rawMode === "Rehearsal"
          ? REHEARSAL_DEFAULT_DESTINATION
          : normalizePhoneNumber(destCheck.value);
      if (!normalized) {
        appendAudit(session, "call", "Rejected invalid destination for call preparation", "Call Guard", "Enter a valid E.164 phone number");
        return { ok: false, status: 400, error: "invalid_destination", message: "Enter a valid E.164 phone number." };
      }
      const voiceId = await voiceNamedForACall(store, voiceClient, readString(payload, "voiceId").trim());
      const taskCheck = readBoundedString(payload, "objective", MAX_TASK_LEN);
      if (!taskCheck.ok) {
        return { ok: false, status: 400, error: "invalid_payload", message: taskCheck.message };
      }
      session.counter += 1;
      const callId = `call-${String(Date.now())}-${String(session.counter)}`;
      const idempotencyKey = sha256Hex(`${callId}:${normalized}:${rawMode}:${voiceId}`).slice(0, 24);
      const cur = await Effect.runPromise(store.callMachine.get());
      const ev: Call.Event = { type: "prepareCall", callId, idempotencyKey, destination: normalized, voiceId, mode: rawMode, recordRequested: false };
      if (!Call.enabled(cur, ev)) {
        return { ok: false, status: 409, error: "action_rejected", message: "Unable to prepare call in current state." };
      }
      await Effect.runPromise(store.callMachine.send(ev));
      await syncCallRowToStore(store, callId, { objective: taskCheck.value });
      if (readCallerName(store.dataDir) === "") saveCallerName(store.dataDir, nameInTask(taskCheck.value));
      appendAudit(session, "call", `Prepared ${rawMode} call ${callId} to ${formatPhoneDisplay(normalized)}`, "Human Operator", `Prepared ${rawMode} session ${callId}`);
      return { ok: true };
    }
    case "approveAndDial": {
      const idCheck = readBoundedString(payload, "callId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty callId." };
      }
      const callId = idCheck.value;
      let callState = await Effect.runPromise(store.callMachine.get());
      const found = Call.findCall(callState.calls, callId);
      if (found.callId === "") {
        return { ok: false, status: 409, error: "not_found", message: `Unknown callId "${callId}".` };
      }
      if (found.mode !== "Rehearsal") {
        if (controls.home !== undefined && found.mode === "MacContinuity") {
          const dialed = await controls.home.dial(callId);
          if (dialed.ok) {
            appendAudit(session, "call", `Calling ${formatPhoneDisplay(found.destination)}`, "Human Operator", `Calling ${formatPhoneDisplay(found.destination)}`);
            return { ok: true };
          }
          appendAudit(session, "call", `Call ${callId} was not dialed`, "Call Guard", dialed.message);
          return { ok: false, status: 409, error: dialed.error, message: dialed.message };
        }
        appendAudit(session, "call", `Call ${callId} was not dialed`, "Call Guard", NOBODY_WOULD_TALK_MESSAGE);
        return { ok: false, status: 409, error: "not_available", message: NOBODY_WOULD_TALK_MESSAGE };
      }
      if (found.status === "CallPrepared") {
        if (!Call.canArmCall(callState, callId)) {
          const msg = `CoreAudio route lease busy (${callState.audioLeaseOwner})`;
          appendAudit(session, "call", msg, "Audio Lease Guard", `Lease held by ${callState.audioLeaseOwner}`);
          return { ok: false, status: 409, error: "audio_lease_busy", message: msg };
        }
        callState = await Effect.runPromise(store.callMachine.send({ type: "armCall", callId }));
      }
      if (Call.canMarkArmed(callState, callId)) {
        callState = await Effect.runPromise(store.callMachine.send({ type: "markArmed", callId }));
      }
      if (!Call.canStartLive(callState, callId)) {
        return { ok: false, status: 409, error: "action_rejected", message: `Call ${callId} cannot transition to live.` };
      }
      callState = await Effect.runPromise(store.callMachine.send({ type: "startLive", callId }));
      const intro = "Rehearsal started. Nobody is being called.";
      if (Call.canAppendTurn(callState, callId, "TurnSystem")) {
        await Effect.runPromise(store.callMachine.send({ type: "appendTurn", callId, speaker: "TurnSystem" }));
      }
      await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnSystem", text: intro }));
      await syncCallRowToStore(store, callId);
      session.awaitingReply.add(callId);
      appendAudit(session, "call", `Call ${callId} (${found.mode}) is now live`, "Human Operator", `${callId} live (${found.mode})`);
      return { ok: true };
    }
    case "forgetCall": {
      const idCheck = readBoundedString(payload, "callId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty callId." };
      }
      const callId = idCheck.value;
      const isForgotten = await Effect.runPromise(store.forgetCall(callId).pipe(Effect.catch(() => Effect.succeed(false))));
      if (!isForgotten) {
        return { ok: false, status: 409, error: "action_rejected", message: "This call is still running, may still be on the line, or is gone already. Nothing was deleted." };
      }
      controls.errands?.forgetWith(callId);
      session.awaitingReply.delete(callId);
      const others = session.auditEvents.filter(({ summary }) => !summary.includes(callId));
      session.auditEvents.splice(0, session.auditEvents.length, ...others);
      appendAudit(session, "call", "Deleted a call and every word of it", "Human Operator", "Deleted the call");
      return { ok: true };
    }
    case "simulateCallerTurn": {
      const idCheck = readBoundedString(payload, "callId", MAX_ID_LEN);
      const textCheck = readBoundedString(payload, "text", MAX_TURN_TEXT_LEN);
      if (!idCheck.ok || idCheck.value === "" || !textCheck.ok || textCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty callId and text (<= 2000 chars)." };
      }
      const callId = idCheck.value;
      const text = scrubSecrets(textCheck.value).text;
      const cur = await Effect.runPromise(store.callMachine.get());
      if (!Call.enabled(cur, { type: "appendTurn", callId, speaker: "TurnCaller" })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Call ${callId} is not accepting caller turns.` };
      }
      await Effect.runPromise(store.callMachine.send({ type: "appendTurn", callId, speaker: "TurnCaller" }));
      await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnCaller", text }));
      await syncCallRowToStore(store, callId);
      session.awaitingReply.add(callId);
      appendAudit(session, "call", `Caller turn received on ${callId}`, "Caller", `Awaiting agent reply on ${callId}`);
      return { ok: true };
    }
    case "sendRelayReply": {
      const idCheck = readBoundedString(payload, "callId", MAX_ID_LEN);
      const textCheck = readBoundedString(payload, "text", MAX_TURN_TEXT_LEN);
      if (!idCheck.ok || idCheck.value === "" || !textCheck.ok || textCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty callId and text (<= 2000 chars)." };
      }
      const callId = idCheck.value;
      const scrubbed = scrubSecrets(textCheck.value);
      const cur = await Effect.runPromise(store.callMachine.get());
      if (!Call.enabled(cur, { type: "appendTurn", callId, speaker: "TurnAgent" })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Call ${callId} is not accepting agent replies.` };
      }
      const sent = await Effect.runPromise(
        relayHub.submitAgentReply({ callId, reply: scrubbed.text }).pipe(Effect.catch(() => Effect.succeed(undefined))),
      );
      if (sent?.spokenByCall !== true) {
        await Effect.runPromise(store.callMachine.send({ type: "appendTurn", callId, speaker: "TurnAgent" }));
        await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnAgent", text: scrubbed.text }));
      }
      await syncCallRowToStore(store, callId);
      session.awaitingReply.delete(callId);
      appendAudit(session, "call", `Sent relay reply on ${callId}`, "Agent Relay", `Sent relay reply on ${callId}`);
      return { ok: true };
    }
    case "completeCall": {
      const idCheck = readBoundedString(payload, "callId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty callId." };
      }
      const callId = idCheck.value;
      const outcome = await endCall(store, session, controls, callId, { complete: true });
      if (!outcome.ok) return outcome;
      appendAudit(session, "call", `Completed call ${callId} and released audio lease`, "Human Operator", `Completed ${callId}`);
      return { ok: true };
    }
    case "killCall": {
      const idCheck = readBoundedString(payload, "callId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty callId." };
      }
      const callId = idCheck.value;
      if (controls.errands?.stopWith(callId) === true) return { ok: true };
      const outcome = await endCall(store, session, controls, callId, { kill: true }, payload?.byHand === true);
      if (!outcome.ok) return outcome;
      appendAudit(session, "call", `Killed call ${callId} immediately`, "Human Operator", `Hung up and killed ${callId}`);
      return { ok: true };
    }
    default:
      return undefined;
  }
}

async function handleVoiceAndPairingAction(
  store: BlueboxStoreHandle,
  voiceClient: VoiceClient,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<ActionOutcome> {
  switch (action) {
    case "setDaemonStatus": {
      const rawStatus = readString(payload, "nextStatus").trim();
      if (!isDaemonStatus(rawStatus)) {
        return {
          ok: false,
          status: 400,
          error: "invalid_status",
          message: "Use DaemonCold, DaemonWarming, DaemonReady, or DaemonDegraded.",
        };
      }
      const cur = await Effect.runPromise(store.voiceMachine.get());
      if (cur.daemonStatus === rawStatus) {
        return { ok: true };
      }
      if (!Voice.enabled(cur, { type: "setDaemonStatus", nextStatus: rawStatus })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Cannot set daemon status to ${rawStatus}.` };
      }
      await Effect.runPromise(store.voiceMachine.send({ type: "setDaemonStatus", nextStatus: rawStatus }));
      session.envCache = undefined;
      appendAudit(session, "voice", `Voice daemon status set to ${rawStatus}`, "Voice Lab", `Voice daemon ${rawStatus}`);
      return { ok: true };
    }
    case "deleteVoice": {
      const idCheck = readBoundedString(payload, "voiceId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty voiceId." };
      }
      const voiceId = idCheck.value;
      const cur = await Effect.runPromise(store.voiceMachine.get());
      if (!Voice.enabled(cur, { type: "deleteVoice", voiceId })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Cannot delete voice ${voiceId}.` };
      }
      await Effect.runPromise(voiceClient.deleteVoice(voiceId).pipe(Effect.catch(() => Effect.void)));
      const afterRemote = await Effect.runPromise(store.voiceMachine.get());
      if (Voice.enabled(afterRemote, { type: "deleteVoice", voiceId })) {
        await Effect.runPromise(store.voiceMachine.send({ type: "deleteVoice", voiceId }));
      }
      session.envCache = undefined;
      appendAudit(session, "voice", `Retired voice ${voiceId}`, "Voice Lab", `Retired voice ${voiceId}`);
      return { ok: true };
    }
    case "startPairing": {
      const nameCheck = readBoundedString(payload, "clientName", MAX_NAME_LEN);
      if (!nameCheck.ok || nameCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Client name must be 1-80 characters." };
      }
      let cur = await Effect.runPromise(store.pairingMachine.get());
      const nowSec = Math.floor(Date.now() / 1000);
      if (Pairing.canAdvanceClock(cur, nowSec)) {
        cur = await Effect.runPromise(store.pairingMachine.send({ type: "advanceClock", nextClock: nowSec }));
      }
      session.counter += 1;
      const sessionId = `pair-${randomOpaqueToken(6).slice(0, 8)}-${String(session.counter)}`;
      const userCode = randomUserCode();
      const ev: Pairing.Event = {
        type: "startPairing",
        sessionId,
        userCode,
        clientName: nameCheck.value,
        expiresAt: cur.clock + 600,
      };
      if (!Pairing.enabled(cur, ev)) {
        return { ok: false, status: 409, error: "action_rejected", message: "Unable to start pairing session." };
      }
      await Effect.runPromise(store.pairingMachine.send(ev));
      appendAudit(session, "pairing", `Pairing ${userCode} started for ${nameCheck.value}`, nameCheck.value, `Awaiting human approval for ${userCode}`);
      return { ok: true };
    }
    case "approvePairing": {
      const idCheck = readBoundedString(payload, "sessionId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty sessionId." };
      }
      const sessionId = idCheck.value;
      const cur = await Effect.runPromise(store.pairingMachine.get());
      if (!Pairing.enabled(cur, { type: "approvePairing", sessionId, humanConfirmed: true })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Cannot approve pairing session ${sessionId}.` };
      }
      if (rightsOfPairing(store.dataDir, sessionId) === undefined) {
        return { ok: false, status: 409, error: "action_rejected", message: "This question is not open any more. Let the agent ask again." };
      }
      await Effect.runPromise(store.pairingMachine.send({ type: "approvePairing", sessionId, humanConfirmed: true }));
      appendAudit(session, "pairing", `Human approved pairing ${sessionId}`, "Human Operator", `Approved pairing ${sessionId}`);
      return { ok: true };
    }
    case "collectPairing": {
      const idCheck = readBoundedString(payload, "sessionId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty sessionId." };
      }
      const sessionId = idCheck.value;
      const cur = await Effect.runPromise(store.pairingMachine.get());
      const tokenId = `tok-${randomOpaqueToken(8).slice(0, 10)}`;
      const rawToken = `bbx_${randomOpaqueToken(32)}`;
      const tokenHash = sha256Hex(rawToken);
      const ev = Pairing.parseEvent({
        type: "collectPairing",
        sessionId,
        tokenId,
        tokenHash,
        secretToken: `sha256:${tokenHash}`,
        tokenExpiresAt: cur.clock + Pairing.connectedSeconds,
      });
      if (ev === undefined || ev.type !== "collectPairing" || !Pairing.enabled(cur, ev)) {
        return { ok: false, status: 409, error: "action_rejected", message: `Cannot collect token for pairing session ${sessionId}.` };
      }
      await Effect.runPromise(store.pairingMachine.send(ev));
      appendAudit(session, "pairing", `Collected pairing token ${tokenId}`, "Pairing Vault", `Token ${tokenId} active`);
      return { ok: true, issuedToken: { tokenId, bearerToken: rawToken } };
    }
    case "revokePairing": {
      const idCheck = readBoundedString(payload, "sessionId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty sessionId." };
      }
      const sessionId = idCheck.value;
      const cur = await Effect.runPromise(store.pairingMachine.get());
      if (!Pairing.enabled(cur, { type: "revokePairing", sessionId })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Cannot revoke pairing session ${sessionId}.` };
      }
      await Effect.runPromise(store.pairingMachine.send({ type: "revokePairing", sessionId }));
      appendAudit(session, "pairing", `Revoked pairing ${sessionId}`, "Human Operator", `Revoked pairing ${sessionId}`);
      return { ok: true };
    }
    case "revokeToken": {
      const idCheck = readBoundedString(payload, "tokenId", MAX_ID_LEN);
      if (!idCheck.ok || idCheck.value === "") {
        return { ok: false, status: 400, error: "invalid_payload", message: "Expected non-empty tokenId." };
      }
      const tokenId = idCheck.value;
      const cur = await Effect.runPromise(store.pairingMachine.get());
      if (!Pairing.enabled(cur, { type: "revokeToken", tokenId })) {
        return { ok: false, status: 409, error: "action_rejected", message: `Cannot revoke token ${tokenId}.` };
      }
      await Effect.runPromise(store.pairingMachine.send({ type: "revokeToken", tokenId }));
      appendAudit(session, "pairing", `Revoked capability token ${tokenId}`, "Human Operator", `Revoked token ${tokenId}`);
      return { ok: true };
    }
    default:
      return { ok: false, status: 400, error: "unknown_action", message: `Unknown console action "${action}".` };
  }
}

async function handleAction(
  store: BlueboxStoreHandle,
  voiceClient: VoiceClient,
  relayHub: ChatRelayHub,
  controls: CallControls,
  session: ConsoleSessionState,
  action: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): Promise<ActionOutcome> {
  const policyOutcome = await handlePolicyAction(store, controls, session, action, payload);
  if (policyOutcome !== undefined) {
    return policyOutcome;
  }
  const callOutcome = await handleCallAction(store, voiceClient, relayHub, controls, session, action, payload);
  if (callOutcome !== undefined) {
    return callOutcome;
  }
  return handleVoiceAndPairingAction(store, voiceClient, session, action, payload);
}

export function createLiveConsoleApiHandler(options: {
  readonly store: BlueboxStoreHandle;
  readonly voiceClient: VoiceClient;
  readonly relayHub: ChatRelayHub;
  readonly approvals?: ApprovalDesk;
  readonly transports?: Partial<Readonly<Record<Call.CallMode, CallTransport>>>;
  readonly getBaseUrl: () => string;
  readonly home?: HomeCalls;
  readonly errands?: Errands;
  readonly apps?: AiApps;
  readonly link?: { readonly view: () => OwnLinkView | null; readonly switchOff: () => Promise<string> };
}): (request: RawHttpRequest) => Promise<HttpResponseSpec | undefined> {
  const session: ConsoleSessionState = {
    counter: 0,
    lastNotice: "",
    awaitingReply: new Set(),
    auditEvents: [],
  };
  const consoleKey = loadConsoleKey(options.store.dataDir);
  const approvals = options.approvals ?? approvalDeskOf({}, options.store);
  const { home } = options;
  const orchestrator = createCallOrchestrator({
    store: options.store,
    relayHub: options.relayHub,
    approvals,
    transports: options.transports ?? createCliTransports(options.store.dataDir, options.voiceClient),
  });
  const controls: CallControls = {
    approvals,
    ...(home ? { home, errands: options.errands ?? createErrands({ store: options.store, home, approvals, orchestrator }) } : {}),
    orchestrator,
  };
  const macSignIn = home === undefined ? undefined : createMacSignIn(home);
  const { errands } = controls;
  const past = createPastCalls({
    store: options.store,
    errands: () => errands?.view() ?? [],
    end: (callId) => endCall(options.store, session, controls, callId, { kill: true }),
    forgotten: (callId) => {
      errands?.forgetWith(callId);
      session.awaitingReply.delete(callId);
    },
    allForgotten: () => {
      session.auditEvents.length = 0;
      appendAudit(session, "call", "Deleted all calls and every word of them", "Human Operator", "Deleted all calls");
    },
  });
  const voices = createVoicesAtHome({ dataDir: options.store.dataDir, approvals });

  return async (request) => {
    if (!request.pathname.startsWith("/api/console/")) return undefined;
    if (macSignIn !== undefined && request.pathname === SIGNED_IN_ROUTE && request.method === "GET") return macSignIn.finish(request);
    const refusal = refuseConsoleRequest(request, consoleKey);
    if (refusal) return refusal;

    if (home !== undefined && request.pathname === "/api/console/key") {
      if (request.method === "GET") return consoleJson(200, await home.account());
      if (request.method === "DELETE") return consoleJson(200, await home.forgetKey());
      if (request.method === "POST") {
        const saved = await home.saveKey(readString(tryParseJsonRecord(request.rawBody), "key"));
        return saved.ok ? consoleJson(200, saved.gives) : consoleJson(400, saved);
      }
    }
    if (home !== undefined && request.pathname === "/api/console/test-call" && request.method === "POST") {
      const test = await home.testCall();
      return test.ok ? consoleJson(200, test.gives) : consoleJson(409, test);
    }

    if (macSignIn !== undefined && request.pathname === "/api/console/key/start" && request.method === "POST") {
      return consoleJson(200, macSignIn.start(request.headers.host ?? ""));
    }
    const answered = await controls.errands?.answer(request.method, request.pathname.slice("/api/console/".length), tryParseJsonRecord(request.rawBody));
    if (answered !== undefined) return answered.ok ? consoleJson(200, answered.gives) : consoleJson(409, answered);

    const route = request.pathname.slice("/api/console/".length);
    const kept = await (past.answer(request.method, route, request.searchParams) ??
      voices.answer(request.method, route, tryParseJsonRecord(request.rawBody)) ??
      (route === "apps" && ["GET", "POST", "DELETE"].includes(request.method) ? options.apps?.answer(request.method, tryParseJsonRecord(request.rawBody)) : undefined) ??
      (request.method === "GET" && route === "account" ? lookAtAccount(options.store.dataDir) : undefined));
    if (kept !== undefined) return kept.ok ? consoleJson(200, kept.gives) : consoleJson(kept.error === "not_found" ? 404 : 409, kept);

    if (request.pathname === "/api/console/find" && request.method === "POST") {
      const found = await findPlaces(options.store.dataDir, tryParseJsonRecord(request.rawBody));
      return found.ok ? consoleJson(200, found.gives) : consoleJson(409, found);
    }

    if (request.pathname === "/api/console/setup" && request.method === "GET") {
      const report = await inspectSetupStatus(options.store.dataDir, options.voiceClient);
      return consoleJson(200, report);
    }

    if (request.pathname === "/api/console/setup/open" && request.method === "POST") {
      const parsed = tryParseJsonRecord(request.rawBody);
      const paneRaw = typeof parsed?.pane === "string" ? parsed.pane.trim().toLowerCase() : "";
      if (
        paneRaw !== "accessibility" &&
        paneRaw !== "contacts" &&
        paneRaw !== "microphone" &&
        paneRaw !== "audio" &&
        paneRaw !== "reveal-helper"
      ) {
        return consoleJson(400, {
          ok: false,
          error: "invalid_pane",
          message: "Use accessibility, contacts, microphone, audio, or reveal-helper.",
        });
      }
      const opened = openMacSystemSettingsPane(paneRaw, options.store.dataDir);
      const report = await inspectSetupStatus(options.store.dataDir, options.voiceClient, { bypassCache: true });
      return consoleJson(200, { opened, report });
    }

    if (request.pathname === "/api/console/snapshot" && request.method === "GET") {
      const snapshot = await buildLiveSnapshot(
        options.store,
        options.voiceClient,
        options.relayHub,
        options.getBaseUrl(),
        session,
        options.link?.view() ?? null,
        controls.errands,
      );
      return consoleJson(200, snapshot);
    }

    if (request.pathname === "/api/console/action" && request.method === "POST") {
      const parsed = tryParseJsonRecord(request.rawBody);
      if (!parsed || typeof parsed.action !== "string" || parsed.action.trim() === "") {
        return consoleJson(400, {
          ok: false,
          error: "invalid_request",
          message: "Expected JSON body with non-empty action.",
        });
      }
      const action = parsed.action.trim();
      const switchOff = action === "switchOffLink" ? options.link?.switchOff : undefined;
      if (switchOff !== undefined) session.lastNotice = await switchOff();
      const outcome =
        switchOff === undefined
          ? await handleAction(
              options.store,
              options.voiceClient,
              options.relayHub,
              controls,
              session,
              action,
              isRecord(parsed.payload) ? parsed.payload : undefined,
            )
          : { ok: true as const };
      if (!outcome.ok) {
        return consoleJson(outcome.status, outcome);
      }
      const snapshot = await buildLiveSnapshot(
        options.store,
        options.voiceClient,
        options.relayHub,
        options.getBaseUrl(),
        session,
        options.link?.view() ?? null,
        controls.errands,
      );
      return consoleJson(200, { ...snapshot, ...(outcome.issuedToken ? { issuedToken: outcome.issuedToken } : {}) });
    }

    return undefined;
  };
}
