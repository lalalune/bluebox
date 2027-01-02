// spec/cloud/desk.md, "Story: Stop everything with one switch / Everything starts closed, and stopping refuses all new work without touching the other switches"
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CLOUD_ADDRESS } from "@bluebox/core";
import { describe, expect, test } from "vitest";
import { hasBrain } from "../src/brain/brain-service.ts";
import type { Env } from "../src/env.vibe";
import { hasVoiceService } from "../src/speech/voice-service.ts";

interface Offer {
  readonly signupsOpen: boolean;
  readonly items: readonly { readonly item: string; readonly offered: boolean }[];
  readonly prices: readonly { readonly meter: string; readonly open: boolean }[];
}

interface Choices {
  readonly owner: string;
  readonly accountId?: string;
  readonly databaseId: string;
  readonly placesId?: string | undefined;
  readonly speech?: boolean;
  readonly brain?: string;
  readonly shows?: string;
  readonly isWww?: boolean;
}

interface Tools {
  readonly wrangler: (args: readonly string[], env?: Readonly<Record<string, string>>) => string;
  readonly writeConfig: (choices: Choices) => string;
  readonly look: () => Promise<Offer | undefined>;
  readonly ask: (question: string) => Promise<string>;
  readonly say: (text: string) => void;
  readonly owner: string;
  readonly accountId?: string | undefined;
  readonly commit?: string;
}

interface Script {
  readonly TARGET: { readonly host: string };
  readonly deployConfig: (
    base: unknown,
    choices: Choices,
  ) => Readonly<Record<string, unknown>> & { readonly vars: Readonly<Record<string, string>> };
  readonly wwwConfig: (base: unknown, choices: { readonly accountId: string }) => Readonly<Record<string, unknown>>;
  readonly publish: (tools: Tools) => Promise<boolean>;
}

const root = path.resolve(import.meta.dirname, "../../..");
const script = (await import(pathToFileURL(path.join(root, "scripts/deploy-cloud.mjs")).href)) as Script;
const base = JSON.parse(fs.readFileSync(path.join(root, "apps/cloud/wrangler.jsonc"), "utf8")) as unknown;

const CLOSED: Offer = {
  signupsOpen: false,
  items: [{ item: "Link", offered: false }],
  prices: [{ meter: "SpokenLetters", open: false }],
};
const OWNER = "owner@example.com";
const ME = { loggedIn: true, email: "Owner@example.com", accounts: [{ id: "acc_1", name: "Mine" }] };

function rehearse(who: unknown, options: { readonly offers?: readonly (Offer | undefined)[]; readonly typed?: string; readonly accountId?: string; readonly places?: boolean; readonly noStore?: boolean } = {}) {
  const did: string[] = [];
  const said: string[] = [];
  const configs: Choices[] = [];
  const offers = [...(options.offers ?? [undefined, CLOSED])];
  const places = options.places === true ? [{ name: "bluebox-places", uuid: "db_2" }] : [];
  let databases: { readonly name: string; readonly uuid: string }[] = [];
  let store = "";
  const publish = () =>
    script.publish({
      wrangler: (args, env) => {
        did.push(`${args.join(" ")}${env?.CLOUDFLARE_ACCOUNT_ID === undefined ? "" : ` in ${env.CLOUDFLARE_ACCOUNT_ID}`}`);
        if (args[0] === "whoami") return JSON.stringify(who);
        if (args[1] === "create") databases = [{ name: "bluebox-cloud", uuid: "db_1" }];
        if (args[2] === "info") return JSON.stringify({ bookmark: "bookmark-1" });
        if (args[2] === "list") return store;
        if (args[2] === "create") {
          if (options.noStore === true) throw new Error("R2 is not switched on");
          store = "name:           bluebox-backup";
        }
        return args[1] === "list" ? JSON.stringify([{ name: "another", uuid: "db_0" }, ...databases, ...places]) : "";
      },
      writeConfig: (choices) => {
        configs.push(choices);
        return choices.isWww === true ? "www.json" : "deploy.json";
      },
      look: () => Promise.resolve(offers.shift()),
      ask: () => Promise.resolve(options.typed ?? "publish"),
      say: (text) => said.push(text),
      owner: OWNER,
      accountId: options.accountId,
      commit: "abc123",
    });
  return { did, said, configs, publish };
}

describe("Publishing the service", () => {
  test("names nobody by itself, and says in one line that the owner is missing", () => {
    for (const args of [[], ["--publish"], ["--owner", "somebody"]]) {
      const run = spawnSync(process.execPath, [path.join(root, "scripts/deploy-cloud.mjs"), ...args], { encoding: "utf8" });
      expect(run).toMatchObject({ status: 1, stdout: "" });
      expect(run.stderr).toMatch(/^Missing: --owner you@example\.com[^\n]*\n$/);
    }
  });

  test("changes nothing for another person, an unclear account or a person who does not say yes", async () => {
    const two = { ...ME, accounts: [...ME.accounts, { id: "acc_2", name: "Somebody else's" }] };
    for (const [who, accountId, why] of [
      [{ loggedIn: false }, undefined, "Nobody is signed in"],
      [{ ...ME, email: "someone@example.com" }, undefined, `Only ${OWNER} may publish`],
      [{ ...ME, email: undefined }, undefined, "a token without an email"],
      [two, undefined, "acc_2  Somebody else's"],
      [two, "acc_3", "Set CLOUDFLARE_ACCOUNT_ID"],
      [{ ...ME, accounts: [] }, undefined, "Set CLOUDFLARE_ACCOUNT_ID"],
    ] as const) {
      const trial = rehearse(who, accountId === undefined ? {} : { accountId });
      await expect(trial.publish()).rejects.toThrow(why);
      expect(trial.did).toEqual(["whoami --json"]);
    }
    const unsure = rehearse(ME, { typed: "yes" });
    expect(await unsure.publish()).toBe(false);
    expect(unsure.did).toEqual(["whoami --json"]);
  });

  test("makes the database once, always in the one account, and publishes after the database is ready", async () => {
    const trial = rehearse(ME, { offers: [undefined, CLOSED, CLOSED, CLOSED] });
    expect(await trial.publish()).toBe(true);
    const list = "d1 list --json in acc_1";
    const store = "r2 bucket list in acc_1";
    const rest = (bookmark: string) => [
      "d1 migrations apply DB --remote --config deploy.json in acc_1",
      `deploy --config deploy.json --tag abc123 --message Bluebox abc123. Database before: ${bookmark} in acc_1`,
      "deploy --config www.json in acc_1",
    ];
    expect(trial.did).toEqual(["whoami --json", list, "d1 create bluebox-cloud in acc_1", list, store, "r2 bucket create bluebox-backup in acc_1", ...rest("none")]);
    const choices = { owner: OWNER, accountId: "acc_1", databaseId: "db_1", placesId: undefined, speech: false, brain: "cloudflare" };
    expect(trial.configs).toEqual([choices, { ...choices, isWww: true }]);
    expect(trial.said.join("\n")).toContain("So finding a number stays closed, and the service says so.");
    expect(trial.said.at(-1)).toBe("Published. Open there now: nothing.");
    trial.did.length = 0;
    expect(await trial.publish()).toBe(true);
    expect(trial.did).toEqual(["whoami --json", list, store, "d1 time-travel info bluebox-cloud --json --config deploy.json in acc_1", ...rest("bookmark-1")]);
  });

  test("connects the list of places when it is there, and publishes nothing without a store for the backup", async () => {
    const trial = rehearse(ME, { places: true });
    expect(await trial.publish()).toBe(true);
    expect(trial.did).toContain("d1 migrations apply PLACES --remote --config deploy.json in acc_1");
    expect(trial.configs[0]).toMatchObject({ databaseId: "db_1", placesId: "db_2" });
    const poor = rehearse(ME, { noStore: true });
    await expect(poor.publish()).rejects.toThrow("Switch on R2 once at Cloudflare");
    expect(poor.did.some((line) => line.startsWith("deploy") || line.includes("migrations"))).toBe(false);
  });

  test("says so loudly when something opened by itself, and keeps quiet about what the owner had opened", async () => {
    const open = { ...CLOSED, signupsOpen: true };
    await expect(rehearse(ME, { offers: [undefined, open] }).publish()).rejects.toThrow("These opened by themselves: sign-ups.");
    expect(await rehearse(ME, { offers: [open, open] }).publish()).toBe(true);
    const silent = rehearse(ME, { offers: [undefined, undefined] });
    expect(await silent.publish()).toBe(true);
    expect(silent.said.at(-1)).toContain("does not answer yet");
  });

  test("publishes to one address, with no price, no stand-in and no key", () => {
    const config = script.deployConfig(base, { owner: OWNER, accountId: "acc_1", databaseId: "db_1" });
    expect(`https://${script.TARGET.host}`).toBe(CLOUD_ADDRESS);
    expect(config).toMatchObject({
      name: "bluebox-cloud",
      account_id: "acc_1",
      workers_dev: false,
      preview_urls: false,
      keep_vars: true,
      routes: [{ pattern: "blueboxphone.com/*", zone_name: "blueboxphone.com" }],
      r2_buckets: [{ binding: "BACKUP", bucket_name: "bluebox-backup" }],
      d1_databases: [{ binding: "DB", database_id: "db_1" }],
      vars: { CLOUD_PUBLIC_URL: CLOUD_ADDRESS, CLOUD_OWNER_EMAIL: OWNER, CLOUD_MAIL_API: "", CLOUD_SPEECH_API: "", CLOUD_STRIPE_API: "" },
    });
    expect(Object.keys(config.vars).filter((name) => name.includes("PRICE") || name.startsWith("STRIPE") || name.includes("SUPPORT") || name.includes("KEY"))).toEqual([]);
    expect(Object.entries(config.vars).filter(([name]) => name.includes("VOICE") || name.includes("BRAIN"))).toEqual([
      ["CLOUD_VOICE_KIND", "cartesia"],
      ["CLOUD_VOICE_API", "https://api.cartesia.ai"],
      ["CLOUD_BRAIN_KIND", "cloudflare"],
      ["CLOUD_BRAIN_API", "https://api.cerebras.ai/v1"],
      ["CLOUD_CALL_BRAIN_API", ""],
      ["CLOUD_CALL_BRAIN_MODEL", "claude-haiku-5-5"],
    ]);
    expect(script.deployConfig(base, { owner: OWNER, databaseId: "db_1", placesId: "db_2" }).d1_databases).toMatchObject([{ binding: "DB" }, { binding: "PLACES", database_id: "db_2" }]);
    expect(script.deployConfig(base, { owner: OWNER, databaseId: "db_1", shows: "/stripe/*" })).toMatchObject({ routes: [{ pattern: "blueboxphone.com/stripe/*" }] });
    expect(script.wwwConfig(base, { accountId: "acc_1" })).toMatchObject({ name: "bluebox-www", routes: [{ pattern: "www.blueboxphone.com/*" }], workers_dev: false });
    const env = config.vars as unknown as Env;
    expect([hasVoiceService(env), hasVoiceService({ ...env, CLOUD_VOICE_KEY: "key" })]).toEqual([false, true]);
  });

  // spec/cloud/brain.md, "Story: Let my calls think with the same key / The owner picks who runs the brain, and nothing changes over by itself"
  test("puts the brain at Cloudflare unless the owner says Cerebras, and connects Workers AI only for what uses it", () => {
    const AI = { run: () => Promise.reject(new Error("Nobody asks here")) };
    const configOf = (choice: Pick<Choices, "speech" | "brain">) => script.deployConfig(base, { owner: OWNER, databaseId: "db_1", ...choice });
    const works = (choice: Pick<Choices, "speech" | "brain">, key = "") => {
      const { ai, vars } = configOf(choice);
      return hasBrain({ ...(vars as unknown as Env), CLOUD_BRAIN_KEY: key, ...(ai === undefined ? {} : { AI }) });
    };
    expect(configOf({})).toMatchObject({ ai: { binding: "AI" }, vars: { CLOUD_BRAIN_KIND: "cloudflare" } });
    expect(configOf({ brain: "cerebras" }).vars.CLOUD_BRAIN_KIND).toBe("cerebras");
    expect(configOf({ brain: "cerebras" })).not.toHaveProperty("ai");
    expect(configOf({ brain: "cerebras", speech: true })).toMatchObject({ ai: { binding: "AI" } });
    expect([works({}), works({ brain: "cerebras", speech: true }), works({ brain: "cerebras" }, "key")]).toEqual([true, false, true]);
    const run = spawnSync(process.execPath, [path.join(root, "scripts/deploy-cloud.mjs"), "--owner", OWNER, "--brain", "Cerebras"], { encoding: "utf8" });
    expect(run).toMatchObject({ status: 1, stdout: "", stderr: "--brain can be cloudflare or cerebras.\n" });
  });
});
