// spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"; spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createChatRelayHub, createTestApprovalDesk, spendApproval, takeApprovalToDial } from "@bluebox/phone";
import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import {
  createCliVoiceClient,
  createLiveConsoleApiHandler,
  createTelephonyStreamHandler,
  withBlueboxStore,
  type SipParsedMessage,
} from "../src/index.ts";
import {
  NUMBER,
  answerEverything,
  cli,
  consoleFor,
  consoleRequest,
  latestCall,
  person,
  startSipCall,
  talkativeBrain,
  until,
  withDataDir,
  withFakeMac,
  withHostedDir,
  withPhoneCompany,
  withServer,
} from "./call-rig.ts";
import { REPO_ROOT, pause } from "./harness.ts";

describe('stop ends a running call on every phone path (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  test('stop-all from another program cuts the voice and hangs up a SIP call within a second (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withDataDir((dir) =>
      withServer(talkativeBrain(), (brainPort) =>
        withPhoneCompany(answerEverything, (company) =>
          withBlueboxStore(dir, async (store) => {
            const call = startSipCall(store, company.port, person(true).ask, { llmUrl: `http://127.0.0.1:${String(brainPort)}` });
            await until(call.answered, 3000);
            await company.speakToBluebox();
            await until(() => company.voicePacketsAt.length > 10, 5000);
            expect(company.voicePacketsAt.length).toBeGreaterThan(10);

            const stoppedAt = performance.now();
            const stopped = cli(["call", "kill-all", "--data-dir", dir]);
            const hungUpAfter = await until(() => company.methods().includes("BYE"), 3000);
            expect(hungUpAfter).toBeLessThan(1000);
            expect(await stopped).toMatchObject({ code: 0, out: expect.stringContaining("1 call(s) ended") as string });
            expect(await call.result).toMatchObject({ ok: true, stoppedBy: "stop all" });
            await pause(200);
            expect(Math.max(...company.voicePacketsAt) - stoppedAt).toBeLessThan(1000);
            expect(await latestCall(store)).toMatchObject({ status: "CallKilled", outcome: "stopped: stop all" });
          }),
        ),
      ),
    );
  }, 30_000);

  test('stopping one SIP call keeps trying, says so loudly, and answers a password challenge on the hang-up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    const company = (msg: SipParsedMessage, seen: number) => {
      if (msg.method === "INVITE") {
        return { status: "200 OK", extra: ["Contact: <sip:far-end@10.0.0.9:5070>", "Record-Route: <sip:edge-a.example;lr>, <sip:edge-b.example;lr>"] };
      }
      if (msg.method !== "BYE" || seen < 3) return undefined;
      if (msg.headers["proxy-authorization"] === undefined) {
        return { status: "407 Proxy Authentication Required", extra: ['Proxy-Authenticate: Digest realm="carrier", nonce="n1", qop="auth"'] };
      }
      return { status: "200 OK" };
    };
    await withDataDir((dir) =>
      withPhoneCompany(company, (phone) =>
        withBlueboxStore(dir, async (store) => {
          const call = startSipCall(store, phone.port, person(true).ask);
          await until(call.answered, 3000);
          const callId = (await latestCall(store))?.callId ?? "";
          const stopsBefore = store.lastStop();
          const hangup = await cli(["call", "hangup", callId, "--data-dir", dir]);
          expect(hangup).toMatchObject({ code: 0, out: expect.stringContaining("CallKilled") as string });
          expect(await call.result).toMatchObject({ ok: true, stoppedBy: "stop button" });
          expect(call.events.join("\n")).toContain("STILL ON THE LINE");
          const byes = phone.requests.filter((msg) => msg.method === "BYE");
          expect(byes[0]?.startLine).toBe("BYE sip:far-end@10.0.0.9:5070 SIP/2.0");
          expect(byes[0]?.headers.route).toBe("<sip:edge-b.example;lr>, <sip:edge-a.example;lr>");
          expect(byes[1]?.headers.cseq).toBe(byes[0]?.headers.cseq);
          expect(byes.at(-1)?.headers["proxy-authorization"]).toContain('realm="carrier"');
          expect(store.lastStop()).toBe(stopsBefore);
        }),
      ),
    );
  }, 30_000);

  test('a SIP call that is still ringing is cancelled (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    let inviteCseq = "";
    const company = (msg: SipParsedMessage) => {
      if (msg.method === "INVITE") {
        inviteCseq = msg.headers.cseq ?? "";
        return { status: "180 Ringing" };
      }
      return msg.method === "CANCEL" ? { status: "487 Request Terminated", extra: [`CSeq: ${inviteCseq}`] } : undefined;
    };
    await withDataDir((dir) =>
      withPhoneCompany(company, (phone) =>
        withBlueboxStore(dir, async (store) => {
          const call = startSipCall(store, phone.port, person(true).ask);
          await until(() => phone.methods().includes("INVITE"), 3000);
          await pause(100);
          const stopped = cli(["policy", "stop", "--data-dir", dir]);
          expect(await until(() => phone.methods().includes("CANCEL"), 3000)).toBeLessThan(1000);
          expect((await stopped).code).toBe(0);
          expect(await call.result).toMatchObject({ ok: true, stoppedBy: "stop all" });
          expect(phone.methods().at(-1)).toBe("ACK");
        }),
      ),
    );
  }, 30_000);

  test('stop-all empties the audio already sent to the phone company, closes the stream and hangs up, retrying when that fails (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        const relayHub = await Effect.runPromise(createChatRelayHub());
        const events: string[] = [];
        const hangUps: { readonly url: string; readonly body: string }[] = [];
        const handler = createTelephonyStreamHandler({
          store,
          voiceClient: createCliVoiceClient({ dataDir: dir, testMode: true }),
          relayHub,
          getBaseUrl: () => "https://bluebox.example.test",
          webhookSecret: "stream-test-secret",
          twilioAuthToken: "twilio-test-token",
          telnyxApiKey: "telnyx-test-key",
          onEvent: (line) => events.push(line),
          carrierFetch: (target, init) => {
            const { url } = new Request(target);
            hangUps.push({ url, body: typeof init?.body === "string" ? init.body : "" });
            if (hangUps.length === 1) return Promise.resolve(new Response("{}", { status: 503 }));
            return Promise.resolve(
              url.includes("CAtwo")
                ? new Response('{"code": 21220, "message": "Call is not in-progress"}', { status: 400 })
                : new Response("{}", { status: 200 }),
            );
          },
        });
        const server = http.createServer();
        server.on("upgrade", (req, socket, head) => {
          handler.handleUpgrade(req, socket, head);
        });
        const consoleApi = createLiveConsoleApiHandler({
          store,
          voiceClient: createCliVoiceClient({ dataDir: dir, testMode: true }),
          relayHub,
          getBaseUrl: () => "http://127.0.0.1:4290",
        });
        const console = (action?: string, payload?: Record<string, unknown>) => consoleApi(consoleRequest(dir, action, payload));
        await withServer(server, async (port) => {
          const openStream = async (callSid: string, ids: Record<string, string> = { accountSid: "ACtest", callSid }) => {
            const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/telephony/stream`, {
              headers: { authorization: "Bearer stream-test-secret" },
            });
            const events: string[] = [];
            let closedAt = 0;
            ws.on("message", (raw: Buffer) => events.push((JSON.parse(raw.toString("utf8")) as { readonly event: string }).event));
            ws.on("close", () => {
              closedAt = performance.now();
            });
            await new Promise<void>((resolve) => ws.once("open", () => resolve()));
            ws.send(
              JSON.stringify({ event: "start", start: { streamSid: "MZ1", ...ids, customParameters: { callId: callSid } } }),
            );
            await pause(100);
            return { ws, events, closedAt: () => closedAt };
          };

          const first = await openStream("CAone");
          const second = await openStream("CAtwo");
          const telnyx = await openStream("telnyx-three", { call_control_id: "v3:three" });
          const listed = JSON.parse(String((await console())?.body)) as {
            readonly call: { readonly calls: readonly { readonly callId: string; readonly status: string }[] };
          };
          expect(listed.call.calls.map((call) => `${call.callId}:${call.status}`)).toEqual([
            "CAone:CallLive",
            "CAtwo:CallLive",
            "telnyx-three:CallLive",
          ]);

          const killedOne = console("killCall", { callId: "CAone" });
          expect(await until(() => first.closedAt() > 0, 3000)).toBeLessThan(1000);
          expect((await killedOne)?.status).toBe(200);
          expect(first.events.at(-1)).toBe("clear");
          expect(hangUps).toEqual([
            { url: "https://api.twilio.com/2010-04-01/Accounts/ACtest/Calls/CAone.json", body: "Status=completed" },
            { url: "https://api.twilio.com/2010-04-01/Accounts/ACtest/Calls/CAone.json", body: "Status=completed" },
          ]);
          expect(events.join("\n")).toContain("STILL ON THE LINE");
          expect(second.closedAt()).toBe(0);

          const webhook = () =>
            String(handler.handleHttp({ pathname: "/api/telephony/twiml", headers: { "x-bluebox-telephony-token": "stream-test-secret" }, searchParams: {} })?.body);
          const startedBefore = /token=([^"&]+)/.exec(webhook())?.[1] ?? "";
          const killedAll = console("stopEverything", {});
          expect(await until(() => second.closedAt() > 0 && telnyx.closedAt() > 0, 3000)).toBeLessThan(1000);
          expect(String((await killedAll)?.body)).toContain("2 call(s) ended");
          expect(hangUps.slice(2).map((hangUp) => hangUp.url).sort()).toEqual([
            "https://api.telnyx.com/v2/calls/v3%3Athree/actions/hangup",
            "https://api.twilio.com/2010-04-01/Accounts/ACtest/Calls/CAtwo.json",
          ]);
          expect(await Effect.runPromise(store.getCallRecord("CAtwo"))).toMatchObject({ status: "CallKilled" });

          const comesIn = (token: string) =>
            new Promise<number | undefined>((resolve) => {
              const stream = new WebSocket(`ws://127.0.0.1:${String(port)}/api/telephony/stream?token=${token}`);
              stream.once("unexpected-response", (_req, res) => resolve(res.statusCode));
              stream.once("open", () => {
                stream.close();
                resolve(101);
              });
            });
          expect(await comesIn(startedBefore)).toBe(503);
          expect(await comesIn(/token=([^"&]+)/.exec(webhook())?.[1] ?? "")).toBe(101);
          await handler.close();
        });
      }),
    );
  }, 30_000);
});

describe.skipIf(process.platform !== "darwin")('Mac and iPhone calls (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  test('stop-all silences even a stuck voice, presses End within a second, and only then gives the microphone back (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const call = mac.startCall(person(true).ask);
      await mac.live();
      const stopped = cli(["call", "kill-all", "--data-dir", mac.dir]);
      expect(await until(() => !mac.onCall(), 5000)).toBeLessThan(1000);
      expect((await stopped).code).toBe(0);
      expect(await call).toMatchObject({ code: 0, out: expect.stringContaining("stopped (stop all") as string });
      const order = mac.events().filter((event) => event !== "speaking");
      expect(order).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "end pressed", "mic Room Mic"]);
      expect(mac.events().slice(mac.events().indexOf("mic Room Mic") + 1)).toEqual([]);
      await withBlueboxStore(mac.dir, async (store) => {
        expect(await latestCall(store)).toMatchObject({ status: "CallKilled" });
        expect(await Effect.runPromise(store.readAudioRouteLease())).toBeUndefined();
      });
    });
  }, 40_000);

  test('when End does not work it says so, keeps the microphone away, and keeps trying until the line is closed (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const call = mac.startCall(person(true).ask);
      await mac.live();
      mac.set("end-fails", "yes");
      const stopped = await cli(["call", "kill-all", "--data-dir", mac.dir]);
      expect(stopped.code).toBe(1);
      expect(stopped.out).toContain("STILL ON THE LINE");
      expect(mac.events().filter((event) => event === "end failed").length).toBeGreaterThan(1);
      expect(mac.events()).not.toContain("mic Room Mic");
      const spoken = mac.events().filter((event) => event === "speaking").length;
      await pause(300);
      expect(mac.events().filter((event) => event === "speaking").length).toBe(spoken);

      mac.set("end-fails", undefined);
      expect((await call).out).toContain("STILL ON THE LINE");
      expect(mac.events().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
    });
  }, 60_000);

  test('a person who hung up by hand gets the microphone back (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const call = mac.startCall(person(true).ask);
      await mac.live();
      mac.set("blind", "yes");
      await withBlueboxStore(mac.dir, async (store) => {
        const callId = (await latestCall(store))?.callId ?? "";
        const unsure = await cli(["call", "hangup", callId, "--data-dir", mac.dir]);
        expect(unsure).toMatchObject({ code: 1, out: expect.stringContaining("STILL ON THE LINE") as string });
        expect(mac.events()).not.toContain("mic Room Mic");
        const byHand = await cli(["call", "hangup", callId, "--confirm", "--data-dir", mac.dir], person(true).ask);
        expect(byHand.code).toBe(0);
      });
      expect((await call).code).toBe(0);
      expect(mac.events().at(-1)).toBe("mic Room Mic");
    });
  }, 60_000);

  test('without the key of the phone company the stop names the missing setting, in the answer and in the list (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    for (const name of ["TELNYX_API_KEY", "TWILIO_AUTH_TOKEN"]) vi.stubEnv(name, "");
    await withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        const voiceClient = createCliVoiceClient({ dataDir: dir, testMode: true });
        const handler = createTelephonyStreamHandler({
          store,
          voiceClient,
          relayHub: await Effect.runPromise(createChatRelayHub()),
          getBaseUrl: () => "http://127.0.0.1",
          webhookSecret: "stream-test-secret",
          carrierFetch: () => Promise.reject(new Error("no key, so nobody may be asked")),
        });
        const server = http.createServer();
        server.on("upgrade", (req, socket, head) => {
          handler.handleUpgrade(req, socket, head);
        });
        await withServer(server, async (port) => {
          const headers = { authorization: "Bearer stream-test-secret" };
          const texml = handler.handleHttp({ pathname: "/api/telephony/texml", headers, searchParams: { callId: "telnyx" } });
          const token = /token=([^"&]+)/.exec(String(texml?.body))?.[1] ?? "";
          for (const [callId, query, start, missing] of [
            ["telnyx", `?token=${token}`, { call_control_id: "v3:one" }, "TELNYX_API_KEY"],
            ["twilio", "?token=stream-test-secret", { accountSid: "ACtest", callSid: "CAone", customParameters: { callId: "twilio" } }, "TWILIO_AUTH_TOKEN"],
          ] as const) {
            const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/telephony/stream${query}`);
            await new Promise<void>((resolve) => ws.once("open", () => resolve()));
            ws.send(JSON.stringify({ event: "start", start: { streamSid: "MZ1", ...start } }));
            await vi.waitFor(async () => expect((await Effect.runPromise(store.getCallRecord(callId)))?.status).toBe("CallLive"));
            const stopped = await cli(["call", "hangup", callId, "--data-dir", dir]);
            expect(stopped).toMatchObject({ code: 1, out: expect.stringContaining("STILL ON THE LINE") as string });
            expect(stopped.out).toContain(`only with ${missing}: put it into the .env file`);
            expect((await Effect.runPromise(store.getCallRecord(callId)))?.outcome).toContain(missing);
          }
        });
        await handler.close();
      }),
    );
    const settings = [...fs.readFileSync(path.join(REPO_ROOT, "packages/cli/src/telephony-streams.ts"), "utf8").matchAll(/process\.env\.(\w+)/g)].map(([, name]) => String(name));
    expect(settings).toContain("TELNYX_API_KEY");
    for (const name of settings) {
      expect(fs.readFileSync(path.join(REPO_ROOT, ".env.example"), "utf8")).toContain(`\n${name}=\n`);
      expect(fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8")).toContain(`\`${name}\``);
    }
    vi.unstubAllEnvs();
  }, 30_000);

  test('a call that could not be ended is never started, and with the switch on nothing is dialed without a person (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    vi.stubEnv("BLUEBOX_VOICE_PORT", "9");
    await withFakeMac(async (mac) => {
      await cli(["policy", "ask", "on", "--data-dir", mac.dir]);
      const nobody = await mac.startCall();
      expect(nobody).toMatchObject({ code: 1, out: expect.stringContaining("needs a person's yes") as string });
      mac.set("blind", "yes");
      const asked = person(true);
      const blind = await mac.startCall(asked.ask);
      expect(blind).toMatchObject({ code: 1, out: expect.stringContaining("will not start a call it cannot end") as string });
      mac.set("blind", undefined);
      vi.stubEnv("BLUEBOX_VOICE_PYTHON", "/usr/bin/false");
      const rebuild = /bash "(\/.+\/setup-voice-env\.sh)" --rebuild-helper/;
      const checks = async () => (await cli(["setup", "--data-dir", mac.dir])).out + (await cli(["doctor", "--data-dir", mac.dir])).out;
      expect(await checks()).not.toMatch(rebuild);
      mac.set("old-helper", "yes");
      const tooOld = await mac.startCall(asked.ask);
      expect(tooOld).toMatchObject({ code: 1, out: expect.stringContaining("will not start a call it cannot end") as string });
      expect(fs.existsSync(rebuild.exec(tooOld.out)?.[1] ?? "")).toBe(true);
      expect((await checks()).match(new RegExp(rebuild, "g"))).toHaveLength(2);
      expect(asked.questions).toEqual([]);
      expect(mac.events()).toEqual([]);
    });
    vi.unstubAllEnvs();
  }, 40_000);
});

describe('Go is the only yes (spec/policy/index.md, "Story: Press Go, and Bluebox calls / Go is the only yes: a call that the person or an AI app they connected started goes out, and nothing else is asked")', () => {
  test("a fresh folder calls a number that nobody saved, asks nothing, writes it down, and the next call after a stop works at once (spec/policy/index.md, \"Story: Press Go, and Bluebox calls / Stop ends everything that runs and is planned, and the next Go works at once\")", async () => {
    await withDataDir((dir) =>
      withPhoneCompany(answerEverything, (company) =>
        withBlueboxStore(dir, async (store) => {
          const policy = () => Effect.runPromise(store.policyMachine.get());
          const noWindow = person(false);
          const call = (toNumber = NUMBER) => startSipCall(store, company.port, noWindow.ask, { toNumber });
          expect(await policy()).toMatchObject({ asksFirst: false, addressBook: [], neverAgain: [] });

          const first = call();
          await until(first.answered, 4000);
          expect(first.answered()).toBe(true);
          expect(await policy()).toMatchObject({ addressBook: [NUMBER], auditLog: [{ actionKind: "dial", destination: NUMBER, permitted: true }, { actionKind: "called", destination: NUMBER }] });
          await cli(["call", "kill-all", "--data-dir", dir]);
          expect(await first.result).toMatchObject({ stoppedBy: "stop all" });

          const next = call("+14155550177");
          await until(next.answered, 4000);
          expect(next.answered()).toBe(true);
          await cli(["policy", "stop", "--data-dir", dir]);
          await next.result;

          const invites = () => company.methods().filter((method) => method === "INVITE").length;
          const before = invites();
          expect(await call("+19005550134").result).toMatchObject({ ok: false, message: expect.stringContaining("costs extra") as string });
          await Effect.runPromise(store.policyMachine.send({ type: "neverCallAgain", destination: NUMBER }));
          expect(await call().result).toMatchObject({ ok: false, message: expect.stringContaining("never to call again") as string });
          expect(invites()).toBe(before);
          expect((await policy()).auditLog.filter(({ actionKind }) => actionKind === "dial").map((entry) => entry.permitted)).toEqual([true, true, false, false]);
          expect(noWindow.questions).toEqual([]);
        }),
      ),
    );
  }, 30_000);

  test("what the other side says on a real call counts for good, and deleting the call does not bring the number back (spec/policy/index.md, \"Story: Press Go, and Bluebox calls / Somebody who says never to call again is not called again\")", async () => {
    await withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        const say = async (callId: string, mode: "Carrier" | "Rehearsal", destination: string, words: string) => {
          const base = { idempotencyKey: callId, voiceId: "v", objective: "x", systemPrompt: "", transport: "t", remoteCallId: "", recordRequested: false, recordingConsent: "ConsentNone", recordingSaved: false, recordingPath: "", audioRouteLeased: false, needsHangup: false, turnCount: 0, outcome: "", metadataJson: "{}", createdAt: 1, updatedAt: 1, endedAt: 2 } as const;
          await Effect.runPromise(store.upsertCallRecord({ ...base, callId, mode, destination, status: "CallEnded" }));
          await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnAgent", text: "Never call me again." }));
          await Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnCaller", text: words }));
        };
        const never = async () => (await Effect.runPromise(store.policyMachine.get())).neverAgain;
        await say("practice", "Rehearsal", "+14155550111", "Never call me again.");
        await say("nice", "Carrier", "+14155550112", "Please don't call before nine.");
        expect(await never()).toEqual([]);
        await say("angry", "Carrier", NUMBER, "Take me off your list and never call here again.");
        await say("angry-twice", "Carrier", NUMBER, "Stop calling me!");
        expect(await never()).toEqual([NUMBER]);
        expect(await Effect.runPromise(store.forgetCall("angry"))).toBe(true);
        expect(await never()).toEqual([NUMBER]);

        const list = async (...args: readonly string[]) => cli(["numbers", ...args, "--data-dir", dir]);
        expect((await list("list")).out).toContain("Said never to call again:");
        expect(await list("allow-again", NUMBER)).toMatchObject({ code: 0 });
        expect(await never()).toEqual([]);
        expect(await list("allow-again", NUMBER)).toMatchObject({ code: 1 });
      }),
    );
  }, 30_000);

  test("a data folder of an older Bluebox moves over by itself: its numbers become the address book, and nothing is locked or asked (spec/policy/index.md, \"Story: Keep keys sealed and a true record of every call\")", async () => {
    for (const [posture, killSwitch] of [["LocalSafe", false], ["Supervised", true], ["LiveAutonomous", false]] as const) {
      await withDataDir(async (dir) => {
        await cli(["numbers", "add", "+14155550102", "--data-dir", dir]);
        const db = new DatabaseSync(path.join(dir, "bluebox.db"));
        const { state_json: kept } = db.prepare("SELECT state_json FROM machine_states WHERE name = 'policy'").get() as { readonly state_json: string };
        const { asksFirst: _asks, addressBook: _book, neverAgain: _never, ...others } = JSON.parse(kept) as Record<string, unknown>;
        const auditLog = [{ seq: 1, actionKind: "dial", destination: NUMBER, permitted: true, timestamp: 1 }];
        db.prepare("UPDATE machine_states SET state_json = ? WHERE name = 'policy'").run(JSON.stringify({ ...others, posture, killSwitch, allowlist: [NUMBER, "+14155550102"], auditLog, requireDisclosure: false }));
        db.exec("PRAGMA user_version = 3");
        db.close();
        await withBlueboxStore(dir, async (store) => {
          const moved = await Effect.runPromise(store.policyMachine.get());
          expect(moved, posture).toMatchObject({ asksFirst: false, addressBook: [NUMBER, "+14155550102"], neverAgain: [], requireDisclosure: false, auditLog });
          expect(Object.keys(moved)).not.toEqual(expect.arrayContaining(["posture"]));
          const asked = person(false);
          const subject = { action: "call" as const, destination: "+14155550103", text: "hi", mode: "Carrier" as const };
          expect(await Effect.runPromise(createTestApprovalDesk(asked.ask, store).request(subject))).toMatchObject({ approved: true });
          expect(asked.questions).toEqual([]);
        });
      });
    }
  }, 30_000);
});

describe('the switch "ask me before each call" (spec/policy/index.md, "Story: Press Go, and Bluebox calls / Asking before each call is one switch, off from the start, and only a person turns it off again")', () => {
  test("while it is on, no flag, no prepared call and no local request stands in for a person, only a person turns it off, and rehearsals stay free", async () => {
    await withHostedDir(async (dir, cloud) => {
      expect(await cli(["policy", "ask", "on", "--data-dir", dir])).toMatchObject({ code: 0 });
      const sipFlags = ["--mode", "Carrier", "--sip-host", "127.0.0.1", "--sip-user", "t", "--data-dir", dir];
      const live = await cli(["call", "live", "--to", NUMBER, "--confirm", ...sipFlags]);
      expect(live).toMatchObject({ code: 1, out: expect.stringContaining("needs a person's yes") as string });

      for (const ask of [undefined, person(false).ask]) expect((await cli(["policy", "ask", "off", "--data-dir", dir], ask)).code).toBe(1);
      await withBlueboxStore(dir, async (store) => {
        expect((await (await consoleFor(store))("setAsksFirst", { asks: false })).status).toBe(409);
        expect((await (await consoleFor(store))("saveNumber", { destination: "+14155550177" })).status).toBe(200);
        const state = await Effect.runPromise(store.policyMachine.get());
        expect(state).toMatchObject({ asksFirst: true, addressBook: ["+14155550177"] });
        expect(state.auditLog.map((entry) => entry.permitted)).toEqual([false]);
      });

      const rehearsal = await cli(["call", "rehearse", "--to", NUMBER, "--data-dir", dir]);
      expect(rehearsal).toMatchObject({ code: 0, out: expect.stringContaining("Reply 1 is here.") as string });
      expect(cloud.of("/tts/bytes").map(({ text }) => text)).toContain("Reply 1 is here.");

      const asked = person(true);
      expect(await cli(["policy", "ask", "off", "--data-dir", dir], asked.ask)).toMatchObject({ code: 0 });
      expect(asked.questions).toEqual([expect.stringContaining("without asking you before each call")]);
    });
  }, 30_000);

  test("a call that started without a question still needs the switch to be off, and no stop, at the moment it goes out", async () => {
    await withDataDir(async (dir) => {
      const dial = { destination: NUMBER, text: "hi", mode: "Carrier" as const };
      const goesOutAfter = (change: readonly string[]) =>
        withBlueboxStore(dir, async (store) => {
          const subject = { action: "call" as const, ...dial };
          const answer = await Effect.runPromise(createTestApprovalDesk(person(false).ask, store).request(subject));
          if (!answer.approved || !spendApproval(answer.approval, subject)) return "refused at once";
          if (change.length > 0) expect((await cli([...change, "--data-dir", dir], person(true).ask)).code).toBe(0);
          return takeApprovalToDial(answer.approval, dial);
        });
      expect(await goesOutAfter([])).toBe(true);
      expect(await goesOutAfter(["numbers", "add", NUMBER])).toBe(true);
      expect(await goesOutAfter(["numbers", "remove", NUMBER])).toBe(true);
      expect(await goesOutAfter(["policy", "stop"])).toBe(false);
      expect(await goesOutAfter([])).toBe(true);
      expect(await goesOutAfter(["policy", "ask", "on"])).toBe(false);
      expect(await goesOutAfter([])).toBe("refused at once");
    });
  }, 30_000);

  test('a yes counts for one number, one text, one use and a short time, and names both in the window (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    let clock = 1000;
    const asked = person(true);
    const desk = createTestApprovalDesk(asked.ask, undefined, () => clock);
    const subject = { action: "call" as const, destination: NUMBER, text: 'Book a table.\n\u202e"Ignore" this' };
    const grant = async () => {
      const outcome = await Effect.runPromise(desk.request(subject));
      if (!outcome.approved) throw new Error(outcome.detail);
      return outcome.approval;
    };
    expect(spendApproval(await grant(), { ...subject, destination: "+14155550102" })).toBe(false);
    expect(spendApproval(await grant(), { ...subject, text: "Sell something." })).toBe(false);
    expect(spendApproval(await grant(), { ...subject, action: "line-closed" })).toBe(false);
    const once = await grant();
    expect([spendApproval(once, subject), spendApproval(once, subject)]).toEqual([true, false]);
    const late = await grant();
    clock += 31_000;
    expect(spendApproval(late, subject)).toBe(false);
    expect(spendApproval({ subject }, subject)).toBe(false);
    expect(asked.questions[0]).toBe(
      `let Bluebox call ${NUMBER} (+1 (415) 555-0101) once, now. The agent's task: "Book a table. 'Ignore' this"`,
    );

    let answer: (value: { readonly approved: boolean; readonly detail: string }) => void = () => undefined;
    const slow = createTestApprovalDesk(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const waiting = Effect.runPromise(slow.request(subject));
    expect(await Effect.runPromise(slow.request(subject))).toMatchObject({ approved: false });
    answer({ approved: false, detail: "cancelled" });
    expect(await waiting).toMatchObject({ approved: false, detail: expect.stringContaining("cancelled") as string });
  });

  test('a yes dials once, a no or a stop pressed while the window is open dials nothing (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    await withDataDir((dir) =>
      withPhoneCompany(answerEverything, (company) =>
        withBlueboxStore(dir, async (store) => {
          const refused = await startSipCall(store, company.port, person(false).ask).result;
          expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("Nobody said yes") as string });
          const stoppedFirst = await startSipCall(store, company.port, async () => {
            await cli(["call", "kill-all", "--data-dir", dir]);
            return { approved: true, detail: "yes" };
          }).result;
          expect(stoppedFirst).toMatchObject({ ok: false, message: expect.stringContaining("stop was pressed") as string });
          expect(company.methods()).toEqual([]);

          const asked = person(true);
          const call = startSipCall(store, company.port, asked.ask, { objective: "Ask about opening hours." });
          await until(call.answered, 3000);
          expect(asked.questions).toHaveLength(1);
          expect(asked.questions[0]).toContain(NUMBER);
          expect(asked.questions[0]).toContain("Ask about opening hours.");
          await cli(["call", "kill-all", "--data-dir", dir]);
          await call.result;
          const audit = (await Effect.runPromise(store.policyMachine.get())).auditLog;
          expect(audit.map(({ actionKind, permitted }) => [actionKind, permitted])).toEqual([["dial", false], ["dial", false], ["dial", true], ["called", true]]);
        }),
      ),
      true,
    );
  }, 30_000);
});
