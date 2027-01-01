import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { saidAs } from "../../src/find/words.ts";
import { STATES } from "./rules.mjs";
import { tally } from "./stage.mjs";

const TABLES = path.resolve(import.meta.dirname, "..");
const LONGEST_STATEMENT = 90_000;
const PLACES_A_FILE = 100_000;
const FEWEST_USES = 3;

const MIGRATIONS = "CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);\n";

const text = (value) => `'${value.replaceAll("\0", "").replaceAll("'", "''")}'`;
const degrees = (value) => value.toFixed(5).replace(/0+$/, "").replace(/\.$/, "");

class Files {
  constructor(folder) {
    this.folder = folder;
    this.all = [];
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
  }

  start(table, columns) {
    this.end();
    const name = `${String(this.all.length).padStart(4, "0")}-${table}.sql`;
    this.now = { name, table, rows: 0, first: null, last: null, bytes: 0, hash: createHash("sha256"), out: fs.openSync(path.join(this.folder, name), "w"), head: `INSERT OR IGNORE INTO ${table} (${columns}) VALUES\n`, values: [], length: 0 };
  }

  raw(sql) {
    const bytes = Buffer.from(sql);
    fs.writeSync(this.now.out, bytes);
    this.now.hash.update(bytes);
    this.now.bytes += bytes.length;
  }

  flush() {
    if (this.now.values.length > 0) this.raw(`${this.now.head}${this.now.values.join(",\n")};\n`);
    this.now.values = [];
    this.now.length = 0;
  }

  row(id, values) {
    const written = `(${values.join(",")})`;
    const length = Buffer.byteLength(written) + 2;
    if (this.now.length + length + this.now.head.length > LONGEST_STATEMENT) this.flush();
    this.now.values.push(written);
    this.now.length += length;
    this.now.rows += 1;
    this.now.first ??= id;
    this.now.last = id;
  }

  end() {
    if (this.now === undefined) return;
    this.flush();
    const { name, table, rows, first, last, bytes, hash, out } = this.now;
    fs.closeSync(out);
    this.all.push({ name, table, rows, first, last, bytes, sha256: hash.digest("hex") });
    this.now = undefined;
  }
}

export function tablesOfTheList() {
  const names = fs
    .readdirSync(TABLES)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const tables = names.map((name) => fs.readFileSync(path.join(TABLES, name), "utf8"));
  return `${tables.join("\n")}\n${MIGRATIONS}INSERT INTO d1_migrations (name) VALUES ${names.map((name) => `(${text(name)})`).join(", ")};\n`;
}

export function writeFiles(db, { folder, release, region }) {
  const files = new Files(path.join(folder, "sql"));
  const words = new Map();
  const kindWords = new Set();
  const use = (word, amount) => words.set(word, (words.get(word) ?? 0) + amount);
  files.start("tables", "");
  files.raw(tablesOfTheList());

  files.start("areas", "id, name, said, town, state, is_town, size, lat, lon");
  const areas = { town: 0, zip: 0, neighborhood: 0, sight: 0 };
  let id = 0;
  for (const { what, name, town, state, size, lat, lon } of db.prepare("SELECT * FROM areas ORDER BY id").iterate()) {
    const said = saidAs(name);
    if (said === "") continue;
    id += 1;
    areas[what] += 1;
    files.row(id, [id, text(name), text(said), text(town), text(state), what === "town" || what === "zip" ? 1 : 0, size, degrees(lat), degrees(lon)]);
  }

  const states = Object.fromEntries(STATES.map((state) => [state, 0]));
  const kinds = new Map();
  let places = 0;
  for (const row of db.prepare("SELECT name, kind, street, town, state, phone, sure, lat, lon FROM found WHERE why_out IS NULL ORDER BY id").iterate()) {
    const { name, kind, street, town, state, phone, sure, lat, lon } = row;
    const said = saidAs(name);
    if (said === "") continue;
    if (places % PLACES_A_FILE === 0) files.start("places", "id, name, said, kind, street, town, state, phone, sure, lat, lon");
    places += 1;
    states[state] += 1;
    for (const word of new Set(said.split(" "))) use(word, 1);
    if (kind !== "") kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    files.row(places, [places, text(name), text(said), text(kind), text(street), text(town), text(state), text(phone), sure, degrees(lat), degrees(lon)]);
  }
  for (const [kind, amount] of kinds) {
    for (const word of new Set(saidAs(kind).split(" "))) {
      use(word, amount);
      kindWords.add(word);
    }
  }

  files.start("words", "word, uses, is_kind");
  let known = 0;
  for (const [word, uses] of words) {
    if (uses < FEWEST_USES && !kindWords.has(word)) continue;
    known += 1;
    files.row(known, [text(word), uses, kindWords.has(word) ? 1 : 0]);
  }
  files.end();

  const about = { release, region: region ?? null, places, areas, words: known, states, ...tally(db), files: files.all };
  fs.writeFileSync(path.join(folder, "list.json"), `${JSON.stringify(about, null, 2)}\n`);
  return about;
}
