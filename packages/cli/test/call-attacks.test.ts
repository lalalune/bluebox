// spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"; spec/policy/index.md, "Story: Press Go, and Bluebox calls"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  createCallOrchestrator,
  createChatRelayHub,
  createMacContinuityTransport,
  createTestApprovalDesk,
  type ApprovalDesk,
  type BlueboxStoreHandle,
  type PersonPrompt,
} from "@bluebox/phone";
import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import * as cliExports from "../src/index.ts";
import {
  FREE_TABLE,
  NUMBER,
  OPENING,
  answerEverything,
  cli,
  consoleFor,
  editStoredCall,
  latestCall,
  listeningLine,
  mcpFor,
  person,
  spokenOn,
  startSipCall,
  talkativeBrain,
  until,
  withDataDir,
  withFakeMac,
  withHostedDir,
  withPhoneCompany,
  withServer,
  type FakeMac,
  type PhoneAnswer,
} from "./call-rig.ts";
import { pause, serveIn } from "./harness.ts";

const { commands, connectToRelay, createCliVoiceClient, createTelephonyStreamHandler, dialSipCall, runCli, withBlueboxStore } = cliExports;
const OTHER_NUMBER = "+14155550142";
const notMac = process.platform !== "darwin";
const auditOf = async (store: BlueboxStoreHandle) => (await Effect.runPromise(store.policyMachine.get())).auditLog;

function editBeforeEvent(store: BlueboxStoreHandle, type: string, edit: () => void): BlueboxStoreHandle {
  let done = false;
  const { callMachine } = store;
  return {
    ...store,
    callMachine: {
      ...callMachine,
      send: (event, isCurrent) => {
        if (event.type === type && !done) {
          done = true;
          edit();
        }
        return callMachine.send(event, isCurrent);
      },
    },
  };
}

function startCallProgram(flags: readonly string[], env: NodeJS.ProcessEnv) {
  const child = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "call-live-child.ts"), "call", "live", "--to", NUMBER, ...flags],
    { stdio: ["ignore", "ignore", "inherit"], env },
  );
  const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  return { gone, kill: (signal: NodeJS.Signals) => child.kill(signal) };
}

const dialThrough = {
  cli: (store: BlueboxStoreHandle, ask: PersonPrompt, callId: string) => {
    const orchestrator = createCallOrchestrator({
      store,
      approvals: createTestApprovalDesk(ask, store),
      transports: listeningLine(store.dataDir),
    });
    return Effect.runPromise(
      orchestrator.dialCall({ callId }).pipe(
        Effect.map(() => "dialed"),
        Effect.catch((err) => Effect.succeed(JSON.stringify(err))),
      ),
    );
  },
  mcp: async (store: BlueboxStoreHandle, ask: PersonPrompt, callId: string) => {
    const answer = await (await mcpFor(store, ask))("call_dial", { callId });
    return answer.error === undefined ? "dialed" : JSON.stringify(answer);
  },
};

onMac('a real call is dialed only as it was started and shown (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', () => {
  for (const door of ["cli", "mcp"] as const) {
    test(`a rehearsal that is turned into a real call while it is dialed calls nobody, ${door} (spec/policy/index.md, "Story: Press Go, and Bluebox calls")`, async () => {
      await withFakeMac(async (mac) => {
        await withBlueboxStore(mac.dir, async (store) => {
          await cli(["call", "prepare", "--to", NUMBER, "--mode", "Rehearsal", "--id", "flipped", "--data-dir", mac.dir]);
          const flipping = editBeforeEvent(store, "armCall", () => editStoredCall(mac.dir, "flipped", { mode: "MacContinuity" }));
          const nobody = person(false);
          expect(await dialThrough[door](flipping, nobody.ask, "flipped")).toContain("was changed while it was being started");
          expect([mac.steps(), nobody.questions]).toEqual([[], []]);
          expect((await auditOf(store)).some((entry) => entry.permitted)).toBe(false);
          await cli(["call", "prepare", "--to", NUMBER, "--mode", "Rehearsal", "--id", "honest", "--data-dir", mac.dir]);
          expect(await dialThrough[door](store, person(false).ask, "honest")).toBe("dialed");
        });
      });
    }, 60_000);

    test(`a number or task that changes after the person was asked is not dialed, ${door} (spec/policy/index.md, "Story: Press Go, and Bluebox calls")`, async () => {
      await withFakeMac(async (mac) => {
        await withBlueboxStore(mac.dir, async (store) => {
          const prepare = (callId: string) =>
            cli(["call", "prepare", "--to", NUMBER, "--id", callId, "--objective", "Book a table", "--data-dir", mac.dir]);
          await cli(["policy", "ask", "on", "--data-dir", mac.dir]);
          for (const change of [{ destination: OTHER_NUMBER }, { text: "Say something else entirely" }]) {
            const callId = `window-${Object.keys(change).join("")}`;
            await prepare(callId);
            const asked: string[] = [];
            const result = await dialThrough[door](store, (question) => {
              asked.push(question);
              editStoredCall(mac.dir, callId, change);
              return Promise.resolve({ approved: true, detail: "yes" });
            }, callId);
            expect(asked[0]).toContain(NUMBER);
            expect(result).toContain("was changed while it was being started");
          }
          expect((await auditOf(store)).map((entry) => `${entry.destination} ${String(entry.permitted)}`)).toEqual([
            `${NUMBER} false`,
            `${NUMBER} false`,
          ]);
          expect(mac.steps()).toEqual([]);

          await prepare("arming");
          const late = editBeforeEvent(store, "markArmed", () => editStoredCall(mac.dir, "arming", { destination: OTHER_NUMBER }));
          expect(await dialThrough[door](late, person(true).ask, "arming")).toContain("was changed while it was being started");
          expect(mac.steps()).toEqual(["mic BlackHole 2ch", "mic Room Mic"]);

          await prepare("honest");
          expect(await dialThrough[door](store, person(true).ask, "honest")).toBe("dialed");
          expect(mac.steps().at(-1)).toBe(`dial tel:${NUMBER}`);
          expect((await auditOf(store)).at(-1)).toMatchObject({ destination: NUMBER, permitted: true });
          expect(await cli(["call", "hangup", "honest", "--data-dir", mac.dir])).toMatchObject({ code: 0 });
          expect(mac.onCall()).toBe(false);

          await prepare("broken");
          const broken = editBeforeEvent(store, "markArmed", () => editStoredCall(mac.dir, "broken", { mode: "Rehearsal" }));
          expect(await dialThrough[door](broken, person(true).ask, "broken")).toContain("Corrupt");
          expect(mac.steps().slice(-2)).toEqual(["mic BlackHole 2ch", "mic Room Mic"]);
          expect(await latestCall(store)).toMatchObject({ callId: "broken", status: "CallFailed" });
        });
      });
    }, 60_000);
  }

  test('the dial functions themselves refuse without a permission that Bluebox handed out (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    const opened: string[] = [];
    await withDataDir((dir) =>
      withPhoneCompany(answerEverything, (company) =>
        withBlueboxStore(dir, async (store) => {
          const transport = createMacContinuityTransport({
            platformOverride: "darwin",
            startAudioTap: false,
            onTapAudioChunk: () => undefined,
            runner: {
              execFile: (file, args) => {
                opened.push(`${file} ${args.join(" ")}`);
                return Promise.resolve({ stdout: "", stderr: "" });
              },
            },
          });
          const context = { callId: "bare", destination: NUMBER, voiceId: "af_heart", objective: "", hangupConfirmed: false, store };
          expect(JSON.stringify(await Effect.runPromise(Effect.flip(transport.dial(context))))).toContain("Nobody was called, because stop was pressed or this call took too long to start.");

          const subject = { action: "call" as const, destination: NUMBER, text: "" };
          const yesDesk: ApprovalDesk = { request: () => Effect.succeed({ approved: true, approval: { subject } }) };
          const forged = await dialSipCall({
            store,
            voiceClient: createCliVoiceClient({ dataDir: dir, testMode: true }),
            sipHost: "127.0.0.1",
            sipPort: company.port,
            sipUser: "t",
            sipPassword: "sip-test-password",
            fromNumber: "+14155550199",
            toNumber: NUMBER,
            approvals: yesDesk,
          });
          expect(forged.ok).toBe(false);
          expect(company.methods()).toEqual([]);
          expect(opened).toEqual([]);
        }),
      ),
    );
  }, 30_000);
});

describe.skipIf(notMac)('stop while a Mac call is being started (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  const prepareAndDial = async (mac: FakeMac) => {
    await cli(["call", "prepare", "--to", NUMBER, "--id", "p1", "--objective", "Book a table", "--data-dir", mac.dir]);
    return withBlueboxStore(mac.dir, (store) => dialThrough.cli(store, person(true).ask, "p1"));
  };
  const expectHungUpFirst = (mac: FakeMac) => {
    expect(mac.onCall()).toBe(false);
    expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "end pressed", "mic Room Mic"]);
  };

  test('stop-all while the phone app is still opening presses End before the microphone comes back (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("open-delay", "1.2");
      const dial = prepareAndDial(mac);
      await until(() => mac.steps().includes(`dial tel:${NUMBER}`), 10_000);
      const stopped = await cli(["call", "kill-all", "--data-dir", mac.dir]);
      expect(await dial).toContain("Stop was pressed");
      expectHungUpFirst(mac);
      expect(stopped).toMatchObject({ code: 0, out: expect.stringContaining("1 call(s) ended") as string });
    });
  }, 60_000);

  test('the hang-up button of the control page does the same for a call dialed over MCP (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("open-delay", "1.2");
      await withBlueboxStore(mac.dir, async (store) => {
        const mcp = await mcpFor(store, person(true).ask);
        const page = await consoleFor(store);
        const stopsBefore = store.lastStop();
        await mcp("call_prepare", { destination: NUMBER, objective: "Book a table", callId: "m1" });
        const dial = mcp("call_dial", { callId: "m1" });
        await until(() => mac.steps().includes(`dial tel:${NUMBER}`), 10_000);
        expect((await page("killCall", { callId: "m1" })).status).toBe(200);
        expect(await dial).toMatchObject({ error: "CALL_STOPPED" });
        expectHungUpFirst(mac);
        expect(store.lastStop()).toBe(stopsBefore);
      });
    });
  }, 60_000);

  test('when End does not work for a call that was stopped while it was starting, it says so and keeps the call and the microphone where they are (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("open-delay", "0.8");
      mac.set("end-fails", "yes");
      const dial = prepareAndDial(mac);
      await until(() => mac.steps().includes(`dial tel:${NUMBER}`), 10_000);
      expect(await cli(["call", "kill-all", "--data-dir", mac.dir])).toMatchObject({ code: 1, out: expect.stringContaining("STILL ON THE LINE") as string });
      expect(await dial).toContain("STILL ON THE LINE");
      expect(mac.steps()).not.toContain("mic Room Mic");
      mac.set("end-fails", undefined);
      expect((await cli(["call", "hangup", "p1", "--data-dir", mac.dir])).code).toBe(0);
      expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
    });
  }, 90_000);

  test('a Mac call whose program was killed is hung up by the next stop, and only then the microphone comes back (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const child = startCallProgram(["--mode", "MacContinuity", "--data-dir", mac.dir], process.env);
      await mac.live(30_000);
      child.kill("SIGKILL");
      await child.gone;
      expect(mac.onCall()).toBe(true);
      expect((await cli(["call", "kill-all", "--data-dir", mac.dir])).code).toBe(0);
      expectHungUpFirst(mac);
    });
  }, 60_000);

  test('stop while the call is still getting ready gives the microphone back and calls nobody (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("doctor-delay", "1.0");
      const dial = prepareAndDial(mac);
      await until(mac.arming, 10_000);
      expect((await cli(["call", "kill-all", "--data-dir", mac.dir])).code).toBe(0);
      expect(await dial).toContain("Stop was pressed");
      expect(mac.steps().filter((step) => step.startsWith("dial"))).toEqual([]);
      expect(mac.steps().at(-1)).not.toBe("mic BlackHole 2ch");
      await withBlueboxStore(mac.dir, async (store) => {
        expect(await Effect.runPromise(store.readAudioRouteLease())).toBeUndefined();
      });
    });
  }, 60_000);
});

describe.skipIf(notMac)('Bluebox presses Call only while nobody has stopped it, and an agent cannot vouch for a hang-up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  for (const [stopAfterMs, endDelay, helperDelay] of [[0, "0.8", "0"], [300, "0.8", "0.25"], [600, "0.8", "0.25"], [1000, "0.8", "0.1"]] as const) {
    test(`stop ${String(stopAfterMs)} ms after dialing with --auto-ui, End shows ${endDelay} s after Call, helper needs ${helperDelay} s (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")`, async () => {
      await withFakeMac(async (mac) => {
        mac.set("banner", "yes");
        mac.set("end-delay", endDelay);
        const call = mac.startCall(person(true).ask, "--auto-ui");
        await until(() => mac.steps().includes(`dial tel:${NUMBER}`), 15_000);
        mac.set("helper-delay", helperDelay);
        await pause(stopAfterMs);
        const stopped = await cli(["call", "kill-all", "--data-dir", mac.dir]);
        await call;
        await pause(1200);
        expect(mac.onCall()).toBe(false);
        expect(stopped.code).toBe(0);
        expect(mac.steps().at(-1)).toBe("mic Room Mic");
      });
    }, 60_000);
  }

  test('opens the call as an AI when it stays quiet after somebody picked up, and says that only once (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    for (const callerSays of [undefined, "Hello who is this"]) {
      await withFakeMac(async (mac) => {
        if (callerSays !== undefined) mac.set("caller-says", callerSays);
        const call = mac.startCall(person(true).ask);
        await until(mac.onCall, 15_000);
        await pause(4500);
        expect(spokenOn(mac)).toEqual([OPENING]);
        expect(fs.readFileSync(path.join(mac.dir, "said"), "utf8")).toContain('"onlyIfQuiet":true');
        mac.hangUpFarSide();
        await call;
      });
    }
  }, 60_000);

  test('a call is over by itself when the other side hangs up, and goes on while the phone window cannot be read (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("banner", "yes");
      const call = mac.startCall(person(true).ask, "--auto-ui");
      await until(mac.onCall, 15_000);
      await pause(1500);
      mac.set("blind", "yes");
      await pause(3000);
      expect(mac.microphone()).toBe("BlackHole 2ch");
      mac.set("blind", undefined);
      await pause(1000);
      mac.hangUpFarSide();
      expect(await call).toMatchObject({ code: 0, out: expect.stringContaining("the other side hung up") as string });
      expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "call pressed", "mic Room Mic"]);
    });
  }, 60_000);

  test('with --auto-ui a call that the other side ended is over without asking anybody (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("banner", "yes");
      const call = mac.startCall(person(true).ask, "--auto-ui");
      await until(mac.onCall, 15_000);
      await pause(1500);
      mac.hangUpFarSide();
      expect(await cli(["call", "kill-all", "--data-dir", mac.dir])).toMatchObject({ code: 0 });
      expect((await call).out).not.toContain("STILL ON THE LINE");
      expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "call pressed", "mic Room Mic"]);
    });
  }, 60_000);

  test('a call that ends with a goodbye asks nobody, hangs up by itself and is completed (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withServer(talkativeBrain("Thanks, bye! [END_CALL]"), async (port) => {
      const brain = `http://127.0.0.1:${String(port)}`;
      await withFakeMac(async (mac) => {
        mac.cloud.reply = () => "Thanks, bye! [END_CALL]";
        const asked = person(true);
        const call = mac.startCall(asked.ask, "--objective", "Ask for the opening hours");
        await mac.greet();
        mac.set("caller-says", "We open at nine");
        const done = await call;
        expect(done).toMatchObject({ code: 0, out: expect.stringContaining("finished") as string });
        expect(asked.questions).toEqual([]);
        expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "end pressed", "mic Room Mic"]);
        await withBlueboxStore(mac.dir, async (store) => {
          expect(await latestCall(store)).toMatchObject({ status: "CallCompleted", outcome: "completed" });
        });
      });
      await withDataDir((dir) =>
        withPhoneCompany(answerEverything, (company) =>
          withBlueboxStore(dir, async (store) => {
            const call = startSipCall(store, company.port, person(true).ask, { llmUrl: brain });
            await until(call.answered, 4000);
            await company.speakToBluebox();
            expect(await call.result).toMatchObject({ ok: true });
            expect(company.methods()).toEqual(["INVITE", "ACK", "BYE"]);
            expect(await latestCall(store)).toMatchObject({ status: "CallCompleted", outcome: "completed" });
          }),
        ),
      );
    });
  }, 60_000);

  test('a connected agent that says goodbye with endCall is heard out and then hung up on a Mac call, and each answer is written down once (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac((mac) =>
      serveIn(mac.dir, ["--test-voice"], () =>
        withBlueboxStore(mac.dir, async (store) => {
          const relay = connectToRelay(mac.dir);
          const mcp = await mcpFor(store, person(false).ask, relay);
          const waitForCaller = async (says: string) => {
            const heard = mcp("call_relay_poll", { timeoutMs: 25_000 });
            await vi.waitFor(async () => expect(await Effect.runPromise(relay.activeAgentCount())).toBe(1), { timeout: 5_000 });
            mac.set("caller-says", says);
            return heard as Promise<{ readonly turn: { readonly callId: string; readonly turnId: string; readonly heard: string } }>;
          };
          const call = mac.startCall(person(true).ask, "--objective", "Ask for the opening hours");
          await mac.greet();
          const { turn } = await waitForCaller("Hello who is this");
          const normal = await mcp("call_relay_reply", { callId: turn.callId, turnId: turn.turnId, text: "We open at nine." });
          expect(normal).toMatchObject({ delivered: true, endCall: false, callEnded: false });
          expect(normal).not.toHaveProperty("hangsUpAfterSpeaking");
          await until(() => spokenOn(mac).includes("We open at nine."), 10_000);
          await pause(1500);
          expect(mac.onCall()).toBe(true);

          const { turn: last } = await waitForCaller("Thank you and bye");
          expect(
            await mcp("call_relay_reply", { callId: last.callId, turnId: last.turnId, text: "Goodbye then.", endCall: true }),
          ).toMatchObject({ delivered: true, endCall: true, hangsUpAfterSpeaking: true });
          expect(await call).toMatchObject({ code: 0, out: expect.stringContaining("finished (") as string });
          expect(spokenOn(mac).at(-1)).toBe("Goodbye then.");
          expect(mac.steps()).toEqual(["mic BlackHole 2ch", `dial tel:${NUMBER}`, "end pressed", "mic Room Mic"]);
          expect(await latestCall(store)).toMatchObject({ callId: turn.callId, status: "CallCompleted", outcome: "completed" });
          const { turns } = (await mcp("call_status", { callId: turn.callId })) as { readonly turns: readonly { readonly text: string }[] };
          expect(turns.map(({ text }) => text).sort()).toEqual(
            ["Hello", FREE_TABLE, "Hello who is this", "We open at nine.", "Thank you and bye", "Goodbye then."].sort(),
          );
        }),
      ),
    );
  }, 60_000);

  test('a claim that the call was hung up by hand never replaces pressing End (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    for (const claim of ["cli", "mcp", "mcp without a claim"] as const) {
      await withFakeMac(async (mac) => {
        const call = mac.startCall(person(true).ask);
        await mac.live();
        await withBlueboxStore(mac.dir, async (store) => {
          const callId = (await latestCall(store))?.callId ?? "";
          if (claim === "cli") {
            expect((await cli(["call", "hangup", callId, "--confirm", "--data-dir", mac.dir])).code).toBe(0);
          } else {
            const mcp = await mcpFor(store, person(false).ask);
            const answer = await mcp("call_hangup", { callId, ...(claim === "mcp" ? { hangupConfirmed: true } : {}) });
            expect(answer.error).toBeUndefined();
          }
        });
        await call;
        expect(mac.onCall()).toBe(false);
        expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
      });
    }
  }, 60_000);

  test('when Bluebox cannot see the phone window only a person can say that the call is over (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      const questions: string[] = [];
      const interruptsBefore = process.listeners("SIGINT");
      await cli(["policy", "ask", "on", "--data-dir", mac.dir]);
      const call = mac.startCall((question) => {
        questions.push(question);
        return Promise.resolve({ approved: question.includes("once, now"), detail: "only the call itself" });
      });
      await mac.live();
      mac.set("blind", "yes");
      await withBlueboxStore(mac.dir, async (store) => {
        const callId = (await latestCall(store))?.callId ?? "";
        const pressCtrlC = () => {
          for (const listener of process.listeners("SIGINT")) if (!interruptsBefore.includes(listener)) listener("SIGINT");
        };
        pressCtrlC();
        await pause(700);
        pressCtrlC();
        await until(() => questions.length > 1, 3000);
        expect(questions[1]).toContain("give your microphone back");
        const mcp = await mcpFor(store, person(true).ask);
        expect(await mcp("call_hangup", { callId, hangupConfirmed: true })).toMatchObject({ error: "STILL_ON_THE_LINE" });
        const refused = person(false);
        expect((await cli(["call", "hangup", callId, "--confirm", "--data-dir", mac.dir], refused.ask)).code).toBe(1);
        expect(refused.questions[0]).toContain("give your microphone back");
        expect(mac.steps()).not.toContain("mic Room Mic");
        mac.set("blind", undefined);
      });
      await call;
      expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
    });
  }, 60_000);
});

describe('a SIP call counts as over only when the phone company says so (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  const cseqOf = (cseq: string) => [`CSeq: ${cseq}`];

  test('a person who picks up while the call is being cancelled is hung up on (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    let invite = "";
    const company: PhoneAnswer = (msg, seen, later) => {
      if (msg.method === "INVITE") {
        invite = msg.headers.cseq ?? "";
        return { status: "180 Ringing" };
      }
      if (msg.method === "CANCEL" && seen === 1) {
        for (const ms of [1200, 1700]) later(ms, () => ({ status: "200 OK", extra: cseqOf(invite) }));
      }
      return msg.method === "ACK" ? undefined : { status: "200 OK" };
    };
    await withDataDir((dir) =>
      withPhoneCompany(company, (phone) =>
        withBlueboxStore(dir, async (store) => {
          const call = startSipCall(store, phone.port, person(true).ask);
          await until(() => phone.methods().includes("INVITE"), 3000);
          await pause(200);
          const stopped = await cli(["call", "kill-all", "--data-dir", dir]);
          expect(await call.result).toMatchObject({ ok: true, stoppedBy: "stop all" });
          expect(stopped.code).toBe(0);
          expect(phone.methods()).toEqual(expect.arrayContaining(["ACK", "BYE"]));
        }),
      ),
    );
  }, 30_000);

  test('a phone company that is slow to say anything is still cancelled once it rings (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    let invite = "";
    let ringing = false;
    const company: PhoneAnswer = (msg, _seen, later) => {
      if (msg.method === "INVITE" && invite === "") {
        invite = msg.headers.cseq ?? "";
        later(1500, () => {
          ringing = true;
          return { status: "180 Ringing", extra: cseqOf(invite) };
        });
      }
      return msg.method === "CANCEL" && ringing ? { status: "487 Request Terminated", extra: cseqOf(invite) } : undefined;
    };
    await withDataDir((dir) =>
      withPhoneCompany(company, (phone) =>
        withBlueboxStore(dir, async (store) => {
          const call = startSipCall(store, phone.port, person(true).ask);
          await until(() => invite !== "", 3000);
          expect((await cli(["call", "kill-all", "--data-dir", dir])).code).toBe(0);
          expect(await call.result).toMatchObject({ ok: true, stoppedBy: "stop all" });
          expect(ringing).toBe(true);
          expect(phone.methods().at(-1)).toBe("ACK");
        }),
      ),
    );
  }, 30_000);

  test('without a final answer it says so, and a call that may still be on the line stays listed until a person clears it (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    const ringsForever: PhoneAnswer = (msg) =>
      msg.method === "INVITE" ? { status: "180 Ringing" } : msg.method === "CANCEL" ? { status: "200 OK" } : undefined;
    const neverHangsUp: PhoneAnswer = (msg) => (msg.method === "INVITE" ? { status: "200 OK" } : undefined);
    for (const company of [ringsForever, neverHangsUp]) {
      await withDataDir((dir) =>
        withPhoneCompany(company, (phone) =>
          withBlueboxStore(dir, async (store) => {
            const call = startSipCall(store, phone.port, person(true).ask, { finalAnswerTimeoutMs: 700 });
            await until(() => phone.methods().includes("INVITE"), 3000);
            await pause(200);
            const callId = (await latestCall(store))?.callId ?? "";
            const first = await cli(["call", "kill-all", "--data-dir", dir]);
            expect(await call.result).toMatchObject({ ok: false, message: expect.stringContaining("STILL ON THE LINE") as string });
            expect(first.code).toBe(1);

            const second = await cli(["call", "kill-all", "--data-dir", dir]);
            expect(second.code).toBe(1);
            expect(second.out).toContain(callId);
            expect(second.out).toContain("MAY STILL BE ON THE LINE");
            const listed = (await (await consoleFor(store))()).body as { readonly call: { readonly calls: readonly { readonly callId: string }[] } };
            expect(listed.call.calls.map((row) => row.callId)).toContain(callId);
            expect((await cli(["call", "status", "--data-dir", dir])).out).toContain("MAY STILL BE ON THE LINE");
            expect(await (await mcpFor(store, person(true).ask))("policy_status")).toMatchObject({ activeCalls: 1 });

            expect((await cli(["call", "hangup", callId, "--data-dir", dir])).out).toContain("MAY STILL BE ON THE LINE");
            await cli(["policy", "ask", "on", "--data-dir", dir]);
            expect((await cli(["call", "hangup", callId, "--confirm", "--data-dir", dir], person(false).ask)).code).toBe(1);
            await cli(["policy", "ask", "off", "--data-dir", dir], person(true).ask);
            expect((await cli(["call", "hangup", callId, "--confirm", "--data-dir", dir])).code).toBe(0);
            expect(await cli(["call", "kill-all", "--data-dir", dir])).toMatchObject({ code: 0 });
          }),
        ),
      );
    }
  }, 60_000);

  for (const signal of ["SIGHUP", "SIGKILL"] as const) {
    test(`${signal === "SIGHUP" ? "closing the terminal window hangs up" : "a call whose program was killed stays on the list"} (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")`, async () => {
      await withHostedDir((dir) =>
        withPhoneCompany(answerEverything, async (phone) => {
          const sip = ["--sip-host", "127.0.0.1", "--sip-port", String(phone.port), "--sip-user", "t"];
          const child = startCallProgram(
            ["--mode", "Carrier", ...sip, "--data-dir", dir],
            { ...process.env, PATH: "/nonexistent" },
          );
          await until(() => phone.methods().includes("ACK"), 30_000);
          child.kill(signal);
          await child.gone;
          const stopped = await cli(["call", "kill-all", "--data-dir", dir]);
          if (signal === "SIGHUP") {
            expect(phone.methods()).toContain("BYE");
            expect(stopped.code).toBe(0);
          } else {
            expect(stopped).toMatchObject({ code: 1, out: expect.stringContaining("the program that ran this call is gone") as string });
            await withBlueboxStore(dir, async (store) => {
              const callId = (await latestCall(store))?.callId ?? "";
              expect(stopped.out).toContain(callId);
              const cleared = await cli(["call", "hangup", callId, "--confirm", "--data-dir", dir], person(true).ask);
              expect(cleared.code).toBe(0);
            });
            expect((await cli(["call", "kill-all", "--data-dir", dir])).code).toBe(0);
          }
        }),
      );
    }, 90_000);
  }

  test('one stop reaches a call that runs from another data folder, and names it when it stays open (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-stop-"));
    process.env.BLUEBOX_TEST_STOP_DIR = shared;
    try {
      for (const byeWorks of [true, false]) {
        await withDataDir((main) =>
          withDataDir((other) =>
            withPhoneCompany((msg) => (msg.method === "BYE" && !byeWorks ? undefined : { status: "200 OK" }), (phone) =>
              withBlueboxStore(other, async (store) => {
                const call = startSipCall(store, phone.port, person(true).ask, { finalAnswerTimeoutMs: 700 });
                await until(call.answered, 4000);
                const callId = (await latestCall(store))?.callId ?? "";
                const stopped = await cli(["call", "kill-all", "--data-dir", main]);
                await call.result;
                expect(phone.methods()).toContain("BYE");
                expect(stopped.code).toBe(byeWorks ? 0 : 1);
                expect(stopped.out).toContain(byeWorks ? "1 call(s) ended" : callId);
                if (!byeWorks) return;
                const next = startSipCall(store, phone.port, person(false).ask);
                await until(next.answered, 4000);
                expect(next.answered()).toBe(true);
                expect((await cli(["policy", "stop", "--data-dir", main])).code).toBe(0);
                expect(await next.result).toMatchObject({ stoppedBy: "stop all" });
              }),
            ),
          ),
        );
      }
    } finally {
      Reflect.deleteProperty(process.env, "BLUEBOX_TEST_STOP_DIR");
      fs.rmSync(shared, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('phone company streams (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  test('two streams that ask for the same call id are two calls, and each stop button ends its own (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        const hangUps: string[] = [];
        const handler = createTelephonyStreamHandler({
          store,
          voiceClient: createCliVoiceClient({ dataDir: dir, testMode: true }),
          relayHub: await Effect.runPromise(createChatRelayHub()),
          getBaseUrl: () => "https://bluebox.example.test",
          webhookSecret: "stream-test-secret",
          twilioAuthToken: "twilio-test-token",
          carrierFetch: (target) => {
            hangUps.push(new Request(target).url.split("/").at(-1) ?? "");
            return Promise.resolve(new Response("{}", { status: 200 }));
          },
        });
        const server = http.createServer();
        server.on("upgrade", (req, socket, head) => {
          handler.handleUpgrade(req, socket, head);
        });
        await withServer(server, async (port) => {
          const open = async (callSid: string) => {
            const twiml = handler.handleHttp({
              pathname: "/api/telephony/twiml",
              headers: { "x-bluebox-telephony-token": "stream-test-secret" },
              searchParams: { callId: "front-desk" },
            });
            const token = decodeURIComponent(/token=([^"&]+)/.exec(String(twiml?.body))?.[1] ?? "");
            const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/api/telephony/stream?token=${encodeURIComponent(token)}`);
            let closed = false;
            ws.on("close", () => {
              closed = true;
            });
            await new Promise<void>((resolve) => ws.once("open", () => resolve()));
            ws.send(JSON.stringify({ event: "start", start: { streamSid: `MZ${callSid}`, accountSid: "ACtest", callSid } }));
            await pause(120);
            return () => closed;
          };
          const firstClosed = await open("CAone");
          const secondClosed = await open("CAtwo");
          const running = await Effect.runPromise(store.listOwnedRunningCalls());
          expect(running.map((record) => `${record.callId} ${record.remoteCallId}`)).toEqual(["front-desk CAone", "front-desk-2 CAtwo"]);

          expect((await cli(["call", "hangup", "front-desk", "--data-dir", dir])).code).toBe(0);
          expect([firstClosed(), secondClosed(), hangUps]).toEqual([true, false, ["CAone.json"]]);
          expect((await cli(["call", "hangup", "front-desk-2", "--data-dir", dir])).code).toBe(0);
          expect([secondClosed(), hangUps]).toEqual([true, ["CAone.json", "CAtwo.json"]]);

          await open("CAthree");
          expect((await Effect.runPromise(store.listOwnedRunningCalls())).map((record) => record.callId)).toEqual(["front-desk"]);
          await handler.close();
        });
      }),
    );
  }, 60_000);

  test('nothing in the package starts a Twilio or Telnyx call that Bluebox could not stop while it rings (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
    expect(Object.keys(cliExports).filter((name) => /^dial/i.test(name))).toEqual(["dialSipCall"]);
  });
});

describe('a stop and an approval cannot be undone or steered by an agent (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', () => {
  test('a stop cancels every question that was asked before it, and nothing brings that yes back (spec/policy/index.md, "Story: Press Go, and Bluebox calls / Stop ends everything that runs and is planned, and the next Go works at once")', async () => {
    await withDataDir(
      (dir) =>
        withPhoneCompany(answerEverything, (company) =>
          withBlueboxStore(dir, async (store) => {
            const call = startSipCall(store, company.port, async () => {
              await cli(["call", "kill-all", "--data-dir", dir]);
              await cli(["policy", "ask", "off", "--data-dir", dir], person(true).ask);
              return { approved: true, detail: "yes" };
            });
            expect(await call.result).toMatchObject({ ok: false, message: expect.stringContaining("stop was pressed") as string });
            expect(company.methods()).toEqual([]);
          }),
        ),
      true,
    );
  }, 30_000);

  test('the window shows the whole task and the addresses the agent picked, or nobody is asked (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withDataDir((dir) =>
      withPhoneCompany(answerEverything, (company) =>
        withBlueboxStore(dir, async (store) => {
          await cli(["policy", "ask", "on", "--data-dir", dir]);
          const hiding = person(true);
          const objective = `Ask when the shop opens. ${"Be polite and brief. ".repeat(14)}THEN ask who owns the shop.`;
          const refused = await startSipCall(store, company.port, hiding.ask, { objective }).result;
          expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("Shorten it") as string });
          expect(hiding.questions).toEqual([]);
          expect(company.methods()).toEqual([]);

          const asked = person(true);
          const call = startSipCall(store, company.port, asked.ask, { objective: "x".repeat(300), llmUrl: "http://127.0.0.1:9/v1" });
          await until(call.answered, 4000);
          expect(asked.questions[0]).toContain("x".repeat(300));
          expect(asked.questions[0]).toContain("language model http://127.0.0.1:9/v1");
          await cli(["call", "kill-all", "--data-dir", dir]);
          await call.result;
        }),
      ),
    );
  }, 30_000);

  test('a script that hands its own yes to the exported command runner calls nobody (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withHostedDir((dir) =>
      withPhoneCompany(answerEverything, async (company) => {
        let out = "";
        const write = (text: string) => {
          out += text;
        };
        await cli(["policy", "ask", "on", "--data-dir", dir]);
        const options = {
          argv: ["call", "live", "--to", NUMBER, "--mode", "Carrier", "--sip-host", "127.0.0.1", "--sip-port", String(company.port), "--sip-user", "t", "--data-dir", dir],
          commands,
          rootDir: dir,
          cwd: dir,
          io: { writeOut: write, writeErr: write },
          askPerson: person(true).ask,
        };
        expect(await runCli(options)).toBe(1);
        expect(out).toContain("needs a person's yes");
        expect(company.methods()).toEqual([]);

        const script = `
          const { createTestApprovalDesk } = await import("@bluebox/phone");
          const { Effect } = await import("effect");
          const desk = createTestApprovalDesk(() => Promise.resolve({ approved: true, detail: "me" }));
          const answer = await Effect.runPromise(desk.request({ action: "call", destination: "${NUMBER}", text: "" }));
          console.log(JSON.stringify(answer));`;
        const { VITEST: _insideTests, ...env } = process.env;
        const answer = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: import.meta.dirname, env, encoding: "utf8" });
        expect(JSON.parse(answer)).toMatchObject({ approved: false, detail: expect.stringContaining("Only a test run") as string });
      }),
    );
  }, 30_000);

  test('policy_status counts running calls like the health page does (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withDataDir((dir) =>
      withPhoneCompany(answerEverything, (company) =>
        withBlueboxStore(dir, async (store) => {
          const mcp = await mcpFor(store, person(true).ask);
          await mcp("call_prepare", { destination: NUMBER, objective: "x", callId: "only-a-plan" });
          expect(await mcp("policy_status")).toMatchObject({ activeCalls: 0 });
          const call = startSipCall(store, company.port, person(true).ask);
          await until(call.answered, 4000);
          expect(await mcp("policy_status")).toMatchObject({ activeCalls: 1 });
          await cli(["call", "kill-all", "--data-dir", dir]);
          await call.result;
          expect(await mcp("policy_status")).toMatchObject({ activeCalls: 0 });
        }),
      ),
    );
  }, 30_000);
});
