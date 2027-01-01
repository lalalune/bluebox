import crypto from "node:crypto";
import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";
import os from "node:os";
import { DEFAULT_VOICE_ID, normalizePhoneNumber } from "@bluebox/core";
import {
  CARRIER_STILL_ON_THE_LINE,
  NOT_APPROVED_MESSAGE,
  takeApprovalToDial,
  type ApprovalDesk,
  type ApprovalSubject,
  type BlueboxStoreHandle,
} from "@bluebox/phone";
import type { VoiceClient } from "@bluebox/voice";
import { Duration, Effect, Fiber } from "effect";
import { chosenBrainUrl } from "./commands/brain.ts";
import {
  GENERAL_CALL_TASK,
  STOP_SIGNALS,
  TOO_LONG_GOODBYE,
  TOO_LONG_MESSAGE,
  TOO_LONG_OUTCOME,
  approveLiveDial,
  endLiveCallRecord,
  ensureLiveCallRecord,
  noteCalled,
  watchCallStop,
} from "./context.ts";
import { NO_NAME_MESSAGE, readCallerName, sayOnlyWhoItIs } from "./first-words.ts";
import type { HostedCall } from "./hosted-call.ts";
import { createPhoneConversation, type PhoneConversation } from "./phone-line.ts";
import type { CallerRelay } from "./relay.ts";

export interface SipParsedMessage {
  readonly isResponse: boolean;
  readonly statusCode: number;
  readonly method: string;
  readonly startLine: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface SipDigestChallenge {
  readonly realm: string;
  readonly nonce: string;
  readonly qop?: string;
  readonly opaque?: string;
  readonly algorithm?: string;
}

export interface SipDigestInput {
  readonly username: string;
  readonly password: string;
  readonly method: string;
  readonly uri: string;
  readonly challenge: SipDigestChallenge;
  readonly nc?: string;
  readonly cnonce?: string;
}

export interface SipCallOptions {
  readonly store: BlueboxStoreHandle;
  readonly voiceClient: VoiceClient;
  readonly hosted?: HostedCall;
  readonly callerName?: string;
  readonly onPlaced?: (callId: string) => void;
  readonly relayHub?: CallerRelay;
  readonly sipHost: string;
  readonly picked?: readonly string[];
  readonly unchanged?: () => boolean;
  readonly claim?: (placedAs: string) => boolean;
  readonly sipPort?: number;
  readonly sipUser: string;
  readonly sipPassword: string;
  readonly fromNumber: string;
  readonly toNumber: string;
  readonly voiceId?: string;
  readonly objective?: string;
  readonly holdMinutes?: number;
  readonly approvals: ApprovalDesk;
  readonly startedAfterStop?: string;
  readonly llmUrl?: string;
  readonly llmModel?: string;
  readonly answerTimeoutMs?: number;
  readonly finalAnswerTimeoutMs?: number;
  readonly onEvent?: (line: string) => void;
}

const DEFAULT_SIP_ANSWER_TIMEOUT_MS = 30_000;
const SILENT_FRAME = new Uint8Array(160).fill(0xff);
const FINAL_ANSWER_TIMEOUT_MS = 32_000;
const FIRST_HANG_UP_WAIT_MS = 300;
const LONGEST_HANG_UP_WAIT_MS = 4000;
const QUIET_HANG_UP_TRIES = 2;
const NEVER_ANSWERED_MESSAGE =
  "The phone company did not answer at all, so Bluebox cannot tell whether the phone rang. Check the other phone.";

function assertNoCrlf(value: string, field: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`Invalid SIP ${field}: control characters are not allowed.`);
  }
  return value;
}

function assertSafeSipHost(host: string): string {
  const trimmed = assertNoCrlf(host.trim(), "host");
  if (trimmed === "" || !/^[A-Za-z0-9.-]+$/.test(trimmed)) {
    throw new Error(`Invalid SIP host "${host}".`);
  }
  return trimmed;
}

function assertValidPort(port: number, field: string): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid SIP ${field}: ${String(port)}.`);
  }
  return port;
}

function escapeQuotedParam(value: string, field: string): string {
  return assertNoCrlf(value, field).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function digestHashHex(algorithm: "MD5" | "SHA-256", input: string): string {
  return crypto.createHash(algorithm === "SHA-256" ? "sha256" : "md5").update(input, "utf8").digest("hex");
}

function resolveDigestAlgorithm(raw: string | undefined): "MD5" | "SHA-256" {
  const normalized = (raw ?? "MD5").trim().toUpperCase();
  if (normalized === "MD5") return "MD5";
  if (normalized === "SHA-256" || normalized === "SHA256") return "SHA-256";
  throw new Error(`Unsupported SIP Digest algorithm "${raw ?? ""}".`);
}

function detectLocalIpv4(): string {
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }
  return "127.0.0.1";
}

function isValidIpv4(ip: string): boolean {
  if (net.isIPv4(ip)) {
    return ip !== "0.0.0.0";
  }
  return false;
}

export function parseSipMessage(raw: string): SipParsedMessage {
  const sepMatch = /\r?\n\r?\n/.exec(raw);
  const head = sepMatch ? raw.slice(0, sepMatch.index) : raw;
  const body = sepMatch ? raw.slice(sepMatch.index + sepMatch[0].length) : "";
  const lines = head.split(/\r?\n/);
  const startLine = (lines[0] ?? "").replace(/[\r\n\0]/g, "");
  const headers: Record<string, string> = {};
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).replace(/[\r\n\0]/g, "").trim();
    headers[key] = headers[key] ? `${headers[key]}, ${val}` : val;
  }
  const parts = startLine.split(/\s+/);
  const isResponse = (parts[0] ?? "").toUpperCase().startsWith("SIP/");
  const statusCode = isResponse ? Number.parseInt(parts[1] ?? "0", 10) || 0 : 0;
  const method = isResponse ? "" : (parts[0] ?? "").toUpperCase();
  return { isResponse, statusCode, method, startLine, headers, body };
}

export function parseDigestChallenge(header: string): SipDigestChallenge | undefined {
  if (/[\r\n\0]/.test(header)) return undefined;
  const cleaned = header.replace(/^Digest\s+/i, "");
  const params: Record<string, string> = {};
  const regex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^,\s]+))/g;
  let match = regex.exec(cleaned);
  while (match !== null) {
    const key = (match[1] ?? "").toLowerCase();
    const rawVal = match[2] !== undefined ? match[2].replace(/\\(.)/g, "$1") : (match[3] ?? "");
    if (/[\r\n\0]/.test(rawVal)) return undefined;
    params[key] = rawVal;
    match = regex.exec(cleaned);
  }
  if (!params.realm || !params.nonce) return undefined;
  return {
    realm: params.realm,
    nonce: params.nonce,
    ...(params.qop ? { qop: params.qop } : {}),
    ...(params.opaque ? { opaque: params.opaque } : {}),
    ...(params.algorithm ? { algorithm: params.algorithm } : {}),
  };
}

export function computeSipDigestAuth(input: SipDigestInput): string {
  const username = assertNoCrlf(input.username, "username");
  const method = assertNoCrlf(input.method, "method");
  const uri = assertNoCrlf(input.uri, "uri");
  const realm = assertNoCrlf(input.challenge.realm, "realm");
  const nonce = assertNoCrlf(input.challenge.nonce, "nonce");
  const algo = resolveDigestAlgorithm(input.challenge.algorithm);
  const ha1 = digestHashHex(algo, `${username}:${realm}:${input.password}`);
  const ha2 = digestHashHex(algo, `${method}:${uri}`);
  const useAuthQop =
    typeof input.challenge.qop === "string" &&
    input.challenge.qop.split(",").some((q) => q.trim().toLowerCase() === "auth");
  const nc = input.nc ?? "00000001";
  if (!/^[0-9a-fA-F]{8}$/.test(nc)) {
    throw new Error(`Invalid SIP Digest nc "${nc}".`);
  }
  const cnonce = assertNoCrlf(input.cnonce ?? crypto.randomBytes(8).toString("hex"), "cnonce");
  const response = useAuthQop
    ? digestHashHex(algo, `${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`)
    : digestHashHex(algo, `${ha1}:${nonce}:${ha2}`);
  const parts = [
    `username="${escapeQuotedParam(username, "username")}"`,
    `realm="${escapeQuotedParam(realm, "realm")}"`,
    `nonce="${escapeQuotedParam(nonce, "nonce")}"`,
    `uri="${escapeQuotedParam(uri, "uri")}"`,
    `response="${response}"`,
    `algorithm=${algo}`,
  ];
  if (useAuthQop) {
    parts.push("qop=auth", `nc=${nc}`, `cnonce="${escapeQuotedParam(cnonce, "cnonce")}"`);
  }
  if (input.challenge.opaque) {
    parts.push(`opaque="${escapeQuotedParam(input.challenge.opaque, "opaque")}"`);
  }
  return `Digest ${parts.join(", ")}`;
}

export function buildSdpOffer(localIp: string, rtpPort: number): string {
  const safeIp = assertSafeSipHost(localIp);
  const safePort = assertValidPort(rtpPort, "rtpPort");
  const sessId = String(Math.floor(Date.now() / 1000));
  return [
    "v=0",
    `o=bluebox ${sessId} ${sessId} IN IP4 ${safeIp}`,
    "s=Bluebox Voice OS",
    `c=IN IP4 ${safeIp}`,
    "t=0 0",
    `m=audio ${String(safePort)} RTP/AVP 0 101`,
    "a=rtpmap:0 PCMU/8000",
    "a=rtpmap:101 telephone-event/8000",
    "a=fmtp:101 0-15",
    "a=ptime:20",
    "a=sendrecv",
    "",
  ].join("\r\n");
}

export function parseSdpRemoteMedia(sdp: string): { readonly host: string; readonly port: number } | undefined {
  const lines = sdp.split(/\r?\n/);
  let host = "";
  let port = 0;
  for (const line of lines) {
    const cMatch = /^c=IN\s+IP4\s+([^\s/]+)/.exec(line);
    if (cMatch?.[1]) host = cMatch[1];
    const mMatch = /^m=audio\s+(\d+)\s+/.exec(line);
    if (mMatch?.[1]) port = Number.parseInt(mMatch[1], 10);
  }
  return isValidIpv4(host) && port >= 1 && port <= 65535 ? { host, port } : undefined;
}

export function buildSipRequest(params: {
  readonly method: "INVITE" | "ACK" | "BYE" | "CANCEL";
  readonly uri: string;
  readonly localIp: string;
  readonly localSipPort: number;
  readonly branch: string;
  readonly fromUri: string;
  readonly fromTag: string;
  readonly toUri: string;
  readonly toTag?: string;
  readonly routes?: readonly string[];
  readonly callId: string;
  readonly cseq: number;
  readonly authHeaderName?: "Authorization" | "Proxy-Authorization";
  readonly authHeaderValue?: string;
  readonly body?: string;
}): string {
  const uri = assertNoCrlf(params.uri, "uri");
  const localIp = assertSafeSipHost(params.localIp);
  const localSipPort = assertValidPort(params.localSipPort, "localSipPort");
  const branch = assertNoCrlf(params.branch, "branch");
  const fromUri = assertNoCrlf(params.fromUri, "fromUri");
  const fromTag = assertNoCrlf(params.fromTag, "fromTag");
  const toUri = assertNoCrlf(params.toUri, "toUri");
  const toTag = params.toTag !== undefined ? assertNoCrlf(params.toTag, "toTag") : undefined;
  const callId = assertNoCrlf(params.callId, "callId");
  const toLine = toTag ? `<${toUri}>;tag=${toTag}` : `<${toUri}>`;
  const body = params.body ?? "";
  const lines = [
    `${params.method} ${uri} SIP/2.0`,
    `Via: SIP/2.0/UDP ${localIp}:${String(localSipPort)};branch=${branch};rport`,
    "Max-Forwards: 70",
    `From: <${fromUri}>;tag=${fromTag}`,
    `To: ${toLine}`,
    `Call-ID: ${callId}`,
    `CSeq: ${String(params.cseq)} ${params.method}`,
    `Contact: <sip:bluebox@${localIp}:${String(localSipPort)}>`,
    "User-Agent: Bluebox/0.1.0",
    ...(params.routes ?? []).map((route) => `Route: ${assertNoCrlf(route, "route")}`),
  ];
  if (params.authHeaderName && params.authHeaderValue) {
    lines.push(`${params.authHeaderName}: ${assertNoCrlf(params.authHeaderValue, "authHeaderValue")}`);
  }
  if (body.length > 0) {
    lines.push("Content-Type: application/sdp");
  }
  lines.push(`Content-Length: ${String(Buffer.byteLength(body, "utf8"))}`, "", body);
  return lines.join("\r\n");
}

export function encodeRtpPacket(
  payload: Uint8Array,
  seq: number,
  timestamp: number,
  ssrc: number,
  payloadType = 0,
  marker = false,
): Uint8Array {
  const packet = new Uint8Array(12 + payload.length);
  const view = new DataView(packet.buffer);
  view.setUint8(0, 0x80);
  view.setUint8(1, (marker ? 0x80 : 0) | (payloadType & 0x7f));
  view.setUint16(2, seq & 0xffff, false);
  view.setUint32(4, timestamp >>> 0, false);
  view.setUint32(8, ssrc >>> 0, false);
  packet.set(payload, 12);
  return packet;
}

export function decodeRtpPacket(packet: Uint8Array): {
  readonly version: number;
  readonly payloadType: number;
  readonly seq: number;
  readonly timestamp: number;
  readonly ssrc: number;
  readonly payload: Uint8Array;
} | undefined {
  if (packet.length < 12) return undefined;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const b0 = view.getUint8(0);
  const version = (b0 >> 6) & 0x03;
  if (version !== 2) return undefined;
  const csrcCount = b0 & 0x0f;
  const hasExtension = (b0 & 0x10) !== 0;
  let offset = 12 + csrcCount * 4;
  if (hasExtension) {
    if (offset + 4 > packet.length) return undefined;
    const extWords = view.getUint16(offset + 2, false);
    offset += 4 + extWords * 4;
  }
  if (offset > packet.length) return undefined;
  return {
    version,
    payloadType: view.getUint8(1) & 0x7f,
    seq: view.getUint16(2, false),
    timestamp: view.getUint32(4, false),
    ssrc: view.getUint32(8, false),
    payload: packet.subarray(offset),
  };
}

function extractHeaderTag(headerValue: string | undefined): string | undefined {
  if (!headerValue) return undefined;
  const match = /;tag=([^;\s\r\n]+)/i.exec(headerValue);
  return match?.[1];
}

function bindUdpSocket(socket: dgram.Socket): Promise<number> {
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(0, () => {
      socket.off("error", reject);
      const addr = socket.address();
      resolve(typeof addr === "string" ? 0 : addr.port);
    });
  });
}

function safeCloseUdp(socket: dgram.Socket): void {
  try {
    socket.close();
  } catch {
    return;
  }
}

interface SipDialogContext {
  readonly sipHost: string;
  readonly sipUser: string;
  readonly sipPassword: string;
  readonly targetUri: string;
  readonly fromUri: string;
  readonly fromTag: string;
  readonly localIp: string;
  readonly localSipPort: number;
  readonly sipCallId: string;
  readonly sdpOffer: string;
  readonly sendSip: (raw: string) => void;
  readonly log: (msg: string) => void;
  readonly onLineClosed: () => void;
  readonly onAnswered: (media: { readonly host: string; readonly port: number } | undefined) => void;
  cseq: number;
  inviteCseq: number;
  inviteBranch: string;
  lastInviteRaw: string;
  toTag?: string;
  remoteTarget?: string;
  routes: readonly string[];
  ringing: boolean;
  hangUpRaw: string;
  firstHeardAt: number;
  cancelAccepted: boolean;
  cancelledAfterRinging: boolean;
  answered: boolean;
  ended: boolean;
  lineClosed: boolean;
  authTried: boolean;
  byeAuthTried: boolean;
  failureMessage?: string;
  outcome?: string;
}

function makeSignal(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function closeSipLine(ctx: SipDialogContext): void {
  ctx.ended = true;
  ctx.lineClosed = true;
  ctx.onLineClosed();
}

function rememberRemoteTarget(ctx: SipDialogContext, msg: SipParsedMessage): void {
  const contact = msg.headers.contact ?? "";
  const target = /<(sips?:[^>\s]+)>/i.exec(contact)?.[1] ?? /^(sips?:[^;\s]+)/i.exec(contact)?.[1];
  if (target) ctx.remoteTarget = target;
  ctx.routes = (msg.headers["record-route"] ?? "").match(/<[^>\s]+>[^,]*/g)?.reverse() ?? [];
}

function sendInviteAck(ctx: SipDialogContext, branch: string): void {
  ctx.sendSip(
    buildSipRequest({
      method: "ACK",
      uri: ctx.remoteTarget ?? ctx.targetUri,
      localIp: ctx.localIp,
      localSipPort: ctx.localSipPort,
      branch,
      fromUri: ctx.fromUri,
      fromTag: ctx.fromTag,
      toUri: ctx.targetUri,
      ...(ctx.toTag ? { toTag: ctx.toTag } : {}),
      routes: ctx.routes,
      callId: ctx.sipCallId,
      cseq: ctx.inviteCseq,
    }),
  );
}

function sendSipHangUp(
  ctx: SipDialogContext,
  auth?: { readonly name: "Authorization" | "Proxy-Authorization"; readonly challenge: SipDigestChallenge },
): void {
  if (ctx.hangUpRaw === "" || auth) {
    const byeUri = ctx.remoteTarget ?? ctx.targetUri;
    if (ctx.answered) ctx.cseq += 1;
    ctx.hangUpRaw = buildSipRequest({
      method: ctx.answered ? "BYE" : "CANCEL",
      uri: ctx.answered ? byeUri : ctx.targetUri,
      localIp: ctx.localIp,
      localSipPort: ctx.localSipPort,
      branch: ctx.answered ? `z9hG4bK-${crypto.randomBytes(6).toString("hex")}` : ctx.inviteBranch,
      fromUri: ctx.fromUri,
      fromTag: ctx.fromTag,
      toUri: ctx.targetUri,
      ...(ctx.answered && ctx.toTag ? { toTag: ctx.toTag } : {}),
      ...(ctx.answered ? { routes: ctx.routes } : {}),
      callId: ctx.sipCallId,
      cseq: ctx.answered ? ctx.cseq : ctx.inviteCseq,
      ...(auth
        ? {
            authHeaderName: auth.name,
            authHeaderValue: computeSipDigestAuth({
              username: ctx.sipUser,
              password: ctx.sipPassword,
              method: "BYE",
              uri: byeUri,
              challenge: auth.challenge,
            }),
          }
        : {}),
    });
  }
  ctx.sendSip(ctx.hangUpRaw);
}

function answeredMethod(msg: SipParsedMessage): string | undefined {
  return /\b(INVITE|BYE|CANCEL)\b/i.exec(msg.headers.cseq ?? "")?.[1]?.toUpperCase();
}

function handleHangUpResponse(ctx: SipDialogContext, msg: SipParsedMessage): void {
  const method = answeredMethod(msg);
  if (method === "BYE") {
    const proxy = msg.statusCode === 407;
    if ((msg.statusCode === 401 || proxy) && !ctx.byeAuthTried) {
      ctx.byeAuthTried = true;
      const challenge = parseDigestChallenge(msg.headers[proxy ? "proxy-authenticate" : "www-authenticate"] ?? "");
      try {
        if (challenge) sendSipHangUp(ctx, { name: proxy ? "Proxy-Authorization" : "Authorization", challenge });
      } catch (error: unknown) {
        ctx.log(`[bluebox] Hang-up password check failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    if ((msg.statusCode >= 200 && msg.statusCode < 300) || msg.statusCode === 408 || msg.statusCode === 481) {
      closeSipLine(ctx);
    }
    return;
  }
  if (method === "CANCEL") {
    ctx.cancelAccepted = msg.statusCode === 200;
    return;
  }
  if (method !== "INVITE") return;
  if (msg.statusCode < 200) {
    if (!ctx.cancelledAfterRinging) sendSipHangUp(ctx);
    ctx.cancelledAfterRinging = true;
  } else if (msg.statusCode < 300) {
    rememberRemoteTarget(ctx, msg);
    sendInviteAck(ctx, `z9hG4bK-${crypto.randomBytes(6).toString("hex")}`);
    if (ctx.answered) return;
    ctx.answered = true;
    ctx.log("[bluebox] The call was picked up while it was being cancelled. Hanging up.");
    ctx.hangUpRaw = "";
    sendSipHangUp(ctx);
  } else {
    sendInviteAck(ctx, ctx.inviteBranch);
    closeSipLine(ctx);
  }
}

async function waitForFinalAnswer(
  dialog: SipDialogContext,
  lineClosed: Promise<void>,
  invitedAt: number,
  timeoutMs: number,
): Promise<void> {
  let since = dialog.firstHeardAt === 0 ? invitedAt : Date.now();
  let hangingUpAnswered = dialog.answered;
  let waitMs = FIRST_HANG_UP_WAIT_MS;
  for (let tries = 1; !dialog.lineClosed; tries += 1) {
    if (dialog.answered && !hangingUpAnswered) {
      hangingUpAnswered = true;
      since = Date.now();
      waitMs = FIRST_HANG_UP_WAIT_MS;
    }
    const leftMs = Math.max(since, dialog.firstHeardAt) + timeoutMs - Date.now();
    if (leftMs <= 0) return;
    if (tries > QUIET_HANG_UP_TRIES) dialog.log(`[bluebox] ${CARRIER_STILL_ON_THE_LINE} Trying again.`);
    if (dialog.answered || !dialog.cancelAccepted) sendSipHangUp(dialog);
    await Promise.race([lineClosed, Effect.runPromise(Effect.sleep(Duration.millis(Math.min(waitMs, leftMs))))]);
    waitMs = Math.min(LONGEST_HANG_UP_WAIT_MS, waitMs * 2);
  }
}

function handleSipDatagram(ctx: SipDialogContext, raw: string): void {
  if (ctx.lineClosed) return;
  const msg = parseSipMessage(raw);
  const incomingCallId = msg.headers["call-id"]?.trim() ?? "";
  if (incomingCallId !== ctx.sipCallId) {
    return;
  }

  if (!msg.isResponse && msg.method === "BYE") {
    const byeFromTag = extractHeaderTag(msg.headers.from);
    const byeToTag = extractHeaderTag(msg.headers.to);
    if (byeToTag !== ctx.fromTag && byeFromTag !== ctx.fromTag) {
      return;
    }
    const safeVia = (msg.headers.via ?? "").replace(/[\r\n\0]/g, "");
    const safeFrom = (msg.headers.from ?? "").replace(/[\r\n\0]/g, "");
    const safeTo = (msg.headers.to ?? "").replace(/[\r\n\0]/g, "");
    const safeCseq = (msg.headers.cseq ?? "1 BYE").replace(/[\r\n\0]/g, "");
    ctx.sendSip(
      [
        "SIP/2.0 200 OK",
        `Via: ${safeVia}`,
        `From: ${safeFrom}`,
        `To: ${safeTo}`,
        `Call-ID: ${ctx.sipCallId}`,
        `CSeq: ${safeCseq}`,
        "Content-Length: 0",
        "",
        "",
      ].join("\r\n"),
    );
    closeSipLine(ctx);
    return;
  }

  if (!msg.isResponse) return;
  const respFromTag = extractHeaderTag(msg.headers.from);
  if (respFromTag !== undefined && respFromTag !== ctx.fromTag) {
    return;
  }
  ctx.toTag = extractHeaderTag(msg.headers.to) ?? ctx.toTag;
  if (ctx.firstHeardAt === 0) ctx.firstHeardAt = Date.now();
  if (ctx.ended) {
    handleHangUpResponse(ctx, msg);
    return;
  }
  if (answeredMethod(msg) !== "INVITE") return;

  if ((msg.statusCode === 401 || msg.statusCode === 407) && !ctx.authTried) {
    ctx.authTried = true;
    sendInviteAck(ctx, ctx.inviteBranch);
    const challengeHeader = msg.statusCode === 407 ? msg.headers["proxy-authenticate"] : msg.headers["www-authenticate"];
    const challenge = challengeHeader ? parseDigestChallenge(challengeHeader) : undefined;
    if (!challenge) {
      ctx.failureMessage = `SIP authentication challenge missing or malformed (${msg.startLine})`;
      closeSipLine(ctx);
      return;
    }
    let authVal: string;
    try {
      authVal = computeSipDigestAuth({
        username: ctx.sipUser,
        password: ctx.sipPassword,
        method: "INVITE",
        uri: ctx.targetUri,
        challenge,
      });
    } catch (error: unknown) {
      ctx.failureMessage = error instanceof Error ? error.message : String(error);
      closeSipLine(ctx);
      return;
    }
    ctx.cseq += 1;
    ctx.inviteCseq = ctx.cseq;
    ctx.inviteBranch = `z9hG4bK-${crypto.randomBytes(6).toString("hex")}`;
    const authInvite = buildSipRequest({
      method: "INVITE",
      uri: ctx.targetUri,
      localIp: ctx.localIp,
      localSipPort: ctx.localSipPort,
      branch: ctx.inviteBranch,
      fromUri: ctx.fromUri,
      fromTag: ctx.fromTag,
      toUri: ctx.targetUri,
      callId: ctx.sipCallId,
      cseq: ctx.inviteCseq,
      authHeaderName: msg.statusCode === 407 ? "Proxy-Authorization" : "Authorization",
      authHeaderValue: authVal,
      body: ctx.sdpOffer,
    });
    ctx.lastInviteRaw = authInvite;
    ctx.ringing = false;
    ctx.sendSip(authInvite);
    return;
  }

  if (msg.statusCode < 200) {
    ctx.ringing = true;
    return;
  }

  if (msg.statusCode === 200) {
    const firstAnswer = !ctx.answered;
    ctx.answered = true;
    rememberRemoteTarget(ctx, msg);
    sendInviteAck(ctx, `z9hG4bK-${crypto.randomBytes(6).toString("hex")}`);
    if (firstAnswer) {
      const media = parseSdpRemoteMedia(msg.body);
      ctx.log(`[bluebox] SIP answered (${media ? `${media.host}:${String(media.port)}` : "no-sdp"})`);
      ctx.onAnswered(media);
    }
    return;
  }

  if (msg.statusCode >= 400) {
    sendInviteAck(ctx, ctx.inviteBranch);
    ctx.log(`[bluebox] SIP rejected: ${msg.startLine}`);
    ctx.failureMessage = `SIP rejected: ${msg.startLine}`;
    closeSipLine(ctx);
  }
}

function startSipTimerFiber(params: {
  readonly dialog: SipDialogContext;
  readonly answerTimeoutMs: number;
  readonly sendSip: (raw: string) => void;
  readonly hangUp: (reason: string) => void;
}) {
  return Effect.runFork(
    Effect.gen(function* () {
      const startedAt = Date.now();
      let nextRetryDelay = 500;
      while (!params.dialog.answered && !params.dialog.ended) {
        const remaining = params.answerTimeoutMs - (Date.now() - startedAt);
        if (remaining <= 0) {
          params.dialog.failureMessage = `SIP call timed out waiting for answer after ${String(params.answerTimeoutMs)}ms`;
          params.hangUp("no answer");
          return;
        }
        yield* Effect.sleep(Duration.millis(Math.min(nextRetryDelay, remaining)));
        if (!params.dialog.ringing && !params.dialog.answered && !params.dialog.ended && Date.now() - startedAt < params.answerTimeoutMs) {
          params.sendSip(params.dialog.lastInviteRaw);
          nextRetryDelay = Math.min(4000, nextRetryDelay * 2);
        }
      }
    }),
  );
}

function attachSipRtpPipeline(params: {
  readonly options: SipCallOptions;
  readonly dialog: SipDialogContext;
  readonly rtpSock: dgram.Socket;
  readonly voiceId: string;
  readonly objective: string;
  readonly callerName: string;
  readonly getRemoteMedia: () => { readonly host: string; readonly port: number } | undefined;
  readonly hangUp: (reason: string) => void;
}): PhoneConversation {
  const { options, dialog, rtpSock, getRemoteMedia, hangUp } = params;
  const ssrc = crypto.randomBytes(4).readUInt32BE(0);
  let rtpSeq = crypto.randomInt(0, 65535);
  let rtpTs = crypto.randomInt(0, 0x7fffffff);
  let speaking = false;
  let wasQuiet = true;

  const sendFrame = async (frame: Uint8Array, marker: boolean) => {
    const remoteMedia = getRemoteMedia();
    if (remoteMedia) {
      rtpSock.send(encodeRtpPacket(frame, rtpSeq, rtpTs, ssrc, 0, marker), remoteMedia.port, remoteMedia.host, () => undefined);
      rtpSeq = (rtpSeq + 1) & 0xffff;
      rtpTs = (rtpTs + frame.length) >>> 0;
    }
    await Effect.runPromise(Effect.sleep(Duration.millis(20)));
  };

  const keepLineOpen = async () => {
    while (!dialog.ended) {
      if (speaking) {
        await Effect.runPromise(Effect.sleep(Duration.millis(20)));
      } else {
        wasQuiet = true;
        await sendFrame(SILENT_FRAME, false);
      }
    }
  };

  const { hosted } = options;
  const conversation = createPhoneConversation({
    store: options.store,
    voiceClient: options.voiceClient,
    ...(hosted ? { openHosted: () => Promise.resolve(hosted) } : {}),
    first: hosted?.first ?? sayOnlyWhoItIs(params.callerName),
    relayHub: options.relayHub,
    call: { callId: dialog.sipCallId, voiceId: params.voiceId, objective: params.objective },
    brain: {
      ...(options.llmUrl ? { explicitUrl: options.llmUrl } : {}),
      ...(options.llmModel ? { explicitModel: options.llmModel } : {}),
    },
    ...(options.holdMinutes === undefined ? {} : { holdMinutes: options.holdMinutes }),
    onOutcome: (outcome) => {
      dialog.outcome = outcome;
    },
    isOpen: () => !dialog.ended,
    onTurn: (speaker, text) => dialog.log(`[${speaker === "TurnAgent" ? "AI" : "CALLER"}] ${text}`),
    onTrouble: (trouble) => dialog.log(`[bluebox] ${trouble}`),
    onGoodbye: () => hangUp("goodbye"),
    giveUp: (trouble) => {
      dialog.failureMessage ??= trouble;
      hangUp("the call could not go on");
    },
    sendAudio: async (ulaw) => {
      speaking = true;
      try {
        for (let off = 0; off < ulaw.length && !dialog.ended; off += 160) {
          const startsTalking = wasQuiet;
          wasQuiet = false;
          await sendFrame(ulaw.subarray(off, off + 160), startsTalking);
        }
      } finally {
        speaking = false;
      }
    },
  });

  rtpSock.on("message", (buf, rinfo) => {
    if (dialog.ended || rinfo.address !== getRemoteMedia()?.host) return;
    const packet = decodeRtpPacket(buf);
    if (packet?.payloadType === 0) conversation.hear(packet.payload);
  });

  return {
    ...conversation,
    open: () => {
      void keepLineOpen();
      conversation.open();
    },
  };
}

function describeSipCall(
  options: SipCallOptions,
  destination: string,
  text: string,
): ApprovalSubject {
  const brainUrl = options.hosted === undefined ? chosenBrainUrl(options.llmUrl) : undefined;
  return {
    action: "call",
    destination,
    text,
    mode: "Carrier",
    ...(options.startedAfterStop === undefined ? {} : { startedAfterStop: options.startedAfterStop }),
    picked: [
      ...(brainUrl === undefined ? [] : [`language model ${brainUrl}`]),
      ...(options.picked ?? []),
    ],
  };
}

export async function dialSipCall(
  options: SipCallOptions,
): Promise<
  | { readonly ok: true; readonly callId: string; readonly turns: number; readonly stoppedBy?: string }
  | { readonly ok: false; readonly message: string }
> {
  const normalized = normalizePhoneNumber(options.toNumber);
  if (!normalized) {
    return { ok: false, message: `Invalid E.164 destination: ${options.toNumber}` };
  }
  let sipHost: string;
  let sipPort: number;
  let sipUser: string;
  try {
    sipHost = assertSafeSipHost(options.sipHost);
    sipPort = assertValidPort(options.sipPort ?? 5060, "sipPort");
    sipUser = assertNoCrlf(options.sipUser.trim(), "sipUser");
    if (sipUser === "") {
      return { ok: false, message: "SIP username must be non-empty." };
    }
  } catch (error: unknown) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }

  const callerName = options.callerName ?? readCallerName(options.store.dataDir);
  if (callerName === "") return { ok: false, message: NO_NAME_MESSAGE };
  const objective = options.objective ?? GENERAL_CALL_TASK;
  const decision = await approveLiveDial(
    options.store,
    options.approvals,
    describeSipCall(options, normalized, objective),
    options.unchanged,
  );
  if (!decision.allowed) {
    return { ok: false, message: decision.detail };
  }

  let resolvedSipIp: string;
  try {
    resolvedSipIp = net.isIPv4(sipHost)
      ? sipHost
      : (await dns.lookup(sipHost, { family: 4 })).address;
  } catch (error: unknown) {
    return {
      ok: false,
      message: `Unable to resolve SIP host "${sipHost}": ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const localIp = resolvedSipIp === "127.0.0.1" ? "127.0.0.1" : detectLocalIpv4();
  const sipSock = dgram.createSocket("udp4");
  const rtpSock = dgram.createSocket("udp4");
  const sipCallId = `bluebox-${crypto.randomBytes(6).toString("hex")}@${localIp}`;
  const fromTag = crypto.randomBytes(5).toString("hex");
  const targetUri = `sip:${normalized}@${sipHost}`;
  const cleanFrom = options.fromNumber.replace(/[^+0-9a-zA-Z_-]/g, "");
  const cleanUser = sipUser.replace(/[^+0-9a-zA-Z_.-]/g, "") || "bluebox";
  const fromUri = `sip:${cleanFrom || cleanUser}@${sipHost}`;
  const voiceId = options.voiceId || DEFAULT_VOICE_ID;
  const answerTimeoutMs = Math.max(50, options.answerTimeoutMs ?? DEFAULT_SIP_ANSWER_TIMEOUT_MS);
  let remoteMedia: { readonly host: string; readonly port: number } | undefined;
  let stoppedBy = "";
  let overOutcome = "completed";
  const log = (msg: string) => options.onEvent?.(msg);

  try {
    const [localSipPort, localRtpPort] = await Promise.all([bindUdpSocket(sipSock), bindUdpSocket(rtpSock)]);
    const sdpOffer = buildSdpOffer(localIp, localRtpPort);

    const lineClosed = makeSignal();
    let unconfirmed = false;
    const done = makeSignal();

    const initialBranch = `z9hG4bK-${crypto.randomBytes(6).toString("hex")}`;
    const initialInvite = buildSipRequest({
      method: "INVITE",
      uri: targetUri,
      localIp,
      localSipPort,
      branch: initialBranch,
      fromUri,
      fromTag,
      toUri: targetUri,
      callId: sipCallId,
      cseq: 1,
      body: sdpOffer,
    });

    const pendingSipSends = new Set<Promise<void>>();
    const sendSip = (raw: string) => {
      const sendTask = new Promise<void>((resolve) => {
        try {
          sipSock.send(Buffer.from(raw, "utf8"), sipPort, resolvedSipIp, (err) => {
            if (err) {
              log(`[bluebox] SIP send error: ${err.message}`);
            }
            resolve();
          });
        } catch {
          resolve();
        }
      });
      pendingSipSends.add(sendTask);
      void sendTask.finally(() => {
        pendingSipSends.delete(sendTask);
      });
    };

    const dialog: SipDialogContext = {
      sipHost,
      sipUser,
      sipPassword: options.sipPassword,
      targetUri,
      fromUri,
      fromTag,
      localIp,
      localSipPort,
      sipCallId,
      sdpOffer,
      sendSip,
      log,
      onLineClosed: () => {
        lineClosed.resolve();
        done.resolve();
      },
      onAnswered: (media) => {
        remoteMedia = media;
        voice.open();
      },
      cseq: 1,
      inviteCseq: 1,
      inviteBranch: initialBranch,
      lastInviteRaw: initialInvite,
      routes: [],
      ringing: false,
      hangUpRaw: "",
      firstHeardAt: 0,
      cancelAccepted: false,
      cancelledAfterRinging: false,
      answered: false,
      ended: false,
      lineClosed: false,
      authTried: false,
      byeAuthTried: false,
    };

    sipSock.on("error", (err) => {
      log(`[bluebox] SIP socket error: ${err.message}`);
      unconfirmed = dialog.firstHeardAt !== 0;
      dialog.failureMessage ??= `${unconfirmed ? `${CARRIER_STILL_ON_THE_LINE} ` : ""}SIP socket error: ${err.message}`;
      closeSipLine(dialog);
    });

    rtpSock.on("error", (err) => {
      log(`[bluebox] RTP socket error: ${err.message}`);
    });

    const callRecord = {
      callId: sipCallId,
      destination: normalized,
      voiceId,
      mode: "Carrier",
      objective,
      transport: "carrier-sip",
    } as const;
    await ensureLiveCallRecord(options.store, { ...callRecord, status: "CallLive" });

    let invitedAt = 0;
    const closeLine = async () => {
      if (invitedAt === 0) return;
      await waitForFinalAnswer(dialog, lineClosed.promise, invitedAt, options.finalAnswerTimeoutMs ?? FINAL_ANSWER_TIMEOUT_MS);
      if (dialog.lineClosed) return;
      unconfirmed = dialog.firstHeardAt !== 0;
      dialog.failureMessage = unconfirmed
        ? CARRIER_STILL_ON_THE_LINE
        : [dialog.failureMessage, NEVER_ANSWERED_MESSAGE].filter(Boolean).join(". ");
    };

    const hangUp = (reason: string) => {
      if (dialog.ended) return;
      dialog.ended = true;
      log(`[bluebox] Hanging up (${reason}).`);
      if (options.relayHub) {
        void Effect.runPromise(options.relayHub.cancelCallTurns(sipCallId)).catch(() => undefined);
      }
      void closeLine().finally(done.resolve);
    };

    const onSignal = () => hangUp("signal");
    for (const name of STOP_SIGNALS) process.on(name, onSignal);

    const voice = attachSipRtpPipeline({
      options,
      dialog,
      rtpSock,
      voiceId,
      objective,
      callerName,
      getRemoteMedia: () => remoteMedia,
      hangUp,
    });

    sipSock.on("message", (buf, rinfo) => {
      if (rinfo.address !== resolvedSipIp) return;
      handleSipDatagram(dialog, buf.toString("utf8"));
    });

    const stopWatching = watchCallStop(options.store, () => sipCallId, (signal) => {
      stoppedBy = signal.reason;
      hangUp(signal.reason);
    }, {
      sayGoodbye: () => {
        if (dialog.ended) return;
        log(`[bluebox] ${TOO_LONG_MESSAGE}`);
        overOutcome = TOO_LONG_OUTCOME;
        voice.sayGoodbye(TOO_LONG_GOODBYE);
      },
      hangUp: () => hangUp("goodbye"),
    });
    if (!dialog.ended) {
      const mayDial = takeApprovalToDial(decision.approval, { destination: normalized, text: objective, mode: "Carrier" });
      if (mayDial && (options.claim?.(sipCallId) ?? true)) {
        log(`[bluebox] Dialing SIP ${normalized} via ${sipHost}:${String(sipPort)}...`);
        invitedAt = Date.now();
        sendSip(initialInvite);
        void noteCalled(options.store, normalized);
        options.onPlaced?.(sipCallId);
      } else {
        dialog.failureMessage = mayDial ? "This prepared call was used already. Prepare it again to call again." : NOT_APPROVED_MESSAGE;
        closeSipLine(dialog);
      }
    }

    const timerFiber = startSipTimerFiber({
      dialog,
      answerTimeoutMs,
      sendSip,
      hangUp,
    });

    try {
      await done.promise;
    } finally {
      stopWatching();
      await Effect.runPromise(Fiber.interrupt(timerFiber).pipe(Effect.catch(() => Effect.void)));
      if (pendingSipSends.size > 0) {
        await Promise.allSettled([...pendingSipSends]);
      }
      for (const name of STOP_SIGNALS) process.off(name, onSignal);
      await endLiveCallRecord(options.store, {
        ...callRecord,
        status: dialog.failureMessage ? "CallFailed" : stoppedBy !== "" ? "CallKilled" : "CallCompleted",
        turnCount: voice.turnCount(),
        outcome: dialog.failureMessage ?? (stoppedBy !== "" ? `stopped: ${stoppedBy}` : (dialog.outcome ?? overOutcome)),
        unconfirmed,
      });
    }

    if (dialog.failureMessage) {
      return { ok: false, message: dialog.failureMessage };
    }
    return { ok: true, callId: sipCallId, turns: voice.turnCount(), ...(stoppedBy !== "" ? { stoppedBy } : {}) };
  } finally {
    safeCloseUdp(sipSock);
    safeCloseUdp(rtpSock);
  }
}
