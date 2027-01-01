// spec/policy/index.md, "Story: Press Go, and Bluebox calls"
import type { Policy as Rule } from "@bluebox/core";
import { defineCommand } from "../runner.ts";

const SUBCOMMANDS = ["list", "add", "remove", "allow-again"] as const;

export const numbersCommand = defineCommand({
  name: "numbers",
  summary: "Your address book: the people Bluebox has called or you saved, and who said never to call again. It never decides whether a call goes out",
  usage: "bluebox numbers <list|add|remove|allow-again> [<number>] [--name <name>] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
    name: { kind: "string", description: "For add: whose number it is" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const asked = positionals[0] ?? "list";
    const sub = SUBCOMMANDS.find((name) => name === asked);
    if (sub === undefined) {
      return { ok: false, exitCode: 2, message: `Unknown numbers subcommand "${asked}". Expected list, add, remove, or allow-again.` };
    }

    const [{ Policy, formatPhoneDisplay, normalizePhoneNumber }, { whyNotCalled }, { Effect }, { resolveDataDir, withBlueboxStore }, { nameNumber, readNames }] = await Promise.all([
      import("@bluebox/core"),
      import("@bluebox/phone"),
      import("effect"),
      import("../context.ts"),
      import("../home-calls.ts"),
    ]);
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withBlueboxStore(dataDir, async (store) => {
      const before = await Effect.runPromise(store.policyMachine.get());
      if (sub === "list") {
        const names = readNames(dataDir);
        const shown = (numbers: readonly string[]) => numbers.map((number) => ({ number, display: formatPhoneDisplay(number), name: names[number] ?? "" }));
        const [saved, never] = [shown(before.addressBook), shown(before.neverAgain)];
        const line = ({ display, name }: (typeof saved)[number]) => `  ${name === "" ? "" : `${name}, `}${display}`;
        return {
          ok: true,
          data: { numbers: saved, neverAgain: never },
          lines: [`Your numbers (${String(saved.length)}):`, ...saved.map(line), ...(never.length === 0 ? [] : ["Said never to call again:", ...never.map(line)])],
        };
      }

      const raw = positionals[1] ?? "";
      const destination = normalizePhoneNumber(raw) ?? raw;
      const problem = whyNotCalled(destination)?.detail;
      if (problem !== undefined) return { ok: false, exitCode: 2, message: problem };
      const display = formatPhoneDisplay(destination);
      const event = { add: { type: "saveNumber", destination }, remove: { type: "forgetNumber", destination }, "allow-again": { type: "allowCallsAgain", destination } }[sub] as Rule.Event;
      const changes = Policy.enabled(before, event);
      if (!changes && sub !== "add") return { ok: false, exitCode: 1, message: `${display} is not on this list.` };
      const { addressBook, neverAgain } = changes ? await Effect.runPromise(store.policyMachine.send(event)) : before;
      if (sub === "remove") nameNumber(dataDir, destination, "");
      if (sub === "add" && flags.name !== undefined) nameNumber(dataDir, destination, flags.name.trim());
      const words = { add: `Saved ${display}.`, remove: `Removed ${display}.`, "allow-again": `Bluebox may call ${display} again.` }[sub];
      return { ok: true, data: { destination, display, addressBook, neverAgain }, lines: [words] };
    });
  },
});
