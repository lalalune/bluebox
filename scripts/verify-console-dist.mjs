import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REQUIRED_FILES = [
  "index.html",
  "_headers",
  "SKILL.md",
  "licenses.txt",
  ".well-known/agent-skills/bluebox/SKILL.md",
];

const TEXT_EXTENSIONS = new Set([
  "",
  ".html",
  ".js",
  ".mjs",
  ".cjs",
  ".css",
  ".md",
  ".json",
  ".svg",
  ".txt",
  ".xml",
  ".map",
]);

function buildLeakRules() {
  return [
    ...(process.env.BLUEBOX_PRIVATE_WORDS ?? "")
      .split(",")
      .map((word) => word.trim())
      .filter((word) => word !== "")
      .map((word) => ({ id: "private-word", regex: new RegExp(RegExp.escape(word), "i") })),
    { id: "personal-email", except: "licenses.txt", regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/ },
    { id: "personal-home-path", regex: /\/Users\/[A-Za-z0-9._-]+(?:\/|$|[\s"'`)\]}])/ },
    { id: "stripe-live-secret", regex: new RegExp(["sk", "_", "live", "_"].join("")) },
    { id: "stripe-test-secret", regex: new RegExp(["sk", "_", "test", "_"].join("")) },
    { id: "stripe-restricted-key", regex: new RegExp(["rk", "_", "live", "_"].join("")) },
    { id: "stripe-webhook-secret", regex: new RegExp(["wh", "sec", "_"].join("")) },
  ];
}

function collectFiles(rootDir, currentDir = rootDir, out = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      out.push(path.relative(rootDir, fullPath).split(path.sep).join("/"));
    }
  }
  return out.sort();
}

export function verifyConsoleDist(distDir) {
  const resolvedDir = path.resolve(distDir);
  const errors = [];
  const missingFiles = [];
  const leaks = [];

  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    return {
      ok: false,
      distDir: resolvedDir,
      checkedFiles: 0,
      missingFiles: [...REQUIRED_FILES],
      leaks: [],
      errors: [`Console dist directory does not exist: ${resolvedDir}`],
    };
  }

  for (const rel of REQUIRED_FILES) {
    const abs = path.join(resolvedDir, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile() || fs.statSync(abs).size === 0) {
      missingFiles.push(rel);
      errors.push(`Missing or empty required artifact: ${rel}`);
    }
  }

  const allFiles = collectFiles(resolvedDir);
  const hasJsAsset = allFiles.some((file) => file.startsWith("assets/") && file.endsWith(".js"));
  const hasCssAsset = allFiles.some((file) => file.startsWith("assets/") && file.endsWith(".css"));
  if (!hasJsAsset) {
    errors.push("Missing built JavaScript bundle under assets/*.js");
  }
  if (!hasCssAsset) {
    errors.push("Missing built CSS stylesheet under assets/*.css");
  }

  const headersPath = path.join(resolvedDir, "_headers");
  if (fs.existsSync(headersPath)) {
    const headersText = fs.readFileSync(headersPath, "utf8");
    if (!headersText.includes("X-Content-Type-Options: nosniff")) {
      errors.push("_headers is missing X-Content-Type-Options: nosniff");
    }
    if (!headersText.includes("X-Frame-Options: DENY")) {
      errors.push("_headers is missing X-Frame-Options: DENY");
    }
    if (!headersText.includes("/SKILL.md") || !headersText.includes("/.well-known/agent-skills/bluebox/SKILL.md")) {
      errors.push("_headers is missing SKILL.md markdown route headers");
    }
  }

  const rootSkillPath = path.join(resolvedDir, "SKILL.md");
  const wellKnownSkillPath = path.join(resolvedDir, ".well-known/agent-skills/bluebox/SKILL.md");
  if (fs.existsSync(rootSkillPath) && fs.existsSync(wellKnownSkillPath)) {
    const rootSkill = fs.readFileSync(rootSkillPath, "utf8");
    const wellKnownSkill = fs.readFileSync(wellKnownSkillPath, "utf8");
    if (rootSkill !== wellKnownSkill) {
      errors.push("SKILL.md and .well-known/agent-skills/bluebox/SKILL.md contents diverge");
    }
  }

  const scripts = allFiles.filter((file) => file.startsWith("assets/") && file.endsWith(".js"));
  const named = scripts.flatMap((file) =>
    Array.from(fs.readFileSync(path.join(resolvedDir, file), "utf8").matchAll(/["'`]\/([\w-]+\.wav)["'`]/g), ([, sound]) => sound),
  );
  for (const sound of new Set(named)) {
    if (!allFiles.includes(sound)) {
      missingFiles.push(sound);
      errors.push(`The pages play a sound that is not there: ${sound}`);
    }
  }

  const rules = buildLeakRules();
  let scannedTextFiles = 0;
  for (const rel of allFiles) {
    const ext = path.extname(rel).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext)) {
      continue;
    }
    scannedTextFiles += 1;
    const text = fs.readFileSync(path.join(resolvedDir, rel), "utf8");
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      for (const rule of rules) {
        if (rule.except !== rel && rule.regex.test(line)) {
          leaks.push({ file: rel, line: index + 1, rule: rule.id });
        }
      }
    }
  }

  if (leaks.length > 0) {
    errors.push(`Detected ${String(leaks.length)} personal or secret leak match(es) in console dist.`);
  }

  return {
    ok: errors.length === 0,
    distDir: resolvedDir,
    totalFiles: allFiles.length,
    checkedFiles: scannedTextFiles,
    requiredFiles: REQUIRED_FILES,
    missingFiles,
    leaks,
    errors,
  };
}

function parseCliArgs(argv) {
  let dir;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--json") {
      json = true;
    } else if (token === "--dir" && i + 1 < argv.length) {
      dir = argv[i + 1];
      i += 1;
    } else if (token && token.startsWith("--dir=")) {
      dir = token.slice("--dir=".length);
    }
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultDir = path.resolve(scriptDir, "../apps/console/dist");
  return { dir: dir ? path.resolve(dir) : defaultDir, json };
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const { dir, json } = parseCliArgs(process.argv.slice(2));
  const report = verifyConsoleDist(dir);
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    process.stdout.write(
      `console:check passed (${String(report.checkedFiles)} text files scanned in ${report.distDir}, 0 leaks, all required artifacts present).\n`,
    );
  } else {
    process.stderr.write(`console:check failed for ${report.distDir}:\n`);
    for (const err of report.errors) {
      process.stderr.write(`  - ${err}\n`);
    }
    for (const leak of report.leaks) {
      process.stderr.write(`  - leak [${leak.rule}] at ${leak.file}:${String(leak.line)}\n`);
    }
  }
  process.exitCode = report.ok ? 0 : 1;
}
