// spec/cloud/find.md, "Story: Find a business's number / The list is one month of Overture, and a broken or half loaded one never opens"
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { FindView } from "@bluebox/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { fewestInAState, fewestPlaces, quiteSure } from "../gen/cloud__find.ts";
import { fakeStore, type FakeRow, type FakeStore } from "./fake-release.ts";

type Row = Readonly<Record<string, string | number | null>>;

interface Database {
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => { readonly all: (...values: readonly (string | number)[]) => readonly Row[] };
  readonly close: () => void;
}

interface Open {
  readonly groups: readonly { readonly id: string; readonly rows: number }[];
}

interface SentFile {
  readonly name: string;
  readonly table: string;
  readonly rows: number;
  readonly first: number | null;
  readonly last: number | null;
}

interface List {
  readonly release: string;
  readonly region: readonly number[] | null;
  readonly places: number;
  readonly rows: number;
  readonly areas: Readonly<Record<string, number>>;
  readonly states: Readonly<Record<string, number>>;
  readonly leftOut: Readonly<Record<string, number>>;
  readonly sources: Readonly<Record<string, number>>;
  readonly files: readonly SentFile[];
  readonly checked?: { readonly mark: string; readonly wrong: readonly string[] };
}

type Wrangler = (args: readonly string[]) => string;
type Sending = { readonly folder: string; readonly list: List; readonly wrangler: Wrangler; readonly target: readonly string[] };

interface Loader {
  readonly newestRelease: (options: { readonly get: typeof fetch }) => Promise<string>;
  readonly openRelease: (release: string, options: { readonly folder: string; readonly region?: readonly number[]; readonly get: typeof fetch; readonly firstPause?: string }) => Promise<Open>;
  readonly fetchGroups: (open: Open) => Promise<number>;
  readonly openStage: (folder: string, region?: readonly number[]) => Database;
  readonly takeGroup: (db: Database, open: Open, group: Open["groups"][number]) => boolean;
  readonly sortOut: (db: Database, unwanted?: readonly string[]) => { readonly kept: number; readonly leftOut: Readonly<Record<string, number>> };
  readonly findAreas: (db: Database) => Readonly<Record<string, number>>;
  readonly writeFiles: (db: Database, options: { readonly folder: string; readonly release: string; readonly region?: readonly number[] }) => List;
  readonly rehearse: (folder: string, list: List) => Database;
  readonly inspect: (db: Database, list: List, before?: Pick<List, "places" | "states">) => Promise<{ readonly wrong: readonly string[] }>;
  readonly findLike: (db: Database, words: string, place?: string, area?: string) => Promise<FindView>;
  readonly newestOpenList: (databases: readonly { readonly name: string; readonly uuid: string }[], wrangler: Wrangler) => { readonly name: string } | undefined;
  readonly closeList: (sending: Pick<Sending, "wrangler" | "target">) => void;
  readonly markOf: (list: List) => string;
  readonly sendList: (sending: Sending) => unknown;
  readonly openList: (sending: Sending & { readonly before?: Pick<List, "places">; readonly now?: number }) => void;
}

const LOADER = path.resolve(import.meta.dirname, "../places/load");
const RELEASE = "2026-12-16.0";
const load = async (name: string) => (await import(pathToFileURL(path.join(LOADER, `${name}.mjs`)).href)) as Partial<Loader>;
const loader = Object.assign({}, ...(await Promise.all(["release", "stage", "areas", "write", "check", "send", "pick"].map(load)))) as Loader;

const phone = (last: number, area = 937) => `+1${String(area)}555${String(last).padStart(4, "0")}`;
const shop = (name: string, last: number, more: Partial<FakeRow> = {}): FakeRow => ({ name, phones: [phone(last)], street: `${String(last)} Main Street`, ...more });
const north = (steps: number) => ({ lat: 39.76 + steps * 0.004 });

const TOWN: readonly FakeRow[] = [
  shop("Luigi's Pizza", 101),
  shop("LUIGI'S PIZZA", 101, { sure: 0.8, street: "101 Main St" }),
  shop("Harbor Bank", 110, north(1)),
  shop("Harbor Bank", 111, north(4)),
  shop("Closed For Good", 120, { status: "permanently_closed" }),
  shop("Closed For Now", 121, { status: "temporarily_closed" }),
  shop("No Number Cafe", 122, { phones: [] }),
  shop("Maple Diner Toronto", 123, { state: "CA-ON", country: "CA", phones: ["+14165550123"] }),
  shop("Party Line", 124, { phones: ["+19005550124"] }),
  shop("Harborview Police Department", 125, { basic: "police_station", kinds: ["community_and_government", "police_station"] }),
  shop("Quick ATM", 126, { basic: "atm" }),
  shop("test-apr25-newloc", 127),
  shop("Freddy Fazbear's Pizza", 128, { phones: ["+17145550128"], sure: 0.77, status: null }),
  shop("Old Doubtful Shop", 129, { sure: 0.6, status: null }),
  shop("Doubtful But Open", 130, { sure: 0.6 }),
  shop("Very Doubtful", 131, { sure: 0.4 }),
  shop("Far Away Phone", 132, { phones: [phone(132, 714)] }),
  shop("Far Away And Unsure", 133, { phones: [phone(133, 714)], sure: 0.8, status: null }),
  shop("Secret Supplier Shop", 134, { sources: [["Somebody", "All rights reserved"]] }),
  shop("Lantern Square Dental", 140, { ...north(2), kinds: ["health_care", "dental_clinic"], basic: "dental_clinic" }),
  shop("Lantern Square Hotel", 141, { ...north(2), kinds: ["lodging", "hotel"], basic: "hotel" }),
  shop("Flowers at Lantern Square", 142, north(2)),
  shop("Lantern Square Books", 143, north(2)),
  shop("Mill Pond Park", 144, { phones: [], basic: "park", kinds: ["sports_and_recreation", "park"] }),
  shop("Cumberland Store", 145, { state: "US-CT", town: "Vernon", phones: [phone(145, 860)] }),
];
const CROWD: readonly FakeRow[] = Array.from({ length: 30 }, (_, at) => shop(`${["Oak", "Elm", "Pine"][at % 3] ?? ""} Shop Number ${String(at + 1)}`, 200 + at, { lat: 39.7605, lon: -84.19 + at * 0.002 }));

let folder: string;
let store: FakeStore;

async function makeList(groups: readonly (readonly FakeRow[])[], region?: readonly number[]): Promise<{ readonly db: Database; readonly list: List }> {
  store = fakeStore(groups);
  const open = await loader.openRelease(RELEASE, { folder, get: store.get, ...(region === undefined ? {} : { region }) });
  await loader.fetchGroups(open);
  const db = loader.openStage(folder, region);
  for (const group of open.groups) loader.takeGroup(db, open, group);
  loader.sortOut(db);
  loader.findAreas(db);
  const list = loader.writeFiles(db, { folder, release: RELEASE, ...(region === undefined ? {} : { region }) });
  db.close();
  return { db: loader.rehearse(folder, list), list };
}

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-places-"));
});

afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});

describe("Making the list of places", () => {
  test("keeps open American places with a number, and leaves out closed ones, machines, jokes, doubles and doubtful ones", async () => {
    const { db, list } = await makeList([TOWN, CROWD]);
    const kept = db.prepare("SELECT name, phone, sure, state FROM places WHERE name NOT LIKE '%Shop Number%' ORDER BY id").all();
    const local = { state: "OH", sure: 92 };
    expect(kept).toEqual(
      [
        { ...local, name: "Luigi's Pizza", phone: phone(101) },
        { ...local, name: "Harbor Bank", phone: phone(110) },
        { ...local, name: "Harbor Bank", phone: phone(111) },
        { ...local, name: "Doubtful But Open", phone: phone(130), sure: 60 },
        { ...local, name: "Far Away Phone", phone: phone(132, 714), sure: quiteSure - 1 },
        { ...local, name: "Lantern Square Dental", phone: phone(140) },
        { ...local, name: "Lantern Square Hotel", phone: phone(141) },
        { ...local, name: "Flowers at Lantern Square", phone: phone(142) },
        { ...local, name: "Lantern Square Books", phone: phone(143) },
      ].map((row) => expect.objectContaining(row) as unknown),
    );
    expect(list.leftOut).toEqual({
      "marked closed": 2,
      "without a number": 2,
      "not in the fifty states or Washington, D.C.": 1,
      "for emergencies, foreign or premium-rate": 2,
      "a cash machine": 1,
      "a test entry": 1,
      "a joke or a home": 1,
      "too doubtful": 1,
      "too doubtful without a second word": 2,
      "under a license nobody has read": 1,
      "a double": 1,
      "its address is in another state": 1,
    });
    expect(list.places + Object.values(list.leftOut).reduce((sum, amount) => sum + amount, 0)).toBe(list.rows);
    db.close();
  });

  test("an area code from another state counts as a local one where many places have it", async () => {
    const neighbors = CROWD.map((row, at) => (at % 3 === 0 ? { ...row, phones: [phone(300 + at, 859)] } : row));
    const { db } = await makeList([neighbors]);
    expect(db.prepare("SELECT count(*) AS amount FROM places WHERE phone LIKE '+1859%' AND sure = 92").all()).toEqual([expect.objectContaining({ amount: 10 })]);
    db.close();
  });

  test("a number whose owner asked to be taken out stays out of every month", async () => {
    const { db } = await makeList([TOWN, CROWD]);
    db.close();
    const stage = loader.openStage(folder);
    const before = loader.sortOut(stage);
    const after = loader.sortOut(stage, [phone(110), phone(111)]);
    expect([after.kept, after.leftOut["its owner asked"]]).toEqual([before.kept - 2, 2]);
    expect(loader.sortOut(stage).kept).toBe(before.kept);
    stage.close();
  });

  test("finds the town, its ZIP code, a park and a square that only stands in the names of the shops around it", async () => {
    const { db, list } = await makeList([TOWN, CROWD]);
    expect(list.areas).toEqual({ town: 1, zip: 1, neighborhood: 1, sight: 1 });
    expect(db.prepare("SELECT name, town, state, is_town FROM areas ORDER BY id").all().map((row) => Object.values(row))).toEqual([
      ["Harborview", "Harborview", "OH", 1],
      ["45402", "Harborview", "OH", 1],
      ["Lantern Square", "Harborview", "OH", 0],
      ["Mill Pond Park", "Harborview", "OH", 0],
    ]);
    const view = await loader.findLike(db, "hotels near Lantern Square, Harborview");
    expect(view.places.map(({ name }) => name)).toContain("Lantern Square Hotel");
    db.close();
  });
});

describe("Naming the towns", () => {
  const names = (db: Database) => db.prepare("SELECT name FROM areas WHERE is_town = 1 AND name GLOB '[A-Z]*' ORDER BY name").all().map((row) => row["name"]);
  const many = (town: string, from: number, amount: number, more: Partial<FakeRow> = {}) => Array.from({ length: amount }, (_, at) => shop(`Shop Number ${String(from + at)}`, from + at, { town, lon: -84.19 + at * 0.0008, ...more }));

  test("a typing mistake beside a big town and the name of the state are no towns, a small neighbor with another name is one", async () => {
    const { db } = await makeList([[...many("Harborview", 1_000, 300), ...many("Harbrview", 2_000, 3), ...many("Ohio", 3_000, 3), ...many("Elm Grove", 4_000, 3)]]);
    expect(names(db)).toEqual(["Elm Grove", "Harborview"]);
    db.close();
  });

  test("a town far away may be spelled almost like a big one", async () => {
    const { db } = await makeList([[...many("Harborview", 1_000, 300), ...many("Harbrview", 2_000, 3, { lat: 41 })]]);
    expect(names(db)).toEqual(["Harborview", "Harbrview"]);
    db.close();
  });
});

describe("Reading a month of Overture", () => {
  test("takes the newest month, reads only the wanted columns and goes on where it stopped", async () => {
    store = fakeStore([TOWN, CROWD]);
    expect(await loader.newestRelease({ get: store.get })).toBe(RELEASE);
    const open = await loader.openRelease(RELEASE, { folder, get: store.get, firstPause: "1 millis" });
    expect(open.groups.map(({ rows }) => rows)).toEqual([TOWN.length, CROWD.length]);
    store.breakAfter(1);
    await expect(loader.fetchGroups(open)).rejects.toThrow("answered 503");
    store.breakAfter(Number.POSITIVE_INFINITY);
    const before = store.asked.length;
    const again = await loader.openRelease(RELEASE, { folder, get: store.get });
    await loader.fetchGroups(again);
    expect(store.asked.length - before).toBe(1);
    await loader.fetchGroups(again);
    expect(store.asked.length - before).toBe(1);
    const db = loader.openStage(folder);
    expect(again.groups.map((group) => loader.takeGroup(db, again, group))).toEqual([true, true]);
    expect(again.groups.map((group) => loader.takeGroup(db, again, group))).toEqual([false, false]);
    db.close();
    const other = loader.openStage(folder, [-85, 39, -84, 40]);
    expect(other.prepare("SELECT count(*) AS amount FROM found").all()).toEqual([expect.objectContaining({ amount: 0 })]);
    other.close();
  });

  test("asks again when Overture does not answer at once", async () => {
    store = fakeStore([TOWN]);
    let isFirst = true;
    const get: typeof fetch = (url, options) => {
      const answer = isFirst ? Promise.resolve(new Response("", { status: 503 })) : store.get(url, options);
      isFirst = false;
      return answer;
    };
    expect((await loader.openRelease(RELEASE, { folder, get, firstPause: "1 millis" })).groups).toHaveLength(1);
  });

  test("a small region reads only the parts that touch it", async () => {
    store = fakeStore([TOWN, CROWD.map((row) => ({ ...row, lat: 45, lon: -100 }))]);
    const open = await loader.openRelease(RELEASE, { folder, get: store.get, region: [-85, 39, -84, 40] });
    expect(open.groups.map(({ rows }) => rows)).toEqual([TOWN.length]);
  });

  test("stops when a column is gone or a part is damaged", async () => {
    const without = fakeStore([TOWN], "operating_status");
    await expect(loader.openRelease(RELEASE, { folder, get: without.get })).rejects.toThrow("operating_status is gone");
    fs.rmSync(path.join(folder, "raw"), { recursive: true });
    store = fakeStore([TOWN]);
    const open = await loader.openRelease(RELEASE, { folder, get: store.get });
    await loader.fetchGroups(open);
    const file = path.join(folder, "raw", `${open.groups[0]?.id ?? ""}.bin`);
    fs.writeFileSync(file, fs.readFileSync(file).fill(7, 40, 400));
    const db = loader.openStage(folder);
    expect(() => open.groups.map((group) => loader.takeGroup(db, open, group))).toThrow();
    expect(db.prepare("SELECT count(*) AS amount FROM found").all()).toEqual([expect.objectContaining({ amount: 0 })]);
    db.close();
  });
});

describe("Changing over to a new month", () => {
  const databases = ["bluebox-cloud", "bluebox-places-2026-11-18", "bluebox-places-2026-12-16", "bluebox-places-2027-01-20", "bluebox-places-try"].map((name) => ({ name, uuid: `id of ${name}` }));
  const answering = (opened: readonly string[]): Wrangler => (args) => {
    const name = args[2] ?? "";
    if (name === "bluebox-places-2027-01-20" && !opened.includes(name)) throw new Error("no such table: list");
    return JSON.stringify([{ success: true, results: opened.includes(name) ? [{ release: RELEASE }] : [] }]);
  };

  test("the newest list that was opened is connected, never a half loaded one, and closing it brings back the month before", () => {
    const pick = (...opened: readonly string[]) => loader.newestOpenList(databases, answering(opened))?.name;
    expect(pick()).toBeUndefined();
    expect(pick("bluebox-places-2026-11-18")).toBe("bluebox-places-2026-11-18");
    expect(pick("bluebox-places-2026-11-18", "bluebox-places-2026-12-16")).toBe("bluebox-places-2026-12-16");
    expect(pick("bluebox-places-2026-11-18", "bluebox-places-try")).toBe("bluebox-places-2026-11-18");
  });
});

describe("Refusing a broken list and opening a good one", () => {
  const pretendCloudflare = (db: Database, failAt?: string) => {
    let isBroken = failAt !== undefined;
    const files: string[] = [];
    const wrangler: Wrangler = (args) => {
      const file = args[args.indexOf("--file") + 1] ?? "";
      if (!args.includes("--file")) return JSON.stringify([{ success: true, results: db.prepare(args.at(-1) ?? "").all() }]);
      const sql = fs.readFileSync(file, "utf8");
      if (isBroken && file.includes(failAt ?? "")) {
        isBroken = false;
        db.exec(sql.slice(0, sql.indexOf(";\n") + 1));
        throw new Error("The connection was lost");
      }
      files.push(path.basename(file));
      db.exec(sql);
      return "";
    };
    return { wrangler, files };
  };
  const isOpen = (db: Database) => db.prepare("SELECT count(*) AS amount FROM list").all()[0]?.["amount"] === 1;

  test("a list with a changed file, missing places, a new supplier or too few places does not pass", async () => {
    const { db, list } = await makeList([TOWN, CROWD]);
    const small = (await loader.inspect(db, list)).wrong.join("\n");
    expect(small).toContain(`At least ${String(fewestPlaces)} and ${String(fewestInAState)} are needed`);
    expect(small).toContain("Kansas City, Missouri is not known.");
    const region = { ...list, region: [-85, 39, -84, 40] };
    expect((await loader.inspect(db, region)).wrong.filter((why) => !why.startsWith("Nothing is found"))).toEqual([]);
    expect((await loader.inspect(db, { ...region, places: list.places + 1 })).wrong.join()).toContain("arrived of");
    expect((await loader.inspect(db, { ...region, sources: { ...list.sources, Newcomer: 5 } })).wrong.join()).toContain("New suppliers: Newcomer.");
    db.close();
    const last = path.join(folder, "sql", list.files.at(-1)?.name ?? "");
    fs.appendFileSync(last, "DELETE FROM places;\n");
    expect(() => loader.rehearse(folder, list)).toThrow("is not the file that was written");
  });

  test("sending goes on after a lost connection, sends nothing twice and never opens an unchecked, small or incomplete list", async () => {
    const { db: rehearsal, list: made } = await makeList([TOWN, CROWD]);
    rehearsal.close();
    const list: List = { ...made, checked: { mark: loader.markOf(made), wrong: [] } };
    const cloudflare = loader.openStage(fs.mkdtempSync(path.join(folder, "cloudflare-")));
    const { wrangler, files } = pretendCloudflare(cloudflare, "places.sql");
    const sending = { folder, list, wrangler, target: ["bluebox-places-try", "--remote"] };
    expect(() => loader.sendList({ ...sending, list: made })).toThrow("has not passed its check");
    expect(() => loader.sendList(sending)).toThrow("The connection was lost");
    expect(() => {
      loader.openList(sending);
    }).toThrow("not complete");
    loader.sendList(sending);
    expect(files).toEqual(list.files.map(({ name }) => name));
    expect(cloudflare.prepare("SELECT (SELECT count(*) FROM places) AS places, (SELECT count(*) FROM place_words) AS words").all()).toEqual([
      expect.objectContaining({ places: list.places, words: list.places }),
    ]);
    expect(() => {
      loader.openList(sending);
    }).toThrow("not complete");
    expect(() => {
      loader.openList({ ...sending, list: { ...list, region: [0, 0, 1, 1] } });
    }).toThrow("only a small region");
    expect(isOpen(cloudflare)).toBe(false);
    cloudflare.close();
  });

  test("a complete list opens, but not after it lost a fifth of the month before", () => {
    const states = Object.fromEntries(Array.from({ length: 51 }, (_, at) => [String(at), fewestInAState]));
    const files = [{ name: "0001-places.sql", table: "places", rows: fewestPlaces, first: 1, last: fewestPlaces }];
    const bare = { release: RELEASE, region: null, places: fewestPlaces, rows: 0, areas: {}, states, leftOut: {}, sources: {}, files };
    const list: List = { ...bare, checked: { mark: loader.markOf(bare), wrong: [] } };
    fs.writeFileSync(path.join(folder, "sent.json"), JSON.stringify({ mark: loader.markOf(bare), sent: { "0001-places.sql": fewestPlaces } }));
    const cloudflare = loader.openStage(folder);
    cloudflare.exec("CREATE TABLE list (id INTEGER PRIMARY KEY, release TEXT, loaded_at INTEGER)");
    const sending = { folder, list, wrangler: pretendCloudflare(cloudflare).wrangler, target: ["bluebox-places-2026-12-16", "--remote"], now: 1_798_700_000_000 };
    expect(() => {
      loader.openList({ ...sending, before: { places: Math.ceil(fewestPlaces * 1.26) } });
    }).toThrow("stays closed");
    expect(isOpen(cloudflare)).toBe(false);
    loader.openList({ ...sending, before: { places: fewestPlaces } });
    expect(cloudflare.prepare("SELECT release, loaded_at FROM list").all()).toEqual([expect.objectContaining({ release: RELEASE, loaded_at: 1_798_700_000_000 })]);
    loader.closeList(sending);
    expect(isOpen(cloudflare)).toBe(false);
    cloudflare.close();
  });

  test("the notice names Overture, every supplier and the Foursquare license", () => {
    const notice = fs.readFileSync(path.join(LOADER, "NOTICE"), "utf8");
    for (const words of ["Overture Maps Foundation", "CDLA-Permissive-2.0", "© 2026 Foursquare Labs, Inc. All rights reserved.", "https://opensource.foursquare.com/places-notice-txt/", "Apache License, Version 2.0", "What Bluebox changed"]) expect(notice).toContain(words);
  });
});
