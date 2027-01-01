import { defineCommand } from "../runner.ts";

export const initCommand = defineCommand({
  name: "init",
  summary: "Create the Bluebox data folder",
  usage: "bluebox init [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory (default ~/.bluebox)" },
  },
  run: async ({ flags }, ctx) => {
    const [{ BLUEBOX_VERSION }, { Effect }, { resolveDataDir, withBlueboxStore }] = await Promise.all([
      import("@bluebox/core"),
      import("effect"),
      import("../context.ts"),
    ]);

    return withBlueboxStore(resolveDataDir(flags["data-dir"], ctx.cwd), async (store) => {
      const { asksFirst, requireDisclosure } = await Effect.runPromise(store.policyMachine.get());
      const voice = await Effect.runPromise(store.voiceMachine.get());
      const schemaVersion = await Effect.runPromise(store.getSchemaVersion());
      return {
        ok: true,
        data: {
          version: BLUEBOX_VERSION,
          dataDir: store.dataDir,
          dbPath: store.dbPath,
          schemaVersion,
          asksFirst,
          requireDisclosure,
          voicesSeeded: voice.voices.filter((v) => v.active).length,
        },
        lines: [
          `Initialized Bluebox v${BLUEBOX_VERSION} at ${store.dataDir}`,
          `  Database: ${store.dbPath} (schema v${String(schemaVersion)})`,
          `  Calls:    ${asksFirst ? "Bluebox asks you before each call" : "go out when you say so, nothing else is asked"}`,
          `  Voice:    hosted, with your own key: pnpm bluebox key add`,
        ],
      };
    });
  },
});
