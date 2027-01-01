// spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"
import { execFile } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createChatRelayHub, createTestApprovalDesk } from "@bluebox/phone";
import { Duration, Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import { saveCallerName } from "../src/first-words.ts";
import {
  buildSdpOffer,
  buildSipRequest,
  buildStreamXml,
  commands,
  computeSipDigestAuth,
  computeTwilioWebhookSignature,
  createCliVoiceClient,
  createLiveConsoleApiHandler,
  createTelephonyStreamHandler,
  decodeRtpPacket,
  dialSipCall,
  discoverLiveBrain,
  encodeRtpPacket,
  generateBrainReply,
  parseDigestChallenge,
  parseSdpRemoteMedia,
  loadConsoleKey,
  parseSipMessage,
  tryServeStatic,
  validateBrainUrl,
  withBlueboxStore,
} from "../src/index.ts";
import { runCliAsTestPerson } from "../src/testing.ts";
import { withTmpDir } from "./harness.ts";

vi.stubEnv("BLUEBOX_VOICE_PORT", "9");

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const CLI_MAIN = path.join(REPO_ROOT, "packages/cli/src/main.ts");
const VOICE_TURN_SCRIPT = path.join(REPO_ROOT, "packages/voice/native/bluebox_voice_turn.py");

function runRealProcess(
  bin: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      bin,
      [...args],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        timeout: 20_000,
        maxBuffer: 2 * 1024 * 1024,
        ...(env ? { env } : {}),
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, stdout, stderr });
          return;
        }
        const execErr = err as Error & { readonly code?: string | number };
        resolve({
          code: typeof execErr.code === "number" ? execErr.code : 1,
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
        });
      },
    );
  });
}

const personSaysYes = () => Promise.resolve({ approved: true, detail: "test person" });

async function invokeCli(argv: readonly string[]): Promise<{
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json?: Record<string, unknown>;
}> {
  let stdout = "";
  let stderr = "";
  const code = await runCliAsTestPerson(
    {
      argv,
      commands,
      rootDir: REPO_ROOT,
      cwd: REPO_ROOT,
      io: {
        writeOut: (text) => {
          stdout += text;
        },
        writeErr: (text) => {
          stderr += text;
        },
      },
    },
    personSaysYes,
  );
  let json: Record<string, unknown> | undefined;
  if (stdout.trim().startsWith("{")) {
    try {
      json = JSON.parse(stdout) as Record<string, unknown>;
    } catch {
      json = undefined;
    }
  }
  return { code, stdout, stderr, ...(json ? { json } : {}) };
}

function connectWsOutcome(
  url: string,
  headers?: Record<string, string>,
): Promise<{ readonly kind: "open"; readonly ws: WebSocket } | { readonly kind: "rejected"; readonly statusCode?: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, headers ? { headers } : undefined);
    let settled = false;
    ws.once("open", () => {
      if (settled) return;
      settled = true;
      resolve({ kind: "open", ws });
    });
    ws.once("unexpected-response", (_req, res) => {
      if (settled) return;
      settled = true;
      resolve({ kind: "rejected", statusCode: res.statusCode });
    });
    ws.once("error", () => {
      if (settled) return;
      settled = true;
      resolve({ kind: "rejected" });
    });
  });
}

describe('telephony μ-law, WAV, webhook auth, and WS stream security (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', () => {
  test('buildStreamXml XML-escapes parameters and strips illegal XML 1.0 control chars (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
    const xml = buildStreamXml("twiml", {
      streamUrl: "wss://example.test/api/telephony/stream",
      callId: "call-1",
      voiceId: "af_heart",
      objective: 'Check "A & B"\u0000\u0007 <now>',
    });
    expect(xml).toContain('url="wss://example.test/api/telephony/stream"');
    expect(xml).toContain('name="callId" value="call-1"');
    expect(xml).toContain('value="Check &quot;A &amp; B&quot; &lt;now&gt;"');
    expect(xml).not.toContain("\u0000");
    expect(xml).not.toContain("\u0007");
    expect(xml).not.toContain("bidirectionalMode");
  });

  test('telephony HTTP and WS enforce webhook auth, signed stream tokens, Origin checks, and maxPayload (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-telephony-test-"));
    try {
      await withBlueboxStore(tmpDir, async (store) => {
        const relayHub = await Effect.runPromise(createChatRelayHub());
        const voiceClient = createCliVoiceClient({
          dataDir: tmpDir,
          voiceHost: "127.0.0.1",
          voicePort: 4291,
          testMode: true,
        });
        const twilioToken = "twilio-test-auth-token";
        const sharedSecret = "telephony-shared-secret-test";
        const handler = createTelephonyStreamHandler({
          store,
          voiceClient,
          relayHub,
          getBaseUrl: () => "https://bluebox.example.test",
          webhookSecret: sharedSecret,
          twilioAuthToken: twilioToken,
        });

        const unauthResp = handler.handleHttp({
          method: "GET",
          pathname: "/api/telephony/twiml",
          searchParams: { callId: "call-42", voiceId: "af_heart" },
        });
        expect(unauthResp?.status).toBe(401);
        expect(unauthResp?.headers?.["cache-control"]).toBe("no-store");
        expect(unauthResp?.headers?.["x-content-type-options"]).toBe("nosniff");

        const badMethodResp = handler.handleHttp({
          method: "DELETE",
          pathname: "/api/telephony/twiml",
          headers: { "x-bluebox-telephony-token": sharedSecret },
          searchParams: {},
        });
        expect(badMethodResp?.status).toBe(405);

        const postUrl = "/api/telephony/twiml?callId=call-42&voiceId=af_heart";
        const formBody = "CallSid=CA123&From=%2B14155550101";
        const validSig = computeTwilioWebhookSignature(
          twilioToken,
          `https://bluebox.example.test${postUrl}`,
          { CallSid: "CA123", From: "+14155550101" },
        );
        const signedResp = handler.handleHttp({
          method: "POST",
          url: postUrl,
          pathname: "/api/telephony/twiml",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "x-twilio-signature": validSig,
          },
          rawBody: formBody,
          searchParams: { callId: "call-42", voiceId: "af_heart" },
        });
        expect(signedResp?.status).toBe(200);
        expect(signedResp?.headers?.["content-type"]).toContain("application/xml");
        expect(signedResp?.headers?.["cache-control"]).toBe("no-store");
        expect(signedResp?.headers?.["x-content-type-options"]).toBe("nosniff");
        const xmlBody = typeof signedResp?.body === "string" ? signedResp.body : "";
        expect(xmlBody).toContain("wss://bluebox.example.test/api/telephony/stream?token=");
        expect(xmlBody).toContain('name="callId" value="call-42"');

        const badSigResp = handler.handleHttp({
          method: "POST",
          url: postUrl,
          pathname: "/api/telephony/twiml",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "x-twilio-signature": "invalid-signature",
          },
          rawBody: formBody,
          searchParams: { callId: "call-42" },
        });
        expect(badSigResp?.status).toBe(401);

        const unrelated = handler.handleHttp({
          method: "GET",
          pathname: "/health",
          searchParams: {},
        });
        expect(unrelated).toBeUndefined();

        const tokenMatch = /\/api\/telephony\/stream\?token=([^"&]+)/.exec(xmlBody);
        const streamToken = tokenMatch?.[1] ? decodeURIComponent(tokenMatch[1]) : "";
        expect(streamToken.length).toBeGreaterThan(10);

        const server = http.createServer();
        server.on("upgrade", (req, socket, head) => {
          const handled = handler.handleUpgrade(req, socket, head);
          if (!handled && !socket.destroyed) socket.destroy();
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
        const addr = server.address();
        const port = typeof addr === "object" && addr !== null ? addr.port : 0;

        try {
          const unauthWs = await connectWsOutcome(`ws://127.0.0.1:${String(port)}/api/telephony/stream`);
          expect(unauthWs.kind).toBe("rejected");
          if (unauthWs.kind === "rejected") expect(unauthWs.statusCode).toBe(401);

          const badOriginWs = await connectWsOutcome(
            `ws://127.0.0.1:${String(port)}/api/telephony/stream?token=${encodeURIComponent(streamToken)}`,
            { Origin: "https://evil.example" },
          );
          expect(badOriginWs.kind).toBe("rejected");
          if (badOriginWs.kind === "rejected") expect(badOriginWs.statusCode).toBe(403);

          const okWs = await connectWsOutcome(
            `ws://127.0.0.1:${String(port)}/api/telephony/stream?token=${encodeURIComponent(streamToken)}`,
          );
          expect(okWs.kind).toBe("open");

          const replayWs = await connectWsOutcome(
            `ws://127.0.0.1:${String(port)}/api/telephony/stream?token=${encodeURIComponent(streamToken)}`,
          );
          expect(replayWs.kind).toBe("rejected");
          if (replayWs.kind === "rejected") expect(replayWs.statusCode).toBe(401);

          if (okWs.kind === "open") {
            const closeCodePromise = new Promise<number>((resolve) => {
              okWs.ws.once("close", (code) => resolve(code));
            });
            okWs.ws.send("x".repeat(80 * 1024));
            const closeCode = await closeCodePromise;
            expect(closeCode).toBe(1009);
          }
        } finally {
          await handler.close();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('brain discovery, SSRF/timeout guards, and call live policy audit (spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  test('validateBrainUrl blocks non-HTTP schemes and metadata IPs, and generateBrainReply enforces timeout (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    expect(validateBrainUrl("file:///etc/passwd").ok).toBe(false);
    expect(validateBrainUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateBrainUrl("http://metadata.google.internal/v1").ok).toBe(false);
    expect(validateBrainUrl("http://127.0.0.1:4292/v1").ok).toBe(true);
    expect(validateBrainUrl("https://api.example.test/v1").ok).toBe(true);
    for (const address of [
      "https://ann:planted-password@api.example.test/v1",
      "https://planted-password@api.example.test/v1",
      "https://api.example.test/v1?api_key=planted-password",
      "https://api.example.test/v1#planted-password",
      "https://ann:planted-password@api example.test/v1",
      "planted-password://api.example.test/v1",
    ]) {
      const refused = validateBrainUrl(address);
      expect(refused.ok, address).toBe(false);
      expect(JSON.stringify(refused), address).not.toContain("planted-password");
    }

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      await expect(
        generateBrainReply(
          { kind: "custom", label: "Timeout test", baseUrl: "http://127.0.0.1:9999/v1", model: "test" },
          "System",
          [{ role: "user", content: "hi" }],
          32,
          120,
        ),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('a password or a key in the address of a language model is refused and shown nowhere (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withTmpDir(async (dir) => {
      for (const name of ["BLUEBOX_LLM_URL", "ELIZA_API_URL"]) {
        for (const address of ["https://ann:planted-password@llm.example.test/v1", "https://llm.example.test/v1?api_key=planted-password"]) {
          vi.stubEnv(name, address);
          for (const argv of [
            ["brain", "status"],
            ["doctor"],
            ["call", "rehearse", "--caller-turn", "Hello"],
            ["call", "live", "--to", "+14155550101", "--dry-run"],
            ["talk", "--dry-run"],
          ]) {
            const told = await invokeCli([...argv, "--local", "--data-dir", dir]);
            expect(told.code, argv.join(" ")).not.toBe(0);
            expect(`${told.stdout}${told.stderr}`, argv.join(" ")).not.toContain("planted-password");
          }
          expect((await invokeCli(["brain", "status", "--local"])).stderr).toContain("BLUEBOX_LLM_API_KEY");
          vi.stubEnv(name, "");
        }
      }
      vi.stubEnv("BLUEBOX_LLM_URL", "http://127.0.0.1:9/v1");
      const told = await invokeCli(["brain", "status", "--local"]);
      expect(told).toMatchObject({ code: 0, stdout: expect.stringContaining("http://127.0.0.1:9/v1") as string });
      vi.stubEnv("BLUEBOX_LLM_URL", "");
    });
  }, 60_000);

  test('discoverLiveBrain selects explicit URL and falls back to Chat-Relay when offline (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = () =>
        Promise.resolve(
          new Response(JSON.stringify({ data: [{ id: "custom-llama-3b" }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );

      const custom = await discoverLiveBrain({ explicitUrl: "http://127.0.0.1:9999" });
      expect(custom.selected.kind).toBe("custom");
      expect(custom.selected.baseUrl).toBe("http://127.0.0.1:9999/v1");
      expect(custom.selected.model).toBe("custom-llama-3b");

      globalThis.fetch = () => Promise.reject(new Error("ECONNREFUSED"));

      const fallback = await discoverLiveBrain({ timeoutMs: 100 });
      expect(fallback.selected.kind).toBe("chat-relay");
      expect(fallback.probes.some((p) => p.kind === "eliza")).toBe(true);
      expect(fallback.probes.some((p) => p.kind === "mlx-lm")).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('the local model that was started answers, and never one for voices or search (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const originalFetch = globalThis.fetch;
    const serve = (port: string, ...ids: readonly string[]) => {
      globalThis.fetch = (url) =>
        (url as string).includes(`:${port}/`)
          ? Promise.resolve(new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }), { status: 200 }))
          : Promise.reject(new Error("ECONNREFUSED"));
    };
    const voices = ["mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16", "mlx-community/whisper-large-v3-turbo", "BAAI/bge-m3"] as const;
    try {
      serve("4292", ...voices, "mlx-community/Llama-3.2-3B-Instruct-4bit");
      expect((await discoverLiveBrain()).selected).toMatchObject({ kind: "mlx-lm", model: "default_model" });
      expect((await discoverLiveBrain({ explicitModel: "mlx-community/Qwen3-8B-4bit" })).selected.model).toBe("mlx-community/Qwen3-8B-4bit");

      serve("11434", "nomic-embed-text", "llama3.2:3b");
      expect((await discoverLiveBrain()).selected).toMatchObject({ kind: "ollama", model: "llama3.2:3b" });
      serve("11434", "nomic-embed-text");
      expect((await discoverLiveBrain()).selected.kind).toBe("chat-relay");

      serve("9999", ...voices, "custom-llama-3b");
      expect((await discoverLiveBrain({ explicitUrl: "http://127.0.0.1:9999" })).selected.model).toBe("custom-llama-3b");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('bluebox call live --dry-run says what would happen, calls nobody, and writes down only what was refused (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-live-dryrun-"));
    try {
      const refused = await invokeCli(["call", "live", "--data-dir", tmpDir, "--to", "+19005550134", "--dry-run", "--json"]);
      expect(refused.code).toBe(1);
      expect(String(refused.json?.error)).toContain("costs extra");

      const allowed = await invokeCli([
        "call",
        "live",
        "--data-dir",
        tmpDir,
        "--to",
        "+14155550101",
        "--for",
        "Dave",
        "--confirm",
        "--dry-run",
        "--local",
        "--json",
      ]);
      expect(allowed.code).toBe(0);
      expect(allowed.json?.ok).toBe(true);
      const data = allowed.json?.data as Record<string, unknown> | undefined;
      expect(data?.dryRun).toBe(true);
      expect(data?.firstWords).toBe("Hi, I'm an AI, calling for Dave.");
      expect(data?.asksFirst).toBe(false);
      expect(data?.destination).toBe("+14155550101");

      const policyRes = await invokeCli(["policy", "status", "--data-dir", tmpDir, "--json"]);
      const policyData = policyRes.json?.data as {
        readonly auditCount: number;
        readonly recentAudit: readonly { readonly destination: string; readonly permitted: boolean }[];
      };
      expect(policyData).toMatchObject({ auditCount: 1, recentAudit: [{ destination: "+19005550134", permitted: false }] });

      await invokeCli(["policy", "ask", "on", "--data-dir", tmpDir]);
      const asks = await invokeCli(["call", "live", "--data-dir", tmpDir, "--to", "+14155550101", "--dry-run", "--local", "--json"]);
      expect(asks.json?.data).toMatchObject({ dryRun: true, asksFirst: true });
      const later = await invokeCli(["policy", "status", "--data-dir", tmpDir, "--json"]);
      expect(later.json?.data).toMatchObject({ auditCount: 1, addressBook: [] });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('direct SIP/RTP security, static containment, Console Origin/Host guard, and CLI validation (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/policy/index.md, "Story: Press Go, and Bluebox calls")', () => {
  test('RFC 3261 SIP parse, CRLF injection rejection, SHA-256 Digest auth, SDP, and RTP roundtrip cleanly (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
    const sdp = buildSdpOffer("192.168.1.50", 40000);
    expect(sdp).toContain("c=IN IP4 192.168.1.50");
    expect(sdp).toContain("m=audio 40000 RTP/AVP 0 101");
    expect(parseSdpRemoteMedia(sdp)).toEqual({ host: "192.168.1.50", port: 40000 });
    expect(parseSdpRemoteMedia("c=IN IP4 0.0.0.0\r\nm=audio 40000 RTP/AVP 0\r\n")).toBeUndefined();

    expect(() =>
      buildSipRequest({
        method: "INVITE",
        uri: "sip:+14155550101@sip.telnyx.com\r\nX-Injected: bad",
        localIp: "192.168.1.50",
        localSipPort: 5062,
        branch: "z9hG4bK-test1",
        fromUri: "sip:+14155550199@sip.telnyx.com",
        fromTag: "tag1",
        toUri: "sip:+14155550101@sip.telnyx.com",
        callId: "call-sip-1@192.168.1.50",
        cseq: 1,
      }),
    ).toThrow(/control characters/i);

    expect(parseDigestChallenge('Digest realm="evil\nX-Bad: 1", nonce="abc"')).toBeUndefined();

    const req = buildSipRequest({
      method: "INVITE",
      uri: "sip:+14155550101@sip.telnyx.com",
      localIp: "192.168.1.50",
      localSipPort: 5062,
      branch: "z9hG4bK-test1",
      fromUri: "sip:+14155550199@sip.telnyx.com",
      fromTag: "tag1",
      toUri: "sip:+14155550101@sip.telnyx.com",
      callId: "call-sip-1@192.168.1.50",
      cseq: 1,
      body: sdp,
    });
    const parsedReq = parseSipMessage(req);
    expect(parsedReq.isResponse).toBe(false);
    expect(parsedReq.method).toBe("INVITE");
    expect(parsedReq.headers["call-id"]).toBe("call-sip-1@192.168.1.50");

    const challenge = parseDigestChallenge('Digest realm="sip.telnyx.com", nonce="abc123", qop="auth", algorithm=SHA-256');
    expect(challenge?.realm).toBe("sip.telnyx.com");
    expect(challenge?.algorithm).toBe("SHA-256");
    const authHeader = computeSipDigestAuth({
      username: 'al"ice',
      password: "secret",
      method: "INVITE",
      uri: "sip:+14155550101@sip.telnyx.com",
      challenge: challenge!,
      nc: "00000001",
      cnonce: "deadbeef",
    });
    expect(authHeader).toContain('username="al\\"ice"');
    expect(authHeader).toContain("algorithm=SHA-256");
    expect(authHeader).toContain("qop=auth");

    expect(() =>
      computeSipDigestAuth({
        username: "alice",
        password: "secret",
        method: "INVITE",
        uri: "sip:+14155550101@sip.telnyx.com",
        challenge: { realm: "sip.telnyx.com", nonce: "abc", algorithm: "MD5-sess" },
      }),
    ).toThrow(/Unsupported SIP Digest algorithm/);

    const payload = new Uint8Array(160).fill(0x7f);
    const pkt = encodeRtpPacket(payload, 42, 1600, 0x12345678, 0, true);
    const decoded = decodeRtpPacket(pkt);
    expect(decoded?.version).toBe(2);
    expect(decoded?.payloadType).toBe(0);
    expect(decoded?.seq).toBe(42);
    expect(decoded?.timestamp).toBe(1600);
    expect(decoded?.ssrc).toBe(0x12345678);
    expect(decoded?.payload.length).toBe(160);
  });

  test('dialSipCall enforces answer timeout, ignores spoofed BYE Call-ID, returns ok:false on 4xx, and persists call/audit rows (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-sip-live-test-"));
    const peerSock = dgram.createSocket("udp4");
    const silentSock = dgram.createSocket("udp4");
    try {
      const bindPort = (sock: dgram.Socket) =>
        new Promise<number>((resolve) => {
          sock.bind(0, "127.0.0.1", () => {
            const addr = sock.address();
            resolve(typeof addr === "string" ? 0 : addr.port);
          });
        });
      const [peerPort, silentPort] = await Promise.all([bindPort(peerSock), bindPort(silentSock)]);

      saveCallerName(tmpDir, "Dave");
      await withBlueboxStore(tmpDir, async (store) => {
        const voiceClient = createCliVoiceClient({ dataDir: tmpDir, testMode: true });

        const timedOut = await dialSipCall({
          store,
          voiceClient,
          sipHost: "127.0.0.1",
          sipPort: silentPort,
          sipUser: "tester",
          sipPassword: "secret",
          fromNumber: "+14155550199",
          toNumber: "+14155550101",
          approvals: createTestApprovalDesk(personSaysYes),
          answerTimeoutMs: 120,
          finalAnswerTimeoutMs: 300,
        });
        expect(timedOut.ok).toBe(false);
        if (!timedOut.ok) expect(timedOut.message).toContain("timed out");

        let resolveMatchingAck!: (matched: boolean) => void;
        const matchingAckPromise = new Promise<boolean>((resolve) => {
          resolveMatchingAck = resolve;
        });
        let inviteBranch = "";
        let inviteCallId = "";
        let mode: "busy" | "answer" = "busy";
        let resolveAnsweredByeAck!: (ok: boolean) => void;
        const answeredByeAckPromise = new Promise<boolean>((resolve) => {
          resolveAnsweredByeAck = resolve;
        });
        peerSock.on("message", (buf, rinfo) => {
          const msg = parseSipMessage(buf.toString("utf8"));
          if (msg.method === "INVITE") {
            const via = msg.headers.via ?? "";
            inviteBranch = /branch=([^;\s]+)/i.exec(via)?.[1] ?? "";
            inviteCallId = msg.headers["call-id"] ?? "";
            const spoofBye = [
              "BYE sip:bluebox@127.0.0.1 SIP/2.0",
              `Via: ${via}`,
              `From: ${msg.headers.to ?? ""};tag=remote1`,
              `To: ${msg.headers.from ?? ""}`,
              "Call-ID: wrong-spoofed-call-id@127.0.0.1",
              "CSeq: 1 BYE",
              "Content-Length: 0",
              "",
              "",
            ].join("\r\n");
            peerSock.send(Buffer.from(spoofBye, "utf8"), rinfo.port, rinfo.address);

            if (mode === "busy") {
              const busyResp = [
                "SIP/2.0 486 Busy Here",
                `Via: ${via}`,
                `From: ${msg.headers.from ?? ""}`,
                `To: ${msg.headers.to ?? ""};tag=remote1`,
                `Call-ID: ${inviteCallId}`,
                `CSeq: ${msg.headers.cseq ?? "1 INVITE"}`,
                "Content-Length: 0",
                "",
                "",
              ].join("\r\n");
              peerSock.send(Buffer.from(busyResp, "utf8"), rinfo.port, rinfo.address);
            } else {
              const sdp = buildSdpOffer("127.0.0.1", 40002);
              const okResp = [
                "SIP/2.0 200 OK",
                `Via: ${via}`,
                `From: ${msg.headers.from ?? ""}`,
                `To: ${msg.headers.to ?? ""};tag=remote2`,
                `Call-ID: ${inviteCallId}`,
                `CSeq: ${msg.headers.cseq ?? "1 INVITE"}`,
                "Content-Type: application/sdp",
                `Content-Length: ${String(Buffer.byteLength(sdp, "utf8"))}`,
                "",
                sdp,
              ].join("\r\n");
              peerSock.send(Buffer.from(okResp, "utf8"), rinfo.port, rinfo.address);
              const realBye = [
                "BYE sip:bluebox@127.0.0.1 SIP/2.0",
                `Via: ${via}`,
                `From: ${msg.headers.to ?? ""};tag=remote2`,
                `To: ${msg.headers.from ?? ""}`,
                `Call-ID: ${inviteCallId}`,
                "CSeq: 2 BYE",
                "Content-Length: 0",
                "",
                "",
              ].join("\r\n");
              peerSock.send(Buffer.from(realBye, "utf8"), rinfo.port, rinfo.address);
            }
          } else if (msg.method === "ACK" && mode === "busy") {
            const ackBranch = /branch=([^;\s]+)/i.exec(msg.headers.via ?? "")?.[1] ?? "";
            const ackCallId = msg.headers["call-id"] ?? "";
            if (inviteBranch !== "" && ackBranch === inviteBranch && ackCallId === inviteCallId) {
              resolveMatchingAck(true);
            }
          } else if (msg.isResponse && msg.statusCode === 200 && mode === "answer") {
            if ((msg.headers["call-id"] ?? "") === inviteCallId && (msg.headers.cseq ?? "").includes("BYE")) {
              resolveAnsweredByeAck(true);
            }
          }
        });

        const busyResult = await dialSipCall({
          store,
          voiceClient,
          sipHost: "127.0.0.1",
          sipPort: peerPort,
          sipUser: "tester",
          sipPassword: "secret",
          fromNumber: "+14155550199",
          toNumber: "+14155550101",
          approvals: createTestApprovalDesk(personSaysYes),
          answerTimeoutMs: 2000,
        });
        expect(busyResult.ok).toBe(false);
        if (!busyResult.ok) expect(busyResult.message).toContain("486 Busy Here");
        const sawMatchingAck = await Promise.race([
          matchingAckPromise,
          Effect.runPromise(Effect.sleep(Duration.millis(500))).then(() => false),
        ]);
        expect(sawMatchingAck).toBe(true);

        mode = "answer";
        const okResult = await dialSipCall({
          store,
          voiceClient,
          sipHost: "127.0.0.1",
          sipPort: peerPort,
          sipUser: "tester",
          sipPassword: "secret",
          fromNumber: "+14155550199",
          toNumber: "+14155550101",
          approvals: createTestApprovalDesk(personSaysYes),
          answerTimeoutMs: 2000,
        });
        expect(okResult.ok).toBe(true);
        const sawBye200 = await Promise.race([
          answeredByeAckPromise,
          Effect.runPromise(Effect.sleep(Duration.millis(500))).then(() => false),
        ]);
        expect(sawBye200).toBe(true);

        const calls = await Effect.runPromise(store.listCalls(10));
        expect(calls.length).toBeGreaterThanOrEqual(3);
        expect(calls.some((c) => c.status === "CallCompleted")).toBe(true);
        expect(calls.filter((c) => c.status === "CallFailed").length).toBeGreaterThanOrEqual(2);
        const policyState = await Effect.runPromise(store.policyMachine.get());
        expect(policyState.auditLog.filter((entry) => entry.destination === "+14155550101").length).toBeGreaterThanOrEqual(3);
      });
    } finally {
      peerSock.close();
      silentSock.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('tryServeStatic blocks symlink escapes, traversal, non-GET methods, and sets security headers (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-static-sec-"));
    const staticDir = path.join(tmpRoot, "dist");
    const outsideSecret = path.join(tmpRoot, "secret.txt");
    fs.mkdirSync(staticDir, { recursive: true });
    fs.writeFileSync(path.join(staticDir, "index.html"), "<!doctype html><html></html>", "utf8");
    fs.writeFileSync(path.join(staticDir, "logo.svg"), "<svg></svg>", "utf8");
    fs.writeFileSync(outsideSecret, "TOP_SECRET_LEAK", "utf8");
    fs.symlinkSync(outsideSecret, path.join(staticDir, "escape.txt"));

    try {
      const okHtml = tryServeStatic(staticDir, { method: "GET", pathname: "/" });
      expect(okHtml?.status).toBe(200);
      expect(okHtml?.headers?.["x-content-type-options"]).toBe("nosniff");
      expect(okHtml?.headers?.["x-frame-options"]).toBe("DENY");
      expect(okHtml?.headers?.["referrer-policy"]).toBe("no-referrer");
      expect(okHtml?.headers?.["content-security-policy"]).toContain("frame-ancestors 'none'");

      const okHead = tryServeStatic(staticDir, { method: "HEAD", pathname: "/" });
      expect(okHead?.status).toBe(200);
      expect(okHead?.body).toBe("");

      const okSvg = tryServeStatic(staticDir, { method: "GET", pathname: "/logo.svg" });
      expect(okSvg?.headers?.["content-security-policy"]).toContain("sandbox");

      fs.mkdirSync(path.join(staticDir, "blog"));
      fs.writeFileSync(path.join(staticDir, "blog.html"), "<!doctype html><title>Blog</title>", "utf8");
      fs.writeFileSync(path.join(staticDir, "blog", "a-post.html"), "<!doctype html><title>A post</title>", "utf8");
      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/blog" })?.body).toContain("<title>Blog</title>");
      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/blog/a-post" })?.body).toContain("<title>A post</title>");
      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/blog/no-such-post" })?.body).toBe("<!doctype html><html></html>");

      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/escape.txt" })).toBeUndefined();
      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/%2e%2e/secret.txt" })).toBeUndefined();
      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/index.html%00.png" })).toBeUndefined();
      expect(tryServeStatic(staticDir, { method: "POST", pathname: "/" })).toBeUndefined();
      expect(tryServeStatic(staticDir, { method: "GET", pathname: "/.well-known/unknown" })).toBeUndefined();
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('Console API rejects DNS rebinding Host, cross-origin Origin/Sec-Fetch-Site, invalid enums, unknown actions, and oversized bodies (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-console-sec-"));
    try {
      await withBlueboxStore(tmpDir, async (store) => {
        const voiceClient = createCliVoiceClient({ dataDir: tmpDir, testMode: true });
        const relayHub = await Effect.runPromise(createChatRelayHub());
        const handler = createLiveConsoleApiHandler({
          store,
          voiceClient,
          relayHub,
          getBaseUrl: () => "http://127.0.0.1:4290",
        });

        const consoleKey = loadConsoleKey(tmpDir);
        const makeReq = (overrides: {
          readonly method: string;
          readonly pathname: string;
          readonly headers?: Record<string, string>;
          readonly rawBody?: string;
        }) => ({
          method: overrides.method,
          url: overrides.pathname,
          pathname: overrides.pathname,
          searchParams: {},
          headers: { host: "127.0.0.1:4290", ...(overrides.headers ?? {}) },
          rawBody: overrides.rawBody ?? "",
          incoming: {} as never,
          response: {} as never,
        });

        const dnsRebind = await handler(
          makeReq({
            method: "GET",
            pathname: "/api/console/snapshot",
            headers: { host: "evil.example:4290" },
          }),
        );
        expect(dnsRebind?.status).toBe(403);

        const crossOrigin = await handler(
          makeReq({
            method: "POST",
            pathname: "/api/console/action",
            headers: { "x-bluebox-console": consoleKey, origin: "https://evil.example" },
            rawBody: JSON.stringify({ action: "stopEverything", payload: {} }),
          }),
        );
        expect(crossOrigin?.status).toBe(403);

        const crossSite = await handler(
          makeReq({
            method: "POST",
            pathname: "/api/console/setup/open",
            headers: { "x-bluebox-console": consoleKey, "sec-fetch-site": "cross-site" },
            rawBody: JSON.stringify({ pane: "accessibility" }),
          }),
        );
        expect(crossSite?.status).toBe(403);

        const badAction = await handler(
          makeReq({
            method: "POST",
            pathname: "/api/console/action",
            headers: { "x-bluebox-console": consoleKey },
            rawBody: JSON.stringify({ action: "doesNotExist", payload: {} }),
          }),
        );
        expect(badAction?.status).toBe(400);
        expect(badAction?.headers?.["x-content-type-options"]).toBe("nosniff");
        expect(badAction?.headers?.["cache-control"]).toBe("no-store");

        const badMode = await handler(
          makeReq({
            method: "POST",
            pathname: "/api/console/action",
            headers: { "x-bluebox-console": consoleKey },
            rawBody: JSON.stringify({ action: "prepareCall", payload: { mode: "BogusMode", destination: "+14155550101" } }),
          }),
        );
        expect(badMode?.status).toBe(400);

        const oversized = await handler(
          makeReq({
            method: "POST",
            pathname: "/api/console/action",
            headers: { "x-bluebox-console": consoleKey },
            rawBody: JSON.stringify({ action: "simulateCallerTurn", payload: { callId: "c1", text: "a".repeat(70_000) } }),
          }),
        );
        expect(oversized?.status).toBe(413);
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Telnyx TeXML response, bluebox setup --json, talk --dry-run, and strict CLI flag errors succeed cleanly (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const texml = buildStreamXml("texml", {
      streamUrl: "wss://bluebox.example.test/api/telephony/stream",
      callId: "telnyx-1",
      voiceId: "af_heart",
    });
    expect(texml).toContain('bidirectionalMode="rtp"');
    expect(texml).toContain('bidirectionalCodec="PCMU"');
    expect(texml).toContain('name="callId" value="telnyx-1"');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-setup-test-"));
    try {
      const res = await invokeCli(["setup", "--local", "--data-dir", tmpDir, "--json"]);
      expect(res.code).toBe(0);
      expect(res.json?.ok).toBe(true);
      const data = res.json?.data as { readonly items?: readonly { readonly id: string }[] } | undefined;
      expect(data?.items?.some((item) => item.id === "carrier-sip")).toBe(true);
      expect(data?.items?.some((item) => item.id === "voice-local")).toBe(true);

      const talkDry = await invokeCli(["talk", "--cmd", "claude -p", "--dry-run", "--local", "--json"]);
      expect(talkDry.code).toBe(0);
      expect(talkDry.json?.ok).toBe(true);
      const talkData = talkDry.json?.data as { readonly mode?: string; readonly target?: string } | undefined;
      expect(talkData?.mode).toBe("cli");
      expect(talkData?.target).toContain("claude -p");

      expect((await invokeCli(["serve", "--port", "99999", "--json"])).code).toBe(2);
      expect((await invokeCli(["voice", "list", "--local", "--voice-port", "0", "--json"])).code).toBe(2);
      expect((await invokeCli(["voice", "speak", "hi", "--sample-rate", "1234", "--json"])).code).toBe(2);
      expect((await invokeCli(["call", "live", "--to", "+14155550101", "--mode", "Bogus", "--json"])).code).toBe(2);
      const badNumbers = await invokeCli(["numbers", "bogus", "--data-dir", tmpDir, "--json"]);
      expect(badNumbers.code).toBe(2);
      expect(String(badNumbers.json?.error)).toContain('Unknown numbers subcommand "bogus"');
      expect((await invokeCli(["brain", "status", "--local", "--llm-url", "http://169.254.169.254", "--json"])).code).toBe(2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('bluebox talk --once dry-run, strict numeric/URL exit code 2, env-only API key handoff, and py_compile succeed silently (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const pyCompile = await runRealProcess("python3", ["-m", "py_compile", VOICE_TURN_SCRIPT]);
    expect(pyCompile.code).toBe(0);

    const dryRun = await runRealProcess(process.execPath, [
      CLI_MAIN,
      "talk",
      "--once",
      "--say",
      "Hello from voice mode",
      "--listen",
      "--voice",
      "af_heart",
      "--model",
      "paradee-8m",
      "--wait-timeout",
      "18",
      "--silence-ms",
      "1500",
      "--no-chime",
      "--dry-run",
      "--local",
      "--json",
    ]);
    expect(dryRun.code).toBe(0);
    expect(dryRun.stderr).toBe("");
    const dryJson = JSON.parse(dryRun.stdout) as {
      readonly ok?: boolean;
      readonly command?: string;
      readonly data?: {
        readonly dryRun?: boolean;
        readonly mode?: string;
        readonly voice?: string;
        readonly model?: string;
        readonly say?: string;
        readonly listen?: boolean;
        readonly waitTimeoutSec?: number;
        readonly silenceMs?: number;
        readonly chime?: boolean;
        readonly script?: string;
        readonly scriptExists?: boolean;
      };
    };
    expect(dryJson.ok).toBe(true);
    expect(dryJson.command).toBe("talk");
    expect(dryJson.data?.dryRun).toBe(true);
    expect(dryJson.data?.mode).toBe("once");
    expect(dryJson.data?.voice).toBe("af_heart");
    expect(dryJson.data?.model).toBe("paradee-8m");
    expect(dryJson.data?.say).toBe("Hello from voice mode");
    expect(dryJson.data?.listen).toBe(true);
    expect(dryJson.data?.waitTimeoutSec).toBe(18);
    expect(dryJson.data?.silenceMs).toBe(1500);
    expect(dryJson.data?.chime).toBe(false);
    expect(dryJson.data?.script?.endsWith("bluebox_voice_turn.py")).toBe(true);
    expect(dryJson.data?.scriptExists).toBe(true);

    const invalidCases: readonly (readonly string[])[] = [
      ["talk", "--once", "--wait-timeout", "0", "--dry-run", "--json"],
      ["talk", "--once", "--wait-timeout", "bogus", "--dry-run", "--json"],
      ["talk", "--once", "--wait-timeout", "-5", "--dry-run", "--json"],
      ["talk", "--once", "--silence-ms", "50", "--dry-run", "--json"],
      ["talk", "--once", "--silence-ms", "12.5", "--dry-run", "--json"],
      ["talk", "--once", "--silence-ms", "abc", "--dry-run", "--json"],
      ["talk", "--once", "--local", "--voice-url", "file:///etc/passwd", "--dry-run", "--json"],
      ["talk", "--once", "--local", "--voice-url", "http://169.254.169.254", "--dry-run", "--json"],
      ["talk", "--once", "--cmd", "claude -p", "--dry-run", "--json"],
    ];
    for (const argv of invalidCases) {
      const res = await runRealProcess(process.execPath, [CLI_MAIN, ...argv]);
      expect(res.code).toBe(2);
      const parsed = JSON.parse(res.stdout) as { readonly ok?: boolean; readonly error?: string };
      expect(parsed.ok).toBe(false);
      expect(typeof parsed.error).toBe("string");
    }

    const pyBadUrl = await runRealProcess("python3", [VOICE_TURN_SCRIPT, "--voice-url", "file:///etc/passwd", "--say", "hi"]);
    expect(pyBadUrl.code).toBe(2);
    expect((JSON.parse(pyBadUrl.stdout) as { readonly ok?: boolean }).ok).toBe(false);

    const pyMetaUrl = await runRealProcess("python3", [VOICE_TURN_SCRIPT, "--voice-url", "http://169.254.169.254", "--say", "hi"]);
    expect(pyMetaUrl.code).toBe(2);
    expect((JSON.parse(pyMetaUrl.stdout) as { readonly ok?: boolean }).ok).toBe(false);

    let capturedPath = "";
    let capturedApiKey = "";
    let capturedBody = "";
    const server = http.createServer((req, res) => {
      capturedPath = req.url ?? "";
      capturedApiKey = typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"] : "";
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        capturedBody = Buffer.concat(chunks).toString("utf8");
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "mock voice offline" }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr !== null ? addr.port : 0;
    try {
      const secretKey = "bb-silent-env-secret-check";
      const turnErr = await runRealProcess(
        process.execPath,
        [
          CLI_MAIN,
          "talk",
          "--once",
          "--say",
          "Silent HTTP verification",
          "--voice",
          "af_heart",
          "--model",
          "kokoro",
          "--voice-url",
          `http://127.0.0.1:${String(port)}`,
          "--local",
          "--json",
        ],
        { ...process.env, BLUEBOX_API_KEY: secretKey },
      );
      expect(turnErr.code).toBe(1);
      expect(turnErr.stdout).not.toContain(secretKey);
      const errJson = JSON.parse(turnErr.stdout) as { readonly ok?: boolean; readonly command?: string; readonly error?: string };
      expect(errJson.ok).toBe(false);
      expect(errJson.command).toBe("talk");
      expect(errJson.error).toContain("503");
      expect(capturedPath).toBe("/tts/bytes");
      expect(capturedApiKey).toBe(secretKey);
      const sentPayload = JSON.parse(capturedBody) as {
        readonly model_id?: string;
        readonly transcript?: string;
        readonly voice?: { readonly id?: string };
      };
      expect(sentPayload.model_id).toBe("kokoro");
      expect(sentPayload.transcript).toBe("Silent HTTP verification");
      expect(sentPayload.voice?.id).toBe("af_heart");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
