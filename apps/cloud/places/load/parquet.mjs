import { zstdDecompressSync } from "node:zlib";

const MAGIC = "PAR1";
const STOP = 0;
const PLAIN = 0;
const DICTIONARY = new Set([2, 8]);
const UNPACKED = 0;
const ZSTD = 6;
const DATA_PAGE = 0;
const DICTIONARY_PAGE = 2;
const INT32 = 1;
const FLOAT = 4;
const DOUBLE = 5;
const TEXT = 6;
const REPEATED = 2;
const REQUIRED = 0;

export class BrokenList extends Error {}

function compact(bytes, start = 0) {
  let at = start;
  const unsigned = () => {
    let value = 0;
    let scale = 1;
    let byte;
    do {
      byte = bytes[at++];
      if (byte === undefined) throw new BrokenList("A file ends too early.");
      value += (byte & 127) * scale;
      scale *= 128;
    } while (byte > 127);
    return value;
  };
  const signed = () => {
    const value = unsigned();
    return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
  };
  const take = (length) => {
    at += length;
    return bytes.subarray(at - length, at);
  };
  const list = () => {
    const head = bytes[at++];
    const kind = head & 15;
    const length = head >> 4 === 15 ? unsigned() : head >> 4;
    return Array.from({ length }, () => (kind < 3 ? bytes[at++] === 1 : value(kind)));
  };
  const value = (kind) => {
    if (kind < 3) return kind === 1;
    if (kind === 3) return take(1).readInt8();
    if (kind < 7) return signed();
    if (kind === 7) return take(8).readDoubleLE();
    if (kind === 8) return take(unsigned());
    if (kind === 9 || kind === 10) return list();
    if (kind === 12) return struct();
    throw new BrokenList("A file is written in a way this loader does not know.");
  };
  const struct = () => {
    const fields = {};
    let id = 0;
    for (let head = bytes[at++]; head !== STOP; head = bytes[at++]) {
      if (head === undefined) throw new BrokenList("A file ends too early.");
      id = head > 15 ? id + (head >> 4) : signed();
      fields[id] = value(head & 15);
    }
    return fields;
  };
  return { struct, place: () => at };
}

function leavesOf(schema) {
  const leaves = new Map();
  let next = 1;
  const walk = (children, path, most, repeats, itemFrom) => {
    for (let child = 0; child < children; child += 1) {
      const { 1: type, 3: repetition, 4: name, 5: inside } = schema[next++];
      const isList = repetition === REPEATED;
      const here = {
        path: [...path, name.toString()],
        most: most + (repetition === REQUIRED ? 0 : 1),
        repeats: repeats + (isList ? 1 : 0),
      };
      const from = isList ? here.most : itemFrom;
      if (inside === undefined) leaves.set(here.path.join("."), { type, most: here.most, repeats: here.repeats, itemFrom: from });
      else walk(inside, here.path, here.most, here.repeats, from);
    }
  };
  walk(schema[0][5], [], 0, 0, 0);
  return leaves;
}

export function footerLength(lastEight) {
  if (lastEight.length !== 8 || lastEight.toString("latin1", 4) !== MAGIC) throw new BrokenList("This is not a Parquet file.");
  return lastEight.readUInt32LE();
}

export function readFooter(bytes) {
  const { 2: schema, 3: rows, 4: groups } = compact(bytes).struct();
  const leaves = leavesOf(schema);
  return {
    rows,
    groups: groups.map(({ 1: columns, 3: rowsInGroup }) => ({
      rows: rowsInGroup,
      columns: new Map(
        columns.map(({ 3: about }) => {
          const path = about[3].map(String).join(".");
          const { 3: nulls, 5: highest, 6: lowest } = about[12] ?? {};
          const start = Math.min(about[9], about[11] ?? about[9]);
          return [path, { ...leaves.get(path), path, codec: about[4], count: about[5], start, end: start + about[7], nulls, highest, lowest }];
        }),
      ),
    })),
  };
}

function unpack(bytes, codec, length) {
  if (codec === UNPACKED) return bytes;
  if (codec !== ZSTD) throw new BrokenList("A column is packed in a way this loader does not know.");
  const unpacked = zstdDecompressSync(bytes);
  if (unpacked.length !== length) throw new BrokenList("A page has the wrong length.");
  return unpacked;
}

function readRuns(bytes, start, end, width, count) {
  const values = new Uint32Array(count);
  const wide = (width + 7) >> 3;
  let at = start;
  let filled = 0;
  while (filled < count) {
    if (at >= end) throw new BrokenList("A page ends too early.");
    let head = 0;
    let scale = 1;
    let byte;
    do {
      byte = bytes[at++];
      head += (byte & 127) * scale;
      scale *= 128;
    } while (byte > 127);
    if (head % 2 === 0) {
      let value = 0;
      for (let part = 0; part < wide; part += 1) value += bytes[at++] * 2 ** (8 * part);
      const until = Math.min(count, filled + head / 2);
      values.fill(value, filled, until);
      filled = until;
    } else {
      const amount = ((head - 1) / 2) * 8;
      const mask = 2 ** width - 1;
      let held = 0;
      let bits = 0;
      let from = at;
      for (let read = 0; read < amount && filled < count; read += 1) {
        while (bits < width) {
          held += bytes[from++] * 2 ** bits;
          bits += 8;
        }
        const rest = Math.floor(held / 2 ** width);
        values[filled++] = held - rest * (mask + 1);
        held = rest;
        bits -= width;
      }
      at += (amount * width) / 8;
    }
  }
  return values;
}

function readPlain(bytes, start, type, count) {
  const values = new Array(count);
  let at = start;
  for (let read = 0; read < count; read += 1) {
    if (type === TEXT) {
      const length = bytes.readUInt32LE(at);
      at += 4 + length;
      if (at > bytes.length) throw new BrokenList("A page ends too early.");
      values[read] = bytes.toString("utf8", at - length, at);
    } else if (type === DOUBLE) {
      values[read] = bytes.readDoubleLE(at);
      at += 8;
    } else if (type === FLOAT || type === INT32) {
      values[read] = type === FLOAT ? bytes.readFloatLE(at) : bytes.readInt32LE(at);
      at += 4;
    } else throw new BrokenList("A column holds something this loader does not know.");
  }
  return values;
}

function levels(bytes, at, highest, count) {
  if (highest === 0) return [undefined, at];
  const end = at + 4 + bytes.readUInt32LE(at);
  return [readRuns(bytes, at + 4, end, 32 - Math.clz32(highest), count), end];
}

export function readColumn(bytes, column) {
  const { type, most, repeats, itemFrom, codec, count, nulls, path } = column;
  if (repeats > 1) throw new BrokenList("Lists in lists are not read.");
  const rows = [];
  let dictionary;
  let empty = 0;
  let seen = 0;
  let at = 0;
  while (seen < count) {
    const page = compact(bytes, at);
    const { 1: kind, 2: length, 3: packed, 5: data, 7: words } = page.struct();
    const body = unpack(bytes.subarray(page.place(), page.place() + packed), codec, length);
    at = page.place() + packed;
    if (kind === DICTIONARY_PAGE) {
      dictionary = readPlain(body, 0, type, words[1]);
      continue;
    }
    if (kind !== DATA_PAGE) throw new BrokenList("A page is of a kind this loader does not know.");
    const { 1: amount, 2: encoding } = data;
    const [repeated, afterRepeats] = levels(body, 0, repeats, amount);
    const [defined, start] = levels(body, afterRepeats, most, amount);
    const present = defined === undefined ? amount : defined.reduce((sum, level) => sum + (level === most ? 1 : 0), 0);
    if (encoding !== PLAIN && !(DICTIONARY.has(encoding) && dictionary !== undefined)) {
      throw new BrokenList("A column is written in a way this loader does not know.");
    }
    const plain = encoding === PLAIN ? readPlain(body, start, type, present) : undefined;
    const picks = plain === undefined && present > 0 ? readRuns(body, start + 1, body.length, body[start], present) : undefined;
    let next = 0;
    for (let each = 0; each < amount; each += 1) {
      const level = defined === undefined ? most : defined[each];
      let value = null;
      if (level === most) {
        value = plain === undefined ? dictionary[picks[next]] : plain[next];
        next += 1;
        if (value === undefined) throw new BrokenList("A page points at a word that is not there.");
      } else empty += 1;
      if (repeats === 0) rows.push(value);
      else {
        if (repeated[each] === 0) rows.push([]);
        if (level >= itemFrom) rows.at(-1).push(value);
      }
    }
    seen += amount;
  }
  if (seen !== count || (nulls !== undefined && nulls !== empty)) throw new BrokenList(`The column ${path} does not hold what the file says.`);
  return rows;
}
