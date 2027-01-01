// spec/cloud/desk.md, "Story: Stop everything with one switch / Everything starts closed, and stopping refuses all new work without touching the other switches"
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CLOUD_WORDS_VERSION } from "@bluebox/core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createTestHarness, unstable_splitSqlQuery, type TestHarness } from "wrangler";
import type { Env } from "../src/env.vibe";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { FakeStripe } from "./fake-stripe.ts";

interface Script {
  readonly readRedirects: (file: string) => readonly { readonly from: string; readonly to: string; readonly status: number }[];
  readonly visit: (wishes: {
    readonly at: string;
    readonly say: (text: string) => void;
    readonly redirects?: ReturnType<Script["readRedirects"]>;
    readonly email?: string;
    readonly readCode?: () => Promise<string>;
  }) => Promise<boolean>;
}

const CLOUD = path.resolve(import.meta.dirname, "..");
const { visit, readRedirects } = (await import(pathToFileURL(path.resolve(CLOUD, "../../scripts/cloud-visit.mjs")).href)) as Script;
const STRANGER = "stranger@example.com";
const PAGE = '<!doctype html><title>Bluebox</title><script type="module" src="/assets/app-1.js"></script><div id="root"></div>';

const pages = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-pages-"));
const said: string[] = [];
let mail: FakeMail;
let stripe: FakeStripe;
let server: TestHarness;
let env: Env;
let at = "";

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(pages, file)), { recursive: true });
  fs.writeFileSync(path.join(pages, file), text);
}

beforeAll(async () => {
  write("index.html", PAGE);
  write("assets/app-1.js", "export {};");
  fs.copyFileSync(path.resolve(CLOUD, "../console/public/_headers"), path.join(pages, "_headers"));
  write("_redirects", "# old addresses\n/pricing /plans 301\n/home / 301\n");
  mail = await startMail();
  stripe = new FakeStripe();
  await stripe.start();
  const file = JSON.parse(fs.readFileSync(path.join(CLOUD, "wrangler.jsonc"), "utf8")) as {
    readonly name: string;
    readonly main: string;
    readonly compatibility_date: string;
    readonly vars: Readonly<Record<string, string>>;
    readonly assets: Readonly<Record<string, unknown>>;
    readonly send_email: unknown;
  };
  const { send_email: _mail, ...local } = file;
  const vars = { ...local.vars, ...stripe.vars(), CLOUD_OWNER_EMAIL: "owner@example.com", CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" };
  const workers = (address: string) => [{ config: { ...local, assets: { ...file.assets, directory: pages }, vars: { ...vars, CLOUD_PUBLIC_URL: address } } }];
  server = createTestHarness({ root: CLOUD, workers: workers("http://localhost:8787") });
  at = (await server.listen()).url.origin;
  await server.update((options) => ({ ...options, workers: workers(at) }));
  at = (await server.listen()).url.origin;
  env = await server.getWorker<Env>().getEnv();
  const migrations = path.join(CLOUD, "migrations");
  for (const name of fs.readdirSync(migrations).sort()) {
    for (const statement of unstable_splitSqlQuery(fs.readFileSync(path.join(migrations, name), "utf8"))) await env.DB.prepare(statement).run();
  }
}, 120_000);

afterAll(async () => {
  await server.close();
  await Promise.all([mail.close(), stripe.stop()]);
  fs.rmSync(pages, { recursive: true, force: true });
});

const walk = (email?: string) => {
  said.length = 0;
  return visit({
    at,
    say: (text) => said.push(text),
    redirects: readRedirects(path.join(pages, "_redirects")),
    ...(email === undefined ? {} : { email, readCode: () => mail.codeFor(email) }),
  });
};

describe("The way of a stranger after publishing", () => {
  test("works on a closed service: pages open, old addresses lead on, and nobody gets in", async () => {
    expect([await walk(), said.filter((line) => line.includes("WRONG"))]).toEqual([true, []]);
    expect(said.join("\n")).toContain("All 2 old addresses lead to a page in one step");
    expect(said.join("\n")).toContain("Open for people now: nothing.");
  }, 60_000);

  test("signs in with a code, sees an empty wallet, makes and removes a key, and pays nothing", async () => {
    await env.DB.prepare("UPDATE desk SET signups_open = 1").run();
    await walk(STRANGER);
    expect(said.join("\n")).toContain(`${STRANGER} has no account yet, and only a person can say yes to the terms.`);
    await env.DB.prepare("INSERT INTO accounts (id, email, created_at, agreed_version, agreed_at) VALUES ('acc_stranger', ?, 1, ?, 1)").bind(STRANGER, CLOUD_WORDS_VERSION).run();
    expect([await walk(STRANGER), said.filter((line) => line.includes("WRONG"))]).toEqual([true, []]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM api_keys WHERE removed_at IS NULL").first("count")).toBe(0);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM payments").first("count")).toBe(0);
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM sessions").first("count")).toBe(0);
  }, 60_000);

  test("says what is wrong when a page, a rule or an old address is missing", async () => {
    write("_redirects", "/pricing /plans 301\n/home /assets/gone.js 301\n");
    fs.renameSync(path.join(pages, "assets/app-1.js"), path.join(pages, "assets/app-2.js"));
    await server.update((options) => options);
    at = (await server.listen()).url.origin;
    expect(await walk()).toBe(false);
    const wrong = said.filter((line) => line.includes("WRONG")).join("\n");
    expect(wrong).toContain("/assets/app-1.js is missing");
    expect(wrong).toContain("/home leads to /assets/gone.js, and that answered 404");
  }, 60_000);
});
