import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { build } from "vite";

const root = path.resolve(import.meta.dirname, "../../..");
const [outDir] = process.argv.slice(2);
if (!outDir) throw new Error("Say where the program goes: node apps/mac/scripts/program.mjs <folder>");

const need = (file, how) => {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`${file} is missing. ${how}`);
  return path.join(root, file);
};
const BUILD_FIRST = "Run pnpm build first.";
const pages = need("apps/console/dist", BUILD_FIRST);
need("packages/core/dist/src/index.js", BUILD_FIRST);

const used = new Set();
await build({
  root,
  configFile: false,
  logLevel: "warn",
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: path.join(root, "packages/cli/src/main.ts"),
    outDir: path.join(outDir, "cli"),
    emptyOutDir: true,
    target: "node26",
    minify: false,
    rolldownOptions: { output: { format: "esm", entryFileNames: "main.js", chunkFileNames: "[name]-[hash].js" } },
  },
  plugins: [
    {
      name: "bluebox-used-packages",
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          for (const file of chunk.type === "chunk" ? chunk.moduleIds : []) {
            const inside = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//u.exec(file)?.[1];
            if (inside) used.add(inside);
          }
        }
      },
    },
  ],
});

fs.writeFileSync(path.join(outDir, "cli/package.json"), JSON.stringify({ type: "module" }));
fs.cpSync(pages, path.join(outDir, "console"), { recursive: true });
fs.copyFileSync(need("skills/bluebox/SKILL.md", "Take the whole repository."), path.join(outDir, "SKILL.md"));
fs.mkdirSync(path.join(outDir, "native"), { recursive: true });
for (const file of ["bluebox_mac_duplex.py", "bluebox_bridge.py", "bluebox_line.py", "bluebox_client.py"]) {
  fs.copyFileSync(need(`packages/voice/native/${file}`, "Take the whole repository."), path.join(outDir, "native", file));
}

const licenses = [...used].sort().map((folder) => {
  const about = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
  const file = fs.readdirSync(folder).find((name) => /^(?:licen[cs]e|copying)/iu.test(name));
  const text = file ? fs.readFileSync(path.join(folder, file), "utf8").trim() : `License: ${String(about.license)}`;
  return `${String(about.name)} ${String(about.version)}\n\n${text}\n`;
});
fs.writeFileSync(path.join(outDir, "licenses.txt"), licenses.join(`\n${"-".repeat(72)}\n\n`));
process.stdout.write(`The program is in ${outDir}, with parts of ${String(used.size)} packages.\n`);
