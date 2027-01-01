import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import {
  Call,
  DEFAULT_VOICE_ID,
  normalizePhoneNumber,
  timingSafeEqualStrings,
} from "@bluebox/core";
import type { HttpResponseSpec, RawHttpRequest } from "@bluebox/mcp";
import { CARRIER_STILL_ON_THE_LINE, type BlueboxStoreHandle, type ChatRelayHub } from "@bluebox/phone";
import type { VoiceClient } from "@bluebox/voice";
import { Duration, Effect } from "effect";
import { WebSocket, WebSocketServer } from "ws";
import {
  TOO_LONG_GOODBYE,
  TOO_LONG_MESSAGE,
  TOO_LONG_OUTCOME,
  endLiveCallRecord,
  ensureLiveCallRecord,
  watchCallStop,
} from "./context.ts";
import { readCallerName, sayOnlyWhoItIs, type FirstWords } from "./first-words.ts";
import type { HostedCall } from "./hosted-call.ts";
import { createPhoneConversation } from "./phone-line.ts";

export interface TwimlOptions {
  readonly streamUrl: string;
  readonly callId: string;
  readonly voiceId?: string;
  readonly objective?: string;
}

export interface TelephonyStreamHandlerOptions {
  readonly store: BlueboxStoreHandle;
  readonly voiceClient: VoiceClient;
  readonly relayHub: ChatRelayHub;
  readonly openHosted?: (voiceId: string, first: FirstWords, goodbyes: readonly string[]) => Promise<HostedCall>;
  readonly getBaseUrl: () => string;
  readonly webhookSecret?: string;
  readonly twilioAuthToken?: string;
  readonly telnyxPublicKey?: string;
  readonly telnyxApiKey?: string;
  readonly carrierFetch?: typeof fetch;
  readonly onEvent?: (line: string) => void;
}

const UNKNOWN_NUMBER = "unknown number";
const MAX_CALL_ID_LEN = 96;
const MAX_VOICE_ID_LEN = 64;
const MAX_OBJECTIVE_LEN = 400;
const MAX_TELEPHONY_WS_PAYLOAD = 64 * 1024;
const MAX_TELEPHONY_WS_SESSIONS = 8;
const MAX_AUTHORIZED_STREAMS = 64;
const STREAM_TOKEN_TTL_MS = 300_000;
const TELNYX_REPLAY_WINDOW_SEC = 300;
const CARRIER_HANG_UP_TIMEOUT_MS = 3000;
const CARRIER_HANG_UP_WAITS_MS = [500, 1000, 2000, 4000, 8000];
const STREAM_CLOSE_GRACE_MS = 300;
const LINE_BYTES_PER_MS = 8;
const GOODBYE_TAIL_MS = 500;
const SHUTDOWN_HANG_UP_BUDGET_MS = 3000;
const CARRIER_ALREADY_OVER = /"code":\s*"?(21220|90018)"?/;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function stripIllegalXmlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code !== 0x7f)
    ) {
      out += raw[i] ?? "";
    }
  }
  return out;
}

function escapeXml(raw: string): string {
  return stripIllegalXmlChars(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeCallId(raw: string | undefined, fallback: string): string {
  const cleaned = stripIllegalXmlChars(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9._:@-]/g, "")
    .slice(0, MAX_CALL_ID_LEN);
  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeVoiceId(raw: string | undefined): string {
  const cleaned = stripIllegalXmlChars(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, MAX_VOICE_ID_LEN);
  return cleaned.length > 0 ? cleaned : DEFAULT_VOICE_ID;
}

function sanitizeObjective(raw: string | undefined, fallback: string): string {
  const cleaned = stripIllegalXmlChars(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_OBJECTIVE_LEN);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function buildStreamXml(carrier: "twiml" | "texml", options: TwimlOptions): string {
  const objective = sanitizeObjective(
    options.objective,
    "Hold a helpful, natural local-voice phone conversation.",
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Connect>",
    `    <Stream url="${escapeXml(options.streamUrl)}"${carrier === "texml" ? ' bidirectionalMode="rtp" bidirectionalCodec="PCMU"' : ""}>`,
    `      <Parameter name="callId" value="${escapeXml(sanitizeCallId(options.callId, "carrier-call"))}" />`,
    `      <Parameter name="voiceId" value="${escapeXml(sanitizeVoiceId(options.voiceId))}" />`,
    `      <Parameter name="objective" value="${escapeXml(objective)}" />`,
    "    </Stream>",
    "  </Connect>",
    "  <Hangup />",
    "</Response>",
  ].join("\n");
}

export function computeTwilioWebhookSignature(
  authToken: string,
  fullUrl: string,
  formParams?: Readonly<Record<string, string>>,
): string {
  let payload = fullUrl;
  if (formParams) {
    for (const key of Object.keys(formParams).sort()) {
      payload += `${key}${formParams[key] ?? ""}`;
    }
  }
  return crypto.createHmac("sha1", authToken).update(payload, "utf8").digest("base64");
}

function parseFormRecord(rawBody: string): Record<string, string> {
  const record: Record<string, string> = {};
  if (rawBody.trim() === "") return record;
  const params = new URLSearchParams(rawBody);
  params.forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function verifyTelnyxSignature(
  publicKeyRaw: string,
  signatureB64: string,
  timestampRaw: string,
  rawBody: string,
): boolean {
  const ts = Number.parseInt(timestampRaw.trim(), 10);
  if (!Number.isFinite(ts)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > TELNYX_REPLAY_WINDOW_SEC) return false;
  try {
    const keyObj = publicKeyRaw.includes("BEGIN PUBLIC KEY")
      ? crypto.createPublicKey(publicKeyRaw)
      : crypto.createPublicKey({
          key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyRaw, "base64")]),
          format: "der",
          type: "spki",
        });
    const sig = Buffer.from(signatureB64.trim(), "base64");
    const signedBytes = Buffer.from(`${timestampRaw.trim()}|${rawBody}`, "utf8");
    return crypto.verify(null, signedBytes, keyObj, sig);
  } catch {
    return false;
  }
}

interface TwilioWireMessage {
  readonly event?: string;
  readonly streamSid?: string;
  readonly stream_id?: string;
  readonly start?: {
    readonly streamSid?: string;
    readonly stream_id?: string;
    readonly accountSid?: string;
    readonly callSid?: string;
    readonly call_control_id?: string;
    readonly customParameters?: Readonly<Record<string, unknown>>;
    readonly custom_parameters?: Readonly<Record<string, unknown>>;
  };
  readonly media?: {
    readonly payload?: string;
    readonly track?: string;
  };
}

interface AuthorizedStreamGrant {
  readonly callId: string;
  readonly otherParty: string;
  readonly isOurCall: boolean;
  readonly voiceId: string;
  readonly objective: string;
  readonly expiresAt: number;
  readonly allowParamOverride: boolean;
  readonly startedAfterStop: string;
}

function readBearerHeader(rawHeader: string | undefined): string {
  if (!rawHeader) return "";
  const match = /^Bearer\s+(.+)$/i.exec(rawHeader.trim());
  return match?.[1]?.trim() ?? "";
}

function extractRequestToken(
  headers: Readonly<Record<string, string | undefined>> | undefined,
  searchParams: Readonly<Record<string, string>>,
): string {
  const fromHeader = headers?.["x-bluebox-telephony-token"]?.trim();
  if (fromHeader) return fromHeader;
  const bearer = readBearerHeader(headers?.authorization);
  if (bearer) return bearer;
  return searchParams.token?.trim() ?? "";
}

function rejectUpgradeSocket(socket: Duplex, statusLine: string): true {
  if (!socket.destroyed) {
    socket.write(`HTTP/1.1 ${statusLine}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  }
  return true;
}

function firstHeaderValue(raw: string | readonly string[] | undefined): string | undefined {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const first: unknown = raw[0];
    return typeof first === "string" ? first : undefined;
  }
  return undefined;
}

function parseOriginOrEmpty(rawUrl: string): string {
  try {
    return new URL(rawUrl).origin.toLowerCase();
  } catch {
    return "";
  }
}

function twilioAuthTokenIn(options: TelephonyStreamHandlerOptions): string {
  return (options.twilioAuthToken ?? process.env.TWILIO_AUTH_TOKEN ?? "").trim();
}

function telnyxApiKeyIn(options: TelephonyStreamHandlerOptions): string {
  return (options.telnyxApiKey ?? process.env.TELNYX_API_KEY ?? "").trim();
}

function describeStillOnTheLine(
  start: NonNullable<TwilioWireMessage["start"]>,
  options: TelephonyStreamHandlerOptions,
): string {
  const missing =
    start.call_control_id && telnyxApiKeyIn(options) === ""
      ? "TELNYX_API_KEY"
      : start.callSid && twilioAuthTokenIn(options) === ""
        ? "TWILIO_AUTH_TOKEN"
        : undefined;
  return missing === undefined
    ? CARRIER_STILL_ON_THE_LINE
    : `${CARRIER_STILL_ON_THE_LINE} Bluebox can hang up such a call only with ${missing}: put it into the .env file in the folder of Bluebox and start Bluebox again.`;
}

interface CarrierHangUp {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

function carrierHangUpRequest(
  start: NonNullable<TwilioWireMessage["start"]>,
  options: TelephonyStreamHandlerOptions,
): CarrierHangUp | undefined {
  const twilioToken = twilioAuthTokenIn(options);
  if (start.accountSid && start.callSid && twilioToken !== "") {
    return {
      url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(start.accountSid)}/Calls/${encodeURIComponent(start.callSid)}.json`,
      headers: {
        authorization: `Basic ${Buffer.from(`${start.accountSid}:${twilioToken}`, "utf8").toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "Status=completed",
    };
  }
  const telnyxKey = telnyxApiKeyIn(options);
  if (start.call_control_id && telnyxKey !== "") {
    return {
      url: `https://api.telnyx.com/v2/calls/${encodeURIComponent(start.call_control_id)}/actions/hangup`,
      headers: { authorization: `Bearer ${telnyxKey}`, "content-type": "application/json" },
      body: "{}",
    };
  }
  return undefined;
}

async function askCarrierToHangUp(request: CarrierHangUp, carrierFetch: typeof fetch): Promise<boolean> {
  try {
    const res = await carrierFetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      redirect: "error",
      signal: AbortSignal.timeout(CARRIER_HANG_UP_TIMEOUT_MS),
    });
    return res.ok || CARRIER_ALREADY_OVER.test(await res.text());
  } catch {
    return false;
  }
}

function createStreamCallRow(
  store: BlueboxStoreHandle,
  describe: () => Parameters<typeof ensureLiveCallRecord>[1],
) {
  let created = false;
  let work: Promise<void> = Promise.resolve();
  const start = (): Promise<void> => {
    if (created) return work;
    created = true;
    work = work.then(() => ensureLiveCallRecord(store, { ...describe(), status: "CallLive" }));
    return work;
  };
  const end = (how: {
    readonly status: "CallCompleted" | "CallFailed" | "CallKilled";
    readonly outcome: string;
    readonly unconfirmed: boolean;
  }): Promise<void> => {
    void start();
    work = work.then(() => endLiveCallRecord(store, { ...describe(), ...how }));
    return work;
  };
  return { isCreated: () => created, start, end };
}

function attachTelephonySocket(
  ws: WebSocket,
  grant: AuthorizedStreamGrant,
  options: TelephonyStreamHandlerOptions,
  activeSockets: Map<WebSocket, (reason: string) => Promise<void>>,
  takeCallId: (ws: WebSocket, wanted: string) => string,
): void {
  const call = { callId: takeCallId(ws, grant.callId), voiceId: grant.voiceId, objective: grant.objective };
  let streamSid = "";
  let remoteCallId = "";
  let isTelnyx = false;
  let hangUpRequest: CarrierHangUp | undefined;
  let stillOnTheLine = CARRIER_STILL_ON_THE_LINE;
  let hangingUp: Promise<void> | undefined;
  let heardOutAt = 0;
  let overOutcome = "completed";

  const isOpen = () => hangingUp === undefined && ws.readyState === WebSocket.OPEN;

  const row = createStreamCallRow(options.store, () => ({
    ...call,
    destination: grant.otherParty,
    mode: "Carrier",
    transport: "carrier-stream",
    remoteCallId,
    turnCount: conversation.turnCount(),
  }));

  const { openHosted } = options;
  const first = sayOnlyWhoItIs(grant.isOurCall ? readCallerName(options.store.dataDir) : "");
  const untilHeardOut = () =>
    Effect.runPromise(Effect.sleep(Duration.millis(Math.max(0, heardOutAt - Date.now()) + GOODBYE_TAIL_MS)));

  const conversation = createPhoneConversation({
    store: options.store,
    voiceClient: options.voiceClient,
    ...(openHosted ? { openHosted: () => openHosted(call.voiceId, first, [TOO_LONG_GOODBYE]) } : {}),
    first,
    relayHub: options.relayHub,
    call,
    isOpen,
    onOpen: row.start,
    onTrouble: (reason) => options.onEvent?.(`[bluebox] ${call.callId}: ${reason}`),
    giveUp: (trouble, wordsAreOnTheLine = false) => {
      void (wordsAreOnTheLine ? untilHeardOut() : Promise.resolve()).then(() => hangUp("the call could not go on", trouble));
    },
    onGoodbye: () => {
      void untilHeardOut().then(() => hangUp("goodbye"));
    },
    sendAudio: (ulaw) => {
      heardOutAt = Math.max(heardOutAt, Date.now()) + ulaw.length / LINE_BYTES_PER_MS;
      for (let offset = 0; offset < ulaw.length && isOpen(); offset += 160) {
        const payload = Buffer.from(ulaw.subarray(offset, offset + 160)).toString("base64");
        ws.send(JSON.stringify({ event: "media", streamSid, media: { payload } }));
      }
      if (isOpen()) {
        ws.send(JSON.stringify({ event: "mark", streamSid, mark: { name: `turn-${String(conversation.turnCount())}` } }));
      }
    },
  });

  const closeCarrierLine = async (): Promise<boolean> => {
    if (hangUpRequest === undefined) return !grant.allowParamOverride && !isTelnyx;
    for (const waitMs of [0, ...CARRIER_HANG_UP_WAITS_MS]) {
      await Effect.runPromise(Effect.sleep(Duration.millis(waitMs)));
      if (await askCarrierToHangUp(hangUpRequest, options.carrierFetch ?? fetch)) return true;
      options.onEvent?.(`[bluebox] ${call.callId}: ${CARRIER_STILL_ON_THE_LINE} Trying again.`);
    }
    return false;
  };

  const hangUp = (reason: string, trouble = ""): Promise<void> => {
    hangingUp ??= (async () => {
      options.onEvent?.(`[bluebox] Hanging up ${call.callId} (${reason}).`);
      conversation.forgetSpeech();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ event: "clear", streamSid }));
      }
      if (trouble === "") ws.close(1000, "call stopped");
      else ws.close(1011, "Bluebox could not answer");
      void Effect.runPromise(Effect.sleep(Duration.millis(STREAM_CLOSE_GRACE_MS))).then(() => ws.terminate());
      const confirmed = await closeCarrierLine();
      if (!confirmed) options.onEvent?.(`[bluebox] ${call.callId}: ${stillOnTheLine}`);
      await row.end({
        status: trouble !== "" ? "CallFailed" : reason === "goodbye" ? "CallCompleted" : "CallKilled",
        outcome: confirmed ? trouble || (reason === "goodbye" ? overOutcome : `stopped: ${reason}`) : stillOnTheLine,
        unconfirmed: !confirmed,
      });
    })();
    return hangingUp;
  };

  activeSockets.set(ws, hangUp);
  const stopWatching = watchCallStop(options.store, () => call.callId, (signal) => {
    void hangUp(signal.reason);
  }, {
    sayGoodbye: () => {
      if (!isOpen()) return;
      options.onEvent?.(`[bluebox] ${call.callId}: ${TOO_LONG_MESSAGE}`);
      overOutcome = TOO_LONG_OUTCOME;
      conversation.sayGoodbye(TOO_LONG_GOODBYE);
    },
    hangUp: () => void hangUp("goodbye"),
  });

  const endCall = () => {
    conversation.forgetSpeech();
    if (row.isCreated() && hangingUp === undefined) {
      void row.end({ status: "CallCompleted", outcome: "completed", unconfirmed: false }).catch(() => undefined);
    }
  };

  const cleanupSocket = () => {
    stopWatching();
    activeSockets.delete(ws);
    conversation.close();
    void Effect.runPromise(options.relayHub.cancelCallTurns(call.callId)).catch(() => undefined);
    endCall();
  };

  ws.on("error", cleanupSocket);
  ws.on("close", cleanupSocket);

  ws.on("message", (raw) => {
    let msg: TwilioWireMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : Buffer.from(raw as Buffer).toString("utf8")) as TwilioWireMessage;
    } catch {
      return;
    }
    if (msg.event === "start") {
      const rawSid = msg.start?.streamSid ?? msg.start?.stream_id ?? msg.streamSid ?? msg.stream_id;
      if (typeof rawSid === "string" && rawSid.trim() !== "") {
        streamSid = sanitizeCallId(rawSid, streamSid);
      }
      if (grant.allowParamOverride && !row.isCreated()) {
        const params = msg.start?.customParameters ?? msg.start?.custom_parameters ?? {};
        const pCallId = typeof params.callId === "string" ? params.callId : undefined;
        const pVoiceId = typeof params.voiceId === "string" ? params.voiceId : undefined;
        const pObjective = typeof params.objective === "string" ? params.objective : undefined;
        call.callId = takeCallId(ws, sanitizeCallId(pCallId ?? msg.start?.callSid ?? msg.start?.call_control_id, call.callId));
        call.voiceId = sanitizeVoiceId(pVoiceId ?? call.voiceId);
        call.objective = sanitizeObjective(pObjective, call.objective);
      }
      remoteCallId = msg.start?.callSid ?? msg.start?.call_control_id ?? "";
      isTelnyx = msg.start?.call_control_id !== undefined;
      hangUpRequest = carrierHangUpRequest(msg.start ?? {}, options);
      stillOnTheLine = describeStillOnTheLine(msg.start ?? {}, options);
      if (hangingUp === undefined) conversation.open();
      return;
    }
    if (msg.event === "media" && typeof msg.media?.payload === "string") {
      if (msg.media.payload.length <= 32_768) {
        conversation.hear(Buffer.from(msg.media.payload, "base64"));
      }
      return;
    }
    if (msg.event === "stop") endCall();
  });
}

export function createTelephonyStreamHandler(options: TelephonyStreamHandlerOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_TELEPHONY_WS_PAYLOAD });
  const signingKey = crypto.randomBytes(32);
  const authorizedStreams = new Map<string, AuthorizedStreamGrant>();
  const activeSockets = new Map<WebSocket, (reason: string) => Promise<void>>();
  const callIds = new Map<WebSocket, string>();
  const takeCallId = (ws: WebSocket, wanted: string): string => {
    const isTaken = (id: string) => {
      if ([...callIds].some(([other, taken]) => other !== ws && taken === id)) return true;
      const record = Effect.runSync(options.store.getCallRecord(id));
      return record !== undefined && record.endedAt === undefined && Call.isRunningCall(record.status);
    };
    let id = wanted;
    for (let next = 2; isTaken(id); next += 1) id = `${wanted}-${String(next)}`;
    if (!callIds.has(ws)) ws.on("close", () => callIds.delete(ws));
    callIds.set(ws, id);
    return id;
  };

  const getSharedSecret = (): string =>
    (options.webhookSecret ?? process.env.BLUEBOX_TELEPHONY_SECRET ?? "").trim();
  const getTelnyxPublicKey = (): string =>
    (options.telnyxPublicKey ?? process.env.TELNYX_PUBLIC_KEY ?? "").trim();

  const pruneExpiredStreams = (now: number) => {
    for (const [id, grant] of authorizedStreams) {
      if (grant.expiresAt <= now) {
        authorizedStreams.delete(id);
      }
    }
    while (authorizedStreams.size >= MAX_AUTHORIZED_STREAMS) {
      const oldest = authorizedStreams.keys().next().value;
      if (oldest === undefined) break;
      authorizedStreams.delete(oldest);
    }
  };

  const mintStreamToken = (grant: Pick<AuthorizedStreamGrant, "callId" | "otherParty" | "isOurCall" | "voiceId" | "objective">): string => {
    const now = Date.now();
    pruneExpiredStreams(now);
    const id = crypto.randomBytes(16).toString("base64url");
    const sig = crypto.createHmac("sha256", signingKey).update(id, "utf8").digest("base64url");
    authorizedStreams.set(id, {
      ...grant,
      expiresAt: now + STREAM_TOKEN_TTL_MS,
      allowParamOverride: false,
      startedAfterStop: options.store.lastStop(),
    });
    return `${id}.${sig}`;
  };

  const consumeStreamToken = (token: string): AuthorizedStreamGrant | undefined => {
    const dot = token.indexOf(".");
    if (dot <= 0 || dot >= token.length - 1) return undefined;
    const id = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = crypto.createHmac("sha256", signingKey).update(id, "utf8").digest("base64url");
    if (!timingSafeEqualStrings(sig, expected)) return undefined;
    const grant = authorizedStreams.get(id);
    if (!grant) return undefined;
    authorizedStreams.delete(id);
    if (grant.expiresAt <= Date.now()) return undefined;
    return grant;
  };

  const isAuthorizedWebhook = (
    request: Pick<RawHttpRequest, "pathname" | "searchParams"> &
      Partial<Pick<RawHttpRequest, "method" | "headers" | "rawBody" | "url">>,
  ): boolean => {
    const sharedSecret = getSharedSecret();
    const providedToken = extractRequestToken(request.headers, request.searchParams);
    if (sharedSecret !== "" && providedToken !== "" && timingSafeEqualStrings(providedToken, sharedSecret)) {
      return true;
    }

    const twilioSig = request.headers?.["x-twilio-signature"]?.trim() ?? "";
    const twilioToken = twilioAuthTokenIn(options);
    if (twilioSig !== "" && twilioToken !== "") {
      const baseUrl = options.getBaseUrl().replace(/\/+$/, "");
      const relUrl = request.url && request.url.startsWith("/") ? request.url : request.pathname;
      const fullUrl = `${baseUrl}${relUrl}`;
      const formParams =
        (request.method ?? "GET").toUpperCase() === "POST" &&
        (request.headers?.["content-type"] ?? "").toLowerCase().includes("application/x-www-form-urlencoded")
          ? parseFormRecord(request.rawBody ?? "")
          : undefined;
      const expected = computeTwilioWebhookSignature(twilioToken, fullUrl, formParams);
      if (timingSafeEqualStrings(twilioSig, expected)) {
        return true;
      }
    }

    const telnyxSig = request.headers?.["telnyx-signature-ed25519"]?.trim() ?? "";
    const telnyxTs = request.headers?.["telnyx-timestamp"]?.trim() ?? "";
    const telnyxKey = getTelnyxPublicKey();
    if (telnyxSig !== "" && telnyxTs !== "" && telnyxKey !== "") {
      if (verifyTelnyxSignature(telnyxKey, telnyxSig, telnyxTs, request.rawBody ?? "")) {
        return true;
      }
    }

    return false;
  };

  const handleHttp = (
    request: Pick<RawHttpRequest, "pathname" | "searchParams"> &
      Partial<Pick<RawHttpRequest, "method" | "headers" | "rawBody" | "url">>,
  ): HttpResponseSpec | undefined => {
    if (request.pathname !== "/api/telephony/twiml" && request.pathname !== "/api/telephony/texml") return undefined;
    const method = (request.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "POST") {
      return {
        status: 405,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          allow: "GET, POST",
        },
        body: JSON.stringify({ error: "method_not_allowed", message: "Use GET or POST for telephony webhooks." }),
      };
    }
    if (!isAuthorizedWebhook(request)) {
      return {
        status: 401,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
        body: JSON.stringify({
          error: "unauthorized",
          message: "Valid Twilio/Telnyx webhook signature or BLUEBOX_TELEPHONY_SECRET required.",
        }),
      };
    }
    const xmlHeaders = {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    };
    const baseUrl = options.getBaseUrl().replace(/\/+$/, "");
    const callId = sanitizeCallId(request.searchParams.callId, `carrier-${String(Date.now()).slice(-6)}`);
    const voiceId = sanitizeVoiceId(request.searchParams.voiceId);
    const objective = sanitizeObjective(
      request.searchParams.objective,
      "Handle an automated Bluebox local-voice phone call.",
    );
    const form = method === "POST" ? parseFormRecord(request.rawBody ?? "") : request.searchParams;
    const isOurCall = form.Direction?.startsWith("outbound") === true;
    const otherParty = normalizePhoneNumber((isOurCall ? form.To : form.From) ?? "") ?? UNKNOWN_NUMBER;
    const streamToken = mintStreamToken({ callId, otherParty, isOurCall, voiceId, objective });
    const wsUrl = `${baseUrl.replace(/^http/i, "ws")}/api/telephony/stream?token=${encodeURIComponent(streamToken)}`;
    const carrier = request.pathname === "/api/telephony/texml" ? "texml" : "twiml";
    return {
      status: 200,
      headers: xmlHeaders,
      body: buildStreamXml(carrier, { streamUrl: wsUrl, callId, voiceId, objective }),
    };
  };

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      return false;
    }
    if (parsedUrl.pathname !== "/api/telephony/stream") return false;

    const originHeader = req.headers.origin;
    if (typeof originHeader === "string" && originHeader.trim() !== "") {
      const allowedOrigin = parseOriginOrEmpty(options.getBaseUrl());
      if (originHeader.trim().toLowerCase() !== allowedOrigin) {
        return rejectUpgradeSocket(socket, "403 Forbidden");
      }
    }

    const searchRecord: Record<string, string> = {};
    parsedUrl.searchParams.forEach((value, key) => {
      searchRecord[key] = value;
    });
    const reqHeaders: Record<string, string | undefined> = {
      authorization: firstHeaderValue(req.headers.authorization),
      "x-bluebox-telephony-token": firstHeaderValue(req.headers["x-bluebox-telephony-token"]),
    };
    const token = extractRequestToken(reqHeaders, searchRecord);
    let grant = token !== "" ? consumeStreamToken(token) : undefined;
    if (!grant) {
      const sharedSecret = getSharedSecret();
      if (sharedSecret !== "" && token !== "" && timingSafeEqualStrings(token, sharedSecret)) {
        grant = {
          callId: `stream-${String(Date.now()).slice(-6)}`,
          otherParty: UNKNOWN_NUMBER,
          isOurCall: false,
          voiceId: DEFAULT_VOICE_ID,
          objective: "Hold a concise, helpful phone conversation.",
          expiresAt: Date.now() + STREAM_TOKEN_TTL_MS,
          allowParamOverride: true,
          startedAfterStop: options.store.lastStop(),
        };
      }
    }
    if (!grant) {
      return rejectUpgradeSocket(socket, "401 Unauthorized");
    }
    if (grant.startedAfterStop !== options.store.lastStop() || activeSockets.size >= MAX_TELEPHONY_WS_SESSIONS) {
      return rejectUpgradeSocket(socket, "503 Service Unavailable");
    }

    const verifiedGrant = grant;
    wss.handleUpgrade(req, socket, head, (ws) => attachTelephonySocket(ws, verifiedGrant, options, activeSockets, takeCallId));
    return true;
  };

  const close = async (): Promise<void> => {
    await Promise.race([
      Promise.allSettled([...activeSockets.values()].map((hangUp) => hangUp("Bluebox is shutting down"))),
      Effect.runPromise(Effect.sleep(Duration.millis(SHUTDOWN_HANG_UP_BUDGET_MS))),
    ]);
    activeSockets.clear();
    authorizedStreams.clear();
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  };

  return { handleHttp, handleUpgrade, close };
}
