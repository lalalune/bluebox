import { zstdCompressSync } from "node:zlib";

export interface FakeRow {
  readonly name: string;
  readonly sure?: number;
  readonly status?: string | null;
  readonly basic?: string | null;
  readonly kinds?: readonly string[];
  readonly phones?: readonly string[];
  readonly street?: string | null;
  readonly town?: string | null;
  readonly state?: string | null;
  readonly zip?: string | null;
  readonly country?: string | null;
  readonly sources?: readonly (readonly [string, string])[];
  readonly lat?: number;
  readonly lon?: number;
}

type Cell = string | number | null;
type Field = readonly [id: number, kind: number, bytes: Buffer];

const RELEASE = "2026-12-16.0";
const KEY = `release/${RELEASE}/theme=places/type=place/part-00000-pretend-c000.zstd.parquet`;
const CDLA = "CDLA-Permissive-2.0";
const DOUBLE = 5;
const TEXT = 6;
const OPTIONAL = 1;
const REPEATED = 2;

function varint(value: number): Buffer {
  const bytes: number[] = [];
  let left = value;
  while (left > 127) {
    bytes.push((left % 128) + 128);
    left = Math.floor(left / 128);
  }
  return Buffer.from([...bytes, left]);
}

const whole = (id: number, value: number): Field => [id, 6, varint(value * 2)];
const words = (id: number, value: Buffer | string): Field => [id, 8, sized(Buffer.from(value))];
const inside = (id: number, fields: readonly Field[]): Field => [id, 12, struct(fields)];
const list = (id: number, kind: number, items: readonly Buffer[]): Field => [
  id,
  9,
  Buffer.concat([items.length < 15 ? Buffer.from([(items.length << 4) | kind]) : Buffer.concat([Buffer.from([0xf0 | kind]), varint(items.length)]), ...items]),
];

function sized(bytes: Buffer): Buffer {
  return Buffer.concat([varint(bytes.length), bytes]);
}

function struct(fields: readonly Field[]): Buffer {
  let last = 0;
  const parts = fields.map(([id, kind, bytes]) => {
    const head = Buffer.from([((id - last) << 4) | kind]);
    last = id;
    return Buffer.concat([head, bytes]);
  });
  return Buffer.concat([...parts, Buffer.from([0])]);
}

interface Leaf {
  readonly path: string;
  readonly type: number;
  readonly most: number;
  readonly cells: (row: FakeRow) => readonly (readonly [level: number, value: Cell])[];
}

const flat = (path: string, type: number, value: (row: FakeRow) => Cell): Leaf => {
  const most = path.split(".").length;
  return { path, type, most, cells: (row) => [value(row) === null ? [most - 1, null] : [most, value(row)]] };
};

const listed = (path: string, values: (row: FakeRow) => readonly Cell[]): Leaf => {
  const most = path.split(".").length;
  return {
    path,
    type: TEXT,
    most,
    cells: (row) => {
      const items = values(row);
      return items.length === 0 ? [[1, null]] : items.map((value) => (value === null ? [most - 1, null] : [most, value]));
    },
  };
};

const address = (path: string, value: (row: FakeRow) => Cell) => listed(`addresses.list.element.${path}`, (row) => [value(row)]);
const given = (value: string | null | undefined, usual: string | null): string | null => (value === undefined ? usual : value);
const sourcesOf = (row: FakeRow) => row.sources ?? [["meta", CDLA], ["Overture", CDLA]];

const LEAVES: readonly Leaf[] = [
  flat("confidence", DOUBLE, ({ sure }) => sure ?? 0.92),
  listed("phones.list.element", ({ phones }) => phones ?? []),
  address("freeform", ({ street }) => given(street, "1 Main Street")),
  address("locality", ({ town }) => given(town, "Harborview")),
  address("postcode", ({ zip }) => given(zip, "45402-1234")),
  address("region", ({ state }) => given(state, "US-OH")),
  address("country", ({ country }) => given(country, "US")),
  flat("names.primary", TEXT, ({ name }) => name),
  listed("sources.list.element.dataset", (row) => sourcesOf(row).map(([dataset]) => dataset)),
  listed("sources.list.element.license", (row) => sourcesOf(row).map(([, license]) => license)),
  flat("operating_status", TEXT, ({ status }) => given(status, "open")),
  flat("basic_category", TEXT, ({ basic }) => given(basic, "restaurant")),
  listed("taxonomy.hierarchy.list.element", ({ kinds }) => kinds ?? ["food_and_drink", "restaurant"]),
  flat("bbox.xmin", DOUBLE, ({ lon }) => lon ?? -84.19),
  flat("bbox.ymin", DOUBLE, ({ lat }) => lat ?? 39.76),
];

function runs(values: readonly number[]): Buffer {
  const parts: Buffer[] = [];
  for (let at = 0; at < values.length; ) {
    let end = at;
    while (values[end] === values[at] && end < values.length) end += 1;
    parts.push(varint((end - at) * 2), Buffer.from([values[at] ?? 0]));
    at = end;
  }
  return Buffer.concat(parts);
}

function packed(values: readonly number[], width: number): Buffer {
  const groups = Math.ceil(values.length / 8);
  const bytes = Buffer.alloc(groups * width);
  values.forEach((value, at) => {
    for (let bit = 0; bit < width; bit += 1) {
      const place = at * width + bit;
      if (((value >> bit) & 1) === 1) bytes[place >> 3] = (bytes[place >> 3] ?? 0) | (1 << (place & 7));
    }
  });
  return Buffer.concat([varint(groups * 2 + 1), bytes]);
}

function plain(type: number, value: string | number): Buffer {
  if (type === DOUBLE) {
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleLE(Number(value));
    return bytes;
  }
  const letters = Buffer.from(String(value));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(letters.length);
  return Buffer.concat([length, letters]);
}

const withLength = (bytes: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length);
  return Buffer.concat([length, bytes]);
};

function page(kind: number, body: Buffer, about: Field): Buffer {
  const small = zstdCompressSync(body);
  return Buffer.concat([struct([[1, 5, varint(kind * 2)], [2, 5, varint(body.length * 2)], [3, 5, varint(small.length * 2)], about]), small]);
}

function columnOf(leaf: Leaf, rows: readonly FakeRow[], start: number) {
  const isListed = leaf.path.includes(".list.");
  const cells = rows.map(leaf.cells);
  const all = cells.flat();
  const values = all.map(([, value]) => value).filter((value) => value !== null);
  const isInADictionary = leaf.type === TEXT;
  const dictionary = [...new Set(values)];
  const width = Math.max(1, Math.ceil(Math.log2(Math.max(2, dictionary.length))));
  const levels = [
    ...(isListed ? [withLength(runs(cells.flatMap((row) => row.map((_, at) => (at === 0 ? 0 : 1)))))] : []),
    withLength(runs(all.map(([level]) => level))),
  ];
  const picks = Buffer.concat([Buffer.from([width]), packed(values.map((value) => dictionary.indexOf(value)), width)]);
  const written = isInADictionary ? picks : Buffer.concat(values.map((value) => plain(leaf.type, value)));
  const first = isInADictionary ? page(2, Buffer.concat(dictionary.map((value) => plain(TEXT, value))), inside(7, [whole(1, dictionary.length), whole(2, 0)])) : Buffer.alloc(0);
  const data = page(0, Buffer.concat([...levels, written]), inside(5, [whole(1, all.length), whole(2, isInADictionary ? 8 : 0), whole(3, 3), whole(4, 3)]));
  const ordered = values.toSorted((one, other) => (one < other ? -1 : 1)).map((value) => (leaf.type === DOUBLE ? plain(DOUBLE, value) : Buffer.from(String(value))));
  const limits = ordered.length === 0 ? [] : [words(5, ordered.at(-1) ?? ""), words(6, ordered[0] ?? "")];
  const bytes = Buffer.concat([first, data]);
  const about = struct([
    whole(2, start),
    inside(3, [
      whole(1, leaf.type),
      list(3, 8, leaf.path.split(".").map((part) => sized(Buffer.from(part)))),
      whole(4, 6),
      whole(5, all.length),
      whole(7, bytes.length),
      whole(9, start + first.length),
      ...(first.length > 0 ? [whole(11, start)] : []),
      inside(12, [whole(3, all.length - values.length), ...limits]),
    ]),
  ]);
  return { bytes, about };
}

function schemaOf(leaves: readonly Leaf[]): readonly Buffer[] {
  const branches = new Map<string, Set<string>>();
  for (const { path } of leaves) {
    const parts = path.split(".");
    parts.forEach((part, at) => {
      const above = parts.slice(0, at).join(".");
      branches.set(above, (branches.get(above) ?? new Set<string>()).add(part));
    });
  }
  const write = (path: string, name: string): readonly Buffer[] => {
    const children = [...(branches.get(path) ?? [])];
    const leaf = leaves.find((one) => one.path === path);
    const repetition = path === "" ? [] : [whole(3, name === "list" ? REPEATED : OPTIONAL)];
    const own = struct([...(leaf === undefined ? [] : [whole(1, leaf.type)]), ...repetition, words(4, name), ...(leaf === undefined ? [whole(5, children.length)] : [])]);
    return [own, ...children.flatMap((child) => write(path === "" ? child : `${path}.${child}`, child))];
  };
  return write("", "schema");
}

export function fakeParquet(groups: readonly (readonly FakeRow[])[], leaves: readonly Leaf[] = LEAVES): Buffer {
  const parts = [Buffer.from("PAR1")];
  let at = 4;
  const about = groups.map((rows) => {
    const columns = leaves.map((leaf) => {
      const column = columnOf(leaf, rows, at);
      parts.push(column.bytes);
      at += column.bytes.length;
      return column.about;
    });
    return struct([list(1, 12, columns), whole(2, at), whole(3, rows.length)]);
  });
  const footer = struct([whole(1, 2), list(2, 12, schemaOf(leaves)), whole(3, groups.flat().length), list(4, 12, about)]);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(footer.length);
  return Buffer.concat([...parts, footer, length, Buffer.from("PAR1")]);
}

export interface FakeStore {
  readonly get: typeof fetch;
  readonly asked: string[];
  readonly breakAfter: (requests: number) => void;
}

export function fakeStore(groups: readonly (readonly FakeRow[])[], without?: string): FakeStore {
  const file = fakeParquet(groups, LEAVES.filter(({ path }) => path !== without));
  const asked: string[] = [];
  let left = Number.POSITIVE_INFINITY;
  const answer = (body: Buffer | string, status = 200) => Promise.resolve(new Response(new Uint8Array(Buffer.from(body)), { status }));
  return {
    asked,
    breakAfter: (requests) => {
      left = requests;
    },
    get: (url, options) => {
      const address = url instanceof Request ? url.url : url.toString();
      left -= 1;
      if (left < 0) return Promise.resolve(new Response("", { status: 503 }));
      const range = new Headers(options?.headers).get("range");
      asked.push(range ?? address);
      if (address.includes("delimiter=/")) return answer(`<Prefix>release/2026-11-18.0/</Prefix><Prefix>release/${RELEASE}/</Prefix>`);
      if (address.includes("list-type=2")) return answer(`<Contents><Key>${KEY}</Key><Size>${String(file.length)}</Size></Contents>`);
      if (address.endsWith("00000.json")) return answer(JSON.stringify({ bbox: [-180, -85, -60, 85] }));
      const [, from = "0", to = "0"] = /^bytes=(\d+)-(\d+)$/.exec(range ?? "") ?? [];
      return answer(file.subarray(Number(from), Number(to) + 1), 206);
    },
  };
}
