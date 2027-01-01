// spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens / An AI app is connected with one click in Bluebox, and stays connected until the person takes it back"
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { createAiApps, type AiApp } from "../src/ai-apps.ts";
import { withTmpDir } from "./harness.ts";

const ENTRY = { command: "/Users/dave/bin/bluebox", args: ["mcp", "--stdio"] };
const CLAUDE = "Library/Application Support/Claude/claude_desktop_config.json";

async function withHome(run: (home: string, apps: ReturnType<typeof createAiApps>) => Promise<void>): Promise<void> {
  await withTmpDir(async (home) => {
    const skill = path.join(home, "SKILL.md");
    fs.writeFileSync(skill, "# Bluebox\n");
    await run(home, createAiApps({ entry: ENTRY, skill, home }));
  });
}

const put = (home: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(path.join(home, file), text);
};
const read = (home: string, file: string) => fs.readFileSync(path.join(home, file), "utf8");
const shown = async (answer: ReturnType<ReturnType<typeof createAiApps>["answer"]>): Promise<readonly AiApp[]> => {
  const given = await answer;
  if (!given.ok) throw new Error(given.message);
  return given.gives.apps;
};

describe("one click connects an AI app on this Mac", () => {
  test("only apps that are there are shown, the click writes only our part, and taking it back leaves the rest as it was", async () => {
    await withHome(async (home, apps) => {
      expect(await shown(apps.answer("GET", undefined))).toEqual([]);
      const before = { theme: "dark", mcpServers: { files: { command: "files" } } };
      put(home, CLAUDE, JSON.stringify(before));
      put(home, ".codex/config.toml", 'model = "x"\n\n[mcp_servers.files]\ncommand = "files"\n');
      expect((await shown(apps.answer("GET", undefined))).map(({ app, isConnected }) => [app, isConnected])).toEqual([
        ["claude", false],
        ["codex", false],
      ]);

      const [claude] = await shown(apps.answer("POST", { app: "claude" }));
      expect(claude).toMatchObject({ name: "Claude", isConnected: true, next: expect.stringContaining("Close Claude and open it again") as string });
      expect(JSON.parse(read(home, CLAUDE))).toEqual({ ...before, mcpServers: { ...before.mcpServers, bluebox: { ...ENTRY, args: [...ENTRY.args, "--actor", "Claude"] } } });
      await shown(apps.answer("POST", { app: "claude" }));
      await shown(apps.answer("DELETE", { app: "claude" }));
      expect(JSON.parse(read(home, CLAUDE))).toEqual(before);

      const toml = read(home, ".codex/config.toml");
      for (let again = 0; again < 2; again += 1) await shown(apps.answer("POST", { app: "codex" }));
      expect(read(home, ".codex/config.toml")).toBe(`${toml}\n[mcp_servers.bluebox]\ncommand = "/Users/dave/bin/bluebox"\nargs = ["mcp","--stdio","--actor","Codex"]\n`);
      expect(read(home, ".codex/skills/bluebox/SKILL.md")).toBe("# Bluebox\n");
      await shown(apps.answer("DELETE", { app: "codex" }));
      expect(read(home, ".codex/config.toml")).toBe(toml);
      expect(fs.existsSync(path.join(home, ".codex/skills/bluebox/SKILL.md"))).toBe(false);
    });
  });

  test("Claude Code is asked through its own command, and settings that cannot be read are left alone", async () => {
    await withHome(async (home, apps) => {
      const said = path.join(home, "said");
      put(home, ".local/bin/claude", `#!/bin/sh\necho "$@" >> "${said}"\n`);
      fs.chmodSync(path.join(home, ".local/bin/claude"), 0o755);
      fs.mkdirSync(path.join(home, ".claude"));
      await shown(apps.answer("POST", { app: "claude-code" }));
      expect(fs.readFileSync(said, "utf8")).toBe("mcp remove --scope user bluebox\nmcp add --scope user bluebox -- /Users/dave/bin/bluebox mcp --stdio --actor Claude Code\n");
      expect(read(home, ".claude/skills/bluebox/SKILL.md")).toBe("# Bluebox\n");

      put(home, ".cursor/mcp.json", "{ // mine\n");
      expect(await apps.answer("POST", { app: "cursor" })).toMatchObject({ ok: false, error: "failed" });
      expect(read(home, ".cursor/mcp.json")).toBe("{ // mine\n");
      for (const app of ["claude", "../evil", undefined]) expect(await apps.answer("POST", { app })).toMatchObject({ ok: false, error: "not_found" });
    });
  });
});
