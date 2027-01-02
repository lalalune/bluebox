// spec/cloud/watch.md, "Story: Know when something is wrong without looking / Every day the whole database is copied to another store, and the last whole copy is never deleted"
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { unstable_splitSqlQuery } from "wrangler";

const CLOUD = path.resolve(import.meta.dirname, "..");
const WRANGLER = path.join(CLOUD, "node_modules/wrangler/bin/wrangler.js");
const ONLY_ADDS = /^(?:CREATE (?:TABLE|INDEX|UNIQUE INDEX|TRIGGER|VIRTUAL TABLE)|INSERT INTO|DROP TRIGGER|ALTER TABLE \w+ ADD COLUMN)\s/;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-migrations-"));

afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

function d1(...args: readonly string[]): string {
  const run = spawnSync(process.execPath, [WRANGLER, "d1", ...args, "--local", "--persist-to", home], {
    cwd: CLOUD,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
  });
  if (run.status !== 0) throw new Error(`${run.stdout}\n${run.stderr}`);
  return run.stdout;
}

const filesIn = (folder: string) => fs.readdirSync(path.join(CLOUD, folder)).filter((name) => name.endsWith(".sql")).sort();
const ask = (database: string, command: string) =>
  (JSON.parse(d1("execute", database, "--json", "--command", command)) as { readonly results: readonly Record<string, unknown>[] }[]).flatMap(({ results }) => results);

describe("Every change to the database", () => {
  beforeAll(() => {
    d1("migrations", "apply", "DB");
    d1("migrations", "apply", "PLACES");
  }, 120_000);

  test("runs in order on an empty database, once, and leaves a service that is closed", () => {
    for (const [database, folder] of [
      ["DB", "migrations"],
      ["PLACES", "places"],
    ] as const) {
      expect(ask(database, "SELECT name FROM d1_migrations ORDER BY id").map(({ name }) => name)).toEqual(filesIn(folder));
      expect(d1("migrations", "apply", database)).toContain("No migrations to apply");
    }
    expect(ask("DB", "SELECT stopped, signups_open, links_open, speaking_open, listening_open, free_open, calls_open, day_limit, free_limit FROM desk")).toEqual([
      { stopped: 0, signups_open: 0, links_open: 0, speaking_open: 0, listening_open: 0, free_open: 0, calls_open: 0, day_limit: 200_000_000, free_limit: 10_000_000 },
    ]);
    expect(ask("DB", "PRAGMA foreign_key_check")).toEqual([]);
    expect(ask("PLACES", "SELECT COUNT(*) AS count FROM states")).toEqual([{ count: 51 }]);
  }, 120_000);

  test("only adds something, so that the version before still works with the database after it", () => {
    const numbers = filesIn("migrations").map((name) => Number(name.slice(0, 4)));
    expect(numbers).toEqual(numbers.map((_, at) => at + 1));
    for (const file of filesIn("migrations")) {
      const made = new Set<string>();
      for (const statement of unstable_splitSqlQuery(fs.readFileSync(path.join(CLOUD, "migrations", file), "utf8"))) {
        expect(statement, file).toMatch(ONLY_ADDS);
        const [, table] = /^CREATE TABLE (\w+)/.exec(statement) ?? [];
        if (table !== undefined) made.add(table);
        const [, filled] = /^INSERT INTO (\w+)/.exec(statement) ?? [];
        if (filled !== undefined) expect(made, `${file} fills a table that an older version already uses`).toContain(filled);
        if (/ADD COLUMN/.test(statement) && /NOT NULL/.test(statement)) expect(statement, file).toContain("DEFAULT");
      }
    }
  });
});
