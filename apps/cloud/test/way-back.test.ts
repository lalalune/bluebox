// spec/cloud/watch.md, "Story: Know when something is wrong without looking / Every day the whole database is copied to another store, and the last whole copy is never deleted"
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { finish, hold, recordPayment } from "../src/money/wallet.vibe";
import { writeBackup, type Backup } from "../src/watch/backup.ts";
import { addAccount, run, startCloud, type RunningCloud } from "./cloud.ts";

type Row = Readonly<Record<string, unknown>>;

interface Where {
  readonly database: string;
  readonly flags: readonly string[];
  readonly config: string;
}

interface Tools {
  readonly wrangler: (args: readonly string[]) => string;
  readonly ask?: (question: string) => Promise<string>;
  readonly say: (text: string) => void;
  readonly look?: () => Promise<unknown>;
  readonly writeConfig?: (choices: Row) => string;
  readonly folder?: string;
  readonly travel?: () => string;
}

interface Online {
  readonly id: string;
  readonly at: string;
  readonly tag?: string | undefined;
}

interface Script {
  readonly askDatabase: (tools: Tools, command: string, where: Where) => readonly Row[];
  readonly stop: (tools: Tools, where: Where) => void;
  readonly goOn: (tools: Tools, where: Where) => Promise<void>;
  readonly versionBefore: (online: readonly Online[]) => { readonly live: Online; readonly before: Online; readonly published: string } | undefined;
  readonly goBack: (tools: Tools, wishes?: { readonly to?: string }) => Promise<boolean>;
  readonly showOldSite: (tools: Tools, choices: Row) => Promise<boolean>;
  readonly check: (tools: Tools) => readonly { readonly door: string; readonly names: readonly string[] }[];
  readonly restoreAt: (tools: Tools, wishes: { readonly at: string; readonly exactly?: boolean }, where: Where) => Promise<boolean>;
  readonly restoreFrom: (tools: Tools, wishes: { readonly from: string }, whereNow: () => Where | undefined, store: readonly string[]) => Promise<boolean>;
}

const CLOUD = path.resolve(import.meta.dirname, "..");
const WRANGLER = path.join(CLOUD, "node_modules/wrangler/bin/wrangler.js");
const script = (await import(pathToFileURL(path.resolve(CLOUD, "../../scripts/cloud.mjs")).href)) as Script;
const HOUR = 3_600;
const PROJECTS = "SELECT id, name FROM projects ORDER BY id";
const SCHEMA = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' ORDER BY type, name";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-back-"));
const now = Math.floor(Date.now() / 1000);

const placeAt = (folder: string): Where => ({
  database: "DB",
  flags: ["--local", "--persist-to", path.join(home, folder)],
  config: path.join(CLOUD, "wrangler.jsonc"),
});

function realWrangler(args: readonly string[]): string {
  const done = spawnSync(process.execPath, [WRANGLER, ...args], {
    cwd: CLOUD,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  });
  if (done.status !== 0) throw new Error(`${args.slice(0, 3).join(" ")}\n${done.stdout}\n${done.stderr}`);
  return done.stdout;
}

describe("Bringing the database back", () => {
  let cloud: RunningCloud;
  let backup: Backup;
  let pieces: ReadonlyMap<string, string>;
  let projects: readonly Row[];
  let schema: readonly Row[];
  const said: string[] = [];
  const tools = (typed = "restore"): Tools => ({
    wrangler: (args) => (args[0] === "r2" ? (pieces.get((args[3] ?? "").replace("bluebox-backup/", "")) ?? "") : realWrangler(args)),
    ask: () => Promise.resolve(typed),
    say: (text) => said.push(text),
    folder: home,
  });
  const rows = (command: string, folder = "back") => script.askDatabase(tools(), command, placeAt(folder));

  async function spend(id: string, times: number): Promise<void> {
    for (let one = 0; one < times; one += 1) {
      const held = await run(hold(cloud.env.DB, { accountId: id, projectId: `prj_${id}`, service: "Speaking", meter: "SpokenLetters", mostUnits: 100 }, now - 2 * HOUR));
      await run(finish(cloud.env.DB, held, 100, now - 2 * HOUR));
    }
  }

  beforeAll(async () => {
    cloud = await startCloud();
    const { DB: db, BACKUP: store } = cloud.env;
    await db.prepare("UPDATE desk SET speaking_open = 1").run();
    await db.prepare("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)").run();
    await db.batch(fs.readdirSync(path.join(CLOUD, "migrations")).sort().map((name) => db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(name)));
    for (const name of ["ann", "ben", "it's; me"]) {
      const id = `acc_${name.length === 3 ? name : "odd"}`;
      await addAccount(cloud.env, id, `${name.length === 3 ? name : "odd"}@example.com`);
      await db.batch([
        db.prepare("INSERT INTO projects (id, account_id, name, created_at) VALUES (?, ?, ?, 1)").bind(`prj_${id}`, id, `${name}\nsecond line; '--`),
        db.prepare("INSERT INTO api_keys (id, project_id, name, hash, last_four, created_at) VALUES (?1, ?2, 'Robot', ?1, 'abcd', 1)").bind(`key_${id}`, `prj_${id}`),
        db.prepare(
          "INSERT INTO voices (id, account_id, name, provider_voice_id, sentence_id, consent_sentence, consent_at, created_at) VALUES (?1, ?2, 'Me', ?1, ?1, 'Yes', 1, 1)",
        ).bind(`vce_${id}`, id),
        db.prepare("INSERT INTO sessions (hash, account_id, created_at, expires_at) VALUES (?1, ?1, 1, 4000000000)").bind(id),
        db.prepare("INSERT INTO payments (id, account_id, item, charged, currency, as_of) VALUES (?, ?, 'TopUp10', 1000, 'usd', 1)").bind(`pi_${id}`, id),
      ]);
      await run(recordPayment(db, id, { id: `pi_${id}`, item: "TopUp10", charged: 1_000, returned: 0, disputed: false, readAt: 1 }, now - 3 * HOUR));
      await spend(id, 3);
    }
    if (store === undefined) throw new Error("There is no store");
    const newJobs = Array.from({ length: 2 }, () => spend("acc_ann", 1));
    backup = await writeBackup(db, store, now);
    await Promise.all(newJobs);
    pieces = new Map(
      await Promise.all(
        ["list.json", ...backup.pieces].map(async (piece) => {
          const key = `${backup.folder}/${piece}`;
          return [key, (await (await store.get(key))?.text()) ?? ""] as const;
        }),
      ),
    );
    projects = (await db.prepare(PROJECTS).all<Row>()).results;
    schema = (await db.prepare(SCHEMA).all<Row>()).results;
  }, 120_000);

  afterAll(async () => {
    await cloud.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  test("fills an empty database from a copy, with the books in order and everything stopped", async () => {
    expect(await script.restoreFrom(tools("no"), { from: backup.folder }, () => placeAt("back"), [])).toBe(false);
    expect(rows("SELECT COUNT(*) AS count FROM sqlite_master WHERE name = 'accounts'")).toEqual([{ count: 0 }]);
    expect(await script.restoreFrom(tools(), { from: backup.folder }, () => placeAt("back"), [])).toBe(true);
    expect(rows(PROJECTS)).toEqual(projects);
    expect(rows("SELECT stopped, speaking_open FROM desk")).toEqual([{ stopped: 1, speaking_open: 1 }]);
    expect(rows("SELECT COUNT(*) AS count FROM sessions")).toEqual([{ count: 0 }]);
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
    expect(
      rows(`SELECT wallets.account_id, seq, json_extract(state, '$.used') AS used,
              (SELECT SUM(amount) FROM wallet_lines WHERE kind = 'finish' AND account_id = wallets.account_id) AS charged,
              (SELECT MAX(seq) FROM wallet_lines WHERE account_id = wallets.account_id) AS last FROM wallets ORDER BY 1`).every(
        (row) => row.used === row.charged && row.seq === row.last,
      ),
    ).toBe(true);
    expect(rows(SCHEMA)).toEqual(schema);
    expect(() => rows("INSERT INTO wallet_lines (account_id, seq, kind, at, day, amount, hold_id, service) VALUES ('acc_ann', 999, 'hold', 1, 99999, 5, 99, 'Speaking')")).toThrow("desk:STOPPED");
    await expect(script.restoreFrom(tools(), { from: backup.folder }, () => placeAt("back"), [])).rejects.toThrow("There is a database with accounts in it");
    await expect(script.restoreFrom(tools(), { from: "yesterday" }, () => placeAt("back"), [])).rejects.toThrow("needs the name of a copy");
  }, 180_000);

  test("stops everything within a minute with one command, and lets it go on only after a yes", async () => {
    const where = placeAt("back");
    await script.goOn(tools("no"), where);
    expect(rows("SELECT stopped FROM desk")).toEqual([{ stopped: 1 }]);
    await script.goOn(tools("go on"), where);
    expect(rows("SELECT stopped FROM desk")).toEqual([{ stopped: 0 }]);
    const began = Date.now();
    script.stop(tools(), where);
    expect(Date.now() - began).toBeLessThan(60_000);
    expect(rows("SELECT stopped, speaking_open FROM desk")).toEqual([{ stopped: 1, speaking_open: 1 }]);
    await script.goOn(tools("go on"), where);
  }, 180_000);

  test("goes back in time without bringing back what people deleted, and keeps who came since then", async () => {
    const [then, today] = [path.join(home, "then"), path.join(home, "back")];
    const before = String(now - 2 * HOUR);
    rows(`INSERT INTO line (email, joined_at) VALUES ('stays@example.com', ${before}), ('leaves@example.com', ${before}); INSERT INTO never_call (number_hash, added_at) VALUES ('old', ${before})`);
    fs.cpSync(today, then, { recursive: true });
    const later = now - 60;
    rows(
      [
        `UPDATE accounts SET email = NULL, closed_at = ${String(later)}, email_mark = 'mark' WHERE id = 'acc_ben'`,
        `UPDATE voices SET name = '', removed_at = ${String(later)} WHERE account_id = 'acc_ben'`,
        `UPDATE api_keys SET removed_at = ${String(later)} WHERE id = 'key_acc_ann'`,
        `INSERT INTO accounts (id, email, created_at) VALUES ('acc_new', 'ben@example.com', ${String(later)})`,
        `INSERT INTO projects (id, account_id, name, created_at) VALUES ('prj_new', 'acc_new', 'It''s new', ${String(later)})`,
        `INSERT INTO voices (id, account_id, name, provider_voice_id, sentence_id, consent_sentence, consent_at, created_at) VALUES ('vce_new', 'acc_new', 'Me', 'new', 'new', 'Yes', 1, ${String(later)})`,
        `INSERT INTO wallet_lines (account_id, seq, kind, at, day, amount, hold_id) VALUES ('acc_ann', 500, 'finish', ${String(later)}, 1, 1230000, 77)`,
        `UPDATE wallets SET state = '{"damaged":true}'`,
        "DELETE FROM line WHERE email = 'leaves@example.com'",
        `INSERT INTO line (email, joined_at) VALUES ('it''s.new@example.com', ${String(later)})`,
        `INSERT INTO never_call (number_hash, added_at) VALUES ('new', ${String(later)})`,
      ].join(";"),
    );
    said.length = 0;
    const travel = () => {
      fs.rmSync(today, { recursive: true, force: true });
      fs.cpSync(then, today, { recursive: true });
      return "the-bookmark-before";
    };
    const at = new Date((now - HOUR) * 1000).toISOString();
    expect(await script.restoreAt({ ...tools(), travel }, { at }, placeAt("back"))).toBe(true);
    expect(rows("SELECT id, email, closed_at AS closed FROM accounts ORDER BY id")).toEqual([
      { id: "acc_ann", email: "ann@example.com", closed: null },
      { id: "acc_ben", email: null, closed: later },
      { id: "acc_new", email: "ben@example.com", closed: null },
      { id: "acc_odd", email: "odd@example.com", closed: null },
    ]);
    expect(rows("SELECT id FROM voices WHERE removed_at IS NULL ORDER BY id")).toEqual([{ id: "vce_acc_ann" }, { id: "vce_acc_odd" }, { id: "vce_new" }]);
    expect(rows("SELECT id FROM api_keys WHERE removed_at IS NULL ORDER BY id")).toEqual([{ id: "key_acc_ben" }, { id: "key_acc_odd" }]);
    expect(rows("SELECT COUNT(*) AS count FROM wallets WHERE json_extract(state, '$.damaged') IS NULL")).toEqual([{ count: 3 }]);
    expect(rows("SELECT email FROM line ORDER BY email")).toEqual([{ email: "it's.new@example.com" }, { email: "stays@example.com" }]);
    expect(rows("SELECT number_hash AS number FROM never_call ORDER BY 1")).toEqual([{ number: "new" }, { number: "old" }]);
    expect(rows("SELECT stopped FROM desk")).toEqual([{ stopped: 1 }]);
    expect(rows("SELECT compared_day AS day FROM stripe_state")).toEqual([{ day: 0 }]);
    const words = said.join("\n");
    for (const line of ["accounts closed since then: 1. They stay closed.", "voices removed since then: 1.", "keys removed since then: 1.", "new accounts since then: 1. They are kept.", "new numbers that are never called again since then: 1. They are kept.", "Customers used $1.23 since then.", "--bookmark=the-bookmark-before"]) {
      expect(words).toContain(line);
    }
    for (const wrong of ["yesterday", "2026-01-01", new Date(Date.now() + 60_000).toISOString(), "2020-01-01T00:00:00Z"]) {
      await expect(script.restoreAt(tools(), { at: wrong }, placeAt("back"))).rejects.toThrow("--at needs a moment");
    }
  }, 180_000);
});

describe("Going back to the version before", () => {
  const v = (id: string, tag?: string): Online => ({ id, at: `at-${id}`, tag });

  test("skips what only changed a key, finds the last state of the code before, and never goes forward to the broken one", () => {
    const before = (...online: readonly Online[]) => script.versionBefore(online)?.before.id;
    expect(before(v("1", "a"), v("2", "b"))).toBe("1");
    expect(before(v("1", "a"), v("1-key"), v("2", "b"), v("2-key"))).toBe("1-key");
    expect(before(v("1", "a"), v("1-key"), v("2", "b"), v("2-key"), v("3", "b"))).toBe("1-key");
    expect(before(v("1", "a"), v("2", "b"), v("1", "a"))).toBeUndefined();
    expect(before(v("0", "z"), v("1", "a"), v("1-key"), v("2", "b"), v("1-key"))).toBe("0");
    expect(before(v("1", "a"))).toBeUndefined();
    expect(before()).toBeUndefined();
    expect(script.versionBefore([v("1", "a"), v("2", "b"), v("2-key")])).toMatchObject({ live: { tag: "b" }, before: { tag: "a" }, published: "at-2" });
  });

  function rehearse(typed: string) {
    const did: string[] = [];
    const said: string[] = [];
    const deployments = [["v1", "a"], ["v2", "b"]].map(([id], at) => ({ created_on: `2027-01-0${String(at + 1)}T00:00:00Z`, versions: [{ version_id: id, percentage: 100 }] }));
    const bindings = [
      ["CLOUD_PUBLIC_URL", "plain_text", "https://blueboxphone.com"], ["CLOUD_OWNER_EMAIL", "plain_text", "me@example.com"], ["CLOUD_MAIL_FROM", "plain_text", "codes@example.com"],
      ["CLOUD_VOICE_KIND", "plain_text", "cartesia"], ["CLOUD_VOICE_API", "plain_text", "https://api.cartesia.ai"], ["CLOUD_BRAIN_KIND", "plain_text", "cloudflare"], ["STRIPE_SECRET_KEY", "secret_text"], ["AI", "ai"], ["BACKUP", "r2_bucket"],
    ].map(([name, type, text]) => ({ name, type, ...(text === undefined ? {} : { text }) }));
    const tools: Tools = {
      wrangler: (args) => {
        did.push(args.join(" "));
        if (args[0] === "deployments") return JSON.stringify(deployments);
        if (args[1] === "list") return JSON.stringify([{ id: "v1", annotations: { "workers/tag": "a" } }, { id: "v2", annotations: { "workers/tag": "b" } }]);
        return args[1] === "view" ? JSON.stringify({ resources: { bindings } }) : "";
      },
      ask: () => Promise.resolve(typed),
      say: (text) => said.push(text),
      look: () => Promise.resolve({ signupsOpen: true, items: [], prices: [] }),
      writeConfig: (choices) => `config for ${String(choices.shows)}`,
    };
    return { did, said, tools };
  }

  test("asks first, changes only the code, and says how to undo damage to the data", async () => {
    const unsure = rehearse("yes");
    expect(await script.goBack(unsure.tools)).toBe(false);
    expect(unsure.did.some((line) => line.startsWith("rollback"))).toBe(false);
    const sure = rehearse("back");
    expect(await script.goBack(sure.tools)).toBe(true);
    expect(sure.did.at(-1)).toBe("rollback v1 --name bluebox-cloud --yes --message Back from b");
    expect(sure.did.some((line) => line.startsWith("d1"))).toBe(false);
    expect(sure.said.at(-1)).toContain("restore --at 2027-01-02T00:00:00Z");
    expect(sure.said.join("\n")).toContain("The older version is online. Open now: sign-ups.");
  });

  test("shows the older website again, and keeps the door for Stripe open", async () => {
    const { did, tools } = rehearse("old site");
    expect(await script.showOldSite(tools, { owner: "me@example.com" })).toBe(true);
    expect(did).toEqual(["triggers deploy --config config for /stripe/*", "delete --name bluebox-www --force"]);
  });

  test("names each secret that is missing, and never asks for its value", () => {
    const { did, said, tools } = rehearse("");
    expect(script.check(tools).map(({ door }) => door)).toEqual(["Speaking", "Selling", "Help for customers", "Never call again", "Finding a number"]);
    expect(did).toEqual(["deployments list --name bluebox-cloud --json", "versions view v2 --name bluebox-cloud --json"]);
    expect(said.join("\n")).toContain("CLOUD_VOICE_KEY: in apps/cloud: npx wrangler secret put CLOUD_VOICE_KEY --name bluebox-cloud");
    expect(said.join("\n")).not.toContain("STRIPE_SECRET_KEY:");
  });
});
