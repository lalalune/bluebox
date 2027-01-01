import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { Effect, Schedule } from "effect";
import { BrokenList, footerLength, readColumn, readFooter } from "./parquet.mjs";

export const STORE = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com";
export const CATALOG = "https://stac.overturemaps.org";
export const AMERICA = [-180, 18, -66, 72];
const RELEASE = /^\d{4}-\d{2}-\d{2}\.\d+$/;
const MORE_TRIES = 4;
const FIRST_PAUSE = "1 second";
const MOST_GAP = 32_768;
const SIDE_BY_SIDE = 6;
const LONGEST_ANSWER = "2 minutes";
const END = 8;

const COLUMNS = {
  name: "names.primary",
  sure: "confidence",
  status: "operating_status",
  basic: "basic_category",
  kinds: "taxonomy.hierarchy.list.element",
  phones: "phones.list.element",
  streets: "addresses.list.element.freeform",
  towns: "addresses.list.element.locality",
  states: "addresses.list.element.region",
  zips: "addresses.list.element.postcode",
  countries: "addresses.list.element.country",
  sources: "sources.list.element.dataset",
  licenses: "sources.list.element.license",
  lon: "bbox.xmin",
  lat: "bbox.ymin",
};

async function askOnce(url, range, get, signal) {
  const response = await get(url, { headers: range === undefined ? {} : { range: `bytes=${range[0]}-${range[1] - 1}` }, signal });
  if (response.status !== (range === undefined ? 200 : 206)) throw new Error(`${url} answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (range !== undefined && bytes.length !== range[1] - range[0]) throw new Error(`${url} answered with too little`);
  return bytes;
}

function ask(url, range, { get, firstPause = FIRST_PAUSE }) {
  const once = Effect.tryPromise({ try: (signal) => askOnce(url, range, get, signal), catch: (error) => error });
  return Effect.runPromise(once.pipe(Effect.timeout(LONGEST_ANSWER), Effect.retry({ times: MORE_TRIES, schedule: Schedule.exponential(firstPause) })));
}

function keep(file, bytes) {
  fs.writeFileSync(`${file}.part`, bytes);
  fs.renameSync(`${file}.part`, file);
}

function touches([west, south, east, north], [left, bottom, right, top]) {
  return left <= east && right >= west && bottom <= north && top >= south;
}

export async function newestRelease({ store = STORE, get = globalThis.fetch, firstPause } = {}) {
  const listed = (await ask(`${store}/?list-type=2&prefix=release/&delimiter=/`, undefined, { get, firstPause })).toString();
  const releases = [...listed.matchAll(/<Prefix>release\/([^<]+)\/<\/Prefix>/g)].map(([, name]) => name).filter((name) => RELEASE.test(name));
  if (releases.length === 0) throw new BrokenList("Overture shows no release.");
  return releases.sort().at(-1);
}

export async function openRelease(release, { folder, region, store = STORE, catalog = CATALOG, get = globalThis.fetch, firstPause }) {
  const how = { get, firstPause };
  if (!RELEASE.test(release)) throw new Error("A release looks like 2026-12-16.0");
  const box = region ?? AMERICA;
  const raw = path.join(folder, "raw");
  fs.mkdirSync(raw, { recursive: true });
  const cached = async (name, load) => {
    const file = path.join(raw, name);
    if (!fs.existsSync(file)) keep(file, await load());
    return fs.readFileSync(file);
  };
  const listing = (
    await cached("files.xml", () => ask(`${store}/?list-type=2&prefix=release/${release}/theme=places/type=place/`, undefined, how))
  ).toString();
  if (listing.includes("<IsTruncated>true")) throw new BrokenList("The release has more files than this loader reads.");
  const files = [...listing.matchAll(/<Key>([^<]*\/part-(\d+)-[^<]*\.parquet)<\/Key>.*?<Size>(\d+)<\/Size>/gs)].map(([, key, number, size]) => ({
    key,
    number: Number(number),
    size: Number(size),
  }));
  if (files.length === 0) throw new BrokenList(`Overture has no places for ${release}.`);
  const groups = [];
  for (const { key, number, size } of files) {
    const id = String(number).padStart(5, "0");
    const { bbox } = JSON.parse(await cached(`${id}.json`, () => ask(`${catalog}/${release}/places/place/${id}/${id}.json`, undefined, how)));
    if (!touches(box, bbox)) continue;
    const footer = await cached(`${id}.footer`, async () => {
      const length = footerLength(await ask(`${store}/${key}`, [size - END, size], how));
      return ask(`${store}/${key}`, [size - END - length, size - END], how);
    });
    for (const [at, { rows, columns }] of readFooter(footer).groups.entries()) {
      const wanted = Object.fromEntries(
        Object.entries(COLUMNS).map(([short, long]) => {
          const column = columns.get(long);
          if (column === undefined) throw new BrokenList(`The column ${long} is gone. The loader must be changed before this release can be read.`);
          return [short, column];
        }),
      );
      if (!mayHold(wanted, box)) continue;
      const pieces = piecesOf(Object.values(wanted));
      groups.push({ id: `${id}-${String(at).padStart(4, "0")}`, url: `${store}/${key}`, order: number * 10_000 + at, rows, wanted, pieces, size: sizeOf(pieces), nulls: wanted.phones.nulls ?? 0 });
    }
  }
  return { release, folder: raw, box, groups, how };
}

function mayHold({ lon, lat, countries }, box) {
  const from = (bytes, otherwise) => (bytes?.length === END ? bytes.readDoubleLE() : otherwise);
  const inside = touches(box, [from(lon.lowest, -Infinity), from(lat.lowest, -Infinity), from(lon.highest, Infinity), from(lat.highest, Infinity)]);
  const first = countries.lowest?.toString() ?? "";
  const last = countries.highest?.toString() ?? "ZZ";
  return inside && first <= "US" && last >= "US";
}

function piecesOf(columns) {
  const pieces = [];
  for (const { start, end } of columns.toSorted((one, other) => one.start - other.start)) {
    const last = pieces.at(-1);
    if (last !== undefined && start - last[1] <= MOST_GAP) last[1] = Math.max(last[1], end);
    else pieces.push([start, end]);
  }
  return pieces;
}

function sizeOf(pieces) {
  return pieces.reduce((sum, [start, end]) => sum + end - start, 0);
}

function fileOf({ folder }, { id }) {
  return path.join(folder, `${id}.bin`);
}

export function isHere(open, group) {
  const file = fileOf(open, group);
  return fs.existsSync(file) && fs.statSync(file).size === group.size;
}

export async function fetchGroups(open, say = () => {}) {
  const missing = open.groups.filter((group) => !isHere(open, group));
  let done = 0;
  const worker = async () => {
    for (let group = missing.shift(); group !== undefined; group = missing.shift()) {
      const parts = await Promise.all(group.pieces.map((piece) => ask(group.url, piece, open.how)));
      keep(fileOf(open, group), Buffer.concat(parts));
      done += group.size;
      say(done);
    }
  };
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, worker));
  return done;
}

export function readGroup(open, group) {
  const bytes = fs.readFileSync(fileOf(open, group));
  if (bytes.length !== group.size) throw new BrokenList(`${group.id} is not complete.`);
  const starts = group.pieces.map((_, at) => sizeOf(group.pieces.slice(0, at)));
  const read = ({ start, end, ...column }) => {
    const at = group.pieces.findIndex(([from, until]) => from <= start && until >= end);
    const offset = starts[at] + start - group.pieces[at][0];
    return readColumn(bytes.subarray(offset, offset + end - start), column);
  };
  const columns = Object.fromEntries(Object.entries(group.wanted).map(([short, column]) => [short, read(column)]));
  for (const [short, values] of Object.entries(columns)) {
    if (values.length !== group.rows) throw new BrokenList(`${group.id} has ${values.length} of ${group.rows} rows in ${short}.`);
  }
  return columns;
}
