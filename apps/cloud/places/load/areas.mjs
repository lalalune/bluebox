import { isOneSlipAway, tokensOf } from "../../src/find/words.ts";
import { STATE_NAMES, metersBetween, sightCalled, surroundingsIn } from "./rules.mjs";

const TABLES = `
  DROP TABLE IF EXISTS areas;
  CREATE TABLE areas (
    id INTEGER PRIMARY KEY, what TEXT NOT NULL, name TEXT NOT NULL, say TEXT NOT NULL, town TEXT NOT NULL, state TEXT NOT NULL,
    size INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL
  );
  DROP TABLE IF EXISTS hints;
  CREATE TABLE hints (say TEXT NOT NULL, town TEXT NOT NULL, state TEXT NOT NULL, rest TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL);
`;
const FEWEST_IN_A_TOWN = 3;
const NEXT_DOOR = 25_000;
const MUCH_BIGGER = 100;
const FEWEST_NAMED_AFTER = 4;
const CLOSE = 1_200;
const SHARE_CLOSE = 0.7;
const TOWN_CELLS = 20;
const SIGHT_CELLS = 100;
const SAME_AREA = 3_000;

function densest(cells) {
  let best;
  for (const middle of cells.values()) {
    const near = [];
    for (let row = -1; row <= 1; row += 1) {
      for (let column = -1; column <= 1; column += 1) {
        const cell = cells.get(`${middle.row + row}x${middle.column + column}`);
        if (cell !== undefined) near.push(cell);
      }
    }
    const amount = near.reduce((sum, cell) => sum + cell.amount, 0);
    if (best === undefined || amount > best.amount) {
      best = {
        amount,
        lat: near.reduce((sum, cell) => sum + cell.lat * cell.amount, 0) / amount,
        lon: near.reduce((sum, cell) => sum + cell.lon * cell.amount, 0) / amount,
      };
    }
  }
  return best;
}

function* groups(rows, keyOf) {
  let key;
  let group = [];
  for (const row of rows) {
    const next = keyOf(row);
    if (next !== key && group.length > 0) {
      yield group;
      group = [];
    }
    key = next;
    group.push(row);
  }
  if (group.length > 0) yield group;
}

function mostCommon(rows, wordOf) {
  const amounts = new Map();
  for (const row of rows) amounts.set(wordOf(row), (amounts.get(wordOf(row)) ?? 0) + (row.amount ?? 1));
  return [...amounts].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

function middleOf(rows) {
  const cells = new Map();
  for (const { row, column, amount, lat, lon } of rows) {
    const key = `${row}x${column}`;
    const cell = cells.get(key) ?? { row, column, amount: 0, lat: 0, lon: 0 };
    const together = cell.amount + amount;
    cells.set(key, { row, column, amount: together, lat: (cell.lat * cell.amount + lat * amount) / together, lon: (cell.lon * cell.amount + lon * amount) / together });
  }
  return densest(cells);
}

function isTheStateItself(say, state) {
  return state !== "NY" && say === tokensOf(STATE_NAMES.get(state) ?? "").join(" ");
}

function withoutTypos(towns) {
  const tight = ({ say }) => say.replaceAll(" ", "");
  const sorted = towns.toSorted((one, other) => other.size - one.size);
  return towns.filter((town) => {
    for (const bigger of sorted) {
      if (bigger.size < town.size * MUCH_BIGGER) return true;
      if (isOneSlipAway(tight(town), tight(bigger)) && metersBetween(town, bigger) <= NEXT_DOOR) return false;
    }
    return true;
  });
}

function townsAndZips(db, put) {
  const cell = `CAST((lat + 90) * ${TOWN_CELLS} AS INTEGER) AS row, CAST((lon + 180) * ${TOWN_CELLS} AS INTEGER) AS column, count(*) AS amount, avg(lat) AS lat, avg(lon) AS lon`;
  db.exec("DROP TABLE IF EXISTS town_cells; CREATE TABLE town_cells (say TEXT, town TEXT, state TEXT, row INTEGER, column INTEGER, amount INTEGER, lat REAL, lon REAL)");
  const keep = db.prepare("INSERT INTO town_cells VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const cells = db.prepare(`SELECT town, state, ${cell} FROM found WHERE why_out IS NULL AND town <> '' GROUP BY town, state, row, column`).all();
  for (const { town, state, row, column, amount, lat, lon } of cells) keep.run(tokensOf(town).join(" "), town, state, row, column, amount, lat, lon);
  const towns = new Map();
  for (const rows of groups(db.prepare("SELECT * FROM town_cells ORDER BY say, state").iterate(), ({ say, state }) => `${say}|${state}`)) {
    const size = rows.reduce((sum, { amount }) => sum + amount, 0);
    const [{ say, state }] = rows;
    if (size < FEWEST_IN_A_TOWN || isTheStateItself(say, state)) continue;
    const name = mostCommon(rows, ({ town }) => town);
    const { lat, lon } = middleOf(rows);
    towns.set(state, [...(towns.get(state) ?? []), { name, say, town: name, state, size, lat, lon }]);
  }
  for (const inState of towns.values()) for (const town of withoutTypos(inState)) put("town", town);
  const zips = db.prepare(`SELECT zip, town, state, ${cell} FROM found WHERE why_out IS NULL AND zip <> '' AND town <> '' GROUP BY zip, town, state, row, column ORDER BY zip`);
  for (const rows of groups(zips.iterate(), ({ zip }) => zip)) {
    const size = rows.reduce((sum, { amount }) => sum + amount, 0);
    if (size < FEWEST_IN_A_TOWN) continue;
    const [town, state] = mostCommon(rows, (row) => `${row.town}|${row.state}`).split("|");
    const { lat, lon } = middleOf(rows);
    put("zip", { name: rows[0].zip, say: rows[0].zip, town, state, size, lat, lon });
  }
}

function half(rows) {
  const middle = (values) => values.toSorted((one, other) => one - other)[values.length >> 1];
  return { lat: middle(rows.map(({ lat }) => lat)), lon: middle(rows.map(({ lon }) => lon)) };
}

function sightsOf(db) {
  const amounts = new Map();
  const cell = `CAST((lat + 90) * ${SIGHT_CELLS} AS INTEGER) * 100000 + CAST((lon + 180) * ${SIGHT_CELLS} AS INTEGER)`;
  for (const { spot, amount } of db.prepare(`SELECT ${cell} AS spot, count(*) AS amount FROM found WHERE why_out IS NULL GROUP BY 1`).iterate()) amounts.set(spot, amount);
  const around = ({ lat, lon }) => {
    let sum = 0;
    for (let row = -1; row <= 1; row += 1) {
      for (let column = -1; column <= 1; column += 1) {
        sum += amounts.get((Math.trunc((lat + 90) * SIGHT_CELLS) + row) * 100_000 + Math.trunc((lon + 180) * SIGHT_CELLS) + column) ?? 0;
      }
    }
    return sum;
  };
  const named = [];
  for (const rows of groups(db.prepare("SELECT * FROM sights WHERE town <> '' ORDER BY state, town, id").iterate(), ({ town, state }) => `${town}|${state}`)) {
    const called = rows.map((row) => ({ ...row, call: sightCalled(row.say, row.town, row.state) })).sort((one, other) => (one.call < other.call ? -1 : one.call > other.call ? 1 : other.sure - one.sure || one.id - other.id));
    for (const [at, row] of called.entries()) {
      if (row.call === "" || row.call === called[at - 1]?.call) continue;
      let end = at + 1;
      while (called[end]?.call === row.call) end += 1;
      const same = called.slice(at, end);
      while (called[end]?.call.startsWith(`${row.call} `)) end += 1;
      const middle = half(called.slice(at, end));
      const nearest = same.reduce((best, next) => (metersBetween(middle, next) < metersBetween(middle, best) ? next : best));
      const shortest = same.reduce((best, next) => (next.name.length < best.name.length ? next : best));
      named.push({ ...nearest, say: row.call, name: shortest.name });
    }
  }
  return { around, named };
}

function namedAfter(db, isTown) {
  const put = db.prepare("INSERT INTO hints (say, town, state, rest, lat, lon) VALUES (?, ?, ?, ?, ?, ?)");
  const page = db.prepare("SELECT id, say, town, state, lat, lon FROM found WHERE id > ? AND why_out IS NULL AND town <> '' ORDER BY id LIMIT 50000");
  for (let rows = page.all(-1); rows.length > 0; rows = page.all(rows.at(-1).id)) {
    for (const { say, town, state, lat, lon } of rows) for (const [phrase, rest] of surroundingsIn(say)) put.run(phrase, town, state, rest, lat, lon);
  }
  const good = [];
  for (const rows of groups(db.prepare("SELECT * FROM hints ORDER BY town, state, say").iterate(), ({ say, town, state }) => `${say}|${town}|${state}`)) {
    const size = new Set(rows.map(({ rest }) => rest)).size;
    if (size < FEWEST_NAMED_AFTER || isTown(rows[0])) continue;
    const middle = half(rows);
    if (rows.filter((row) => metersBetween(middle, row) <= CLOSE).length < rows.length * SHARE_CLOSE) continue;
    const { say, town, state } = rows[0];
    good.push({ say, town, state, size, ...middle });
  }
  return good.filter((area) => {
    const rivals = good.filter((other) => other !== area && other.town === area.town && other.state === area.state && metersBetween(area, other) <= SAME_AREA);
    const isTooLong = rivals.some((other) => ` ${area.say} `.includes(` ${other.say} `) && other.size > area.size * 1.5);
    const isCutOff = rivals.some((other) => ` ${other.say} `.includes(` ${area.say} `) && other.size * 1.5 >= area.size);
    return !isTooLong && !isCutOff;
  });
}

function written(say) {
  return say.replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase());
}

export function findAreas(db) {
  db.exec(TABLES);
  const insert = db.prepare("INSERT INTO areas (what, name, say, town, state, size, lat, lon) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const put = (what, { name, say, town, state, size, lat, lon }) => insert.run(what, name, say, town, state, size, lat, lon);
  townsAndZips(db, put);
  const { around, named } = sightsOf(db);
  const taken = new Set();
  const towns = db.prepare("SELECT 1 FROM areas WHERE what = 'town' AND say = ? AND state = ?");
  const isTown = ({ say, state }) => towns.get(say, state) !== undefined;
  for (const area of namedAfter(db, isTown)) {
    taken.add(`${area.say}|${area.town}|${area.state}`);
    put("neighborhood", { ...area, name: written(area.say), size: around(area) });
  }
  for (const sight of named) {
    if (!isTown(sight) && !taken.has(`${sight.say}|${sight.town}|${sight.state}`)) put("sight", { ...sight, size: around(sight) });
  }
  return Object.fromEntries(db.prepare("SELECT what, count(*) AS amount FROM areas GROUP BY what").all().map(({ what, amount }) => [what, amount]));
}
