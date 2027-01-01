import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { voicePage } from "@bluebox/core";
import { Effect } from "effect";
import { brainVars, startCerebras, type FakeCerebras } from "./fake-cerebras.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { pretendPlaces } from "./fake-places.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { FakeStripe, type StripeMessage } from "./fake-stripe.ts";

const CLOUD = path.resolve(import.meta.dirname, "..");
const WRANGLER = path.join(CLOUD, "node_modules/wrangler/bin/wrangler.js");
const BLUEBOX = path.resolve(CLOUD, "../../packages/cli/src/main.ts");
const LOOKS = 240;
const FIRST_PORT = Number(process.env.TRY_PORT ?? 5340);

export const PORTS = {
  service: FIRST_PORT,
  outside: FIRST_PORT + 1,
  stripe: FIRST_PORT + 2,
  mail: FIRST_PORT + 3,
  speech: FIRST_PORT + 4,
  inspector: FIRST_PORT + 5,
  bluebox: FIRST_PORT + 6,
  brain: FIRST_PORT + 7,
} as const;
export const SERVICE = `http://localhost:${String(PORTS.service)}`;
export const OUTSIDE = `http://127.0.0.1:${String(PORTS.outside)}`;
export const OWNER = "owner@example.com";
export const SEEN_SERVICE = process.env.TRY_SERVICE ?? SERVICE;
export const SEEN_OUTSIDE = process.env.TRY_OUTSIDE ?? OUTSIDE;

type Vars = Readonly<Record<string, string>>;

export interface Town {
  readonly stripe: FakeStripe;
  readonly mail: FakeMail;
  readonly speech: FakeSpeech;
  readonly brain: FakeCerebras;
  readonly reading: () => string;
  readonly hearReading: () => void;
  readonly tell: (messages: readonly StripeMessage[]) => Promise<readonly number[]>;
  readonly connect: (command: string) => Promise<string>;
  readonly close: () => Promise<void>;
}

async function until(works: () => Promise<boolean>, what: string): Promise<void> {
  for (let look = 0; look < LOOKS; look += 1) {
    if (await works().catch(() => false)) return;
    await Effect.runPromise(Effect.sleep("500 millis"));
  }
  throw new Error(`${what} did not start`);
}

async function stop(child: ChildProcess | undefined): Promise<void> {
  if (child === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const ended = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await ended;
}

function yoursOr(pretend: Vars, address: string): Vars {
  return process.env[address] === undefined
    ? pretend
    : Object.fromEntries(Object.entries(pretend).map(([name, value]) => [name, process.env[name] ?? value]));
}

function textOnThePage(database: string): string {
  const folder = path.join(database, "v3/d1/miniflare-D1DatabaseObject");
  const sentences = fs
    .readdirSync(folder)
    .filter((name) => /^[0-9a-f]+\.sqlite$/.test(name))
    .flatMap((name) => {
      const db = new DatabaseSync(path.join(folder, name), { readOnly: true });
      try {
        const isOurs = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'voice_sentences'").get() !== undefined;
        return isOurs ? db.prepare("SELECT sentence, page_words AS words FROM voice_sentences ORDER BY rowid DESC LIMIT 1").all() : [];
      } finally {
        db.close();
      }
    });
  return [String(sentences[0]?.sentence ?? ""), ...voicePage(String(sentences[0]?.words ?? "").split(" "))].join(" ");
}

export async function openTown(otherEngines: Vars = {}): Promise<Town> {
  if (!fs.existsSync(path.join(CLOUD, "dist/src/worker.js")) || !fs.existsSync(path.join(CLOUD, "../console/dist/index.html"))) {
    throw new Error("Run pnpm build first.");
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-town-"));
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" };
  const speech = await startSpeech(PORTS.speech);
  const reading = () => textOnThePage(path.join(home, "database"));
  const hearReading = () => speech.hear(reading);
  hearReading();
  const brain = await startCerebras(PORTS.brain);
  const engines = Object.entries({ ...yoursOr(voiceVars(speech), "CLOUD_VOICE_API"), ...yoursOr(brainVars(brain), "CLOUD_BRAIN_API"), ...otherEngines });
  const isKey = ([name]: readonly [string, string]) => name.endsWith("_KEY");
  const secrets = path.join(home, "secrets.env");
  const keys = engines.filter(isKey).map(([name, value]) => `${name}="${value}"\n`);
  fs.writeFileSync(secrets, keys.join(""), { mode: 0o600 });
  const state = ["--local", "--persist-to", path.join(home, "database"), "--env-file", secrets];
  const places = path.join(home, "places.sql");
  fs.writeFileSync(places, pretendPlaces().join("\n"));
  for (const work of [["migrations", "apply", "DB"], ["migrations", "apply", "PLACES"], ["execute", "PLACES", "--file", places]]) {
    execFileSync(process.execPath, [WRANGLER, "d1", ...work, ...state], { cwd: CLOUD, env, stdio: "ignore" });
  }

  const stripe = new FakeStripe();
  stripe.checkoutPage = `${SEEN_OUTSIDE}/pay/`;
  stripe.portalPage = `${SEEN_OUTSIDE}/plan/`;
  await stripe.start(PORTS.stripe);
  const mail = await startMail(PORTS.mail);
  const vars = {
    ...stripe.vars(),
    CLOUD_PUBLIC_URL: SEEN_SERVICE,
    CLOUD_OWNER_EMAIL: OWNER,
    CLOUD_MAIL_FROM: "codes@example.com",
    CLOUD_SUPPORT_EMAIL: "help@example.com",
    CLOUD_MAIL_API: mail.url,
    CLOUD_FIND_KIND: "overture",
    ...Object.fromEntries(engines.filter((engine) => !isKey(engine))),
  };
  const log = fs.openSync(path.join(home, "service.log"), "w");
  const service = spawn(
    process.execPath,
    [
      WRANGLER,
      "dev",
      ...state,
      ...["--ip", "127.0.0.1", "--port", String(PORTS.service), "--inspector-port", String(PORTS.inspector)],
      ...(SEEN_SERVICE === SERVICE ? [] : ["--local-upstream", new URL(SEEN_SERVICE).host, "--upstream-protocol", "https"]),
      ...Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
    ],
    { cwd: CLOUD, env, stdio: ["ignore", log, log] },
  );
  let bluebox: ChildProcess | undefined;
  const close = async () => {
    await stop(bluebox);
    await stop(service);
    await Promise.all([stripe.stop(), mail.close(), speech.close(), brain.close()]);
    fs.rmSync(home, { recursive: true, force: true });
  };
  try {
    await until(async () => (await fetch(`${SERVICE}/api/cloud/offer`)).ok, "The service");
  } catch (cause) {
    process.stderr.write(fs.readFileSync(path.join(home, "service.log"), "utf8").slice(-4_000));
    await close();
    throw cause;
  }

  const ownBluebox = (...args: readonly string[]) => [BLUEBOX, ...args, "--data-dir", path.join(home, "bluebox")];
  const ownEnv = { ...process.env, HOME: home };
  return {
    stripe,
    mail,
    speech,
    brain,
    reading,
    hearReading,
    tell: (messages) =>
      Promise.all(
        messages.map(async (message) => {
          const body = JSON.stringify(message);
          const headers = { "stripe-signature": stripe.signature(body) };
          return (await fetch(`${SERVICE}/stripe/webhook`, { method: "POST", body, headers })).status;
        }),
      ),
    connect: async (command) => {
      const [program = "", ...words] = command.trim().split(/\s+/);
      if (!program.endsWith("bluebox") || words[0] !== "connect") {
        throw new Error("Copy the whole command from the account page. It has the words: bluebox connect");
      }
      const said = execFileSync(process.execPath, ownBluebox(...words), { env: ownEnv, encoding: "utf8" });
      await stop(bluebox);
      const own = String(PORTS.bluebox);
      bluebox = spawn(process.execPath, ownBluebox("serve", "--port", own, "--test-voice"), { env: ownEnv, stdio: "ignore" });
      await until(async () => (await fetch(`http://127.0.0.1:${own}/health`)).ok, "The pretend computer's Bluebox");
      return said;
    },
    close,
  };
}
