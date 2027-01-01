// spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens / An AI app is connected with one click in Bluebox, and stays connected until the person takes it back"
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isRecord, tryParseJsonRecord } from "@bluebox/core";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import type { HomeAnswer } from "./home-calls.ts";

const NAME = "bluebox";
const LONGEST_COMMAND_MS = 20_000;
const CODEX_PART = /^\[mcp_servers\.bluebox(?:\.[^\]]+)?\][^\n]*(?:\n(?!\[)[^\n]*)*\n?/gm;

export interface AppEntry {
  readonly command: string;
  readonly args: readonly string[];
}

export interface AiApp {
  readonly app: string;
  readonly name: string;
  readonly isConnected: boolean;
  readonly next: string;
}

interface Kind {
  readonly app: string;
  readonly name: string;
  readonly folder: string;
  readonly settings: string;
  readonly skills?: string;
  readonly isConnected: (text: string) => boolean;
  readonly change: (home: string, settings: string, entry: AppEntry | undefined) => Promise<boolean>;
}

function serversIn(text: string): Readonly<Record<string, unknown>> {
  const { mcpServers } = tryParseJsonRecord(text) ?? {};
  return isRecord(mcpServers) ? mcpServers : {};
}

function writeSettings(file: string, text: string): void {
  writePrivateFile(fs.existsSync(file) ? fs.realpathSync(file) : file, text);
}

function changeJson(_home: string, file: string, entry: AppEntry | undefined): Promise<boolean> {
  const text = readTextIfExists(file) ?? "";
  const settings = text.trim() === "" ? {} : tryParseJsonRecord(text);
  if (settings === undefined) return Promise.resolve(false);
  const { [NAME]: _before, ...others } = serversIn(text);
  writeSettings(file, `${JSON.stringify({ ...settings, mcpServers: { ...others, ...(entry === undefined ? {} : { [NAME]: entry }) } }, undefined, 2)}\n`);
  return Promise.resolve(true);
}

function changeToml(_home: string, file: string, entry: AppEntry | undefined): Promise<boolean> {
  const others = (readTextIfExists(file) ?? "").replace(CODEX_PART, "").trimEnd();
  const part = entry === undefined ? "" : `[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}\n`;
  writeSettings(file, [others, part].filter((each) => each !== "").join("\n\n") + (part === "" ? "\n" : ""));
  return Promise.resolve(true);
}

function run(command: string, args: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, [...args], { timeout: LONGEST_COMMAND_MS }, (error) => resolve(error === null));
  });
}

async function askClaudeCode(home: string, _file: string, entry: AppEntry | undefined): Promise<boolean> {
  const places = [path.join(home, ".local/bin/claude"), path.join(home, ".claude/local/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  const claude = places.find((place) => fs.existsSync(place)) ?? "claude";
  const removed = await run(claude, ["mcp", "remove", "--scope", "user", NAME]);
  return entry === undefined ? removed : run(claude, ["mcp", "add", "--scope", "user", NAME, "--", entry.command, ...entry.args]);
}

const inJson = (text: string) => NAME in serversIn(text);
const KINDS: readonly Kind[] = [
  { app: "claude", name: "Claude", folder: "Library/Application Support/Claude", settings: "Library/Application Support/Claude/claude_desktop_config.json", isConnected: inJson, change: changeJson },
  { app: "claude-code", name: "Claude Code", folder: ".claude", settings: ".claude.json", skills: ".claude/skills", isConnected: inJson, change: askClaudeCode },
  { app: "codex", name: "Codex", folder: ".codex", settings: ".codex/config.toml", skills: ".codex/skills", isConnected: (text) => /^\[mcp_servers\.bluebox\]/m.test(text), change: changeToml },
  { app: "cursor", name: "Cursor", folder: ".cursor", settings: ".cursor/mcp.json", isConnected: inJson, change: changeJson },
  { app: "antigravity", name: "Antigravity", folder: ".gemini/antigravity", settings: ".gemini/antigravity/mcp_config.json", skills: ".gemini/antigravity/skills", isConnected: inJson, change: changeJson },
];

export interface AiApps {
  readonly answer: (method: string, asked: Readonly<Record<string, unknown>> | undefined) => Promise<HomeAnswer<{ readonly apps: readonly AiApp[] }>>;
}

export function createAiApps(options: { readonly entry: AppEntry; readonly skill: string | undefined; readonly home?: string }): AiApps {
  const { entry, skill, home = os.homedir() } = options;
  const look = (): readonly AiApp[] =>
    KINDS.filter(({ folder }) => fs.existsSync(path.join(home, folder))).map(({ app, name, settings, isConnected }) => ({
      app,
      name,
      isConnected: isConnected(readTextIfExists(path.join(home, settings)) ?? ""),
      next: `Close ${name} and open it again, once. Then just ask it to call somebody.`,
    }));
  return {
    answer: async (method, asked) => {
      if (method === "GET") return { ok: true, gives: { apps: look() } };
      const kind = KINDS.find(({ app }) => app === asked?.app);
      if (kind === undefined || !look().some(({ app }) => app === kind.app)) return { ok: false, error: "not_found", message: "This app is not on this Mac." };
      const wanted = method === "POST" ? { ...entry, args: [...entry.args, "--actor", kind.name] } : undefined;
      if (!(await kind.change(home, path.join(home, kind.settings), wanted))) {
        return { ok: false, error: "failed", message: `Bluebox could not change the settings of ${kind.name}. Nothing was changed.` };
      }
      if (kind.skills !== undefined && skill !== undefined) {
        const file = path.join(home, kind.skills, NAME, "SKILL.md");
        const ours = fs.readFileSync(skill, "utf8");
        if (wanted !== undefined) writePrivateFile(file, ours);
        else if (readTextIfExists(file) === ours) fs.rmSync(file);
      }
      return { ok: true, gives: { apps: look() } };
    },
  };
}
