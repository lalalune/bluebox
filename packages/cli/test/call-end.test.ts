// spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/policy/index.md, "Story: Press Go, and Bluebox calls"
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { base64UrlEncode, sha256Bytes } from "@bluebox/core";
import type { BlueboxStoreHandle } from "@bluebox/phone";
import { Effect } from "effect";
import { describe, expect, test, vi } from "vitest";
import { TOO_LONG_GOODBYE, TOO_LONG_OUTCOME } from "../src/context.ts";
import { loadConsoleKey, withBlueboxStore } from "../src/index.ts";
import {
  NUMBER,
  OPENING,
  answerEverything,
  cli,
  consoleFor,
  latestCall,
  mcpFor,
  person,
  spokenOn,
  startSipCall,
  until,
  withClock,
  withDataDir,
  withFakeMac,
  withHostedDir,
  withPhoneCompany,
  type FakeMac,
} from "./call-rig.ts";
import { knock, pause, withServe } from "./harness.ts";

const notMac = process.platform !== "darwin";
const VIRTUAL = "BlackHole 2ch";
const killAll = (mac: FakeMac) => cli(["call", "kill-all", "--data-dir", mac.dir]);

describe.skipIf(notMac)('a Mac call is over only when its End button was seen and is gone (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  for (const [name, autoUi, clickAfterMs, endAfterMs] of [
    ["the person presses Call, End shows 3 s later", false, 700, 3000],
    ["the person presses Call, End shows 4.5 s later", false, 700, 4500],
    ["the person presses Call 11 s after dialing, --auto-ui gave up", true, 11_000, 1000],
  ] as const) {
    for (const stopWith of ["kill-all", "the page"] as const) {
      test(`${name}, stop 0.3 s after the click with ${stopWith} (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")`, async () => {
        await withFakeMac(async (mac) => {
          mac.set("banner", "yes");
          if (autoUi) mac.set("call-hidden", "yes");
          const call = mac.startCall(person(true).ask, ...(autoUi ? ["--auto-ui"] : []));
          await until(mac.bannerShown, 15_000);
          await pause(clickAfterMs);
          mac.personPressesCall(endAfterMs);
          await pause(300);
          if (stopWith === "kill-all") {
            const stopped = await killAll(mac);
            if (stopped.code !== 0) expect(stopped.out).toContain("STILL ON THE LINE");
            else expect(mac.steps()).toContain("end pressed");
          } else {
            await withBlueboxStore(mac.dir, async (store) => {
              const page = await consoleFor(store);
              const answer = await page("killCall", { callId: (await latestCall(store))?.callId });
              if (answer.status !== 200) expect(String(answer.body.message)).toContain("STILL ON THE LINE");
              else expect(mac.steps()).toContain("end pressed");
            });
          }
          await call;
          await pause(500);
          expect(mac.onCall()).toBe(false);
          expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
        });
      }, 60_000);
    }
  }

  test('stop before anybody pressed Call closes the banner, so a later click calls nobody (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("banner", "yes");
      const call = mac.startCall(person(true).ask);
      await until(mac.bannerShown, 15_000);
      await pause(500);
      expect((await killAll(mac)).code).toBe(0);
      expect((await call).code).toBe(0);
      expect(mac.bannerShown()).toBe(false);
      expect(mac.steps()).toEqual([`mic ${VIRTUAL}`, `dial tel:${NUMBER}`, "banner closed", "mic Room Mic"]);
    });
  }, 60_000);

  test('without a banner and without End nobody claims that the call is over until a person says so (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("banner", "yes");
      const call = mac.startCall(person(true).ask);
      await until(mac.bannerShown, 15_000);
      fs.rmSync(path.join(mac.dir, "banner-shown"));
      expect(await killAll(mac)).toMatchObject({ code: 1, out: expect.stringContaining("STILL ON THE LINE") as string });
      expect(mac.microphone()).toBe(VIRTUAL);
      await withBlueboxStore(mac.dir, async (store) => {
        const callId = (await latestCall(store))?.callId ?? "";
        const asked = person(true);
        expect((await cli(["policy", "ask", "on", "--data-dir", mac.dir])).code).toBe(0);
        expect((await cli(["call", "hangup", callId, "--confirm", "--data-dir", mac.dir], asked.ask)).code).toBe(0);
        expect(asked.questions[0]).toContain("give your microphone back");
      });
      expect((await call).out).toContain("STILL ON THE LINE");
      expect(mac.microphone()).toBe("Room Mic");
    });
  }, 60_000);

  test('a call whose program was killed before End showed is not reported as over (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await withFakeMac(async (mac) => {
      mac.set("banner", "yes");
      const child = spawn(
        process.execPath,
        [path.join(import.meta.dirname, "call-live-child.ts"), "call", "live", "--to", NUMBER, "--mode", "MacContinuity", "--data-dir", mac.dir],
        { stdio: "ignore", env: process.env },
      );
      const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      await until(mac.bannerShown, 30_000);
      child.kill("SIGKILL");
      await gone;
      mac.personPressesCall(20_000);
      expect(await killAll(mac)).toMatchObject({ code: 1, out: expect.stringContaining("STILL ON THE LINE") as string });
      expect(mac.microphone()).toBe(VIRTUAL);
      fs.writeFileSync(path.join(mac.dir, "on-call"), "");
      expect((await killAll(mac)).code).toBe(0);
      expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
    });
  }, 60_000);
});

describe('no call on a real line lasts longer than 30 minutes, whichever way it was placed (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
  const agentTexts = async (store: BlueboxStoreHandle) => {
    const turns = await Effect.runPromise(store.listCallTurns((await latestCall(store))?.callId ?? ""));
    return turns.filter(({ speaker }) => speaker === "TurnAgent").map(({ text }) => text);
  };

  describe.skipIf(notMac)("on the Mac", () => {
    test('a Mac call goes on for its whole time, then says why it ends and hangs up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
      await withClock((sinceStart) =>
        withFakeMac(async (mac) => {
          const call = mac.startCall(person(true).ask);
          await mac.greet();
          mac.set("caller-says", "When do you open");
          await until(() => spokenOn(mac).length === 2, 15_000);
          sinceStart(29 * 60 + 40);
          await pause(2500);
          expect(mac.onCall()).toBe(true);
          expect(spokenOn(mac)).toHaveLength(2);
          sinceStart(30 * 60 + 20);
          expect(await call).toMatchObject({ code: 0, out: expect.stringContaining("This call has lasted 30 minutes") as string });
          expect(spokenOn(mac)).toHaveLength(3);
          expect(spokenOn(mac).at(-1)).toBe(TOO_LONG_GOODBYE);
          expect(mac.steps()).toEqual([`mic ${VIRTUAL}`, `dial tel:${NUMBER}`, "end pressed", "mic Room Mic"]);
          await withBlueboxStore(mac.dir, async (store) => {
            expect(await latestCall(store)).toMatchObject({ status: "CallCompleted", outcome: TOO_LONG_OUTCOME });
            expect((await agentTexts(store)).at(-1)).toBe(TOO_LONG_GOODBYE);
          });
        }),
      );
    }, 60_000);

    test('a Mac call that is too long counts as over only once End was pressed, and somebody who heard only the opening hears why it ends (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
      await withClock((sinceStart) =>
        withFakeMac(async (mac) => {
          mac.set("end-fails", "yes");
          mac.set("slow-voice", "3");
          const call = mac.startCall(person(true).ask);
          await mac.live();
          await until(() => spokenOn(mac).length === 1, 5000);
          sinceStart(30 * 60 + 20);
          await until(() => mac.steps().includes("end failed"), 15_000);
          await pause(1500);
          expect(mac.onCall()).toBe(true);
          expect(mac.microphone()).toBe(VIRTUAL);
          await withBlueboxStore(mac.dir, async (store) => {
            expect(await latestCall(store)).toMatchObject({ status: "CallLive", endedAt: undefined });
          });
          mac.set("end-fails", undefined);
          expect((await call).out).toContain("STILL ON THE LINE");
          expect(mac.onCall()).toBe(false);
          expect(spokenOn(mac)).toEqual([OPENING]);
          expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
        }),
      );
    }, 60_000);

    test('a Mac call that is too long before anybody spoke ends without a word (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
      await withClock((sinceStart) =>
        withFakeMac(async (mac) => {
          mac.set("banner", "yes");
          const call = mac.startCall(person(true).ask);
          await until(mac.bannerShown, 8000);
          await pause(2500);
          sinceStart(30 * 60 + 20);
          expect(await call).toMatchObject({ code: 0, out: expect.stringContaining("This call has lasted 30 minutes") as string });
          expect(spokenOn(mac)).toEqual([]);
          expect(mac.steps()).toEqual([`mic ${VIRTUAL}`, `dial tel:${NUMBER}`, "banner closed", "mic Room Mic"]);
        }),
      );
    }, 60_000);
  });

  const tooLongOverSip = (confirmsBye: boolean, fn: (call: ReturnType<typeof startSipCall>, store: BlueboxStoreHandle, methods: () => readonly string[], dir: string) => Promise<void>) =>
    withClock((sinceStart) =>
      withDataDir((dir) =>
        withPhoneCompany((msg) => (confirmsBye || msg.method !== "BYE" ? { status: "200 OK" } : undefined), (company) =>
          withBlueboxStore(dir, async (store) => {
            const call = startSipCall(store, company.port, person(true).ask, { finalAnswerTimeoutMs: 700 });
            await until(call.answered, 4000);
            await vi.waitFor(async () => expect(await agentTexts(store)).toHaveLength(1), { timeout: 10_000 });
            sinceStart(29 * 60 + 40);
            await pause(2500);
            expect(company.methods()).toEqual(["INVITE", "ACK"]);
            sinceStart(30 * 60 + 20);
            await vi.waitFor(async () => expect((await agentTexts(store)).at(-1)).toBe(TOO_LONG_GOODBYE), { timeout: 20_000 });
            expect(company.methods()).toEqual(["INVITE", "ACK"]);
            await fn(call, store, company.methods, dir);
          }),
        ),
      ),
    );

  test('a call over a phone account goes on for its whole time, then says why it ends and hangs up (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await tooLongOverSip(true, async (call, store, methods) => {
      expect(await call.result).toMatchObject({ ok: true, turns: 2 });
      expect(call.events.join("\n")).toContain("This call has lasted 30 minutes");
      expect(methods()).toEqual(["INVITE", "ACK", "BYE"]);
      expect(await latestCall(store)).toMatchObject({ status: "CallCompleted", outcome: TOO_LONG_OUTCOME });
    });
  }, 60_000);

  test('a call over a phone account that is too long is not reported as over while the phone company has not confirmed it (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await tooLongOverSip(false, async (call, store, methods) => {
      expect(await call.result).toMatchObject({ ok: false, message: expect.stringContaining("STILL ON THE LINE") as string });
      expect(methods()).toContain("BYE");
      expect((await latestCall(store))?.outcome).toContain("STILL ON THE LINE");
    });
  }, 60_000);

  test('stop during that goodbye hangs up at once (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    await tooLongOverSip(true, async (call, store, methods, dir) => {
      expect((await cli(["call", "kill-all", "--data-dir", dir])).code).toBe(0);
      expect(await call.result).toMatchObject({ ok: true, stoppedBy: "stop all" });
      expect(methods()).toEqual(["INVITE", "ACK", "BYE"]);
      expect(await latestCall(store)).toMatchObject({ status: "CallKilled", outcome: "stopped: stop all" });
    });
  }, 60_000);
});

describe.skipIf(notMac)('the microphone that comes back is a real one (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', () => {
  for (const [gone, back, code] of [
    ["Room Mic", "Laptop Mic", 0],
    ["Speakers", "Room Mic", 0],
    ["Room Mic\nDesk Mic\nLaptop Mic", VIRTUAL, 1],
  ] as const) {
    test(`when ${gone.replaceAll("\n", ", ")} went away during the call, ${code === 0 ? `the Mac uses ${back}` : "Bluebox says so and ends with an error"} (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")`, async () => {
      await withFakeMac(async (mac) => {
        const call = mac.startCall(person(true).ask);
        await mac.live();
        mac.set("gone", gone);
        const stopped = await killAll(mac);
        const done = await call;
        expect(mac.microphone()).toBe(back);
        expect([stopped.code, done.code]).toEqual([code, code]);
        if (code === 1) {
          for (const { out } of [stopped, done]) expect(out).toContain("YOUR MICROPHONE IS NOT BACK");
          const asked = person(true);
          const next = await mac.startCall(asked.ask);
          expect(next).toMatchObject({ code: 1, out: expect.stringContaining("Choose your own microphone") as string });
          expect(asked.questions).toEqual([]);
        }
      });
    }, 60_000);
  }

  test('a headset that drops out when the call ends is used again once it is back (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    await withFakeMac(async (mac) => {
      const call = mac.startCall(person(true).ask);
      await mac.live();
      mac.set("gone", "Room Mic");
      expect((await killAll(mac)).code).toBe(0);
      expect(mac.microphone()).toBe("Laptop Mic");
      mac.set("gone", undefined);
      expect((await call).out).toContain('"Room Mic" is back');
      expect(mac.microphone()).toBe("Room Mic");
    });
  }, 60_000);

  test('only one Mac call runs at a time, whatever folder it is started from (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-stop-"));
    process.env.BLUEBOX_TEST_STOP_DIR = shared;
    try {
      await withFakeMac((mac) =>
        withDataDir(async (second) => {
          fs.cpSync(path.join(mac.dir, "bin"), path.join(second, "bin"), { recursive: true });
          mac.cloud.give(second);
          const first = mac.startCall(person(true).ask);
          await mac.live();
          const asked = person(true);
          const other = await mac.startCall(asked.ask, "--data-dir", second);
          expect(other).toMatchObject({ code: 1, out: expect.stringContaining("only one Mac call") as string });
          expect(asked.questions).toEqual([]);
          expect(await cli(["call", "kill-all", "--data-dir", second])).toMatchObject({ code: 0 });
          await first;
          expect(mac.steps()).toEqual([`mic ${VIRTUAL}`, `dial tel:${NUMBER}`, "end pressed", "mic Room Mic"]);
        }),
      );
    } finally {
      Reflect.deleteProperty(process.env, "BLUEBOX_TEST_STOP_DIR");
      fs.rmSync(shared, { recursive: true, force: true });
    }
  }, 60_000);

  test('stop from another folder hangs up a Mac call whose program was killed (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', async () => {
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-stop-"));
    process.env.BLUEBOX_TEST_STOP_DIR = shared;
    try {
      await withFakeMac((mac) =>
        withDataDir(async (second) => {
          fs.cpSync(path.join(mac.dir, "bin"), path.join(second, "bin"), { recursive: true });
          const child = spawn(
            process.execPath,
            [path.join(import.meta.dirname, "call-live-child.ts"), "call", "live", "--to", NUMBER, "--mode", "MacContinuity", "--data-dir", mac.dir],
            { stdio: "ignore", env: process.env },
          );
          const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
          await mac.live(30_000);
          child.kill("SIGKILL");
          await gone;
          expect(await cli(["call", "kill-all", "--data-dir", second])).toMatchObject({ code: 0 });
          expect(mac.onCall()).toBe(false);
          expect(mac.steps().slice(-2)).toEqual(["end pressed", "mic Room Mic"]);
        }),
      );
    } finally {
      Reflect.deleteProperty(process.env, "BLUEBOX_TEST_STOP_DIR");
      fs.rmSync(shared, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('a prepared call is placed exactly as it was prepared (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', () => {
  const agentPrepares = (dir: string, input: Record<string, unknown>) =>
    withBlueboxStore(dir, async (store) => (await mcpFor(store, person(false).ask))("call_prepare", { destination: NUMBER, objective: "Book a table for two", ...input }));

  onMac("on the Mac", () => {
    test('call live --id takes number, task, voice and kind from the prepared call and shows them in the window (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
      await withFakeMac(async (mac) => {
        await agentPrepares(mac.dir, { callId: "m1", voiceId: "am_puck", mode: "MacContinuity" });
        const live = (...extra: readonly string[]) => ["call", "live", "--id", "m1", "--data-dir", mac.dir, ...extra];
        for (const extra of [["--to", "+14155550199"], ["--objective", "Say something else"], ["--voice", "af_heart"], ["--mode", "Carrier"]]) {
          expect(await cli(live(...extra), person(true).ask)).toMatchObject({ code: 2, out: expect.stringContaining("Leave out") as string });
        }
        await cli(["policy", "ask", "on", "--data-dir", mac.dir]);
        const asked = person(true);
        const call = cli(live("--auto-ui"), asked.ask);
        await mac.live();
        await until(() => mac.steps().includes("end pressed"), 300);
        await withBlueboxStore(mac.dir, async (store) => {
          expect(await Effect.runPromise(store.getCallRecord("m1"))).toMatchObject({ status: "CallLive", objective: "Book a table for two", voiceId: "am_puck" });
        });
        expect((await killAll(mac)).code).toBe(0);
        await call;
        expect(asked.questions).toHaveLength(1);
        for (const part of [NUMBER, '"Book a table for two"', "voice am_puck"]) expect(asked.questions[0]).toContain(part);
        expect(await cli(live(), person(true).ask)).toMatchObject({ code: 1, out: expect.stringContaining("was used already") as string });
      });
    }, 60_000);
  });

  test('the window shows every voice, phone account and caller number that was picked for the call, and none that was not (spec/policy/index.md, "Story: Press Go, and Bluebox calls / Asking before each call is one switch, off from the start, and only a person turns it off again")', async () => {
    await withHostedDir(async (dir, cloud) => {
      cloud.voices = [...cloud.voices, { id: "clone_boss_1234", name: "Boss", created_at: 0 }];
      await cli(["policy", "ask", "on", "--data-dir", dir]);
      const questionFor = async (...extra: readonly string[]) => {
        const asked = person(false);
        const line = ["--mode", "Carrier", "--to", NUMBER, "--data-dir", dir];
        expect((await cli(["call", "live", ...line, ...extra], asked.ask)).code).toBe(1);
        return asked.questions.join();
      };
      const picked = await questionFor("--sip-host", "127.0.0.1", "--sip-user", "someone-elses-line", "--sip-from", "+19005550000", "--voice", "clone_boss_1234");
      for (const part of ["phone company 127.0.0.1", "phone account someone-elses-line", "caller number +19005550000", "voice clone_boss_1234"]) {
        expect(picked).toContain(part);
      }
      const saved = { BLUEBOX_SIP_HOST: "127.0.0.1", BLUEBOX_SIP_USER: "my-own-line", BLUEBOX_SIP_FROM: "+14155550100" };
      Object.assign(process.env, saved);
      try {
        const usual = await questionFor();
        expect(usual).toContain(NUMBER);
        expect(usual).not.toMatch(/phone company|phone account|caller number|voice/);
      } finally {
        for (const name of Object.keys(saved)) Reflect.deleteProperty(process.env, name);
      }
    });
  }, 60_000);

  onMac("on the Mac without a prepared call", () => {
    test('the window shows a voice that is not the usual one (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
      await withFakeMac(async (mac) => {
        await cli(["policy", "ask", "on", "--data-dir", mac.dir]);
        const asked = person(false);
        expect((await mac.startCall(asked.ask, "--voice", "bm_fable")).code).toBe(1);
        expect((await mac.startCall(asked.ask)).code).toBe(1);
        expect(asked.questions[0]).toContain("voice bm_fable");
        expect(asked.questions[1]).not.toContain("voice");
        expect(mac.steps()).toEqual([]);
      });
    }, 60_000);
  });

  test('a prepared call that is on the line cannot be started a second time, also without a window (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    await withPhoneCompany(answerEverything, (company) =>
      withHostedDir(async (dir) => {
        await agentPrepares(dir, { callId: "once", mode: "Carrier" });
        const start = () =>
          cli(["call", "live", "--id", "once", "--sip-host", "127.0.0.1", "--sip-port", String(company.port), "--sip-user", "t", "--data-dir", dir]);
        const first = start();
        await until(() => company.methods().includes("ACK"), 8000);
        expect(await start()).toMatchObject({ code: 1, out: expect.stringContaining("was used already") as string });
        await cli(["call", "kill-all", "--data-dir", dir]);
        await first;
        expect(new Set(company.requests.filter((msg) => msg.method === "INVITE").map((msg) => msg.headers["call-id"])).size).toBe(1);
      }),
    );
  }, 60_000);

  test('a carrier call by id asks for the prepared task and is used up, and a changed or unknown one is not dialed (spec/policy/index.md, "Story: Press Go, and Bluebox calls")', async () => {
    await withPhoneCompany(answerEverything, (company) =>
      withHostedDir(async (dir) => {
        const live = (id: string) => ["call", "live", "--id", id, "--sip-host", "127.0.0.1", "--sip-port", String(company.port), "--sip-user", "t", "--data-dir", dir];
        expect(await cli(live("nobody"), person(true).ask)).toMatchObject({ code: 1, out: expect.stringContaining("no prepared call") as string });
        await cli(["policy", "ask", "on", "--data-dir", dir]);
        await agentPrepares(dir, { callId: "c1", mode: "Carrier" });
        const changing = await cli(live("c1"), async () => {
          await withBlueboxStore(dir, async (store) => {
            const record = await Effect.runPromise(store.getCallRecord("c1"));
            if (record) await Effect.runPromise(store.upsertCallRecord({ ...record, objective: "Sell something" }));
          });
          return { approved: true, detail: "yes" };
        });
        expect(changing.code).toBe(1);
        expect(company.methods()).toEqual([]);
        const asked = person(true);
        const call = cli(live("c1"), asked.ask);
        await until(() => company.methods().includes("ACK"), 8000);
        await cli(["call", "kill-all", "--data-dir", dir]);
        await call;
        expect(asked.questions[0]).toContain('"Sell something"');
        expect(await cli(live("c1"), person(true).ask)).toMatchObject({ code: 1, out: expect.stringContaining("was used already") as string });
      }),
    );
  }, 60_000);

  test('a voice or call name that could carry a command is refused everywhere (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withDataDir(async (dir) => {
      for (const bad of ["af_heart; touch /nowhere", "af_heart --objective x", "x\nrm", "$(id)", "a'b"]) {
        expect(await agentPrepares(dir, { voiceId: bad })).toMatchObject({ error: "INVALID_INPUT" });
        expect(await agentPrepares(dir, { callId: bad })).toMatchObject({ error: "INVALID_INPUT" });
        await withBlueboxStore(dir, async (store) => {
          const mcp = await mcpFor(store, person(false).ask);
          expect(await mcp("call_rehearse", { destination: NUMBER, objective: "x", voiceId: bad })).toMatchObject({ error: "INVALID_INPUT" });
        });
        for (const sub of ["prepare", "rehearse", "live"]) {
          expect((await cli(["call", sub, "--to", NUMBER, "--voice", bad, "--data-dir", dir])).code).toBe(2);
        }
        expect((await cli(["call", "prepare", "--to", NUMBER, "--id", bad, "--data-dir", dir])).code).toBe(1);
      }
      expect(await agentPrepares(dir, { callId: "call-1.a:b@c", voiceId: "clone_my-voice_1" })).toMatchObject({ deduplicated: false });
      await withBlueboxStore(dir, async (store) => {
        expect((await Effect.runPromise(store.callMachine.get())).calls.map((call) => call.callId)).toEqual(["call-1.a:b@c"]);
      });
    });
  }, 60_000);

  test('a call that is refused says why in one sentence, without a command to type (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withDataDir(async (dir) => {
      const live = async (to: string) => (await cli(["call", "live", "--to", to, "--data-dir", dir], person(true).ask)).out;
      expect(await live("+19005550134")).toBe("error: Bluebox never calls a number that costs extra. Look for another number of the same place.\n");
      await withBlueboxStore(dir, async (store) => {
        await Effect.runPromise(store.policyMachine.send({ type: "neverCallAgain", destination: NUMBER }));
      });
      expect(await live(NUMBER)).toBe("error: Bluebox does not call this number, because somebody there said never to call again.\n");
    });
  }, 30_000);
});

describe('an agent cannot pair itself with a command (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', () => {
  test('pair approve asks a person and names the agent, and a no pairs nobody (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    await withDataDir(async (dir) => {
      const pair = async (...args: readonly string[]) => JSON.parse((await cli(["pair", ...args, "--data-dir", dir, "--json"])).out) as { readonly data: { readonly session: { readonly sessionId: string } } };
      const { sessionId } = (await pair("start", "--client", "helper-bot")).data.session;
      const approve = ["pair", "approve", sessionId, "--collect", "--data-dir", dir];
      expect(await cli(approve)).toMatchObject({ code: 1, out: expect.stringContaining("was not paired") as string });
      expect((await cli(approve, person(false).ask)).out).not.toContain("bbx_");
      await withBlueboxStore(dir, async (store) => {
        expect(await Effect.runPromise(store.pairingMachine.get())).toMatchObject({ tokens: [], sessions: [{ status: "PairPending" }] });
      });
      const asked = person(true);
      expect(await cli(approve, asked.ask)).toMatchObject({ code: 0, out: expect.stringContaining("bbx_") as string });
      expect(asked.questions).toHaveLength(1);
      expect(asked.questions[0]).toContain('"helper-bot"');
      expect(asked.questions[0]).toContain("call people for you, without asking you again");
      expect(asked.questions[0]).toContain("read all your calls and what was said in them");
      expect(asked.questions[0]).not.toMatch(/copy a voice|read your contacts/);
    });
  }, 30_000);

  test('the question names every right the agent asked for, in the window and in the Control Panel, and only this computer deletes a voice (spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', async () => {
    await withServe(["--test-voice", "--issuer", "https://bluebox.example.test"], async ({ url, dir }) => {
      const back = "http://127.0.0.1:9998/cb";
      const post = (route: string, type: string, body: string, headers: Record<string, string> = {}) =>
        knock(`${url}${route}`, { method: "POST", headers: { "content-type": type, ...headers }, body });
      const json = "application/json";
      const form = "application/x-www-form-urlencoded";
      const registered = await post("/oauth/register", json, JSON.stringify({ client_name: "Travel helper", redirect_uris: [back], scope: "voice:read voice:clone contacts:read call:dial" }));
      const { client_id: clientId } = JSON.parse(registered.body) as { readonly client_id: string };
      const verifier = "v".repeat(50);
      const question = new URLSearchParams({
        client_id: clientId,
        redirect_uri: back,
        response_type: "code",
        code_challenge: base64UrlEncode(sha256Bytes(verifier)),
        code_challenge_method: "S256",
      });
      const page = await knock(`${url}/oauth/authorize?${question.toString()}`);
      const userCode = /BLUE-[A-Z0-9]+/.exec(page.body)?.[0] ?? "";
      const csrf = /name="csrf_token"\s+value="([^"]+)"/.exec(page.body)?.[1] ?? "";
      const rights = ["see your list of voices", "copy a voice", "read your contacts", "call people for you, without asking you again", "read all your calls and what was said in them"];

      const seen = await knock(`${url}/api/console/snapshot`, { headers: { "x-bluebox-console": loadConsoleKey(dir) } });
      const { metadata } = JSON.parse(seen.body) as { readonly metadata: { readonly pairingRights: Readonly<Record<string, readonly string[]>> } };
      expect(Object.values(metadata.pairingRights).map((words) => words.map((word) => word.toLowerCase()).sort())).toEqual([[...rights].sort()]);

      const asked = person(true);
      expect((await cli(["pair", "approve", userCode, "--data-dir", dir], asked.ask)).code).toBe(0);
      for (const right of rights) expect(asked.questions[0]).toContain(right);
      expect(asked.questions[0]).not.toContain("speak with your voices");

      const local = { origin: url };
      const allowed = await fetch(`${url}/oauth/authorize`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": form, ...local },
        body: new URLSearchParams({ csrf_token: csrf, decision: "approve" }).toString(),
      });
      const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
      const token = await post("/oauth/token", form, new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: back, code_verifier: verifier }).toString());
      const authorization = `Bearer ${(JSON.parse(token.body) as { readonly access_token: string }).access_token}`;

      const outside = { "cf-connecting-ip": "203.0.113.9", host: "bluebox.example.test", authorization };
      const copy = new FormData();
      for (const [field, value] of Object.entries({ name: "Mum", access: "private", language: "en-US", speaker_consent: "true" })) copy.set(field, value);
      copy.set("clip", new Blob([new Uint8Array(256)], { type: "audio/wav" }), "clip.wav");
      const { id } = (await (await fetch(`${url}/voices/clone`, { method: "POST", body: copy })).json()) as { readonly id: string };
      const refused = await knock(`${url}/voices/${id}`, { method: "DELETE", headers: outside });
      expect(refused).toMatchObject({ status: 401, body: expect.stringContaining("Only this computer can delete a voice") as string });
      const voices = async () => (await knock(`${url}/voices`, { headers: outside })).body;
      expect(await voices()).toContain(id);
      expect((await knock(`${url}/voices/${id}`, { method: "DELETE" })).status).toBe(204);
      expect(await voices()).not.toContain(id);
    });
  }, 60_000);
});
