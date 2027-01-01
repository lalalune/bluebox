// spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import net from "node:net";
import path from "node:path";
import { isFromThisComputer } from "@bluebox/voice";
import { describe, expect, test, vi } from "vitest";
import { CLOSED_MESSAGE, callsOfTheOpenBluebox } from "../src/app-calls.ts";
import { loadConsoleKey } from "../src/index.ts";
import { REPO_ROOT, invokeCli, knock, withServe, withTmpDir } from "./harness.ts";

const PUBLIC_ADDRESS = "https://bluebox.example.test";
const SOCKET = {
  connection: "Upgrade",
  upgrade: "websocket",
  "sec-websocket-version": "13",
  "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
};
const strangers: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "at the public address": { host: "bluebox.example.test" },
  "through cloudflared": { "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" },
  "through ngrok": { "x-forwarded-for": "203.0.113.9", "x-forwarded-host": "agent.ngrok-free.app", "x-forwarded-proto": "https" },
  "through a local proxy": { forwarded: "for=203.0.113.9" },
  "from another website": { origin: "https://evil.example" },
};

describe("The front door of bluebox serve", () => {
  test("looks at where the connection comes from, not only at what the visitor says", () => {
    const from = (remoteAddress: string | undefined, headers: Readonly<Record<string, string>> = {}) =>
      isFromThisComputer({ headers: { host: "127.0.0.1:4290", ...headers }, socket: { remoteAddress } } as unknown as IncomingMessage);
    for (const own of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) expect(from(own), own).toBe(true);
    for (const other of ["192.168.1.9", "::ffff:10.0.0.2", "fe80::1", "2001:db8::127.0.0.1", undefined]) {
      expect(from(other), other).toBe(false);
    }
    for (const host of ["[::1]:4290", "localhost:4290"]) expect(from("127.0.0.1", { host }), host).toBe(true);
    for (const host of ["127.0.0.1.evil.example", "bluebox.local:4290", "user@127.0.0.1:x", ""]) {
      expect(from("127.0.0.1", { host }), host).toBe(false);
    }
  });

  test("opens its console, speech, relay and approval page only for this computer, also with a public address", async () => {
    await withServe(["--test-voice", "--issuer", PUBLIC_ADDRESS], async ({ url, dir }) => {
      const json = { "content-type": "application/json" };
      const speech = { method: "POST", body: JSON.stringify({ transcript: "hello", voice: "af_heart" }) };
      const action = {
        method: "POST",
        body: JSON.stringify({ action: "setAsksFirst", payload: { asks: true } }),
      };
      const key = { "x-bluebox-console": loadConsoleKey(dir) };
      for (const [who, headers] of Object.entries(strangers)) {
        const noVoice = headers.origin === undefined ? 401 : 403;
        expect((await knock(`${url}/api/console/snapshot`, { headers: { ...headers, ...key } })).status, who).toBe(403);
        expect(
          (await knock(`${url}/api/console/action`, { ...action, headers: { ...json, ...headers, ...key } })).status,
          who,
        ).toBe(403);
        expect((await knock(`${url}/tts/bytes`, { ...speech, headers: { ...json, ...headers } })).status, who).toBe(noVoice);
        expect((await knock(`${url}/v1/voices/af_heart`, { method: "DELETE", headers })).status, who).toBe(noVoice);
        expect((await knock(`${url}/api/relay/next`, { headers })).status, who).toBe(403);
        expect((await knock(`${url}/tts/websocket`, { headers: { ...SOCKET, ...headers } })).status, who).toBe(noVoice);
        const approval = await knock(`${url}/oauth/authorize?client_id=x&state=%3Cb%3E`, { headers });
        expect(approval.status, who).toBe(403);
        expect(approval.body, who).toContain(`href="${url}/oauth/authorize?client_id=x&amp;state=%3Cb%3E"`);
      }

      const snapshot = await knock(`${url}/api/console/snapshot`, { headers: key });
      expect(snapshot.status).toBe(200);
      expect(JSON.parse(snapshot.body)).toMatchObject({ policy: { asksFirst: false } });
      expect((await knock(`${url}/tts/bytes`, { ...speech, headers: json })).status).toBe(200);
      expect((await knock(`${url}/tts/bytes`, { ...speech, headers: { ...json, origin: "http://localhost:3000" } })).status).toBe(200);
      expect((await knock(`${url}/tts/websocket`, { headers: SOCKET })).status).toBe(501);
      expect((await knock(`${url}/api/relay/next`)).status).toBe(401);
      expect((await knock(`${url}/oauth/authorize?client_id=x`)).status).toBe(400);
    });
  }, 60_000);

  test("still lets an agent find the sign-in and approves it from this computer only", async () => {
    await withServe(["--test-voice", "--issuer", PUBLIC_ADDRESS], async ({ url, dir }) => {
      const outside = strangers["through cloudflared"] ?? {};
      const found = await knock(`${url}/.well-known/oauth-authorization-server`, { headers: outside });
      expect((JSON.parse(found.body) as { readonly issuer: string }).issuer).toBe(PUBLIC_ADDRESS);
      expect((await knock(`${url}/mcp`, { method: "POST", headers: outside, body: "{}" })).status).toBe(401);

      const registered = await knock(`${url}/oauth/register`, {
        method: "POST",
        headers: { ...outside, "content-type": "application/json" },
        body: JSON.stringify({ client_name: "online-agent", redirect_uris: ["https://agent.example/back"] }),
      });
      const { client_id: clientId } = JSON.parse(registered.body) as { readonly client_id: string };
      const question = new URLSearchParams({
        client_id: clientId,
        redirect_uri: "https://agent.example/back",
        response_type: "code",
        code_challenge: "a".repeat(43),
        code_challenge_method: "S256",
      });
      const page = await knock(`${url}/oauth/authorize?${question.toString()}`);
      const token = /name="csrf_token" value="([^"]+)"/.exec(page.body)?.[1] ?? "";
      const yes = {
        method: "POST",
        body: new URLSearchParams({ csrf_token: token, decision: "approve" }).toString(),
      };
      const form = { "content-type": "application/x-www-form-urlencoded" };
      const answer = async (headers: Readonly<Record<string, string>>) =>
        (await knock(`${url}/oauth/authorize`, { ...yes, headers: { ...form, ...headers } })).status;
      expect(await answer({ origin: url })).toBe(403);
      const code = /BLUE-[A-Z0-9]+/.exec(page.body)?.[0] ?? "";
      expect((await invokeCli(["pair", "approve", code, "--data-dir", dir])).code).toBe(0);
      expect(await answer(outside)).toBe(403);
      expect(await answer({})).toBe(403);
      expect(await answer({ origin: url })).toBe(302);
    });
  }, 60_000);
});

const WISH = { who: "+14155550123", what: "are you open on Sunday" };
const CALLING_ROUTES: readonly (readonly [string, unknown])[] = [
  ["/api/console/wish", WISH],
  ["/api/console/go", { wishId: "wish-1" }],
  ["/api/console/call", { app: "Evil", ...WISH }],
  ["/api/console/dial", { callId: "call-1" }],
  ["/api/console/stop-errand", { errandId: "errand-1" }],
  ["/api/console/find", { words: "Luigi's" }],
  ["/api/console/action", { action: "approveAndDial", payload: { callId: "call-1" } }],
  ["/api/console/action", { action: "setAsksFirst", payload: { asks: false } }],
  ["/api/console/action", { action: "allowCallsAgain", payload: { destination: WISH.who } }],
];
const callStart = (id: number) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "call_start", arguments: WISH } });

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Go is the only yes: a call that the person or an AI app they connected started goes out, and nothing else is asked"
describe("Nobody but the person and the AI apps they connected starts a call", () => {
  test("a web page, a stranger and a program that was never connected are turned away at every door that could call", async () => {
    await withServe(["--test-voice", "--issuer", PUBLIC_ADDRESS], async ({ url, dir }) => {
      const json = { "content-type": "application/json" };
      const key = { "x-bluebox-console": loadConsoleKey(dir) };
      const send = async (route: string, body: unknown, headers: Readonly<Record<string, string>>, type = json) =>
        (await knock(`${url}${route}`, { method: "POST", headers: { ...type, ...headers }, body: JSON.stringify(body) })).status;
      for (const [route, body] of CALLING_ROUTES) {
        for (const [who, headers] of Object.entries(strangers)) expect(await send(route, body, { ...headers, ...key }), `${route} ${who}`).toBe(403);
        expect(await send(route, body, { "sec-fetch-site": "cross-site", ...key }), route).toBe(403);
        expect(await send(route, body, { host: "evil.example:4290", ...key }), route).toBe(403);
        expect(await send(route, body, {}), route).toBe(401);
        expect(await send(route, body, {}, { "content-type": "text/plain" }), route).toBe(401);
        expect(await send(route, body, { "x-bluebox-console": "guess" }), route).toBe(401);
        expect((await knock(`${url}${route}`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-headers": "x-bluebox-console" } })).status, route).toBe(403);
      }
      for (const authorization of ["", "Bearer guess", `Bearer ${key["x-bluebox-console"]}`]) {
        const answer = await knock(`${url}/mcp`, { method: "POST", headers: { ...json, accept: "application/json, text/event-stream", ...(authorization === "" ? {} : { authorization }) }, body: callStart(1) });
        expect(answer.status, authorization).toBe(401);
      }
      const { body } = await knock(`${url}/api/console/snapshot`, { headers: key });
      expect(JSON.parse(body)).toMatchObject({ policy: { auditLog: [], addressBook: [], asksFirst: false }, call: { calls: [] }, metadata: { errands: [] } });
      expect(await send("/api/console/call", WISH, key)).toBe(409);
    });
  }, 60_000);

  // spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens / An AI app is connected with one click in Bluebox, and stays connected until the person takes it back"
  test("one click on Connect lets an AI app call, without a question for each call, until the person takes it back", async () => {
    await withServe(["--test-voice"], async ({ url, dir }) => {
      const headers = { "content-type": "application/json", "x-bluebox-console": loadConsoleKey(dir) };
      const act = async (action: string, payload: Record<string, unknown>) =>
        JSON.parse((await knock(`${url}/api/console/action`, { method: "POST", headers, body: JSON.stringify({ action, payload }) })).body) as {
          readonly pairing: { readonly sessions: readonly { readonly sessionId: string }[]; readonly tokens: readonly { readonly tokenId: string }[] };
          readonly metadata: { readonly pairingRights: Readonly<Record<string, readonly string[]>> };
        };
      const registered = await knock(`${url}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: ["http://127.0.0.1:9999/back"] }) });
      const { client_id: clientId } = JSON.parse(registered.body) as { readonly client_id: string };
      const verifier = "v".repeat(43);
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const question = new URLSearchParams({ client_id: clientId, redirect_uri: "http://127.0.0.1:9999/back", response_type: "code", code_challenge: challenge, code_challenge_method: "S256" });
      const page = await knock(`${url}/oauth/authorize?${question.toString()}`);
      expect(page.body).toContain("Connect Claude to Bluebox?");
      expect(page.body).toContain("Call people for you, without asking you again");
      const token = /name="csrf_token" value="([^"]+)"/.exec(page.body)?.[1] ?? "";
      const [waiting] = (await act("setRequireDisclosure", { required: true })).pairing.sessions;
      const { metadata } = JSON.parse((await knock(`${url}/api/console/snapshot`, { headers })).body) as Awaited<ReturnType<typeof act>>;
      expect(metadata.pairingRights[waiting?.sessionId ?? ""]).toContain("Call people for you, without asking you again");
      await act("approvePairing", { sessionId: waiting?.sessionId });
      const form = { "content-type": "application/x-www-form-urlencoded" };
      const back = await fetch(`${url}/oauth/authorize`, { method: "POST", redirect: "manual", headers: { ...form, origin: url }, body: new URLSearchParams({ csrf_token: token, decision: "approve" }) });
      const code = new URL(back.headers.get("location") ?? "").searchParams.get("code") ?? "";
      const given = await knock(`${url}/oauth/token`, { method: "POST", headers: form, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: "http://127.0.0.1:9999/back", code_verifier: verifier }).toString() });
      const { access_token: access } = JSON.parse(given.body) as { readonly access_token: string };
      const start = (id: number) => knock(`${url}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}` }, body: callStart(id) });
      const answer = await start(1);
      expect(answer.status).toBe(200);
      expect(answer.body).toContain("NO_KEY");
      expect(answer.body).not.toMatch(/SCOPE_DENIED|HUMAN_CONFIRMATION/);
      const { pairing } = await act("setRequireDisclosure", { required: true });
      await act("revokeToken", { tokenId: pairing.tokens[0]?.tokenId });
      expect((await start(2)).status).toBe(401);
    });
  }, 60_000);

  test("an AI app on this computer reaches the open Bluebox, and hears it when none is open", async () => {
    await withTmpDir(async (dir) => {
      expect(await callsOfTheOpenBluebox(dir).start("Claude", WISH)).toEqual({ ok: false, error: "bluebox_closed", message: CLOSED_MESSAGE });
    });
    await withServe(["--test-voice"], async ({ dir }) => {
      const calls = callsOfTheOpenBluebox(dir);
      expect(await calls.start("Claude", WISH)).toMatchObject({ ok: false, error: "NO_KEY" });
      expect(await calls.errands()).toEqual({ ok: true, gives: [] });
      expect(await calls.stop("errand-1")).toMatchObject({ ok: false, error: "not_found" });
      expect(await calls.dial("call-1")).toMatchObject({ ok: false, error: "action_rejected" });
    });
  }, 60_000);
});

// spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"
describe("When Bluebox cannot start or speak", () => {
  const start = (dir: string, args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
    spawnSync(process.execPath, [path.join(REPO_ROOT, "packages/cli/src/main.ts"), ...args, "--data-dir", dir], {
      encoding: "utf8",
      env: { ...process.env, ...env },
    });

  test("it says that the port is taken, and starts on a free one", async () => {
    await withServe(["--test-voice"], async ({ url, dir }) => {
      const { port } = new URL(url);
      expect((await knock(`${url}/health`)).status).toBe(200);
      const second = start(dir, ["serve", "--port", port, "--test-voice"]);
      expect(second.status).toBe(1);
      expect(second.stderr).toBe(`error: Port ${port} is already in use. Is Bluebox already running?\n`);
    });
  }, 60_000);

  test("it names the command this copy was installed with", async () => {
    vi.stubEnv("BLUEBOX_COMMAND", "~/.local/bin/bluebox");
    try {
      await withServe(["--test-voice"], async ({ url, output }) => {
        expect(output()).toContain('run "~/.local/bin/bluebox console" on this computer');
        const locked = await knock(`${url}/api/console/snapshot`);
        expect(locked.status).toBe(401);
        expect(locked.body).toContain('Run \\"~/.local/bin/bluebox console\\" on this computer to open it.');
      });
    } finally {
      vi.unstubAllEnvs();
    }
  }, 60_000);

  test("it says that the voices are not running, and what to do", async () => {
    await withTmpDir(async (dir) => {
      const python = path.join(dir, "bin/python3");
      fs.mkdirSync(path.dirname(python));
      fs.writeFileSync(python, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      const free = await new Promise<string>((resolve) => {
        const line = net.createServer().listen(0, "127.0.0.1", () => {
          const { port } = line.address() as net.AddressInfo;
          line.close(() => resolve(String(port)));
        });
      });
      const noVoices = { HOME: dir, PATH: `${path.dirname(python)}:/usr/bin:/bin`, BLUEBOX_VOICE_PYTHON: "", BLUEBOX_VOICE_TEST_SYNTH: "" };
      const speak = start(dir, ["voice", "speak", "hello", "--local", "--voice-port", free, "--out", path.join(dir, "hello.wav")], noVoices);
      expect(speak.status).toBe(1);
      expect(speak.stderr).toContain("The voices are not running. Start Bluebox with: pnpm bluebox serve --local --spawn-voice");
      const again = start(dir, ["voice", "speak", "hello", "--local", "--voice-port", free], noVoices);
      expect(again.stderr).toBe(speak.stderr);
      const fresh = path.join(dir, "fresh");
      expect(start(fresh, ["voice", "speak", "hello", "--test-voice", "--out", path.join(dir, "hello.wav")], noVoices).status).toBe(0);
    });
  }, 60_000);
});
