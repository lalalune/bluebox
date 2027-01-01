// spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"
import { execFile, spawn } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { AI_DISCLOSURE_LINE, aiSentence } from "@bluebox/core";
import { HELPER_VERSION, createChatRelayHub, createTestApprovalDesk, type BlueboxStoreHandle } from "@bluebox/phone";
import { encodeMulaw } from "@bluebox/voice";
import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import { TOO_LONG_GOODBYE, TOO_LONG_OUTCOME } from "../src/context.ts";
import { saveCallerName, sayOnlyWhoItIs } from "../src/first-words.ts";
import {
  buildSdpOffer,
  commands,
  connectToRelay,
  createCliVoiceClient,
  createTelephonyStreamHandler,
  decodeRtpPacket,
  dialSipCall,
  encodeRtpPacket,
  parseSipMessage,
  withBlueboxStore,
  type SipParsedMessage,
} from "../src/index.ts";
import { createPhoneConversation } from "../src/phone-line.ts";
import { runCliAsTestPerson } from "../src/testing.ts";
import { person, withClock } from "./call-rig.ts";
import { pause, withModel, withServe, withTmpDir } from "./harness.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

async function until(ready: () => boolean): Promise<void> {
  await vi.waitFor(() => expect(ready()).toBe(true), { timeout: 20_000, interval: 10 });
}

async function withStore<T>(run: (store: BlueboxStoreHandle) => Promise<T>): Promise<T> {
  return withTmpDir((dir) =>
    withBlueboxStore(dir, (store) => {
      saveCallerName(store.dataDir, "Dave");
      return run(store);
    }),
  );
}

async function bluebox(args: readonly string[]): Promise<{ readonly code: number; readonly out: string }> {
  let out = "";
  const write = (text: string) => {
    out += text;
  };
  const code = await runCliAsTestPerson(
    { argv: args, commands, rootDir: REPO_ROOT, cwd: REPO_ROOT, io: { writeOut: write, writeErr: write } },
    person(true).ask,
  );
  return { code, out };
}

function speech(ms: number): Uint8Array {
  const loud = Int16Array.from({ length: ms * 8 }, (_, i) => Math.round(Math.sin(i / 3) * 12_000));
  return encodeMulaw(Int16Array.from([...loud, ...new Int16Array(8 * 700)]));
}

async function withPhoneCompany<T>(
  run: (company: {
    readonly port: number;
    readonly requests: SipParsedMessage[];
    readonly packets: { readonly seq: number; readonly loud: boolean }[];
    readonly respond: (invite: SipParsedMessage, status: string, extra?: readonly string[]) => void;
    readonly hangUp: (invite: SipParsedMessage) => void;
    readonly talk: (ms: number) => void;
  }) => Promise<T>,
): Promise<T> {
  const sip = dgram.createSocket("udp4");
  const rtp = dgram.createSocket("udp4");
  const bind = (sock: dgram.Socket) =>
    new Promise<number>((resolve) => sock.bind(0, "127.0.0.1", () => resolve(sock.address().port)));
  const [port, rtpPort] = await Promise.all([bind(sip), bind(rtp)]);
  const requests: SipParsedMessage[] = [];
  const packets: { readonly seq: number; readonly loud: boolean }[] = [];
  let blueboxSip = 0;
  let blueboxRtp = 0;
  let seq = 0;
  sip.on("message", (buf, rinfo) => {
    const msg = parseSipMessage(buf.toString("utf8"));
    blueboxSip = rinfo.port;
    requests.push(msg);
    if (msg.method === "INVITE") blueboxRtp = Number(/m=audio (\d+)/.exec(msg.body)?.[1]);
  });
  rtp.on("message", (buf) => {
    const packet = decodeRtpPacket(buf);
    if (packet) packets.push({ seq: packet.seq, loud: packet.payload.some((byte) => (byte & 0x7f) < 0x60) });
  });
  try {
    return await run({
      port,
      requests,
      packets,
      respond: (invite, status, extra = []) => {
        const body = status.startsWith("200") ? buildSdpOffer("127.0.0.1", rtpPort) : "";
        const head = [
          `SIP/2.0 ${status}`,
          `Via: ${invite.headers.via ?? ""}`,
          `From: ${invite.headers.from ?? ""}`,
          `To: ${invite.headers.to ?? ""};tag=far-end`,
          `Call-ID: ${invite.headers["call-id"] ?? ""}`,
          `CSeq: ${invite.headers.cseq ?? ""}`,
          ...extra,
          `Content-Length: ${String(body.length)}`,
        ];
        sip.send(`${head.join("\r\n")}\r\n\r\n${body}`, blueboxSip, "127.0.0.1");
      },
      hangUp: (invite) => {
        const head = [
          "BYE sip:bluebox@127.0.0.1 SIP/2.0",
          "Via: SIP/2.0/UDP 127.0.0.1;branch=z9hG4bK-far",
          `From: ${invite.headers.to ?? ""};tag=far-end`,
          `To: ${invite.headers.from ?? ""}`,
          `Call-ID: ${invite.headers["call-id"] ?? ""}`,
          "CSeq: 1 BYE",
          "Content-Length: 0",
        ];
        sip.send(`${head.join("\r\n")}\r\n\r\n`, blueboxSip, "127.0.0.1");
      },
      talk: (ms) => {
        const audio = speech(ms);
        for (let off = 0; off < audio.length; off += 160) {
          seq += 1;
          rtp.send(encodeRtpPacket(audio.subarray(off, off + 160), seq, seq * 160, 7), blueboxRtp, "127.0.0.1");
        }
      },
    });
  } finally {
    sip.close();
    rtp.close();
  }
}

function dial(store: BlueboxStoreHandle, port: number, llmUrl: string) {
  return dialSipCall({
    store,
    voiceClient: createCliVoiceClient({ dataDir: store.dataDir, testMode: true }),
    sipHost: "127.0.0.1",
    sipPort: port,
    sipUser: "tester",
    sipPassword: "sip-test-password",
    fromNumber: "+14155550199",
    toNumber: "+14155550101",
    approvals: createTestApprovalDesk(person(true).ask, store),
    llmUrl,
  });
}

async function turnsOfLatestCall(store: BlueboxStoreHandle) {
  const [call] = await Effect.runPromise(store.listCalls(1));
  const turns = await Effect.runPromise(store.listCallTurns(call?.callId ?? ""));
  return { call, turns: turns.map((turn) => ({ speaker: turn.speaker, text: turn.text })) };
}

interface HeardTurn {
  readonly callId: string;
  readonly turnId: string;
  readonly heard: string;
}

const FOR_DAVE = aiSentence("Dave");
const DISCLOSED = { speaker: "TurnAgent", text: FOR_DAVE };
const DISCLOSED_TO_A_CALLER = { speaker: "TurnAgent", text: AI_DISCLOSURE_LINE };

async function withMediaStream(
  store: BlueboxStoreHandle,
  relayHub: Parameters<typeof createTelephonyStreamHandler>[0]["relayHub"],
  run: (line: {
    readonly ws: WebSocket;
    readonly events: readonly string[];
    readonly marks: readonly string[];
    readonly closed: Promise<number>;
    readonly talk: (ms: number) => void;
  }) => Promise<void>,
): Promise<void> {
  const events: string[] = [];
  const streams = createTelephonyStreamHandler({
    store,
    voiceClient: createCliVoiceClient({ dataDir: store.dataDir, testMode: true }),
    relayHub,
    webhookSecret: "stream-test-secret",
    getBaseUrl: () => "https://bluebox.example.test",
    onEvent: (line) => events.push(line),
  });
  const server = http.createServer();
  server.on("upgrade", (req, socket, head) => streams.handleUpgrade(req, socket, head));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const twiml = streams.handleHttp({
      method: "POST",
      pathname: "/api/telephony/twiml",
      headers: { "x-bluebox-telephony-token": "stream-test-secret" },
      rawBody: new URLSearchParams({ From: "+14155550123", To: "+14155550199", Direction: "inbound" }).toString(),
      searchParams: { callId: "stream-1" },
    });
    const token = /token=([^"&]+)/.exec(String(twiml?.body))?.[1] ?? "";
    const ws = new WebSocket(`ws://127.0.0.1:${String((server.address() as AddressInfo).port)}/api/telephony/stream?token=${token}`);
    await new Promise<void>((resolve) => ws.once("open", resolve));
    const marks: string[] = [];
    const closed = new Promise<number>((resolve) => ws.once("close", resolve));
    ws.on("message", (raw: Buffer) => {
      const msg = JSON.parse(raw.toString("utf8")) as { readonly event: string; readonly mark?: { readonly name: string } };
      if (msg.mark) marks.push(msg.mark.name);
    });
    const talk = (ms: number) => {
      const audio = speech(ms);
      for (let off = 0; off < audio.length; off += 160) {
        ws.send(JSON.stringify({ event: "media", media: { payload: Buffer.from(audio.subarray(off, off + 160)).toString("base64") } }));
      }
    };
    ws.send(JSON.stringify({ event: "start", start: { streamSid: "MZ1" } }));
    await until(() => marks.length === 1);
    await run({ ws, events, marks, closed, talk });
  } finally {
    await streams.close();
    server.closeAllConnections();
    server.close();
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('a real phone line follows the SIP rules and never goes silent without a reason (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  test('a SIP call sends sound at once, says it is an AI first, answers every OK, uses the route it was given and keeps what the caller says (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withModel(() => 200, (llmUrl) =>
      withStore((store) =>
        withPhoneCompany(async ({ port, requests, packets, respond, talk }) => {
          const result = dial(store, port, llmUrl);
          const of = (method: string) => requests.filter((msg) => msg.method === method);
          await until(() => of("INVITE").length === 1);
          const [invite] = of("INVITE") as [SipParsedMessage];
          respond(invite, "180 Ringing");
          await pause(1200);
          expect(of("INVITE")).toHaveLength(1);

          const route = [
            "Contact: <sip:call-77@203.0.113.20:5080;transport=udp>",
            "Record-Route: <sip:edge.example.test;lr>",
            "Record-Route: <sip:core.example.test;lr>",
          ];
          respond(invite, "200 OK", route);
          await until(() => packets.length > 0);
          respond(invite, "200 OK", route);
          await until(() => of("ACK").length === 2);
          for (const ack of of("ACK")) {
            expect(ack.startLine).toBe("ACK sip:call-77@203.0.113.20:5080;transport=udp SIP/2.0");
            expect(ack.headers.route).toBe("<sip:core.example.test;lr>, <sip:edge.example.test;lr>");
          }

          await until(() => packets.some((packet) => packet.loud));
          talk(400);
          await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).turns).toHaveLength(3), { timeout: 15_000 });
          const spoken = await turnsOfLatestCall(store);
          expect(spoken.call?.destination).toBe("+14155550101");
          expect(spoken.turns[0]).toEqual(DISCLOSED);
          expect(spoken.turns[1]?.speaker).toBe("TurnCaller");
          expect(spoken.turns[2]).toEqual({ speaker: "TurnAgent", text: "Reply 1." });

          talk(400);
          await pause(900);
          talk(500);
          await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).turns).toHaveLength(7), { timeout: 15_000 });

          process.emit("SIGINT");
          await until(() => of("BYE").length === 1);
          respond(of("BYE")[0], "200 OK");
          expect(await result).toMatchObject({ ok: true });
          expect(of("BYE")[0]?.startLine).toBe("BYE sip:call-77@203.0.113.20:5080;transport=udp SIP/2.0");
          expect(of("BYE")[0]?.headers.route).toBe("<sip:core.example.test;lr>, <sip:edge.example.test;lr>");
          const seqs = packets.map((packet) => packet.seq);
          expect(seqs).toEqual(seqs.map((_, i) => ((seqs[0] ?? 0) + i) & 0xffff));
        }),
      ),
    );
  }, 60_000);

  test('a broken brain is written on the call, and the line is closed instead of left silent, after the AI sentence that no switch takes away (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withModel(() => 500, (llmUrl) =>
      withStore((store) =>
        withPhoneCompany(async ({ port, requests, respond, talk }) => {
          await Effect.runPromise(store.policyMachine.send({ type: "setRequireDisclosure", required: false }));
          const result = dial(store, port, llmUrl);
          await until(() => requests.length === 1);
          respond(requests[0], "200 OK");
          await pause(100);
          talk(400);
          await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).turns).toHaveLength(3), { timeout: 20_000 });
          talk(400);
          await until(() => requests.some((msg) => msg.method === "BYE"));
          respond(requests.at(-1) as SipParsedMessage, "200 OK");
          expect(await result).toMatchObject({ ok: false, message: expect.stringContaining("Local brain HTTP 500") as string });
          const { call, turns } = await turnsOfLatestCall(store);
          expect(call?.status).toBe("CallFailed");
          expect(turns[0]).toEqual(DISCLOSED);
          expect(turns.filter((turn) => turn.speaker === "TurnSystem")).toHaveLength(2);
          expect(turns[2]?.text).toContain("Bluebox could not answer: Local brain HTTP 500");
        }),
      ),
    );
  }, 30_000);

  test('a media stream stores the real number, opens with the disclosure, keeps what is said meanwhile and reports a failure (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    let status = 200;
    await withModel(() => status, (llmUrl) =>
      withStore(async (store) => {
        vi.stubEnv("BLUEBOX_LLM_URL", llmUrl);
        await withMediaStream(store, await Effect.runPromise(createChatRelayHub()), async ({ ws, events, closed, talk }) => {
          talk(400);
          await pause(60);
          talk(500);
          await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).turns).toHaveLength(5), { timeout: 20_000 });
          const { call, turns } = await turnsOfLatestCall(store);
          expect(call?.destination).toBe("+14155550123");
          expect(turns[0]).toEqual(DISCLOSED_TO_A_CALLER);
          expect(turns.map((turn) => turn.speaker)).toEqual(["TurnAgent", "TurnCaller", "TurnAgent", "TurnCaller", "TurnAgent"]);

          status = 500;
          talk(400);
          await until(() => events.length === 1);
          expect(ws.readyState).toBe(WebSocket.OPEN);
          talk(400);
          expect(await closed).toBe(1011);
          expect(events[0]).toContain("stream-1: Bluebox could not answer: Local brain HTTP 500");
          await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).call).toMatchObject({ status: "CallFailed" }));
        });
      }),
    );
  }, 30_000);

  test('a media stream says the goodbye of a connected agent and then hangs up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withStore(async (store) => {
      const hub = await Effect.runPromise(createChatRelayHub());
      await withMediaStream(store, hub, async ({ ws, marks, closed, talk }) => {
        const answer = async (reply: string, endCall: boolean) => {
          const heard = Effect.runPromise(hub.pollPendingTurn({ waitMs: 15_000 }));
          await pause(50);
          talk(400);
          await Effect.runPromise(hub.submitAgentReply({ turnId: (await heard)?.turnId, reply, endCall }));
        };
        await answer("We open at nine.", false);
        await until(() => marks.length === 2);
        await pause(1500);
        expect(ws.readyState).toBe(WebSocket.OPEN);
        await answer("Goodbye then.", true);
        expect(await closed).toBe(1000);
        expect(marks).toHaveLength(3);
        await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).turns.at(-1)?.text).toBe("Goodbye then."));
        expect((await turnsOfLatestCall(store)).call?.status).toBe("CallCompleted");
      });
    });
  }, 30_000);

  test('a media stream goes on for its whole time, then says why it ends and hangs up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withClock((sinceStart) =>
      withStore(async (store) => {
        await withMediaStream(store, await Effect.runPromise(createChatRelayHub()), async ({ ws, events, marks, closed }) => {
          sinceStart(29 * 60 + 40);
          await pause(2500);
          expect(ws.readyState).toBe(WebSocket.OPEN);
          expect(marks).toHaveLength(1);
          sinceStart(30 * 60 + 20);
          expect(await closed).toBe(1000);
          expect(marks).toHaveLength(2);
          expect(events.join("\n")).toContain("This call has lasted 30 minutes");
          await vi.waitFor(async () => {
            const { call, turns } = await turnsOfLatestCall(store);
            expect(turns).toEqual([DISCLOSED_TO_A_CALLER, { speaker: "TurnAgent", text: TOO_LONG_GOODBYE }]);
            expect(call).toMatchObject({ status: "CallCompleted", outcome: TOO_LONG_OUTCOME });
          });
        });
      }),
    );
  }, 30_000);
});

describe('what the voice made becomes phone sound (spec/voice/index.md, "Story: Run synthesis jobs safely against active voices and a warm daemon")', () => {
  test('speech is sent at the speed of a phone line, and a file with an impossible speed is not blown up into minutes of noise (spec/voice/index.md, "Story: Run synthesis jobs safely against active voices and a warm daemon")', async () => {
    await withStore(async (store) => {
      const voice = createCliVoiceClient({ dataDir: store.dataDir, testMode: true });
      const bytesSentAt = (sampleRate: number) =>
        new Promise<number>((resolve, reject) => {
          createPhoneConversation({
            store,
            voiceClient: {
              ...voice,
              synthesize: (request) =>
                voice.synthesize(request).pipe(
                  Effect.map((tts) => {
                    new DataView(tts.audio.buffer).setUint32(24, sampleRate, true);
                    return tts;
                  }),
                ),
            },
            relayHub: undefined,
            call: { callId: `rate-${String(sampleRate)}`, voiceId: "af_heart", objective: "" },
            first: sayOnlyWhoItIs(""),
            isOpen: () => true,
            onTrouble: (trouble) => reject(new Error(trouble)),
            giveUp: () => undefined,
            onGoodbye: () => undefined,
            sendAudio: (ulaw) => resolve(ulaw.length),
          }).open();
        });
      const normal = await bytesSentAt(24_000);
      expect(normal).toBeGreaterThan(8000);
      expect(await bytesSentAt(48_000)).toBe(Math.round(normal / 2));
      expect(await bytesSentAt(1)).toBe(0);
    });
  });
});

describe('a connected agent answers real calls (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  async function withCallAndAgent(
    run: (line: {
      readonly dir: string;
      readonly company: Parameters<Parameters<typeof withPhoneCompany>[0]>[0];
      readonly call: () => ReturnType<typeof bluebox>;
      readonly tool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
      readonly waitForCaller: () => Promise<{ readonly heard: Promise<HeardTurn> }>;
    }) => Promise<void>,
  ): Promise<void> {
    vi.stubEnv("BLUEBOX_VOICE_TEST_SYNTH", "1");
    await withServe(["--test-voice"], ({ dir }) =>
      withPhoneCompany(async (company) => {
        const relayFile = path.join(dir, "relay.json");
        expect(fs.statSync(relayFile).mode & 0o777).toBe(0o600);
        saveCallerName(dir, "Dave");
        const agent = spawn(process.execPath, [path.join(REPO_ROOT, "packages/cli/src/main.ts"), "mcp", "--stdio", "--data-dir", dir], {
          stdio: ["pipe", "pipe", "inherit"],
        });
        try {
          const answers: Record<number, Record<string, unknown>> = {};
          createInterface({ input: agent.stdout }).on("line", (line) => {
            const msg = JSON.parse(line) as { readonly id: number; readonly result?: { readonly content?: readonly { readonly text: string }[] } };
            answers[msg.id] = JSON.parse(msg.result?.content?.[0]?.text ?? "{}") as Record<string, unknown>;
          });
          const send = (message: Record<string, unknown>) => agent.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
          let asked = 1;
          const tool = async (name: string, args: Record<string, unknown>) => {
            asked += 1;
            const id = asked;
            send({ id, method: "tools/call", params: { name, arguments: args } });
            await until(() => answers[id] !== undefined);
            return answers[id] ?? {};
          };
          send({ id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "agent", version: "1" } } });
          await until(() => answers[1] !== undefined);
          send({ method: "notifications/initialized" });

          const { chatKey, callerKey, url } = JSON.parse(fs.readFileSync(relayFile, "utf8")) as Record<string, string>;
          const waitingAgents = async () =>
            ((await (await fetch(`${String(url)}/api/relay/agents`, { headers: { authorization: `Bearer ${String(callerKey)}` } })).json()) as { readonly count: number }).count;
          expect((await fetch(`${String(url)}/api/relay/agents`, { headers: { authorization: `Bearer ${String(chatKey)}` } })).status).toBe(401);
          await run({
            dir,
            company,
            tool,
            call: () =>
              bluebox(["call", "live", "--mode", "Carrier", "--to", "+14155550101", "--sip-host", "127.0.0.1", "--sip-port", String(company.port), "--sip-user", "t", "--local", "--data-dir", dir]),
            waitForCaller: async () => {
              const heard = tool("call_relay_poll", { timeoutMs: 15_000 }).then(({ turn }) => turn as HeardTurn);
              await vi.waitFor(async () => expect(await waitingAgents()).toBe(1), { timeout: 5000 });
              return { heard };
            },
          });
        } finally {
          agent.stdin.end();
          await new Promise<void>((resolve) => agent.once("exit", () => resolve()));
        }
      }),
    );
  }

  test('an agent on the stdio MCP server hears the caller of "bluebox call live" and its reply is spoken (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withCallAndAgent(async ({ dir, company: { requests, respond, hangUp, talk }, call, tool, waitForCaller }) => {
      const { heard } = await waitForCaller();
      const finished = call();
      await until(() => requests.length === 1);
      respond(requests[0], "200 OK");
      await pause(100);
      talk(400);
      const turn = await heard;
      expect(turn.heard.length).toBeGreaterThan(0);
      expect(await tool("call_relay_reply", { callId: turn.callId, turnId: turn.turnId, text: "We open at nine." })).toMatchObject({ delivered: true });
      await withBlueboxStore(dir, async (store) => {
        await vi.waitFor(async () => expect((await turnsOfLatestCall(store)).turns.at(-1)?.text).toBe("We open at nine."), { timeout: 20_000 });
        expect((await turnsOfLatestCall(store)).turns[0]).toEqual(DISCLOSED);
      });
      hangUp(requests[0]);
      expect((await finished).code).toBe(0);
    });
  }, 60_000);

  test('an agent that says goodbye with endCall is heard out and then the call is hung up, and an ordinary answer keeps it open (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withCallAndAgent(async ({ dir, company: { requests, respond, talk }, call, tool, waitForCaller }) => {
      const first = await waitForCaller();
      const finished = call();
      await until(() => requests.length === 1);
      respond(requests[0], "200 OK");
      await pause(100);
      talk(400);
      const { callId, turnId } = await first.heard;
      expect(await tool("call_relay_reply", { callId, turnId, text: "We open at nine." })).toMatchObject({ delivered: true, endCall: false, callEnded: false });
      const agentTexts = async (store: BlueboxStoreHandle) =>
        (await turnsOfLatestCall(store)).turns.filter(({ speaker }) => speaker === "TurnAgent").map(({ text }) => text);
      await withBlueboxStore(dir, async (store) => {
        await vi.waitFor(async () => expect((await agentTexts(store)).at(-1)).toBe("We open at nine."), { timeout: 20_000 });
        await pause(2000);
        expect(requests.map(({ method }) => method)).toEqual(["INVITE", "ACK"]);

        const second = await waitForCaller();
        talk(400);
        const last = await second.heard;
        expect(await tool("call_relay_reply", { callId, turnId: last.turnId, text: "Goodbye then.", endCall: true })).toMatchObject({
          delivered: true,
          endCall: true,
          hangsUpAfterSpeaking: true,
        });
        await until(() => requests.some(({ method }) => method === "BYE"));
        const [bye = requests[0]] = requests.filter(({ method }) => method === "BYE");
        respond(bye, "200 OK");
        expect(await finished).toMatchObject({ code: 0, out: expect.stringContaining("finished (") as string });
        expect(await agentTexts(store)).toEqual([FOR_DAVE, "We open at nine.", "Goodbye then."]);
        expect((await turnsOfLatestCall(store)).call).toMatchObject({ status: "CallCompleted", outcome: "completed" });
      });
    });
  }, 60_000);

  test('without a model or a waiting agent nobody is called, and the agent is told when Bluebox is off (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    try {
      await withStore(async (store) => {
        const refused = await bluebox(["call", "live", "--mode", "Carrier", "--to", "+14155550101", "--sip-host", "127.0.0.1", "--sip-user", "t", "--local", "--data-dir", store.dataDir]);
        expect(refused).toMatchObject({ code: 1, out: expect.stringContaining("Nobody could answer on this call.") as string });
        expect(await Effect.runPromise(store.listCalls(5))).toEqual([]);
        const poll = await Effect.runPromise(connectToRelay(store.dataDir).pollPendingTurn().pipe(Effect.flip));
        expect(poll.detail).toContain('Start it with "pnpm bluebox serve"');
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function putScript(dir: string, name: string, body: string): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
}

describe.skipIf(process.platform !== "darwin")('calls through the Mac (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  const contacts = (dir: string, people: readonly { readonly name: string; readonly organization?: string; readonly phones: readonly string[] }[]) => {
    const answer = { contacts: people.map((person) => ({ ...person, phones: person.phones.map((raw) => ({ label: "mobile", raw })) })) };
    putScript(path.join(dir, "tools"), "osascript", `console.log(${JSON.stringify(JSON.stringify(answer))})`);
    vi.stubEnv("PATH", `${path.join(dir, "tools")}:${process.env.PATH ?? ""}`);
  };

  test('a name goes on only when it means one number, otherwise the matches are listed and nobody is called (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    await withModel(() => 200, (llmUrl) =>
      withStore(async (store) => {
        const live = () => bluebox(["call", "live", "--to", "Alex", "--dry-run", "--local", "--llm-url", llmUrl, "--data-dir", store.dataDir]);
        contacts(store.dataDir, [
          { name: "Alex Rivera", phones: ["415-555-0101"] },
          { name: "Sam Lee", organization: "Alex Plumbing", phones: ["415-555-0102"] },
        ]);
        const two = await live();
        expect(two.code).toBe(2);
        expect(two.out).toContain("+14155550101  Alex Rivera");
        expect(two.out).toContain("+14155550102  Sam Lee (Alex Plumbing)");
        contacts(store.dataDir, [{ name: "Alex Rivera", phones: ["415-555-0101", "415-555-0103"] }]);
        expect(await live()).toMatchObject({ code: 2, out: expect.stringContaining("+14155550103") as string });
        contacts(store.dataDir, [
          { name: "Alex Rivera", phones: ["415-555-0101", "+1 (415) 555-0101"] },
          { name: "Alexandra", phones: [] },
        ]);
        expect(await live()).toMatchObject({ code: 0, out: expect.stringContaining("Alex Rivera (+14155550101)") as string });
      }),
    );
  }, 30_000);

  test('a Mac call says it is an AI before anything else and gives the real microphone back (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withModel(() => 200, (llmUrl) =>
      withStore(async (store) => {
        const dir = store.dataDir;
        const log = path.join(dir, "events.txt");
        const note = `require("fs").appendFileSync(${JSON.stringify(log)}, `;
        const onCall = JSON.stringify(path.join(dir, "on-call"));
        putScript(path.join(dir, "tools"), "open", `${note}"open " + process.argv[2] + "\\n"); require("fs").writeFileSync(${onCall}, "")`);
        putScript(
          path.join(dir, "bin"),
          "bluebox-phone-ui",
          `const fs = require("fs");
           const onCall = fs.existsSync(${onCall});
           if (process.argv[2] !== "press") console.log(JSON.stringify({ ok: true, version: ${String(HELPER_VERSION)}, trusted: true, buttons: onCall ? [{ title: "End" }] : [] }));
           else if (!onCall) console.log('{"ok":false,"trusted":true,"error":"button_not_found"}');
           else {
             fs.unlinkSync(${onCall});
             ${note}"end pressed\\n");
             console.log('{"ok":true}');
           }`,
        );
        putScript(
          path.join(dir, "bin"),
          "bluebox-audio-route",
          `if (process.argv[2] === "--call-sound") console.log("on");
           else if (process.argv[2] === "--json") console.log(JSON.stringify({ input: "Room Mic", output: "Room Speakers" }));
           else ${note}"mic " + process.argv[2] + "\\n")`,
        );
        putScript(
          path.join(dir, "tools"),
          "fake-python",
          `const say = (event) => console.log(JSON.stringify(event));
           let spoken = 0;
           say({ type: "ready" });
           say({ type: "heard", text: "Hello, who is this?", audioMs: 900 });
           require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
             const cmd = JSON.parse(line);
             if (cmd.type !== "speak") return;
             ${note}"say " + cmd.text + "\\n");
             say({ type: "spoke", text: cmd.text });
             spoken += 1;
             if (spoken === 2) process.exit(0);
           });`,
        );
        vi.stubEnv("PATH", `${path.join(dir, "tools")}:${process.env.PATH ?? ""}`);
        vi.stubEnv("BLUEBOX_VOICE_PYTHON", path.join(dir, "tools", "fake-python"));
        const call = await bluebox(["call", "live", "--mode", "MacContinuity", "--to", "+14155550101", "--local", "--llm-url", llmUrl, "--data-dir", dir]);
        expect(call.code).toBe(0);
        const events = fs.readFileSync(log, "utf8").trim().split("\n");
        expect(events.filter((line) => line.startsWith("say "))).toEqual([`say ${FOR_DAVE}`, "say Reply 1."]);
        expect(events.filter((line) => line.startsWith("mic "))).toEqual(["mic BlackHole 2ch", "mic Room Mic"]);
        expect(events.slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
        expect((await turnsOfLatestCall(store)).turns.map((turn) => turn.text)).toEqual(
          expect.arrayContaining(["Hello, who is this?", FOR_DAVE, "Reply 1."]) as string[],
        );
      }),
    );
  }, 30_000);

  test('hears a caller on a phone line that is very quiet, and takes hiss and silence for no words (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    const script = `import numpy as np, bluebox_mac_duplex as d
r = np.random.default_rng(1)
def turns(level, hiss):
    talk = np.sin(np.arange(48000) / 48000 * 2 * np.pi * 220) * level * 2 ** 0.5
    line = np.concatenate([np.zeros(48000), talk, np.zeros(48000)]) + r.normal(0, hiss, 144000)
    vad = d.RmsVadSegmenter(pre_roll_frames=10, silence_hold_frames=19)
    said = [u for u in (vad.push_frame(line[i:i + 960]) for i in range(0, 144000, 960)) if u is not None]
    return len(said), [(round(float(np.abs(d.raise_quiet(u)).max()), 1), u.size >= 48000) for u in said]
print(turns(0.05, 0.0005), turns(0.004, 0.00004), turns(0.006, 0.0009), turns(0, 0.0009), turns(0, 0.00003))`;
    const { stdout } = await promisify(execFile)("python3", ["-c", script], {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: [path.join(REPO_ROOT, "packages/voice/test/fake-sound-card"), path.join(REPO_ROOT, "packages/voice/native")].join(":") },
    });
    expect(stdout.trim()).toBe("(1, [(0.5, True)]) (1, [(0.5, True)]) (1, [(0.5, True)]) (0, []) (0, [])");
  });

  test('plays into the end of BlackHole that stays loud in a call, and leaves other devices alone (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () =>
    await withTmpDir(async (dir) => {
      const bin = path.join(dir, "bin");
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, "bluebox-audio-tap"), "");
      fs.writeFileSync(path.join(bin, "bluebox-audio-route"), `#!/bin/sh\n[ "$2" = "BlackHole 2ch" ] || exit 1\n[ $# = 2 ] || { echo "$3" > "${dir}/rate"; cat > "${dir}/sound"; }\n`, { mode: 0o755 });
      const script = `import numpy as np, bluebox_mac_duplex as d
print(d._far_end_player("BlackHole 2ch") is not None, d._far_end_player("Test Speakers"))
d._stream_to_device(np.full(4800, 0.5, dtype=np.float32), 48000, 1, {"name": "BlackHole 2ch", "max_output_channels": 2})`;
      const { stdout } = await promisify(execFile)("python3", ["-c", script], {
        env: { ...process.env, BLUEBOX_DATA_DIR: dir, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: [path.join(REPO_ROOT, "packages/voice/test/fake-sound-card"), path.join(REPO_ROOT, "packages/voice/native")].join(":") },
      });
      expect([stdout.trim(), fs.readFileSync(path.join(dir, "rate"), "utf8").trim(), fs.statSync(path.join(dir, "sound")).size]).toEqual(["True None", "48000", 19_200]);
    }));

  test('hands-free voice uses the microphone and speakers the Mac uses now, whatever they are called (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent")', async () => {
    await withTmpDir(async (dir) => {
      const talk = await bluebox(["talk", "--cmd", "true", "--dry-run", "--local", "--json"]);
      expect(JSON.parse(talk.out)).toMatchObject({ data: { inputDevice: "default", outputDevice: "default" } });
      fs.writeFileSync(path.join(dir, "numpy.py"), "");
      fs.writeFileSync(
        path.join(dir, "sounddevice.py"),
        `MIC = {"name": "Mac mini Line In", "index": 4, "max_input_channels": 1}
SPEAKERS = {"name": "HDMI", "index": 7, "max_output_channels": 2}
def query_devices(kind=None):
    return MIC if kind == "input" else SPEAKERS if kind == "output" else [MIC, SPEAKERS]
`,
      );
      const { stdout } = await promisify(execFile)(
        "python3",
        ["-c", "import bluebox_mac_duplex as d; print(d.resolve_device('default', need_input=True)[0], d.resolve_device('default', need_output=True)[0], d.resolve_device('hdmi', need_output=True)[0])"],
        { env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: `${dir}:${path.join(REPO_ROOT, "packages/voice/native")}` } },
      );
      expect(stdout.trim()).toBe("4 7 1");
    });
  });
});
