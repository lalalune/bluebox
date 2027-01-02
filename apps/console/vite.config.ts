import fs from "node:fs";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { defineConfig, type Connect, type Plugin } from "vite";
import type * as homeStandInModule from "./test/home-stand-in.ts";
import type * as standInModule from "./test/stand-in.ts";

const SKILL_FILE = path.resolve(import.meta.dirname, "../../skills/bluebox/SKILL.md");
const SKILL_PATHS = new Set(["/SKILL.md", "/.well-known/agent-skills/bluebox/SKILL.md"]);

function readSkillMarkdown(): string {
  return fs.readFileSync(SKILL_FILE, "utf8");
}

function attachConsoleMiddleware(middlewares: Connect.Server): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";
    if (req.method === "GET" && SKILL_PATHS.has(pathname)) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.end(readSkillMarkdown());
      return;
    }
    if (req.method === "GET" && pathname === "/api/console/snapshot") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ mode: "disconnected" }));
      return;
    }
    next();
  });
}

function serveBlueboxSkill(): Plugin {
  return {
    name: "bluebox-skill-endpoints",
    configureServer(server) {
      attachConsoleMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachConsoleMiddleware(server.middlewares);
    },
    generateBundle() {
      const source = readSkillMarkdown();
      this.emitFile({ type: "asset", fileName: "SKILL.md", source });
      this.emitFile({ type: "asset", fileName: ".well-known/agent-skills/bluebox/SKILL.md", source });
    },
  };
}

const COPIED_IN = ["tailwindcss", "vibestack"];
const LICENSE_FILE = /^(?:licen[cs]e|notice|copying|third[-_]party)/i;
const LOGOS = "The names and logos of other products belong to their owners.";

function packageFolder(moduleId: string): string | undefined {
  const file = moduleId.replace(/^\0/, "").split("?")[0] ?? "";
  return /^.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(file)?.[0];
}

function describePackage(folder: string): string {
  const { name, version, license } = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as Readonly<Record<string, string>>;
  const icons = path.join(folder, "icons");
  const files = [folder, ...(fs.existsSync(icons) ? [icons] : [])].flatMap((dir) =>
    fs.readdirSync(dir).filter((file) => LICENSE_FILE.test(file) || file.endsWith(".LICENSE")).map((file) => path.join(dir, file)),
  );
  if (files.length === 0) throw new Error(`${name} has no license file, so these pages would ship it without its notice.`);
  return [`${name} ${version} (${license})`, ...files.map((file) => fs.readFileSync(file, "utf8").trim())].join("\n\n");
}

function shipLicenses(): Plugin {
  return {
    name: "bluebox-licenses",
    apply: "build",
    generateBundle(_options, bundle) {
      const modules = Object.values(bundle).flatMap((part) => (part.type === "chunk" ? Object.keys(part.modules) : []));
      const folders = new Set([
        ...modules.flatMap((id) => packageFolder(id) ?? []),
        ...COPIED_IN.map((name) => fs.realpathSync(path.join(import.meta.dirname, "node_modules", name))),
      ]);
      const own = fs.readFileSync(path.resolve(import.meta.dirname, "../../LICENSE"), "utf8").trim();
      const others = [...folders].map(describePackage).sort();
      const source = [`Bluebox\n\n${own}`, LOGOS, ...others].join(`\n\n${"-".repeat(72)}\n\n`);
      this.emitFile({ type: "asset", fileName: "licenses.txt", source: `${source}\n` });
    },
  };
}

function serveStandInCloud(): Plugin {
  return {
    name: "bluebox-stand-in-cloud",
    apply: "serve",
    async configureServer(server) {
      const { StandIn } = (await server.ssrLoadModule("/test/stand-in.ts")) as typeof standInModule;
      let standIn: standInModule.StandIn | undefined;
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
        standIn ??= new StandIn(url.origin);
        if (url.pathname === "/stand-in/stripe") {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(`<title>Stand-in for Stripe</title><p>No card, no money.</p><a href="/billing${url.search}">Pay and go back</a>`);
          return;
        }
        if (url.pathname === "/stand-in/connect") {
          standIn.connectComputer();
          res.end("connected");
          return;
        }
        const method = req.method ?? "GET";
        const ringing = standIn.calls.calls.find(({ status }) => status === "ringing");
        if (method === "GET" && url.pathname === "/api/cloud/calls" && ringing !== undefined) standIn.endCall(ringing.id, 40, "Yes. It is in stock until 6 pm.");
        const body = method === "GET" || method === "HEAD" ? undefined : new Uint8Array(await buffer(req));
        const headers = { "x-bluebox": String(req.headers["x-bluebox"] ?? ""), "content-type": String(req.headers["content-type"] ?? "") };
        const answer = await standIn.answer(new Request(url, { method, headers, body }));
        if (answer === undefined) {
          next();
          return;
        }
        res.statusCode = answer.status;
        res.setHeader("content-type", answer.headers.get("content-type") ?? "application/json");
        for await (const part of answer.body ?? []) res.write(part);
        res.end();
      });
    },
  };
}

function serveStandInHome(): Plugin {
  return {
    name: "bluebox-stand-in-home",
    apply: "serve",
    async configureServer(server) {
      const { HomeStandIn, sceneOf } = (await server.ssrLoadModule("/test/home-stand-in.ts")) as typeof homeStandInModule;
      let home = new HomeStandIn();
      home.playsAlong = true;
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
        const scene = sceneOf(url.pathname);
        if (scene !== undefined) {
          home = scene;
          res.writeHead(302, { location: "/" }).end();
          return;
        }
        const method = req.method ?? "GET";
        const answer = await home.answer(new Request(url, { method, ...(method === "POST" || method === "DELETE" ? { body: new Uint8Array(await buffer(req)) } : {}) }));
        if (answer === undefined) {
          next();
          return;
        }
        res.writeHead(answer.status, { "content-type": "application/json" }).end(await answer.text());
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    ...(mode === "stand-in" ? [serveStandInCloud()] : mode === "stand-in-home" ? [serveStandInHome()] : []),
    serveBlueboxSkill(),
    shipLicenses(),
    vibelang(),
    react(),
    tailwindcss(),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor-react", test: /node_modules\/(?:react|react-dom|scheduler)\// },
            { name: "vendor-effect", test: /node_modules\/(?:effect|vibelang-runtime)\// },
            { name: "vendor-deeplinks", test: /node_modules\/agent-deeplinks\// },
            { name: "vendor-ui", test: /node_modules\/@radix-ui\// },
          ],
        },
      },
    },
  },
}));
