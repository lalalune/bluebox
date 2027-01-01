// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Asking before each call is one switch, off from the start, and only a person turns it off again"
import { defineCommand } from "../runner.ts";

export const policyCommand = defineCommand({
  name: "policy",
  summary: "See what Bluebox does before a call, switch \"ask me before each call\" on or off (off from the start), or stop everything",
  usage: "bluebox policy <status|ask on|ask off|stop> [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const [sub = "status", choice = ""] = positionals;
    if (sub !== "status" && sub !== "ask" && sub !== "stop") {
      return { ok: false, exitCode: 2, message: `Unknown policy subcommand "${sub}". Expected status, ask, or stop.` };
    }
    if (sub === "ask" && choice !== "on" && choice !== "off") {
      return { ok: false, exitCode: 2, message: "Use: pnpm bluebox policy ask on   or: pnpm bluebox policy ask off" };
    }

    const [{ createApprovalDesk, createCallOrchestrator }, { Effect }, { createCliTransports, createCliVoiceClient, describeStillRunning, resolveDataDir, setAsksFirst, withBlueboxStore }] = await Promise.all([
      import("@bluebox/phone"),
      import("effect"),
      import("../context.ts"),
    ]);
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const inWords = (asksFirst: boolean) => (asksFirst ? "Bluebox asks you before each call, with Touch ID or password." : "Bluebox calls when you say so and asks nothing else.");

    return withBlueboxStore(dataDir, async (store) => {
      if (sub === "stop") {
        const orchestrator = createCallOrchestrator({ store, transports: createCliTransports(dataDir, createCliVoiceClient({ dataDir })) });
        const result = await Effect.runPromise(orchestrator.emergencyKillAll("killed"));
        if (result.stillRunning.length > 0) {
          return { ok: false, exitCode: 1, message: describeStillRunning(result.stillRunning), data: result };
        }
        return { ok: true, data: result, lines: [`Stopped. ${String(result.killedCallIds.length)} call(s) ended. The next call works at once.`] };
      }
      if (sub === "ask") {
        const switched = await setAsksFirst(store, (ctx.makeApprovalDesk ?? createApprovalDesk)(store), choice === "on");
        if (!switched.ok) return { ok: false, exitCode: 1, message: switched.reason };
        return { ok: true, data: { asksFirst: switched.policy.asksFirst }, lines: [inWords(switched.policy.asksFirst)] };
      }
      const policy = await Effect.runPromise(store.policyMachine.get());
      const { asksFirst, addressBook, neverAgain, requireDisclosure, configuredSecretIds, clock, auditLog } = policy;
      return {
        ok: true,
        data: { asksFirst, addressBook, neverAgain, requireDisclosure, configuredSecretIds, clock, auditCount: auditLog.length, recentAudit: auditLog.slice(-10) },
        lines: [
          inWords(asksFirst),
          `  Numbers saved: ${String(addressBook.length)}. Said never to call again: ${String(neverAgain.length)}. Tries to call written down: ${String(auditLog.length)}.`,
        ],
      };
    });
  },
});
