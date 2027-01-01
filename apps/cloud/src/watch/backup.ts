import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { mayDeleteBackup } from "../../gen/cloud__watch.ts";
import { ONLY_WHOLE_WALLETS, OUR_COLUMNS, OUR_PARTS, isKept, pageOf, type Column } from "./dump.ts";

export const BACKUPS_LIST = "backups.json";
const LAST = "list.json";
const DAY_SECONDS = 86_400;
const ROWS_IN_A_PIECE = 5_000;
const DELETED_AT_ONCE = 1_000;
const READ_FIRST = "wallets";

interface Part {
  readonly type: string;
  readonly name: string;
  readonly sql: string;
}

export interface Backup {
  readonly folder: string;
  readonly at: number;
  readonly rows: Readonly<Record<string, number>>;
  readonly pieces: readonly string[];
}

type Row = Readonly<Record<string, string | number>>;

/** @throws {never} */
function inThree(count: number): string {
  return String(count).padStart(3, "0");
}

/** @throws {never} */
export function folderOf(now: number): string {
  return new Date(now * 1000).toISOString().slice(0, 16).replace(":", "");
}

async function copyTable(
  db: D1Database,
  put: (piece: string, commands: readonly string[]) => Promise<void>,
  table: string,
  columns: readonly Column[],
  place: number,
): Promise<number> {
  const keys = columns.filter(({ key }) => key > 0).length;
  let rows = 0;
  let last: Row | undefined;
  for (let page = 1; ; page += 1) {
    const after = Array.from({ length: last === undefined ? 0 : keys }, (_, at) => last?.[`key${String(at)}`] ?? null);
    const { results } = await db
      .prepare(pageOf(table, columns, last === undefined, ROWS_IN_A_PIECE))
      .bind(...after)
      .all<Row>();
    if (results.length > 0) {
      await put(`${inThree(place)}-${table}-${inThree(page)}.sql`, results.map(({ command }) => String(command)));
    }
    rows += results.length;
    last = results.at(-1);
    if (results.length < ROWS_IN_A_PIECE) return rows;
  }
}

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / Every day the whole database is copied to another store, and the last whole copy is never deleted"
export async function writeBackup(db: D1Database, store: R2Bucket, now: number): Promise<Backup> {
  const folder = folderOf(now);
  const pieces: string[] = [];
  const put = async (piece: string, commands: readonly string[]) => {
    await store.put(`${folder}/${piece}`, `${commands.join("\n")}\n`);
    pieces.push(piece);
  };
  const { results: parts } = await db.prepare(OUR_PARTS).all<Part>();
  const { results: columns } = await db.prepare(OUR_COLUMNS).all<Column & { readonly tableName: string }>();
  const tables = parts.filter(({ type }) => type === "table");
  const rest = parts.filter(({ type }) => type !== "table");
  const kept = tables.map(({ name }, at) => ({ name, place: at + 1 })).filter(({ name }) => isKept(name));
  const childrenFirst = kept.toReversed().toSorted((one, two) => Number(two.name === READ_FIRST) - Number(one.name === READ_FIRST));
  await put("000-tables.sql", ["PRAGMA defer_foreign_keys = true;", ...tables.map(({ sql }) => `${sql};`)]);
  const rows: Record<string, number> = {};
  for (const { name, place } of childrenFirst) {
    rows[name] = await copyTable(db, put, name, columns.filter(({ tableName }) => tableName === name), place);
  }
  await put("999-rest.sql", [ONLY_WHOLE_WALLETS, ...rest.map(({ sql }) => `${sql};`)]);
  const backup = { folder, at: now, rows, pieces: pieces.toSorted() };
  await store.put(`${folder}/${LAST}`, JSON.stringify(backup));
  return backup;
}

async function foldersIn(store: R2Bucket): Promise<ReadonlyMap<string, readonly string[]>> {
  const folders = new Map<string, string[]>();
  for (let cursor: string | undefined; ; ) {
    const found = await store.list(cursor === undefined ? {} : { cursor });
    for (const { key } of found.objects) {
      const [folder = "", piece] = key.split("/");
      if (piece !== undefined) folders.set(folder, [...(folders.get(folder) ?? []), key]);
    }
    if (!found.truncated) return folders;
    ({ cursor } = found);
  }
}

/** @throws {never} */
function dayOfFolder(folder: string): number {
  return Math.floor(Date.parse(`${folder.slice(0, 10)}T00:00:00Z`) / 1000 / DAY_SECONDS);
}

export async function deleteOldBackups(store: R2Bucket, now: number): Promise<readonly string[]> {
  const folders = await foldersIn(store);
  const whole = [...folders].filter(([folder, keys]) => keys.includes(`${folder}/${LAST}`)).map(([folder]) => folder);
  const newest = whole.toSorted().at(-1) ?? "";
  const today = Math.floor(now / DAY_SECONDS);
  const old = [...folders].filter(([folder]) => mayDeleteBackup(today - dayOfFolder(folder), folder < newest));
  const keys = old.flatMap(([, names]) => names);
  for (let from = 0; from < keys.length; from += DELETED_AT_ONCE) {
    await store.delete(keys.slice(from, from + DELETED_AT_ONCE));
  }
  const gone = new Set(old.map(([folder]) => folder));
  const left = whole.filter((folder) => !gone.has(folder)).toSorted();
  await store.put(BACKUPS_LIST, JSON.stringify(left));
  return left;
}
