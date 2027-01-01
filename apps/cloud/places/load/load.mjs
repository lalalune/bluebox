import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { parseArgs } from "node:util";
import { normalizePhoneNumber } from "@bluebox/core";
import { findAreas } from "./areas.mjs";
import { inspect, rehearse } from "./check.mjs";
import { fetchGroups, isHere, newestRelease, openRelease } from "./release.mjs";
import { closeList, databaseOf, makeDatabase, markOf, openList, sendList } from "./send.mjs";
import { inOneGo, openStage, sortOut, takeGroup } from "./stage.mjs";
import { writeFiles } from "./write.mjs";

const CLOUD = path.resolve(import.meta.dirname, "../..");
const USAGE = `node apps/cloud/places/load/load.mjs STEP --folder DIR [--release 2026-12-16.0] [--region west,south,east,north]
  plan    Says how much would be read. Reads only the index of the files.
  read    Reads the needed columns. Can be stopped and started again.
  sort    Leaves out what does not belong in the list, finds towns, ZIP codes and squares, and writes the files for Cloudflare.
  check   Loads the files into a database on this computer and tries it. A broken list is refused.
  send    Makes a new database at Cloudflare and sends the files. Asks first. Can be stopped and started again.
  open    Opens the new database after everything arrived. The old one stays as it is.
  close   Closes it again. The next publish then connects the month before.
  --local     With send: into the pretend Cloudflare on this computer.
  --database  With send and open: another name than bluebox-places-YYYY-MM-DD.
  --region is only for trying. Such a list never opens.
A file unwanted.txt in DIR, one number in each line, keeps numbers out whose owner asked for it. It counts for every month.`;
const ROWS_WRITTEN_A_PLACE = 2.5;

const say = (text) => process.stdout.write(`${text}\n`);
const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

function progress(what, all) {
  let last = Date.now();
  return (done) => {
    if (Date.now() - last < 5_000 && done !== all) return;
    last = Date.now();
    say(`${what}: ${Math.floor((done / Math.max(1, all)) * 100)}%`);
  };
}

function runWrangler(args) {
  const command = path.join(CLOUD, "node_modules/.bin/wrangler");
  const done = spawnSync(command, args, { cwd: CLOUD, encoding: "utf8", maxBuffer: 1e9, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"] });
  if (done.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} did not work:\n${`${done.stdout}${done.stderr}`.slice(-2_000)}`);
  return done.stdout;
}

function listIn(folder) {
  const file = path.join(folder, "list.json");
  if (!fs.existsSync(file)) throw new Error("There is no list yet. Run the steps read and sort first.");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function keepList(folder, list) {
  fs.writeFileSync(path.join(folder, "list.json"), `${JSON.stringify(list, null, 2)}\n`);
}

function unwantedIn(home) {
  const file = path.join(home, "unwanted.txt");
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split("\n").filter((line) => line.trim() !== "");
  return lines.map((line) => {
    const phone = normalizePhoneNumber(line);
    if (phone === undefined) throw new Error(`"${line}" in unwanted.txt is no phone number.`);
    return phone;
  });
}

function monthBefore(home, release) {
  const older = fs
    .readdirSync(home)
    .filter((name) => name < release && fs.existsSync(path.join(home, name, "list.json")))
    .sort()
    .map((name) => listIn(path.join(home, name)))
    .filter(({ openedAt, region }) => openedAt !== undefined && region === null);
  return older.at(-1);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { folder: { type: "string" }, release: { type: "string" }, region: { type: "string" }, database: { type: "string" }, local: { type: "boolean", default: false } },
  });
  const [step] = positionals;
  if (step === undefined || values.folder === undefined) return say(USAGE);
  const home = path.resolve(values.folder);
  const release = values.release ?? (await newestRelease());
  const folder = path.join(home, release);
  fs.mkdirSync(folder, { recursive: true });
  const region = values.region?.split(",").map(Number);
  if (region !== undefined && (region.length !== 4 || region.some(Number.isNaN))) throw new Error("A region is four numbers: west,south,east,north");

  if (step === "plan" || step === "read" || step === "sort") {
    const open = await openRelease(release, { folder, region });
    const all = open.groups.reduce((sum, { size }) => sum + size, 0);
    const missing = open.groups.filter((group) => !isHere(open, group)).reduce((sum, { size }) => sum + size, 0);
    const rows = open.groups.reduce((sum, group) => sum + group.rows, 0);
    const numbers = open.groups.reduce((sum, group) => sum + group.rows - group.nulls, 0);
    say(`Release ${release}: ${open.groups.length} parts, ${rows} places, ${numbers} of them with a number. ${megabytes(all)} to read, ${megabytes(missing)} still missing.`);
    if (step === "plan") return;
    if (step === "read") {
      await fetchGroups(open, progress("Read", missing));
      return say("Everything is here. Next: sort");
    }
    if (missing > 0) throw new Error("Some parts are missing. Run the step read again.");
    const db = openStage(folder, region);
    const show = progress("Looked at", open.groups.length);
    for (const [at, group] of open.groups.entries()) {
      takeGroup(db, open, group);
      show(at + 1);
    }
    say("Taking out doubles");
    sortOut(db, unwantedIn(home));
    inOneGo(db, () => findAreas(db));
    const list = writeFiles(db, { folder, release, region });
    db.close();
    say(`${list.places} places stay of ${list.rows}. Left out:`);
    for (const [why, amount] of Object.entries(list.leftOut).sort(([, one], [, other]) => other - one)) say(`  ${amount}  ${why}`);
    say(`Towns ${list.areas.town}, ZIP codes ${list.areas.zip}, neighborhoods ${list.areas.neighborhood}, parks, squares and other sights ${list.areas.sight}.`);
    return say(`${list.files.length} files, ${megabytes(list.files.reduce((sum, { bytes }) => sum + bytes, 0))}. Next: check`);
  }

  const list = listIn(folder);
  const before = monthBefore(home, release);
  if (step === "check") {
    if (before === undefined) say("There is no opened list of an earlier month in this folder, so nothing is compared with it.");
    const db = rehearse(folder, list, (done, files) => progress("Loaded", files)(done));
    const result = await inspect(db, list, before);
    db.close();
    keepList(folder, { ...list, checked: { mark: markOf(list), ...result } });
    say(`Database: ${megabytes(result.bytes)}, ${Math.round(result.bytes / Math.max(1, list.places))} bytes a place. ${Math.round(result.namesFound * 100)} of 100 places are found by their own name. The slowest search took ${result.slowest} ms.`);
    if (result.wrong.length > 0) throw new Error(`Refused:\n  ${result.wrong.join("\n  ")}`);
    return say(list.region === null ? "The list is good. Next: send" : "The small region is good. It is only for trying and never opens.");
  }

  const name = values.database ?? databaseOf(release);
  const target = [name, values.local ? "--local" : "--remote"];
  if (step === "send") {
    if (values.local) {
      const config = path.join(folder, "wrangler.json");
      fs.writeFileSync(config, JSON.stringify({ name: "bluebox-places-try", compatibility_date: "2026-11-01", d1_databases: [{ binding: "PLACES", database_name: name, database_id: name }] }));
      target.push("--config", config, "--persist-to", path.join(folder, "pretend"));
    } else {
      if (list.region !== null) throw new Error("This is only a small region. It is not sent.");
      say(`This makes the database ${name} in your Cloudflare account and writes about ${Math.ceil((list.places * ROWS_WRITTEN_A_PLACE) / 1e6)} million rows. The first 50 million rows a month belong to the paid plan, each further million costs $1.`);
      const line = readline.createInterface({ input: process.stdin, output: process.stdout });
      const answer = await line.question('Type "send" to start: ');
      line.close();
      if (answer !== "send") return say("Nothing was sent.");
      makeDatabase({ wrangler: runWrangler, name });
    }
    const files = list.files.length;
    sendList({ folder, list, wrangler: runWrangler, target, say: (done) => say(`Sent ${done} of ${files}`) });
    return say("Everything arrived. Next: open");
  }
  if (step === "open") {
    openList({ folder, list, before, wrangler: runWrangler, target });
    keepList(folder, { ...list, openedAt: new Date().toISOString() });
    return say(`${name} is open. The next publish connects it. Until then the old one answers. Keep the old one for a week, then delete it.`);
  }
  if (step === "close") {
    closeList({ wrangler: runWrangler, target });
    delete list.openedAt;
    keepList(folder, list);
    return say(`${name} is closed. Publish now, so that the month before answers again.`);
  }
  return say(USAGE);
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
