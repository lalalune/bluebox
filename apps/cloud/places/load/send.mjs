import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { listMayOpen } from "../../gen/cloud__find.ts";

const NAME = /^bluebox-places-[a-z0-9-]+$/;

export function databaseOf(release) {
  return `bluebox-places-${release.replace(/\.\d+$/, "")}`;
}

export function markOf(list) {
  return createHash("sha256").update(JSON.stringify(list.files)).digest("hex");
}

function readState(folder, list) {
  const file = path.join(folder, "sent.json");
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { mark: markOf(list), sent: {} };
  if (state.mark !== markOf(list)) throw new Error("Another version of this list was sent already. Delete that database at Cloudflare and the file sent.json, then send again.");
  return {
    state,
    save: () => {
      fs.writeFileSync(`${file}.part`, JSON.stringify(state, null, 2));
      fs.renameSync(`${file}.part`, file);
    },
  };
}

function ask(wrangler, target, sql) {
  const [{ results, success }] = JSON.parse(wrangler(["d1", "execute", ...target, "--json", "--command", sql]));
  if (success === false) throw new Error("Cloudflare did not answer the question.");
  return results;
}

function mustBeChecked(list) {
  if (list.checked?.mark !== markOf(list) || list.checked.wrong.length > 0) throw new Error("This list has not passed its check. Run the step check first.");
}

function arrivedOf(wrangler, target, { table, first, last, rows }) {
  if (rows === 0) return 0;
  const where = table === "words" ? "" : ` WHERE id BETWEEN ${first} AND ${last}`;
  return ask(wrangler, target, `SELECT count(*) AS arrived FROM ${table}${where}`)[0].arrived;
}

export function sendList({ folder, list, wrangler, target, say = () => {} }) {
  mustBeChecked(list);
  const { state, save } = readState(folder, list);
  for (const file of list.files) {
    if (state.sent[file.name] !== undefined) continue;
    const isThere = file.table === "tables" && ask(wrangler, target, "SELECT count(*) AS tables FROM sqlite_master WHERE name = 'place_words'")[0].tables > 0;
    if (!isThere) wrangler(["d1", "execute", ...target, "--yes", "--file", path.join(folder, "sql", file.name)]);
    const arrived = file.table === "tables" ? 0 : arrivedOf(wrangler, target, file);
    if (file.table !== "tables" && arrived !== file.rows) throw new Error(`${file.name}: ${arrived} of ${file.rows} rows arrived. Run the step send again.`);
    state.sent[file.name] = arrived;
    save();
    say(Object.keys(state.sent).length, list.files.length);
  }
  return state;
}

// spec/cloud/find.md, "Story: Find a business's number / The list is one month of Overture, and a broken or half loaded one never opens"
export function openList({ folder, list, before, wrangler, target, now = Date.now() }) {
  mustBeChecked(list);
  if (list.region !== null) throw new Error("This is only a small region. It never opens.");
  const { state } = readState(folder, list);
  const arrived = list.files.filter(({ table }) => table === "places").reduce((sum, { name }) => sum + (state.sent[name] ?? 0), 0);
  const isComplete = list.files.every(({ name }) => state.sent[name] !== undefined);
  if (!isComplete || !listMayOpen(list.places, Math.min(...Object.values(list.states)), arrived, before?.places ?? 0)) throw new Error("The list is not complete, so it stays closed. Run the step send again.");
  ask(wrangler, target, `INSERT OR IGNORE INTO list (id, release, loaded_at) VALUES (1, '${list.release}', ${now})`);
  if (ask(wrangler, target, "SELECT release FROM list WHERE id = 1")[0]?.release !== list.release) throw new Error("The list did not open.");
}

export function closeList({ wrangler, target }) {
  ask(wrangler, target, "DELETE FROM list");
  if (ask(wrangler, target, "SELECT release FROM list WHERE id = 1").length > 0) throw new Error("The list did not close.");
}

export function makeDatabase({ wrangler, name }) {
  if (!NAME.test(name)) throw new Error("The name of the database must begin with bluebox-places-");
  const known = () => JSON.parse(wrangler(["d1", "list", "--json"])).find((database) => database.name === name)?.uuid;
  const there = known();
  if (there !== undefined) return there;
  wrangler(["d1", "create", name]);
  const made = known();
  if (made === undefined) throw new Error("The new database cannot be found. Run this again.");
  return made;
}
