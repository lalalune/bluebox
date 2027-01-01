// spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

describe('The built site keeps secrets out (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', () => {
  test("verifies dry-run console dist verifier passes clean bundles and rejects missing files or leaks", () => {
    const verifierScript = path.join(REPO_ROOT, "scripts/verify-console-dist.mjs");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-dist-check-"));
    try {
      const skillText = "# Bluebox Skill\nLocal-first MIT Voice OS.\n";
      fs.mkdirSync(path.join(tmpDir, "assets"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, ".well-known/agent-skills/bluebox"), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, "index.html"), "<!doctype html><title>bluebox</title>");
      fs.writeFileSync(
        path.join(tmpDir, "_headers"),
        [
          "/*",
          "  X-Content-Type-Options: nosniff",
          "  X-Frame-Options: DENY",
          "/SKILL.md",
          "  Content-Type: text/markdown; charset=utf-8",
          "/.well-known/agent-skills/bluebox/SKILL.md",
          "  Content-Type: text/markdown; charset=utf-8",
        ].join("\n"),
      );
      fs.writeFileSync(path.join(tmpDir, "SKILL.md"), skillText);
      fs.writeFileSync(path.join(tmpDir, "licenses.txt"), "Bluebox\n\nMIT License\n\nCopyright (c) Ann <ann@example.com>\n");
      fs.writeFileSync(path.join(tmpDir, ".well-known/agent-skills/bluebox/SKILL.md"), skillText);
      fs.writeFileSync(path.join(tmpDir, "assets/index.js"), "export const ok = true;\n");
      fs.writeFileSync(path.join(tmpDir, "assets/index.css"), "body { color: black; }\n");

      const cleanOut = execFileSync(process.execPath, [verifierScript, "--dir", tmpDir, "--json"], {
        encoding: "utf8",
      });
      const cleanReport = JSON.parse(cleanOut) as { readonly ok: boolean; readonly leaks: readonly unknown[] };
      expect(cleanReport.ok).toBe(true);
      expect(cleanReport.leaks).toHaveLength(0);

      const syntheticLeak = ["sk", "live", "abcdef1234567890"].join("_");
      fs.writeFileSync(
        path.join(tmpDir, "assets/index.js"),
        `export const leaked = "${syntheticLeak}";\nexport const home = "/Users/exampleuser/bluebox";\nexport const by = ["ann@example.com", "@Ann.Handle"];\n`,
      );
      let failed = false;
      try {
        execFileSync(process.execPath, [verifierScript, "--dir", tmpDir, "--json"], {
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, BLUEBOX_PRIVATE_WORDS: "someone, @ann.handle" },
        });
      } catch (error: unknown) {
        failed = true;
        const errObj = error as { readonly stdout?: string };
        const dirtyReport = JSON.parse(String(errObj.stdout ?? "{}")) as {
          readonly ok: boolean;
          readonly leaks: readonly { readonly rule: string }[];
        };
        expect(dirtyReport.ok).toBe(false);
        expect(dirtyReport.leaks.some((entry) => entry.rule === "stripe-live-secret")).toBe(true);
        expect(dirtyReport.leaks.some((entry) => entry.rule === "personal-home-path")).toBe(true);
        expect(dirtyReport.leaks.some((entry) => entry.rule === "personal-email")).toBe(true);
        expect(dirtyReport.leaks.filter((entry) => entry.rule === "private-word")).toHaveLength(1);
      }
      expect(failed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
