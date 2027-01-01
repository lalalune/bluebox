export interface Column {
  readonly name: string;
  readonly key: number;
}

const NOT_KEPT: ReadonlySet<string> = new Set(["sessions", "sign_in_codes", "passkey_challenges", "key_codes", "tries", "waste", "voice_samples", "free_work"]);

export const OUR_PARTS = `SELECT type, name, sql FROM sqlite_master
  WHERE sql IS NOT NULL AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid`;

export const OUR_COLUMNS = `SELECT tables.name AS tableName, columns.name AS name, columns.pk AS key
  FROM sqlite_master AS tables JOIN pragma_table_info(tables.name) AS columns
  WHERE tables.type = 'table' AND tables.name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND tables.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
  ORDER BY tables.rowid, columns.cid`;

export const ONLY_WHOLE_WALLETS = `DELETE FROM wallet_lines
  WHERE seq > COALESCE((SELECT seq FROM wallets WHERE wallets.account_id = wallet_lines.account_id), 0);`;

export const SIGN_EVERYBODY_OUT = [...NOT_KEPT].map((name) => `DELETE FROM ${name};`).join("\n");

/** @throws {never} */
export function isKept(table: string): boolean {
  return !NOT_KEPT.has(table);
}

/** @throws {never} */
function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** @throws {never} */
export function rowsAsCommands(table: string, columns: readonly Column[], how: "INSERT" | "INSERT OR IGNORE" = "INSERT"): string {
  const names = columns.map(({ name }) => quoted(name));
  const cells = names.map((name) => `quote(${name})`).join(" || ',' || ");
  return `'${how} INTO ${quoted(table)} (${names.join(",")}) VALUES (' || ${cells} || ');'`;
}

/** @throws {never} */
export function pageOf(table: string, columns: readonly Column[], isFirst: boolean, rows: number): string {
  const keys = columns
    .filter(({ key }) => key > 0)
    .toSorted((one, two) => one.key - two.key)
    .map(({ name }) => quoted(name));
  const list = keys.join(", ");
  const after = isFirst ? "" : `WHERE (${list}) > (${keys.map(() => "?").join(", ")})`;
  const last = keys.map((name, at) => `, ${name} AS key${String(at)}`).join("");
  return `SELECT ${rowsAsCommands(table, columns)} AS command${last} FROM ${quoted(table)} ${after} ORDER BY ${list} LIMIT ${String(rows)}`;
}
