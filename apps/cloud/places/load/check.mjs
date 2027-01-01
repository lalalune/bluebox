import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { fewestInAState, fewestPlaces, leastSure, listMayOpen } from "../../gen/cloud__find.ts";
import { offeredNumber } from "../../src/find/offer.ts";
import { lookInList } from "../../src/find/place-list.ts";
import { saidAs } from "../../src/find/words.ts";

const NOTICE = path.join(import.meta.dirname, "NOTICE");
const MOST_BYTES = 9_000_000_000;
const NAMES_TRIED = 300;
const FEWEST_NAMES_FOUND = 0.9;
const WISHES = ["pizza", "dentist", "hotel", "pharmacy", "plumber"];
const FEWEST_WISHES_FOUND = 0.9;
const BIG_TOWNS = 20;
const MUST_KNOW = [
  "Kansas City, Missouri",
  "Kansas City, Kansas",
  "Oklahoma City, Oklahoma",
  "Salt Lake City, Utah",
  "Jersey City, New Jersey",
  "Union City, New Jersey",
  "New York, New York",
  "San Francisco, California",
  "Dayton, Ohio",
  "King of Prussia, Pennsylvania",
  "The Villages, Florida",
  "St. Louis, Missouri",
  "Honolulu, Hawaii",
  "Anchorage, Alaska",
  "Washington, District of Columbia",
  "Union Square, San Francisco, California",
  "Times Square, New York, New York",
];

export function likeD1(db) {
  const prepared = (sql, values) => {
    const statement = db.prepare(sql);
    return {
      all: () => Promise.resolve({ results: statement.all(...values) }),
      first: () => Promise.resolve(statement.get(...values) ?? null),
      run: () => Promise.resolve({ meta: statement.run(...values) }),
      bind: (...given) => prepared(sql, given),
    };
  };
  return { prepare: (sql) => prepared(sql, []), batch: (statements) => Promise.all(statements.map((statement) => statement.all())) };
}

export async function findLike(db, words, place = "", area = "") {
  const view = await lookInList({ PLACES: likeD1(db), CLOUD_FIND_KIND: "overture" }, { words, place, area });
  return typeof view === "string" ? { answer: view, near: "", which: [], places: [] } : view;
}

export function rehearse(folder, list, say = () => {}) {
  const file = path.join(folder, "rehearsal.sqlite");
  for (const each of [file, `${file}-journal`]) fs.rmSync(each, { force: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA page_size = 4096; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -400000;");
  let sent = 0;
  for (const { name, sha256 } of list.files) {
    const sql = fs.readFileSync(path.join(folder, "sql", name));
    if (createHash("sha256").update(sql).digest("hex") !== sha256) throw new Error(`${name} is not the file that was written. Write the files again.`);
    db.exec("BEGIN");
    db.exec(sql.toString());
    db.exec("COMMIT");
    sent += 1;
    say(sent, list.files.length);
  }
  db.prepare("INSERT INTO list (id, release, loaded_at) VALUES (1, ?, ?)").run(list.release, Date.now());
  return db;
}

function licensesMissing(sources) {
  const notice = fs.readFileSync(NOTICE, "utf8").toLowerCase();
  return Object.keys(sources).filter((source) => !notice.includes(source.toLowerCase()));
}

// spec/cloud/find.md, "Story: Find a business's number / The list is one month of Overture, and a broken or half loaded one never opens"
export async function inspect(db, list, before) {
  const wrong = [];
  const one = (sql, ...values) => Object.values(db.prepare(sql).get(...values))[0];
  const arrived = one("SELECT count(*) FROM places");
  const smallestState = Math.min(...Object.values(list.states));
  const searchable = one("SELECT count(*) FROM place_words");
  if (arrived !== list.places || searchable !== list.places) wrong.push(`${arrived} places and ${searchable} searchable ones arrived of ${list.places}.`);
  const areas = Object.values(list.areas).reduce((sum, amount) => sum + amount, 0);
  if (one("SELECT count(*) FROM areas") !== areas) wrong.push("Not all towns arrived.");
  if (one("SELECT count(*) FROM words") !== list.words) wrong.push("Not all words arrived.");
  if (one("SELECT count(*) FROM places WHERE sure < ?", leastSure) > 0) wrong.push("Places that are too doubtful are in the list.");
  let notOffered = 0;
  for (const place of db.prepare("SELECT name, kind, phone FROM places").iterate()) if (offeredNumber(place) !== place.phone) notOffered += 1;
  if (notOffered > 0) wrong.push(`${notOffered} numbers may not be offered.`);
  const bytes = one("PRAGMA page_count") * one("PRAGMA page_size");
  if (bytes > MOST_BYTES) wrong.push(`The database has ${bytes} bytes. One at Cloudflare holds at most 10 GB.`);
  const unread = licensesMissing(list.sources);
  if (unread.length > 0) wrong.push(`New suppliers: ${unread.join(", ")}. Read their license and write them into NOTICE.`);

  const lost = [];
  const names = db.prepare("SELECT id, name, town, state, phone FROM places WHERE id % ? = 0 AND town <> '' LIMIT ?").all(Math.max(1, Math.floor(list.places / NAMES_TRIED)), NAMES_TRIED);
  for (const { name, town, state, phone } of names) {
    const { places } = await findLike(db, name, `${town}, ${state}`);
    if (!places.some((place) => place.phone === phone || place.name === name)) lost.push(`${name}, ${town}`);
  }
  const namesFound = names.length === 0 ? 0 : 1 - lost.length / names.length;
  if (namesFound < FEWEST_NAMES_FOUND) wrong.push(`Only ${Math.round(namesFound * 100)} of 100 places are found by their own name.`);

  const towns = db.prepare("SELECT name, state FROM areas WHERE is_town = 1 AND name GLOB '[A-Z]*' ORDER BY size DESC LIMIT ?").all(BIG_TOWNS);
  const tries = towns.flatMap(({ name, state }) => WISHES.map((wish) => [wish, `${name}, ${state}`]));
  const empty = [];
  let slowest = 0;
  for (const [wish, town] of tries) {
    const start = performance.now();
    const { places } = await findLike(db, wish, town);
    slowest = Math.max(slowest, performance.now() - start);
    if (places.length === 0) empty.push(`${wish} in ${town}`);
  }
  if (tries.length === 0 || empty.length > tries.length * (1 - FEWEST_WISHES_FOUND)) wrong.push(`Nothing is found for ${empty.slice(0, 5).join(", ")}.`);

  if (list.region === null) {
    for (const place of MUST_KNOW) {
      const { near } = await findLike(db, "pizza", place);
      const [asked, understood] = [place.split(", "), near.split(", ")];
      if (saidAs(asked[0]) !== saidAs(understood[0]) || asked.at(-1) !== understood.at(-1)) wrong.push(`${place} is not known.`);
    }
    if (!listMayOpen(list.places, smallestState, arrived, before?.places ?? 0)) {
      wrong.push(
        `The list has ${list.places} places, ${smallestState} in the smallest state, and the month before had ${before?.places ?? "no known number"}. At least ${fewestPlaces} and ${fewestInAState} are needed, and no big jump.`,
      );
    }
    for (const [state, amount] of Object.entries(before?.states ?? {})) if ((list.states[state] ?? 0) * 2 < amount) wrong.push(`${state} lost more than half of its places.`);
  }
  return { wrong, bytes, namesFound, lost: lost.slice(0, 20), empty: empty.slice(0, 20), slowest: Math.round(slowest) };
}
