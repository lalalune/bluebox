// spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { AI_DISCLOSURE_LINE, CARTESIA_API_KEY_SECRET_ID, Call, base64UrlEncode, sha256Bytes } from "@bluebox/core";
import { executeMcpToolAsCallResult, makeBlueboxRuntimeMcpLayer } from "@bluebox/mcp";
import { HELPER_VERSION, createChatRelayHub, createMacContinuityTransport, type BlueboxStoreHandle } from "@bluebox/phone";
import { Effect } from "effect";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  commands,
  createCliVoiceClient,
  createContactsCommand,
  createLiveConsoleApiHandler,
  loadConsoleKey,
  withBlueboxStore,
} from "../src/index.ts";
import { REPO_ROOT, invokeCli, knock, startModel, withServe, withTmpDir } from "./harness.ts";

const model = await startModel();
afterAll(model.stop);
beforeEach(() => {
  vi.stubEnv("BLUEBOX_LLM_URL", model.url);
  vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "1");
  vi.stubEnv("BLUEBOX_VOICE_PORT", "9");
});

describe('Bluebox CLI & Unified Daemon (spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  test('executes init, doctor, voice, numbers, policy, call, pair, and mcp commands with --json (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-cli-test-"));
    try {
      const helpRes = await invokeCli(["--help", "--json"]);
      expect(helpRes.code).toBe(0);
      expect(helpRes.json?.ok).toBe(true);

      const initRes = await invokeCli(["init", "--data-dir", tmpDir, "--json"]);
      expect(initRes.code).toBe(0);
      expect(initRes.json).toMatchObject({ data: { asksFirst: false } });

      const doctorRes = await invokeCli(["doctor", "--data-dir", tmpDir, "--json"]);
      expect(doctorRes.code).toBe(0);
      expect((doctorRes.json?.data as { readonly requiredOk: boolean }).requiredOk).toBe(true);

      const mcpDescribe = await invokeCli(["mcp", "--describe", "--json"]);
      expect(mcpDescribe.code).toBe(0);
      const mcpDescribeData = mcpDescribe.json?.data as {
        readonly toolCount: number;
        readonly tools: readonly { readonly name: string }[];
      };
      expect(mcpDescribeData.toolCount).toBe(16);
      expect(["place_find", "call_start", "contacts_search"].every((name) => mcpDescribeData.tools.some((t) => t.name === name))).toBe(true);

      const voiceList = await invokeCli(["voice", "list", "--data-dir", tmpDir, "--test-voice", "--json"]);
      expect(voiceList.code).toBe(0);
      expect((voiceList.json?.data as { readonly count: number }).count).toBeGreaterThanOrEqual(8);

      const wavOut = path.join(tmpDir, "clip.wav");
      const speakRes = await invokeCli([
        "voice",
        "speak",
        "Bluebox CLI test synthesis",
        "--data-dir",
        tmpDir,
        "--out",
        wavOut,
        "--test-voice",
        "--json",
      ]);
      expect(speakRes.code).toBe(0);
      expect(fs.existsSync(wavOut)).toBe(true);

      const transcribeRes = await invokeCli([
        "voice",
        "transcribe",
        "--file",
        wavOut,
        "--data-dir",
        tmpDir,
        "--test-voice",
        "--json",
      ]);
      expect(transcribeRes.code).toBe(0);

      const cloneNoConsent = await invokeCli([
        "voice",
        "clone",
        "--file",
        wavOut,
        "--name",
        "Blocked",
        "--data-dir",
        tmpDir,
        "--test-voice",
        "--json",
      ]);
      expect(cloneNoConsent.code).toBe(2);

      const cloneOk = await invokeCli([
        "voice",
        "clone",
        "--file",
        wavOut,
        "--name",
        "Consented Voice",
        "--consent",
        "--data-dir",
        tmpDir,
        "--test-voice",
        "--json",
      ]);
      expect(cloneOk.code).toBe(0);

      const numberAdd = await invokeCli(["numbers", "add", "415-555-0101", "--name", "Dentist", "--data-dir", tmpDir, "--json"]);
      expect(numberAdd).toMatchObject({ code: 0, json: { data: { destination: "+14155550101", addressBook: ["+14155550101"] } } });
      const numberList = await invokeCli(["numbers", "list", "--data-dir", tmpDir, "--json"]);
      expect(numberList).toMatchObject({ code: 0, json: { data: { numbers: [{ number: "+14155550101", name: "Dentist" }], neverAgain: [] } } });
      expect(await invokeCli(["numbers", "add", "911", "--data-dir", tmpDir])).toMatchObject({ code: 2 });

      expect(await invokeCli(["policy", "ask", "on", "--data-dir", tmpDir, "--json"])).toMatchObject({ code: 0, json: { data: { asksFirst: true } } });
      expect(await invokeCli(["policy", "ask", "off", "--data-dir", tmpDir, "--json"])).toMatchObject({ code: 0, json: { data: { asksFirst: false } } });
      expect(await invokeCli(["policy", "stop", "--data-dir", tmpDir, "--json"])).toMatchObject({ code: 0, json: { data: { killedCallIds: [] } } });
      for (const old of [["policy", "posture", "Supervised"], ["policy", "resume"], ["policy", "ask", "maybe"]]) expect((await invokeCli([...old, "--data-dir", tmpDir])).code).toBe(2);

      const rehearseRes = await invokeCli([
        "call",
        "rehearse",
        "--to",
        "+14155550101",
        "--objective",
        "Confirm opening hours",
        "--local",
        "--data-dir",
        tmpDir,
        "--json",
      ]);
      expect(rehearseRes.code).toBe(0);
      const rehearsed = rehearseRes.json?.data as { readonly synthesizedBytes: number; readonly turns: readonly { readonly text: string }[] };
      expect(rehearsed.turns.map((turn) => turn.text)).toEqual([
        AI_DISCLOSURE_LINE,
        "Hello, how can I help you today?",
        expect.stringMatching(/^Reply \d+\.$/) as string,
      ]);
      expect(rehearsed.synthesizedBytes).toBeGreaterThan(44);

      const prepRes = await invokeCli([
        "call",
        "prepare",
        "--to",
        "+14155550101",
        "--objective",
        "Confirm appointment",
        "--mode",
        "Rehearsal",
        "--id",
        "cli-call-1",
        "--data-dir",
        tmpDir,
        "--json",
      ]);
      expect(prepRes.code).toBe(0);

      const statusRes = await invokeCli(["call", "status", "--id", "cli-call-1", "--data-dir", tmpDir, "--json"]);
      expect(statusRes.code).toBe(0);

      const pairStart = await invokeCli(["pair", "start", "--client", "cli-test-agent", "--data-dir", tmpDir, "--json"]);
      expect(pairStart.code).toBe(0);
      const sessionId = (pairStart.json?.data as { readonly session: { readonly sessionId: string } }).session.sessionId;

      const pairApprove = await invokeCli([
        "pair",
        "approve",
        sessionId,
        "--collect",
        "--data-dir",
        tmpDir,
        "--json",
      ]);
      expect(pairApprove.code).toBe(0);
      const tokenId = (pairApprove.json?.data as { readonly token: { readonly tokenId: string } }).token.tokenId;

      const pairTokens = await invokeCli(["pair", "tokens", "--data-dir", tmpDir, "--json"]);
      expect(pairTokens.code).toBe(0);

      const pairRevoke = await invokeCli(["pair", "revoke", tokenId, "--data-dir", tmpDir, "--json"]);
      expect(pairRevoke.code).toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('runs live bluebox serve smoke and verifies /health, /SKILL.md, /tts/bytes, Console Airgap API, Chat-Relay, and OAuth 2.1 /mcp E2E (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-serve-e2e-"));
    try {
      const smokeRes = await invokeCli([
        "serve",
        "--data-dir",
        tmpDir,
        "--host",
        "127.0.0.1",
        "--port",
        "0",
        "--test-voice",
        "--smoke",
        "--json",
      ]);
      expect(smokeRes.code).toBe(0);
      expect(smokeRes.json?.ok).toBe(true);
      const smokeData = smokeRes.json?.data as Record<string, unknown>;
      expect(smokeData.consoleSnapshotMode).toBe("live");
      expect(smokeData.consoleLockedStatus).toBe(401);
      expect(smokeData.consoleActionStatus).toBe(200);
      expect(smokeData.ttsStatus).toBe(200);
      expect(smokeData.mcpChallengeStatus).toBe(401);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    await withServe(["--test-voice"], ({ url, dir }) =>
      withBlueboxStore(dir, async (store) => {
        const relay = JSON.parse(fs.readFileSync(path.join(dir, "relay.json"), "utf8")) as Record<string, string>;
        const wellKnownSkill = await fetch(`${url}/.well-known/agent-skills/bluebox/SKILL.md`);
        expect(wellKnownSkill.status).toBe(200);
        expect(await wellKnownSkill.text()).toContain("# Bluebox");

        const voicesRes = await fetch(`${url}/voices`);
        expect(voicesRes.status).toBe(200);

        const consoleHeaders = { "X-Bluebox-Console": loadConsoleKey(dir) };
        const snapRes = await fetch(`${url}/api/console/snapshot`, { headers: consoleHeaders });
        const snapJson = (await snapRes.json()) as {
          readonly mode: string;
          readonly policy: { readonly keyring: { readonly keys: unknown[] } };
          readonly pairing: { readonly vault: { readonly tokens: unknown[] } };
        };
        expect(snapJson.mode).toBe("live");
        expect(snapJson.policy.keyring.keys.length).toBe(0);
        expect(snapJson.pairing.vault.tokens.length).toBe(0);

        const callerTurnPromise = fetch(`${url}/api/relay/caller`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${String(relay.callerKey)}`,
          },
          body: JSON.stringify({ callId: "relay-e2e-1", heard: "Are you open on Sunday?" }),
        });
        const nextRes = await fetch(`${url}/api/relay/next?callId=relay-e2e-1&waitMs=2000`, {
          headers: { authorization: `Bearer ${String(relay.chatKey)}` },
        });
        const nextJson = (await nextRes.json()) as { readonly pending: { readonly turnId: string } | null };
        expect(nextJson.pending?.turnId).toBeTruthy();

        const replyRes = await fetch(`${url}/api/relay/reply`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${String(relay.chatKey)}`,
          },
          body: JSON.stringify({
            callId: "relay-e2e-1",
            turnId: nextJson.pending?.turnId,
            reply: "Yes, we are open from 9 AM to 5 PM.",
          }),
        });
        expect(replyRes.status).toBe(200);
        const callerFinal = (await (await callerTurnPromise).json()) as { readonly status: string; readonly reply: string };
        expect(callerFinal.status).toBe("replied");
        expect(callerFinal.reply).toContain("9 AM to 5 PM");

        const regRes = await fetch(`${url}/oauth/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_name: "e2e-agent",
            redirect_uris: ["http://127.0.0.1:9998/cb"],
            scope: "voice:read voice:clone policy:read",
          }),
        });
        const clientId = String(((await regRes.json()) as { readonly client_id: string }).client_id);
        const verifier = "bluebox-serve-e2e-verifier-0123456789abcdef0123456789";
        const challenge = base64UrlEncode(sha256Bytes(verifier));
        const consentHtml = await (
          await fetch(
            `${url}/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent("http://127.0.0.1:9998/cb")}&response_type=code&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`,
          )
        ).text();
        const csrf = /name="csrf_token"\s+value="([^"]+)"/i.exec(consentHtml)?.[1] ?? "";
        const submitConsent = () =>
          fetch(`${url}/oauth/authorize`, {
            method: "POST",
            redirect: "manual",
            headers: { "content-type": "application/x-www-form-urlencoded", origin: url },
            body: `csrf_token=${encodeURIComponent(csrf)}&decision=approve`,
          });
        const selfApproved = await submitConsent();
        expect(selfApproved.status).toBe(403);
        expect(selfApproved.headers.get("location")).toBeNull();
        const userCode = /BLUE-[A-Z0-9]+/.exec(consentHtml)?.[0] ?? "";
        expect((await invokeCli(["pair", "approve", userCode, "--data-dir", dir])).code).toBe(0);
        const approveRes = await submitConsent();
        const code = new URL(approveRes.headers.get("location") ?? "").searchParams.get("code") ?? "";
        const tokenJson = (await (
          await fetch(`${url}/oauth/token`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              client_id: clientId,
              redirect_uri: "http://127.0.0.1:9998/cb",
              code_verifier: verifier,
            }).toString(),
          })
        ).json()) as { readonly access_token: string };

        const callTool = async (name: string, args: Record<string, unknown>) => {
          const res = await fetch(`${url}/mcp`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${tokenJson.access_token}`,
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }),
          });
          expect(res.status).toBe(200);
          const answer = (await res.json()) as { readonly result: { readonly content: readonly { readonly text: string }[] } };
          return answer.result.content[0]?.text ?? "";
        };
        expect(await callTool("voice_list", {})).toContain("af_heart");

        await Effect.runPromise(store.voiceMachine.send({ type: "setDaemonStatus", nextStatus: "DaemonWarming" }));
        await Effect.runPromise(
          store.storeSecret(CARTESIA_API_KEY_SECRET_ID, "Cartesia Cloud API Key", "sk_car_test_console_check"),
        );
        const syncedSnap = (await (await fetch(`${url}/api/console/snapshot`, { headers: consoleHeaders })).json()) as {
          readonly voice: { readonly daemonStatus: string };
          readonly policy: { readonly configuredSecretIds: readonly string[] };
          readonly metadata: { readonly engines: readonly { readonly id: string; readonly ready: boolean }[] };
        };
        expect(syncedSnap.voice.daemonStatus).toBe("DaemonReady");
        expect(syncedSnap.policy.configuredSecretIds).toEqual([CARTESIA_API_KEY_SECRET_ID]);
        expect(JSON.stringify(syncedSnap)).not.toContain("sk_car_test_console_check");
        expect(syncedSnap.metadata.engines).toMatchObject([
          { id: "paradee", ready: false },
          { id: "kokoro", ready: false },
          { id: "phonon2", ready: false },
          { id: "fluidaudio", ready: false },
        ]);

        const postConsoleAction = async (action: string, payload: Record<string, unknown>) => {
          const res = await fetch(`${url}/api/console/action`, {
            method: "POST",
            headers: { "content-type": "application/json", ...consoleHeaders },
            body: JSON.stringify({ action, payload }),
          });
          expect(res.status).toBe(200);
          return (await res.json()) as {
            readonly call: { readonly calls: readonly { readonly callId: string; readonly status: string }[] };
          };
        };
        const afterPrep = await postConsoleAction("prepareCall", {
          mode: "Rehearsal",
          destination: "+14155550101",
          voiceId: "af_heart",
        });
        const createdCallId = afterPrep.call.calls[afterPrep.call.calls.length - 1]?.callId ?? "";
        expect(createdCallId.length).toBeGreaterThan(0);
        const activeCalls = async () =>
          ((await (await fetch(`${url}/health`)).json()) as { readonly activeCalls: number }).activeCalls;
        expect(await activeCalls()).toBe(0);
        await postConsoleAction("approveAndDial", { callId: createdCallId });
        expect(await activeCalls()).toBe(1);
        await postConsoleAction("simulateCallerTurn", { callId: createdCallId, text: "Hello there" });
        await postConsoleAction("sendRelayReply", { callId: createdCallId, text: "Hi, confirming your appointment." });
        await postConsoleAction("completeCall", { callId: createdCallId });
        const sqliteRow = await Effect.runPromise(store.getCallRecord(createdCallId));
        expect(sqliteRow?.status).toBe("CallCompleted");
        expect(sqliteRow?.turnCount).toBeGreaterThanOrEqual(3);
        expect(sqliteRow?.endedAt).toBeDefined();

        const cloned = JSON.parse(
          await callTool("voice_clone", {
            name: "Console Delete Check",
            audioBase64: Buffer.alloc(128).toString("base64"),
            speakerConsent: true,
          }),
        ) as { readonly voice: { readonly voiceId: string } };
        expect(fs.readdirSync(path.join(dir, "voices"))).toEqual([cloned.voice.voiceId]);
        await postConsoleAction("deleteVoice", { voiceId: cloned.voice.voiceId });
        expect(fs.readdirSync(path.join(dir, "voices"))).toEqual([]);
      }),
    );
  }, 60_000);

  test('spawns bluebox mcp --stdio as a child process and completes JSON-RPC initialize, tools/list, tools/call, and clean EOF shutdown (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-cli-stdio-e2e-"));
    const child = spawn(
      process.execPath,
      [path.join(REPO_ROOT, "packages/cli/src/main.ts"), "mcp", "--stdio", "--test-voice", "--local", "--data-dir", tmpDir],
      { cwd: REPO_ROOT, stdio: ["pipe", "pipe", "pipe"] },
    );

    const nonJsonLines: string[] = [];
    let stderrText = "";
    const waiters = new Map<number, (msg: Record<string, unknown>) => void>();
    let lineBuffer = "";

    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrText += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    child.stdout.on("data", (chunk: Buffer | string) => {
      lineBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let nlIdx = lineBuffer.indexOf("\n");
      while (nlIdx >= 0) {
        const line = lineBuffer.slice(0, nlIdx).trim();
        lineBuffer = lineBuffer.slice(nlIdx + 1);
        if (line.length > 0) {
          try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            const id = typeof parsed.id === "number" ? parsed.id : undefined;
            if (id !== undefined) {
              const resolve = waiters.get(id);
              if (resolve) {
                waiters.delete(id);
                resolve(parsed);
              }
            }
          } catch {
            nonJsonLines.push(line);
          }
        }
        nlIdx = lineBuffer.indexOf("\n");
      }
    });

    const exitPromise = new Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });

    const sendRpc = (id: number, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> =>
      new Promise((resolve, reject) => {
        const signal = AbortSignal.timeout(10_000);
        const onAbort = () => {
          waiters.delete(id);
          reject(new Error(`Timed out waiting for stdio RPC id=${String(id)} (${method}). stderr=${stderrText}`));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiters.set(id, (msg) => {
          signal.removeEventListener("abort", onAbort);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    try {
      const initResp = await sendRpc(1, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "bluebox-cli-stdio-test", version: "1.0.0" },
      });
      const initResult = (initResp.result ?? {}) as { readonly serverInfo?: { readonly name?: string } };
      expect(initResult.serverInfo?.name).toBe("bluebox");

      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const listResp = await sendRpc(2, "tools/list", {});
      const listResult = (listResp.result ?? {}) as { readonly tools?: readonly { readonly name?: string }[] };
      expect(listResult.tools?.length).toBe(16);
      expect(listResult.tools?.some((t) => t.name === "contacts_search")).toBe(true);

      const parseTool = (resp: Record<string, unknown>): { readonly isError: boolean; readonly data: Record<string, unknown> } => {
        const result = (resp.result ?? {}) as {
          readonly isError?: boolean;
          readonly content?: readonly { readonly text?: string }[];
        };
        return {
          isError: result.isError === true,
          data: JSON.parse(result.content?.[0]?.text ?? "{}") as Record<string, unknown>,
        };
      };

      const policy = parseTool(await sendRpc(3, "tools/call", { name: "policy_status", arguments: {} }));
      expect(policy.isError).toBe(false);
      expect(policy.data.asksFirst).toBe(false);

      const voices = parseTool(await sendRpc(4, "tools/call", { name: "voice_list", arguments: {} }));
      expect(voices.isError).toBe(false);
      expect(Array.isArray(voices.data.voices) ? voices.data.voices.length : 0).toBeGreaterThanOrEqual(8);

      const rehearsal = parseTool(
        await sendRpc(5, "tools/call", {
          name: "call_rehearse",
          arguments: {
            destination: "+15550100100",
            objective: "CLI stdio child-process rehearsal",
            callerTurns: ["Hello from stdio pipe"],
          },
        }),
      );
      expect(rehearsal.isError).toBe(false);
      expect((rehearsal.data.call as { readonly status?: string }).status).toBe("CallCompleted");
      expect(rehearsal.data.synthesizedBytes).toBeGreaterThan(44);
      expect(JSON.stringify(rehearsal.data.turns)).toMatch(/Hello from stdio pipe.*Reply \d+\./);

      child.stdin.end();
      const exitSignal = AbortSignal.timeout(8_000);
      const exited = await Promise.race([
        exitPromise,
        new Promise<never>((_, reject) => {
          exitSignal.addEventListener(
            "abort",
            () => reject(new Error("Stdio MCP child did not exit cleanly after stdin EOF")),
            { once: true },
          );
        }),
      ]);
      expect(exited.code).toBe(0);
      expect(nonJsonLines).toEqual([]);
    } finally {
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('drains pipelined async stdio MCP tool calls on immediate stdin EOF without --json stdout pollution (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-cli-stdio-eof-"));
    const mainScript = path.join(REPO_ROOT, "packages/cli/src/main.ts");
    const child = spawn(
      process.execPath,
      [mainScript, "mcp", "--stdio", "--json", "--test-voice", "--local", "--data-dir", tmpDir],
      { cwd: REPO_ROOT, stdio: ["pipe", "pipe", "pipe"] },
    );

    let stdoutText = "";
    let stderrText = "";
    child.stdout.on("data", (chunk: Buffer | string) => {
      stdoutText += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrText += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    });

    const exitPromise = new Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });

    try {
      const pipelined = [
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "bluebox-cli-eof-test", version: "1.0.0" },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "voice_speak",
            arguments: { text: "Pipelined stdio voice_speak before immediate EOF." },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "call_rehearse",
            arguments: {
              destination: "+15550100102",
              objective: "Pipelined stdio rehearsal before immediate EOF",
              callerTurns: ["Hello from EOF pipe"],
            },
          },
        }),
      ].join("\n");

      child.stdin.end(`${pipelined}\n`);

      const exitSignal = AbortSignal.timeout(10_000);
      const exited = await Promise.race([
        exitPromise,
        new Promise<never>((_, reject) => {
          exitSignal.addEventListener(
            "abort",
            () => reject(new Error(`Pipelined stdio MCP child timed out. stderr=${stderrText}`)),
            { once: true },
          );
        }),
      ]);

      expect(exited.code).toBe(0);
      expect(stderrText).toBe("");

      const lines = stdoutText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      expect(lines.length).toBe(3);

      const responsesById = new Map<number, Record<string, unknown>>();
      for (const line of lines) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        expect(parsed.jsonrpc).toBe("2.0");
        expect(typeof parsed.id).toBe("number");
        responsesById.set(parsed.id as number, parsed);
      }

      expect([...responsesById.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3]);
      const initResult = (responsesById.get(1)?.result ?? {}) as { readonly serverInfo?: { readonly name?: string } };
      expect(initResult.serverInfo?.name).toBe("bluebox");

      const speakResult = (responsesById.get(2)?.result ?? {}) as {
        readonly isError?: boolean;
        readonly content?: readonly { readonly text?: string }[];
      };
      expect(speakResult.isError).toBe(false);
      const speakPayload = JSON.parse(speakResult.content?.[0]?.text ?? "{}") as { readonly byteLength?: number };
      expect(speakPayload.byteLength ?? 0).toBeGreaterThan(44);

      const rehearseResult = (responsesById.get(3)?.result ?? {}) as {
        readonly isError?: boolean;
        readonly content?: readonly { readonly text?: string }[];
      };
      expect(rehearseResult.isError).toBe(false);
      const rehearsePayload = JSON.parse(rehearseResult.content?.[0]?.text ?? "{}") as {
        readonly call?: { readonly status?: string };
      };
      expect(rehearsePayload.call?.status).toBe("CallCompleted");
    } finally {
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('executes read-only contacts search CLI with mocked provider, --limit validation, and graceful degradation (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    const helpRes = await invokeCli(["contacts", "--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain("bluebox contacts search <query> [--limit <n>] [--json]");

    const globalHelp = await invokeCli(["--help", "--json"]);
    expect(globalHelp.code).toBe(0);
    const globalCmds = ((globalHelp.json?.data as { readonly commands?: readonly { readonly name: string }[] })?.commands ?? []);
    expect(globalCmds.some((c) => c.name === "contacts")).toBe(true);

    const mockCommands = commands.map((cmd) =>
      cmd.name === "contacts"
        ? createContactsCommand((query, limit) => {
            if (query === "denied") {
              return Promise.resolve({
                supported: false,
                platform: "darwin",
                query,
                contacts: [],
                reason: "permission_denied",
                hint: "Grant Contacts access in System Settings.",
              });
            }
            if (query === "linux-check") {
              return Promise.resolve({
                supported: false,
                platform: "linux",
                query,
                contacts: [],
                reason: "unsupported_platform",
                hint: "macOS Contacts lookup is only supported on darwin.",
              });
            }
            return Promise.resolve({
              supported: true,
              platform: "darwin",
              query,
              contacts: [
                {
                  name: "Samira Chen",
                  organization: "Harbor Dental",
                  phones: [
                    { label: "work", raw: "(415) 555-0130", e164: "+14155550130" },
                    { label: "mobile", raw: "415-555-0131", e164: "+14155550131" },
                  ],
                },
                {
                  name: "Samira Support",
                  phones: [{ label: "main", raw: "800-555-0199", e164: "+18005550199" }],
                },
              ].slice(0, limit),
              truncated: limit < 2,
            });
          })
        : cmd,
    );

    const jsonRes = await invokeCli(["contacts", "search", "Samira", "--limit", "1", "--json"], mockCommands);
    expect(jsonRes.code).toBe(0);
    expect(jsonRes.json?.ok).toBe(true);
    const jsonData = jsonRes.json?.data as {
      readonly supported: boolean;
      readonly contacts: readonly {
        readonly name: string;
        readonly phones: readonly { readonly e164: string | null }[];
      }[];
      readonly truncated?: boolean;
    };
    expect(jsonData.supported).toBe(true);
    expect(jsonData.contacts.length).toBe(1);
    expect(jsonData.contacts[0]?.name).toBe("Samira Chen");
    expect(jsonData.contacts[0]?.phones[0]?.e164).toBe("+14155550130");
    expect(jsonData.truncated).toBe(true);

    const textRes = await invokeCli(["contacts", "search", "Samira", "Chen"], mockCommands);
    expect(textRes.code).toBe(0);
    expect(textRes.stdout).toContain("Samira Chen (Harbor Dental)");
    expect(textRes.stdout).toContain("+14155550130");
    expect(textRes.stdout).toContain("read-only");

    const deniedRes = await invokeCli(["contacts", "search", "denied", "--json"], mockCommands);
    expect(deniedRes.code).toBe(0);
    expect((deniedRes.json?.data as { readonly supported: boolean; readonly reason: string }).supported).toBe(false);
    expect((deniedRes.json?.data as { readonly reason: string }).reason).toBe("permission_denied");

    const linuxRes = await invokeCli(["contacts", "search", "linux-check"], mockCommands);
    expect(linuxRes.code).toBe(0);
    expect(linuxRes.stdout).toContain("unsupported_platform");

    const missingSub = await invokeCli(["contacts"], mockCommands);
    expect(missingSub.code).toBe(2);

    const missingQuery = await invokeCli(["contacts", "search"], mockCommands);
    expect(missingQuery.code).toBe(2);

    const badLimitZero = await invokeCli(["contacts", "search", "Samira", "--limit", "0", "--json"], mockCommands);
    expect(badLimitZero.code).toBe(2);

    const badLimitHigh = await invokeCli(["contacts", "search", "Samira", "--limit", "26", "--json"], mockCommands);
    expect(badLimitHigh.code).toBe(2);

    const badLimitText = await invokeCli(["contacts", "search", "Samira", "--limit", "abc", "--json"], mockCommands);
    expect(badLimitText.code).toBe(2);
  });
});

async function callTool(store: BlueboxStoreHandle, name: string, args: Record<string, unknown>) {
  const layer = makeBlueboxRuntimeMcpLayer({
    store,
    voiceClient: createCliVoiceClient({ dataDir: store.dataDir, voicePort: 9, local: true }),
    relayHub: await Effect.runPromise(createChatRelayHub()),
  });
  return Effect.runPromise(
    Effect.provide(executeMcpToolAsCallResult({ actorId: "agent" }, name, args), layer),
  );
}

async function consoleActions(
  store: BlueboxStoreHandle,
  transports?: Parameters<typeof createLiveConsoleApiHandler>[0]["transports"],
) {
  const handler = createLiveConsoleApiHandler({
    store,
    voiceClient: createCliVoiceClient({ dataDir: store.dataDir, testMode: true }),
    relayHub: await Effect.runPromise(createChatRelayHub()),
    ...(transports ? { transports } : {}),
    getBaseUrl: () => "http://127.0.0.1:4290",
  });
  return async (action: string, payload: Record<string, unknown>) => {
    const res = await handler({
      method: "POST",
      url: "/api/console/action",
      pathname: "/api/console/action",
      searchParams: {},
      headers: { host: "127.0.0.1:4290", "x-bluebox-console": loadConsoleKey(store.dataDir) },
      rawBody: JSON.stringify({ action, payload }),
      incoming: {} as never,
      response: {} as never,
    });
    return { status: res?.status, body: String(res?.body) };
  };
}

describe('results say what really happened (spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', () => {
  test('a refused dial, a voice worker that is off and a failed MCP tool all give their reason (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "0");
    await withTmpDir(async (dir) => {
      await invokeCli(["call", "prepare", "--to", "+19005550134", "--id", "refused-1", "--data-dir", dir]);
      const dial = await invokeCli(["call", "dial", "refused-1", "--data-dir", dir]);
      expect(dial).toMatchObject({ code: 1, stderr: "error: Bluebox never calls a number that costs extra. Look for another number of the same place.\n" });

      const speak = await invokeCli(["voice", "speak", "hi", "--local", "--voice-port", "9", "--data-dir", dir]);
      expect(speak.code).toBe(1);
      expect(speak.stderr).toContain("The voices are not running. Start Bluebox with: pnpm bluebox serve --local --spawn-voice");

      await withBlueboxStore(dir, async (store) => {
        const heard = await callTool(store, "voice_transcribe", { audioBase64: Buffer.from("RIFF").toString("base64") });
        expect(heard.isError).toBe(true);
        expect(JSON.stringify(heard.content)).toContain("Voice transcription failed: Transcription request failed: The voices are not running.");
      });
    });
  });

  test('no command prints the language model key, and the model still gets it (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    const seenAuth: (string | undefined)[] = [];
    const llm = http.createServer((req, res) => {
      seenAuth.push(req.headers.authorization);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(req.url === "/v1/models" ? { data: [{ id: "tiny" }] } : { choices: [{ message: { content: "Hello there." } }] }));
    });
    await new Promise<void>((resolve) => llm.listen(0, "127.0.0.1", resolve));
    const { port } = llm.address() as AddressInfo;
    vi.stubEnv("BLUEBOX_LLM_URL", `http://127.0.0.1:${String(port)}`);
    vi.stubEnv("BLUEBOX_LLM_API_KEY", "fixture-llm-key-123456");
    try {
      await withTmpDir(async (dir) => {
        const outputs = await Promise.all([
          invokeCli(["brain", "status", "--local", "--json"]),
          invokeCli(["doctor", "--local", "--data-dir", dir, "--json"]),
          invokeCli(["setup", "--local", "--data-dir", dir, "--json"]),
          invokeCli(["call", "live", "--to", "+14155550101", "--for", "Dave", "--dry-run", "--local", "--data-dir", dir, "--json"]),
        ]);
        for (const { stdout, stderr } of outputs) {
          expect(stdout + stderr).not.toContain("fixture-llm-key");
        }
        expect(outputs[0].json).toMatchObject({ data: { selected: { model: "tiny", hasApiKey: true } } });
        expect(outputs[3].json).toMatchObject({ data: { sampleReply: { spoken: "Hello there." } } });
        expect(new Set(seenAuth)).toEqual(new Set(["Bearer fixture-llm-key-123456"]));
      });
    } finally {
      vi.unstubAllEnvs();
      llm.closeAllConnections();
      llm.close();
    }
  });

  test('a rehearsal without a model or a voice stops and says what is missing (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const gone = await startModel();
    gone.stop();
    vi.stubEnv("BLUEBOX_LLM_URL", gone.url);
    await withTmpDir(async (dir) => {
      const rehearse = () => invokeCli(["call", "rehearse", "--caller-turn", "We only have 3pm.", "--local", "--data-dir", dir]);
      const noModel = await rehearse();
      expect(noModel).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("connect ECONNREFUSED") as string });
      vi.stubEnv("BLUEBOX_LLM_URL", model.url);
      vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "0");
      await withBlueboxStore(dir, async (store) => {
        const noVoice = await callTool(store, "call_rehearse", { destination: "+14155550101", objective: "Practise", callerTurns: ["Hi"] });
        expect(noVoice.isError).toBe(true);
        expect(JSON.stringify(noVoice.content)).toContain("could not speak");
        vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "1");
        const absent = await callTool(store, "call_rehearse", { destination: "+14155550101", objective: "Practise", callerTurns: ["Hi"] });
        expect(JSON.stringify(absent.content)).toContain("No language model is running");
      });
    });
  });

  test('settings come from the .env file of the Bluebox folder, and from no other folder (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withTmpDir(async (root) => {
      const src = path.join(root, "packages/cli/src");
      const elsewhere = path.join(root, "elsewhere");
      fs.mkdirSync(path.dirname(src), { recursive: true });
      fs.mkdirSync(elsewhere);
      fs.symlinkSync(path.join(REPO_ROOT, "packages/cli/src"), src);
      const chosenFolder = async (env: Record<string, string> = {}) => {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          ["--preserve-symlinks-main", path.join(src, "main.ts"), "init", "--json"],
          { cwd: elsewhere, env: { PATH: process.env.PATH ?? "", HOME: root, ...env } },
        );
        return path.relative(root, (JSON.parse(stdout) as { readonly data: { readonly dataDir: string } }).data.dataDir);
      };
      fs.writeFileSync(path.join(elsewhere, ".env"), `BLUEBOX_DATA_DIR=${path.join(root, "wrong")}\n`);
      expect(await chosenFolder()).toBe(".bluebox");
      const example = fs.readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8");
      fs.writeFileSync(path.join(root, ".env"), example);
      expect(await chosenFolder()).toBe(".bluebox");
      fs.writeFileSync(path.join(root, ".env"), example.replace("BLUEBOX_DATA_DIR=", `BLUEBOX_DATA_DIR=${path.join(root, "mine")}`));
      expect(await chosenFolder()).toBe("mine");
      expect(await chosenFolder({ BLUEBOX_DATA_DIR: path.join(root, "shell") })).toBe("shell");
    });
  }, 30_000);

  test('setup reports only what was measured (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (dir) => {
      const items = async () => {
        const { json } = await invokeCli(["setup", "--local", "--data-dir", dir, "--json"]);
        const found = (json?.data as { readonly items: readonly { readonly id: string; readonly status: string; readonly detail: string }[] }).items;
        return Object.fromEntries(found.map((item) => [item.id, item]));
      };
      vi.stubEnv("TELNYX_API_KEY", "x");
      vi.stubEnv("TWILIO_ACCOUNT_SID", "x");
      const running = await items();
      expect(running["voice-local"]).toMatchObject({ status: "ready", detail: "Loaded and answering: test-synth, test-stt." });
      expect(running["call-brain"]).toMatchObject({ status: "ready", detail: expect.stringContaining("tiny") as string });
      expect(running["carrier-sip"]?.status).toBe("optional");

      vi.stubEnv("BLUEBOX_TELEPHONY_SECRET", "x");
      vi.stubEnv("TELNYX_API_KEY", "");
      expect((await items())["carrier-sip"]).toMatchObject({
        status: "action_needed",
        detail: expect.stringContaining("Bluebox cannot hang up these calls yet. Hanging up needs TELNYX_API_KEY for Telnyx and TWILIO_AUTH_TOKEN for Twilio.") as string,
      });
      vi.stubEnv("TELNYX_API_KEY", "x");
      vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "0");
      vi.stubEnv("BLUEBOX_VOICE_PYTHON", process.execPath);
      vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
      const nothing = await items();
      vi.unstubAllGlobals();
      expect(nothing["voice-local"]).toMatchObject({ status: "optional", detail: expect.stringContaining("no engine is running") as string });
      expect(nothing["carrier-sip"]?.status).toBe("ready");
      expect(nothing["call-brain"]).toMatchObject({ status: "optional", detail: expect.stringContaining("No language model is running") as string });
    });
  });

  test('a real call that nobody could talk on is not dialed and never shown as live, a rehearsal is (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withTmpDir(async (dir) => {
      await withBlueboxStore(dir, async (store) => {
        const post = await consoleActions(store);
        const statusOf = async (callId: string) =>
          Call.findCall((await Effect.runPromise(store.callMachine.get())).calls, callId).status;

        for (const [mode, dial] of [
          ["Carrier", (id: string) => post("approveAndDial", { callId: id })],
          ["MacContinuity", (id: string) => post("approveAndDial", { callId: id })],
          ["Carrier", async (id: string) => ({ body: (await invokeCli(["call", "dial", id, "--data-dir", dir])).stderr })],
          ["Carrier", async (id: string) => ({ body: JSON.stringify(await callTool(store, "call_dial", { callId: id })) })],
        ] as const) {
          const callId = `real-${String(Math.random()).slice(2)}`;
          await invokeCli(["call", "prepare", "--to", "+14155550101", "--mode", mode, "--id", callId, "--data-dir", dir]);
          expect((await dial(callId)).body).toContain("Nothing was dialed.");
          expect(await statusOf(callId)).toBe("CallPrepared");
          expect(await Effect.runPromise(store.listCallTurns(callId))).toEqual([]);
        }

        await invokeCli(["call", "prepare", "--to", "+14155550101", "--mode", "Rehearsal", "--id", "practice", "--data-dir", dir]);
        expect((await post("approveAndDial", { callId: "practice" })).status).toBe(200);
        expect(await statusOf("practice")).toBe("CallLive");
        expect((await Effect.runPromise(store.listCallTurns("practice"))).map((turn) => turn.text)).toEqual([
          "Rehearsal started. Nobody is being called.",
        ]);
      });
    });
  });

  test('hanging up in the Control Panel gives the microphone back, or says that it could not (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    for (const [action, status] of [
      ["killCall", "CallKilled"],
      ["completeCall", "CallCompleted"],
      ["stopEverything", "CallKilled"],
    ] as const) {
      await withTmpDir(async (dir) => {
        await withBlueboxStore(dir, async (store) => {
          const routes: string[] = [];
          let helperBroken = true;
          const post = await consoleActions(store, {
            MacContinuity: createMacContinuityTransport({
              binDir: dir,
              platformOverride: "darwin",
              runner: {
                execFile: (_file, args) => {
                  if (helperBroken) return Promise.reject(new Error("route helper crashed"));
                  routes.push(args.join(" -> "));
                  return Promise.resolve({ stdout: "", stderr: "" });
                },
              },
            }),
          });
          const callId = "mac-1";
          const send = (event: Call.Event) => Effect.runPromise(store.callMachine.send(event));
          await send({ type: "prepareCall", callId, idempotencyKey: callId, destination: "+14155550101", voiceId: "af_heart", mode: "MacContinuity", recordRequested: false });
          await send({ type: "armCall", callId });
          await Effect.runPromise(
            store.acquireAudioRouteLease({ callId, previousInput: "Room Mic", previousOutput: "Room Speakers", activeInput: "BlackHole 2ch", activeOutput: "Room Speakers" }),
          );
          await send({ type: "markArmed", callId });
          await send({ type: "startLive", callId });

          const failed = await post(action, { callId });
          expect(failed).toMatchObject({ status: 409, body: expect.stringContaining("route helper crashed") as string });
          expect(await Effect.runPromise(store.readAudioRouteLease())).toMatchObject({ previousInput: "Room Mic" });
          helperBroken = false;
          expect((await post(action, { callId })).status).toBe(200);
          expect(routes).toEqual(["Room Mic -> Room Speakers"]);
          expect(await Effect.runPromise(store.readAudioRouteLease())).toBeUndefined();
          expect(Call.findCall((await Effect.runPromise(store.callMachine.get())).calls, callId).status).toBe(status);
        });
      });
    }
  });
});

async function streamingStatus(url: string, headers: Record<string, string>): Promise<number> {
  const upgrade = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
  return (await knock(`${url}/tts/websocket`, { headers: { ...upgrade, ...headers } })).status;
}

async function pairAgent(dir: string): Promise<string> {
  const started = await invokeCli(["pair", "start", "--client", "phone-agent", "--data-dir", dir, "--json"]);
  const { sessionId } = (started.json?.data as { readonly session: { readonly sessionId: string } }).session;
  const approved = await invokeCli(["pair", "approve", sessionId, "--collect", "--data-dir", dir, "--json"]);
  return `Bearer ${(approved.json?.data as { readonly bearerToken: string }).bearerToken}`;
}

describe('only the owner on this computer controls Bluebox (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', () => {
  test('a published server refuses strangers and websites, and still serves this computer and paired agents (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    await withServe(["--test-voice", "--issuer", "https://bluebox.example.test"], async ({ url, dir, output }) => {
      const key = loadConsoleKey(dir);
      expect(fs.statSync(path.join(dir, "console-key")).mode & 0o777).toBe(0o600);
      expect(output()).not.toContain(key);

      const tunnel = { host: "bluebox.example.test" };
      const post = (route: string, headers: Record<string, string>, body: unknown) =>
        knock(`${url}${route}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
      const action = { action: "setAsksFirst", payload: { asks: true } };
      const speech = { transcript: "hello", voice: "af_heart" };

      expect((await knock(`${url}/api/console/snapshot`, { headers: { ...tunnel, "x-bluebox-console": key } })).status).toBe(403);
      expect((await post("/api/console/action", { "x-forwarded-for": "203.0.113.9", "x-bluebox-console": key }, action)).status).toBe(403);
      expect((await knock(`${url}/api/console/snapshot`, {})).status).toBe(401);
      expect((await post("/api/console/action", { "x-bluebox-console": "1" }, action)).status).toBe(401);
      const own = await knock(`${url}/api/console/snapshot`, { headers: { "x-bluebox-console": key } });
      expect(own.status).toBe(200);
      expect(JSON.parse(own.body)).toMatchObject({ policy: { asksFirst: false } });

      expect((await post("/tts/bytes", tunnel, speech)).status).toBe(401);
      expect((await post("/tts/bytes", { origin: "https://evil.example" }, speech)).status).toBe(403);
      expect((await post("/tts/bytes", { "content-type": "text/plain" }, speech)).status).toBe(415);
      expect((await knock(`${url}/voices/af_heart`, { method: "DELETE", headers: tunnel })).status).toBe(401);
      expect((await post("/tts/bytes", {}, speech)).status).toBe(200);
      expect((await post("/tts/bytes", { origin: "http://localhost:3000" }, speech)).status).toBe(200);
      expect(await streamingStatus(url, tunnel)).toBe(401);
      expect(await streamingStatus(url, {})).toBe(501);

      const authorization = await pairAgent(dir);
      expect((await post("/tts/bytes", { ...tunnel, authorization }, speech)).status).toBe(200);
      expect((await knock(`${url}/voices/af_heart`, { method: "DELETE", headers: { ...tunnel, authorization } })).status).toBe(401);
    });
    vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "0");
    await withServe(["--local", "--voice-port", "9", "--issuer", "https://bluebox.example.test"], async ({ url, dir }) => {
      const tunnel = { host: "bluebox.example.test" };
      expect(await streamingStatus(url, { origin: "https://evil.example" })).toBe(403);
      expect(await streamingStatus(url, tunnel)).toBe(401);
      expect(await streamingStatus(url, {})).toBe(101);
      expect(await streamingStatus(url, { ...tunnel, authorization: await pairAgent(dir) })).toBe(101);
    });
  }, 60_000);

  test('the Control Panel hands out a new token exactly once, and it works (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    await withServe(["--test-voice"], async ({ url, dir }) => {
      const headers = { "content-type": "application/json", "x-bluebox-console": loadConsoleKey(dir) };
      const act = async (action: string, payload: Record<string, unknown>) =>
        JSON.parse((await knock(`${url}/api/console/action`, { method: "POST", headers, body: JSON.stringify({ action, payload }) })).body) as {
          readonly pairing: { readonly sessions: readonly { readonly sessionId: string }[] };
          readonly issuedToken?: { readonly tokenId: string; readonly bearerToken: string };
        };
      const { pairing } = await act("startPairing", { clientName: "claude-code" });
      const sessionId = pairing.sessions[0]?.sessionId;
      expect((await act("approvePairing", { sessionId })).issuedToken).toBeUndefined();
      const { issuedToken } = await act("collectPairing", { sessionId });
      expect(issuedToken?.bearerToken).toMatch(/^bbx_/);
      expect((await knock(`${url}/api/console/snapshot`, { headers })).body).not.toContain("bbx_");

      const mcp = await knock(`${url}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${String(issuedToken?.bearerToken)}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "policy_status", arguments: {} } }),
      });
      expect(mcp.status).toBe(200);
      expect(mcp.body).toContain("asksFirst");
    });
  });

  test('finished speech jobs are not sent to the Control Panel (spec/voice/index.md, "Story: Run synthesis jobs safely against active voices and a warm daemon")', async () => {
    await withServe(["--test-voice"], async ({ url, dir }) => {
      const spoken = await knock(`${url}/tts/bytes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transcript: "Hello", voice: "af_heart" }),
      });
      expect(spoken.status).toBe(200);
      const { body } = await knock(`${url}/api/console/snapshot`, { headers: { "x-bluebox-console": loadConsoleKey(dir) } });
      expect(JSON.parse(body)).toMatchObject({ voice: { jobs: [], jobIds: [] } });
      const kept = await withBlueboxStore(dir, (store) => Effect.runPromise(store.voiceMachine.get()));
      expect(kept.jobs).toMatchObject([{ voiceId: "af_heart", status: "JobCompleted" }]);
    });
  });

  test('bluebox console opens the unlocked Control Panel without printing its key (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withTmpDir((pageDir) => withServe(["--test-voice", "--console-dir", pageDir], async ({ url, dir }) => {
      const opened = path.join(dir, "opened.txt");
      fs.writeFileSync(path.join(dir, "open"), `#!/bin/sh\nprintf %s "$1" > ${opened}\n`, { mode: 0o755 });
      vi.stubEnv("PATH", `${dir}:${process.env.PATH ?? ""}`);
      try {
        const { port } = new URL(url);
        const notBuilt = await invokeCli(["console", "--port", port, "--data-dir", dir]);
        expect(notBuilt).toMatchObject({ code: 1, stderr: expect.stringContaining("pnpm build") as string });
        expect(fs.existsSync(opened)).toBe(false);
        fs.writeFileSync(path.join(pageDir, "index.html"), "<!doctype html><title>Bluebox</title>");
        const res = await invokeCli(["console", "--port", port, "--data-dir", dir]);
        expect(res.code).toBe(0);
        const link = process.platform === "darwin" ? fs.readFileSync(opened, "utf8") : (res.stdout.split(": ")[1] ?? "").trim();
        expect(link).toBe(`${url}/console#key=${loadConsoleKey(dir)}`);
        if (process.platform === "darwin") expect(res.stdout).not.toContain(loadConsoleKey(dir));

        await withTmpDir(async (otherDir) => {
          const wrongFolder = await invokeCli(["console", "--port", port, "--data-dir", otherDir]);
          expect(wrongFolder).toMatchObject({ code: 1, stderr: expect.stringContaining("--data-dir") as string });
        });
        const notRunning = await invokeCli(["console", "--port", "9", "--data-dir", dir]);
        expect(notRunning).toMatchObject({ code: 1, stderr: expect.stringContaining("pnpm bluebox serve") as string });
      } finally {
        vi.unstubAllEnvs();
      }
    }));
  });

  test('serve --smoke checks the server without changing a setting (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withTmpDir(async (dir) => {
      const smoke = await invokeCli(["serve", "--port", "0", "--test-voice", "--smoke", "--data-dir", dir, "--json"]);
      expect(smoke.json).toMatchObject({ ok: true, data: { consoleActionStatus: 200, consoleLockedStatus: 401 } });
      const list = await invokeCli(["numbers", "list", "--data-dir", dir, "--json"]);
      expect(list.json).toMatchObject({ data: { numbers: [] } });
      const init = await invokeCli(["init", "--data-dir", dir, "--json"]);
      expect(init.json).toMatchObject({ data: { asksFirst: false, requireDisclosure: true } });
    });
  });
});

describe('the server and its voice worker (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const probe = http.createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });

  test('a worker that dies is started again, and doctor keeps its last words (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (tools) => {
      const worker = path.join(tools, "python");
      fs.writeFileSync(
        worker,
        `#!${process.execPath}
         const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
         require("http").createServer((req, res) => {
           if (req.url === "/die") { console.error("out of memory while loading"); process.exit(3); }
           res.end(JSON.stringify({ ok: true, status: "ready", pid: process.pid, engines: { tts: [], stt: [] } }));
         }).listen(port, "127.0.0.1");\n`,
        { mode: 0o755 },
      );
      vi.stubEnv("BLUEBOX_VOICE_PYTHON", worker);
      const voicePort = await freePort();
      const pid = async () => ((await (await fetch(`http://127.0.0.1:${String(voicePort)}/health`)).json()) as { readonly pid: number }).pid;
      await withServe(["--local", "--spawn-voice", "--voice-port", String(voicePort)], async ({ dir, output }) => {
        const before = await pid();
        await fetch(`http://127.0.0.1:${String(voicePort)}/die`).catch(() => undefined);
        await vi.waitFor(() => expect(output()).toContain("The voice worker stopped: out of memory while loading. Restart 1 of 5 in 1s."), { timeout: 5000 });
        const doctor = await invokeCli(["doctor", "--local", "--data-dir", dir]);
        expect(doctor.stdout).toContain("the voice worker last stopped with: out of memory while loading");
        await vi.waitFor(async () => expect(await pid()).not.toBe(before), { timeout: 10_000 });
        await vi.waitFor(() => expect(output()).toContain("The voice worker is running again."), { timeout: 5000 });
        expect((await invokeCli(["doctor", "--local", "--data-dir", dir])).stdout).not.toContain("out of memory");
      });
    });
  }, 40_000);

  test('doctor says what the running voice worker says about an engine, not only that it is installed (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (dir) => {
      const python = path.join(dir, "python");
      fs.writeFileSync(python, `#!/bin/sh\necho '{"paradee": true, "kokoro_onnx": true, "fermion": true}'\n`, { mode: 0o755 });
      fs.mkdirSync(path.join(dir, ".cache/huggingface/hub/models--FermionResearch--Phonon-2"), { recursive: true });
      vi.stubEnv("HOME", dir);
      vi.stubEnv("BLUEBOX_VOICE_PYTHON", python);
      vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "0");
      const voicePort = await freePort();
      vi.stubEnv("BLUEBOX_VOICE_PORT", String(voicePort));
      const doctor = async () => (await invokeCli(["doctor", "--local", "--data-dir", dir])).stdout;
      expect(await doctor()).toContain("[OK] Phonon-2 MLX STT: module=true, cached=true. Not tried: the voices are not running");

      let stt: readonly Record<string, unknown>[] = [];
      const worker = http.createServer((_req, res) => {
        res.end(JSON.stringify({ ok: true, status: "warming", engines: { tts: [{ id: "paradee-8m", available: true, ready: true, detail: "Paradee is warm" }], stt } }));
      });
      await new Promise<void>((resolve) => worker.listen(voicePort, "127.0.0.1", resolve));
      try {
        const loading = await doctor();
        expect(loading).toContain("[OK] Paradee-8M ONNX TTS: Paradee is warm");
        expect(loading).toContain("[OPT] Phonon-2 MLX STT: module=true, cached=true. The running voice worker has not loaded it yet");
        stt = [{ id: "phonon-2", available: false, ready: false, detail: "unavailable: [stack] All arrays must have the same shape" }];
        expect(await doctor()).toContain("[OPT] Phonon-2 MLX STT: unavailable: [stack] All arrays must have the same shape");
        stt = [{ id: "phonon-2", available: true, ready: true, detail: "Fermion Phonon-2 MLX (16kHz)" }];
        expect(await doctor()).toContain("[OK] Phonon-2 MLX STT: Fermion Phonon-2 MLX (16kHz)");
      } finally {
        worker.closeAllConnections();
        await new Promise<void>((resolve) => worker.close(() => resolve()));
        vi.unstubAllEnvs();
      }
    });
  }, 30_000);

  test('setup installs only the sound bridge, brings the engines of this computer only with --local and in fixed versions, and says when the helper that presses End is too old (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (dir) => {
      const native = path.join(dir, "native");
      const data = path.join(dir, "data");
      const tools = path.join(dir, "tools");
      const helper = path.join(data, "BlueboxHelper.app/Contents/MacOS/bluebox-phone-ui");
      for (const folder of [native, tools, path.join(data, "venv/bin"), path.dirname(helper)]) fs.mkdirSync(folder, { recursive: true });
      for (const file of ["setup-voice-env.sh", "bluebox-phone-ui.swift"]) fs.copyFileSync(path.join(REPO_ROOT, "packages/voice/native", file), path.join(native, file));
      const put = (file: string, script: string) => fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      put(path.join(native, "fetch-kokoro.sh"), `: > "${dir}/kokoro-asked"`);
      put(path.join(tools, "uname"), 'if [ "$1" = -s ]; then echo Darwin; else echo arm64; fi');
      put(path.join(tools, "uv"), `echo "$*" >> "${dir}/uv.log"`);
      put(path.join(tools, "codesign"), "exit 0");
      put(path.join(tools, "swiftc"), `printf '#!/bin/sh\\necho '"'"'{"ok":true,"trusted":false,"version":%s}'"'"'\\n' ${String(HELPER_VERSION)} > "$4"; chmod 755 "$4"`);
      put(path.join(data, "venv/bin/python"), "cat > /dev/null");
      const older = `echo '{"ok":true,"trusted":true}'`;
      put(helper, older);
      const setup = async (...args: readonly string[]) =>
        (await promisify(execFile)("bash", [path.join(native, "setup-voice-env.sh"), ...args], {
          env: { HOME: dir, PATH: `${tools}:/usr/bin:/bin`, BLUEBOX_DATA_DIR: data },
        })).stdout;
      const update = await setup();
      expect(update).toContain("from an older Bluebox");
      expect(update).toContain(`bash "${native}/setup-voice-env.sh" --rebuild-helper`);
      expect(fs.readFileSync(helper, "utf8")).toContain(older);
      expect(await setup("--rebuild-helper")).not.toContain("from an older Bluebox");
      const listener = path.join(data, "BlueboxListener.app/Contents");
      expect(fs.realpathSync(path.join(data, "bin/bluebox-audio-tap"))).toBe(fs.realpathSync(path.join(listener, "MacOS/bluebox-audio-tap")));
      expect(fs.readFileSync(path.join(listener, "Info.plist"), "utf8")).toContain("NSAudioCaptureUsageDescription");
      const again = await setup();
      expect(again).toContain("Preserving existing");
      expect(again).not.toContain("from an older Bluebox");

      const log = path.join(dir, "uv.log");
      const packages = () => new Set(fs.readFileSync(log, "utf8").trim().split("\n").flatMap((line) => line.split(" ").slice(4)));
      expect(packages()).toEqual(new Set(["numpy>=1.26.0", "sounddevice>=0.5.0"]));
      expect(fs.existsSync(path.join(dir, "kokoro-asked"))).toBe(false);
      expect(await setup("--local")).toContain("pnpm bluebox serve --local --spawn-voice");
      expect(fs.existsSync(path.join(dir, "kokoro-asked"))).toBe(true);

      const installed = fs.readFileSync(log, "utf8");
      for (const name of ["fermion-research", "mlx", "mlx-audio", "mlx-lm", "transformers"]) expect(installed).toMatch(new RegExp(` ${name}==\\d`));
      expect(installed).not.toMatch(/ (mlx\S*|transformers)>=/);
      expect(fs.readFileSync(path.join(native, "bluebox-phone-ui.swift"), "utf8")).toContain(`private let helperVersion = ${String(HELPER_VERSION)}\n`);
    });
  }, 30_000);

  test('without an installed voice the server still starts and says how to add it (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (tools) => {
      const python = path.join(tools, "python");
      fs.writeFileSync(python, "#!/bin/sh\necho \"No module named 'fastapi'\" >&2\nexit 1\n", { mode: 0o755 });
      vi.stubEnv("BLUEBOX_VOICE_PYTHON", python);
      await withServe(["--local", "--spawn-voice", "--voice-port", String(await freePort())], async ({ url, output }) => {
        expect(output()).toContain("Voice is off: Voice daemon exited prematurely (code=1): No module named 'fastapi'");
        expect(output()).toContain("Install it with: bash packages/voice/native/setup-voice-env.sh --local.");
        expect((await fetch(`${url}/health`)).status).toBe(200);
      });
    });
  }, 30_000);

  test('the printed MCP settings start Bluebox from any folder, for the source, the one-line install and the container (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    await withTmpDir(async (dir) => {
      const settings = async () => {
        const printed = await invokeCli(["mcp", "--settings", "--data-dir", dir]);
        const { mcpServers } = JSON.parse(printed.stdout) as {
          readonly mcpServers: { readonly bluebox: { readonly command: string; readonly args: readonly string[]; readonly url?: string } };
        };
        return mcpServers.bluebox;
      };
      const { command, args } = await settings();
      const agent = spawn(command, [...args], { cwd: os.homedir(), stdio: ["pipe", "pipe", "inherit"] });
      const exited = new Promise<void>((resolve) => agent.once("exit", () => resolve()));
      const answer = new Promise<string>((resolve) => agent.stdout.once("data", (chunk: Buffer) => resolve(chunk.toString("utf8"))));
      agent.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "agent", version: "1" } } })}\n`,
      );
      expect(JSON.parse(await answer)).toMatchObject({ id: 1, result: { serverInfo: { name: "bluebox" } } });
      agent.stdin.end();
      await exited;

      vi.stubEnv("BLUEBOX_COMMAND", "~/.local/bin/bluebox");
      expect(await settings()).toEqual({ command: path.join(os.homedir(), ".local/bin/bluebox"), args: ["mcp", "--stdio", "--data-dir", dir] });
      vi.stubEnv("BLUEBOX_COMMAND", "docker compose exec bluebox bluebox");
      expect((await settings()).url).toBe("http://127.0.0.1:4290/mcp");
      vi.unstubAllEnvs();
    });
  }, 30_000);

  test('messages on a fresh computer say what to do (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (dir) => {
      vi.stubEnv("HOME", dir);
      const none = await invokeCli(["setup", "--install-skill"]);
      expect(none).toMatchObject({ code: 1, stderr: expect.stringContaining("No agent was found (looked for ~/.agents, ~/.claude,") as string });
      fs.mkdirSync(path.join(dir, ".claude"));
      expect((await invokeCli(["setup", "--install-skill"])).stdout).toContain(path.join(dir, ".claude/skills/bluebox/SKILL.md"));
      vi.unstubAllEnvs();

      fs.writeFileSync(path.join(dir, "sounddevice.py"), 'raise OSError("PortAudio library not found")\n');
      const native = path.join(REPO_ROOT, "packages/voice/native");
      const script = "import bluebox_client\ntry:\n    bluebox_client.require_sounddevice()\nexcept RuntimeError as exc:\n    print(exc)";
      const { stdout } = await promisify(execFile)("python3", ["-c", script], {
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: `${dir}:${native}` },
      });
      expect(stdout).toContain("sudo apt install libportaudio2");

      const lastWords = fs.readFileSync(path.join(native, "setup-voice-env.sh"), "utf8").trimEnd().split("\n").slice(-6).join("\n");
      const says = async (env: Record<string, string>) => (await promisify(execFile)("bash", ["-c", lastWords], { env: { PATH: process.env.PATH, ...env } })).stdout;
      expect(await says({})).toContain("pnpm bluebox key add\n  pnpm bluebox serve\n");
      expect(await says({ BLUEBOX_COMMAND: "/home/ann/.local/bin/bluebox" })).not.toContain("pnpm");
      expect(await says({ LOCAL_ENGINES: "1" })).toContain("pnpm bluebox serve --local --spawn-voice");
    });
  }, 30_000);

  test('the worker itself refuses websites and other computers (spec/voice/index.md, "Story: Run synthesis jobs safely against active voices and a warm daemon")', async () => {
    await withTmpDir(async (dir) => {
      fs.mkdirSync(path.join(dir, "fastapi"));
      fs.writeFileSync(path.join(dir, "numpy.py"), "");
      fs.writeFileSync(
        path.join(dir, "fastapi", "__init__.py"),
        ["FastAPI", "File", "Form", "HTTPException", "Request", "Response", "UploadFile", "WebSocket", "WebSocketDisconnect"]
          .map((name) => `class ${name}(Exception): pass`)
          .join("\n"),
      );
      fs.writeFileSync(path.join(dir, "fastapi", "responses.py"), "class JSONResponse: pass\nclass PlainTextResponse: pass\n");
      const script = `
import asyncio, json, sys
from bluebox_voice_daemon import LocalCallersOnly

async def inner(scope, receive, send):
    await send({"answered": True})

def ask(kind, **headers):
    sent = []
    async def send(message): sent.append(message)
    async def receive(): return {"type": "websocket.connect"}
    raw = [(key.encode(), value.encode()) for key, value in headers.items()]
    asyncio.run(LocalCallersOnly(inner)({"type": kind, "headers": raw}, receive, send))
    return sent[0].get("answered") or sent[0].get("status") or sent[0]["type"]

here = {"host": "127.0.0.1:4291"}
print(json.dumps([
    ask("http", **here), ask("http", **here, origin="http://localhost:3000"), ask("websocket", **here),
    ask("http", **here, origin="https://evil.example"), ask("http", host="voice.example.test"),
    ask("websocket", **here, origin="https://evil.example"),
]))
`;
      const { stdout } = await promisify(execFile)("python3", ["-c", script], {
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: `${dir}:${path.join(REPO_ROOT, "packages/voice/native")}` },
      });
      expect(JSON.parse(stdout)).toEqual([true, true, true, 403, 403, "websocket.close"]);
    });
  });

  test('voice setup keeps a model file only when its checksum is right, and talk says when another engine spoke (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (dir) => {
      const models = path.join(dir, "kokoro");
      const fetchKokoro = path.join(REPO_ROOT, "packages/voice/native/fetch-kokoro.sh");
      fs.writeFileSync(path.join(dir, "curl"), `#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\nprintf 'not the model' > "$2"\n`, { mode: 0o755 });
      const env = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ""}` };
      await expect(promisify(execFile)("bash", [fetchKokoro, models], { env })).rejects.toMatchObject({
        stderr: expect.stringContaining("kokoro-v1.0.onnx does not match its expected SHA-256") as string,
      });
      expect(fs.readdirSync(models)).toEqual([]);
      for (const file of ["kokoro-v1.0.onnx", "voices-v1.0.bin"]) fs.writeFileSync(path.join(models, file), "already here");
      expect((await promisify(execFile)("bash", [fetchKokoro, models], { env })).stdout).toContain("Kokoro-82M model files are in");

      const python = path.join(dir, "python");
      fs.writeFileSync(python, `#!/bin/sh\necho '{"ok": true, "voice": "af_heart", "model": "kokoro", "ttsLatencyMs": 9, "ttsEngine": "paradee-8m"}'\n`, { mode: 0o755 });
      vi.stubEnv("BLUEBOX_VOICE_PYTHON", python);
      const spoke = await invokeCli(["talk", "--once", "--say", "Hi", "--local", "--data-dir", dir]);
      expect(spoke.stdout).toContain("model=paradee-8m");
      expect(spoke.stdout).toContain("Kokoro is not installed here, so Paradee-8M spoke.");
    });
  });
});
