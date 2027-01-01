import type { FindView, FoundPlace } from "@bluebox/core";
import type { D1Database } from "@cloudflare/workers-types";
import { comesFirst, exactName, findAnswer, isShown, isToldToCall911, leastSure, mostMetersAway, mostShown, quiteSure } from "../../gen/cloud__find.ts";
import type { Env } from "../env.vibe";
import { helpNeeded, maybeUrgent, says911, type Help } from "./emergency.ts";
import { offer } from "./offer.ts";
import {
  METERS_A_DEGREE,
  areasCalled,
  beforeAPlace,
  isSameTown,
  keysToKnow,
  labelOf,
  metersBetween,
  narrowing,
  readingsOf,
  saysAPlace,
  theOnesThatCount,
  typosToKnow,
  wishAndSight,
  withTypos,
  type Area,
  type Known,
  type Point,
  type Reading,
} from "./towns.ts";
import { allOf, everydayNear, inStreets, isEveryday, isNearHere, wantedIn, withoutHere, withoutStreet, type Wanted } from "./wanted.ts";
import { isOneSlipAway, keysOf, saidAs, slipsOf, tight, wordsOf, type Word } from "./words.ts";

const FROM = "Overture Maps";
const CELLS_A_DEGREE = 10;
const MOST_AREAS = 600;
const MOST_ROWS = 60;
const MOST_ROWS_TO_SIFT = 400;
const MOST_SPELLINGS = 400;
const OTHER_SPELLINGS = 3;
const USUAL = 200;
const SHORTEST_SPELLED = 4;
const SHORTEST_BEGINNING = 3;
const SAME_BEGINNING = 6;
const NO_NAME = '"nothingbeginslikethis"';
const FEWEST_TO_LEAVE_ONE = 3;
const FEW = 6;
const NEIGHBORHOODS: ReadonlySet<string> = new Set("district neighborhood neighbourhood quarter side end hts hill hills village valley beach".split(" "));

export interface Asks {
  readonly words: string;
  readonly place: string;
  readonly area: string;
}

interface PlaceRow extends Point {
  readonly name: string;
  readonly kind: string;
  readonly street: string;
  readonly town: string;
  readonly state: string;
  readonly phone: string;
  readonly sure: number;
  readonly fit: number;
}

interface Spelling {
  readonly word: string;
  readonly uses: number;
  readonly isKind: number;
}

interface Seen {
  readonly area: Area;
  readonly places: readonly FoundPlace[];
  readonly first: PlaceRow | undefined;
}

interface Said {
  readonly words: readonly Word[];
  readonly whole: readonly Word[];
  readonly wanted: Wanted;
}

interface Search extends Said {
  readonly match: string;
  readonly keeps?: (row: PlaceRow) => boolean;
  readonly mostNames?: number;
}

const AREA_COLUMNS = `area_keys.key AS key, areas.name AS name, areas.town AS town, areas.state AS state, states.name AS stateName, is_town AS isTown, size, lat, lon`;

const FIND_AREAS = `SELECT ${AREA_COLUMNS}
  FROM json_each(?1) AS asked JOIN area_keys ON area_keys.key = asked.value JOIN areas ON areas.id = area_keys.area JOIN states ON states.code = areas.state
  ORDER BY is_town DESC, size DESC, areas.id LIMIT ?2`;

const FIND_AREAS_WITH_A_SLIP = `SELECT ${AREA_COLUMNS}
  FROM (SELECT DISTINCT area_slips.key AS key FROM json_each(?1) AS asked JOIN area_slips ON slip = asked.value) AS near
  JOIN area_keys ON area_keys.key = near.key JOIN areas ON areas.id = area_keys.area JOIN states ON states.code = areas.state
  WHERE is_town = 1 ORDER BY size DESC, areas.id LIMIT ?2`;

const FIND_SPELLINGS = `SELECT word, uses, is_kind AS isKind FROM words
  WHERE word IN (SELECT value FROM json_each(?1)) OR word IN (SELECT word FROM word_slips WHERE slip IN (SELECT value FROM json_each(?2)))
  ORDER BY uses DESC, word LIMIT ?3`;

const FIND_PLACES = `SELECT name, kind, street, town, state, phone, sure, lat, lon,
    CASE
      WHEN replace(said, ' ', '') = ?6 THEN 3
      WHEN replace(said, ' ', '') IN (?5, ?7) THEN 2
      WHEN places.id IN (SELECT rowid FROM place_words WHERE place_words MATCH ?13) THEN 1
      WHEN NOT EXISTS (SELECT 1 FROM place_words WHERE place_words MATCH ?8) AND places.id IN (SELECT rowid FROM place_words WHERE place_words MATCH ?9) THEN 1
      ELSE 0
    END AS fit
  FROM (SELECT rowid AS found FROM place_words WHERE place_words MATCH ?1) JOIN places ON places.id = found
  WHERE sure >= ?10
  ORDER BY fit DESC, sure >= ?11 DESC, (lat - ?2) * (lat - ?2) + (lon - ?3) * (lon - ?3) * ?4 * ?4
  LIMIT ?12`;

/** @throws {never} */
function steps(middle: number, reach: number): readonly number[] {
  const first = Math.floor((middle - reach) * CELLS_A_DEGREE);
  const last = Math.floor((middle + reach) * CELLS_A_DEGREE);
  return Array.from({ length: last - first + 1 }, (_, at) => first + at);
}

/** @throws {never} */
function cellsAround(point: Point): string {
  const reach = mostMetersAway / METERS_A_DEGREE;
  const columns = steps(point.lon + 180, reach / narrowing(point));
  const cells = steps(point.lat + 90, reach).flatMap((row) => columns.map((column) => `"c${String(row)}x${String(column)}"`));
  return `{cell} : (${cells.join(" OR ")})`;
}

async function areasBy(list: D1Database, query: string, keys: readonly string[]): Promise<readonly Area[]> {
  if (keys.length === 0) return [];
  return (await list.prepare(query).bind(JSON.stringify(keys), MOST_AREAS).all<Area>()).results;
}

/** @throws {never} */
function byKey(areas: readonly Area[]): Known {
  const known = new Map<string, readonly Area[]>();
  for (const area of areas) known.set(area.key, [...(known.get(area.key) ?? []), area]);
  return known;
}

/** @throws {never} */
function beginsWith(...keys: readonly string[]): string {
  const names = [...new Set(keys)].filter((key) => key !== "").map((key) => `"${key}"`);
  return `{tight} : (${names.length === 0 ? NO_NAME : names.join(" OR ")})`;
}

// spec/cloud/find.md, "Story: Find a business's number / Up to five places are shown, the exact name first, then the surest and then the nearest, and equal names are marked"
async function searchAround(list: D1Database, area: Area, { words, whole, wanted, match, keeps, mostNames = Infinity }: Search): Promise<Seen> {
  const cells = cellsAround(area);
  const [mine, all, only] = [tight(words), tight(whole), wanted.keys.join("")];
  const { results } = await list
    .prepare(FIND_PLACES)
    .bind(
      `(${match}) AND ${cells}`,
      area.lat,
      area.lon,
      narrowing(area),
      mine,
      all,
      only,
      `{kind} : (${allOf(wanted.ways)}) AND ${cells}`,
      `(({said kind} : (${allOf(wantedIn(whole).ways)})) OR (${beginsWith(mine, all, only)})) AND ${cells}`,
      leastSure,
      quiteSure,
      keeps === undefined ? MOST_ROWS : MOST_ROWS_TO_SIFT,
      `${beginsWith(...[mine, all].filter((name) => name !== only))} AND ${cells}`,
    )
    .all<PlaceRow>();
  if (new Set(results.map(({ name }) => saidAs(name))).size > mostNames) return { area, places: [], first: undefined };
  const near = results
    .filter((row) => keeps?.(row) ?? true)
    .map((row) => ({ ...row, from: FROM, meters: metersBetween(area, row) }))
    .filter(({ sure, meters }) => isShown(sure, meters))
    .sort(
      (one, other) =>
        Number(comesFirst(other.fit, other.sure, other.meters, one.fit, one.sure, one.meters)) - Number(comesFirst(one.fit, one.sure, one.meters, other.fit, other.sure, other.meters)),
    );
  return { area, places: offer(near), first: near[0] };
}

/** @throws {never} */
function plainly({ words, whole, wanted }: Said): Search {
  return { words, whole, wanted, match: `({said tight kind} : (${allOf(wanted.ways)})) OR (${beginsWith(tight(words), tight(whole))})` };
}

async function searchPlainly(list: D1Database, area: Area, rests: readonly (readonly Word[])[], whole: readonly Word[]): Promise<Seen | undefined> {
  for (const words of rests) {
    const seen = await searchAround(list, area, plainly({ words, whole, wanted: wantedIn(words) }));
    if (seen.places.length > 0) return seen;
  }
  return undefined;
}

async function spellingsOf(list: D1Database, keys: readonly string[]): Promise<readonly Spelling[]> {
  const slips = keys.filter((key) => key.length >= SHORTEST_SPELLED && !/^\d+$/.test(key)).flatMap(slipsOf);
  return (await list.prepare(FIND_SPELLINGS).bind(JSON.stringify(keys), JSON.stringify(slips), MOST_SPELLINGS).all<Spelling>()).results;
}

/** @throws {never} */
function withStreets(ways: readonly (readonly string[])[]): string {
  return ways
    .map((way) => {
      const inStreet = way.flatMap((one) => (one.includes(" ") ? [] : inStreets(one.replaceAll('"', "")).map((name) => `"${name}"`)));
      return inStreet.length === 0 ? `({said tight kind} : ${allOf([way])})` : `(({said tight kind} : ${allOf([way])}) OR ({street} : ${allOf([inStreet])}))`;
    })
    .join(" AND ");
}

/** @throws {never} */
function soundsLike(typed: string, name: string): boolean {
  const begins = typed.slice(0, SAME_BEGINNING);
  return saidAs(name)
    .split(" ")
    .some((word) => isOneSlipAway(typed, word) || (begins.length === SAME_BEGINNING && word.startsWith(begins) && Math.abs(word.length - typed.length) <= 2));
}

/** @throws {never} */
function looserSearches({ words, whole }: Omit<Said, "wanted">, spellings: readonly Spelling[]): readonly Search[] {
  const { keys } = wantedIn(words);
  const isKnown = (key: string) => isEveryday(key) || key.length < SHORTEST_SPELLED || spellings.some(({ word }) => word === key);
  const others = (key: string) =>
    key.length < SHORTEST_SPELLED ? [] : [...new Set([...everydayNear(key), ...spellings.flatMap(({ word }) => (isOneSlipAway(key, word) ? [word] : []))])].filter((word) => word !== key).slice(0, OTHER_SPELLINGS);
  const corrected = (some: readonly Word[], corrects: (key: string) => boolean) => some.map((word) => (corrects(word.key) ? { ...word, key: others(word.key)[0] ?? word.key } : word));
  const spelled = (corrects: (key: string) => boolean): Search => {
    const right = corrected(words, corrects);
    const wanted = wantedIn(right);
    const more = new Map(keys.filter(corrects).map((key) => [`"${others(key)[0] ?? ""}"`, others(key).slice(1).map((word) => `"${word}"`)]));
    return { words: right, whole: corrected(whole, corrects), wanted, match: withStreets(wanted.ways.map((way) => [...way, ...(more.get(way[0] ?? "") ?? [])])) };
  };
  const isKindOfPlace = (key: string) => isEveryday(key) || spellings.some(({ word, isKind }) => word === key && isKind === 1);
  const said = { words, whole, wanted: wantedIn(words) };
  const namesTyped = keys.filter((key) => !isKindOfPlace(key));
  const names = namesTyped.map((key) => [`"${key}"`, ...others(key).map((word) => `"${word}"`)]);
  const searches: Search[] = [spelled((key) => !isKnown(key)), spelled(() => true)];
  for (const key of keys.filter((one) => !isKnown(one))) {
    const half = `({said} : "${key.slice(0, SHORTEST_BEGINNING)}" *)`;
    const rest = keys.length === 1 ? "" : `({said tight kind} : (${allOf(wantedIn(words.filter((word) => word.key !== key)).ways)}))`;
    const keeps = ({ name }: PlaceRow) => soundsLike(key, name);
    searches.push({ ...said, match: rest === "" ? half : `${half} AND ${rest}`, keeps });
    if (rest !== "") searches.push({ ...said, match: rest, keeps });
  }
  const away = withoutStreet(words);
  if (away !== words && away.length > 0) searches.push(plainly({ words: away, whole, wanted: wantedIn(away) }));
  if (names.length > 0 && names.length < keys.length) searches.push({ ...said, match: `{said tight} : (${allOf(names)})` });
  if (names.length >= FEWEST_TO_LEAVE_ONE) {
    const butOne = names.map((_, at) => `(${allOf(names.filter((_name, other) => other !== at))})`);
    searches.push({ ...said, match: `{said tight} : (${butOne.join(" OR ")})` });
  }
  for (const key of keys.toReversed().filter((one, at) => keys.length > 1 && (at === 0 || !isKnown(one)))) {
    const left = words.filter((word) => word.key !== key);
    if (keysOf(left).some((one) => namesTyped.includes(one))) searches.push({ ...said, match: `{said tight} : (${allOf(wantedIn(left).ways)})`, mostNames: FEW });
  }
  const kinds = words.filter(({ key }) => isKindOfPlace(key) && !NEIGHBORHOODS.has(key));
  if (kinds.length > 0 && keys.some((key) => NEIGHBORHOODS.has(key))) searches.push(plainly({ words: kinds, whole: kinds, wanted: wantedIn(kinds) }));
  return searches;
}

// spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
async function searchLoosely(list: D1Database, area: Area, rests: readonly (readonly Word[])[], whole: readonly Word[]): Promise<Seen | undefined> {
  const spellings = await spellingsOf(list, keysOf(whole));
  for (const words of rests) {
    for (const search of looserSearches({ words, whole }, spellings)) {
      const seen = await searchAround(list, area, search);
      if (seen.places.length > 0) return seen;
    }
  }
  return undefined;
}

export async function dateOfList(list: D1Database | undefined): Promise<string | undefined> {
  const row = await list?.prepare("SELECT release FROM list WHERE id = 1").first<{ readonly release: string }>();
  return row?.release.slice(0, 10);
}

/** @throws {never} */
function helpIn(readings: readonly Reading[]): Help | undefined {
  for (const { rests } of readings) {
    const help = rests.map((rest) => helpNeeded(keysOf(rest).join(" "))).find((one) => one !== undefined);
    if (help !== undefined) return help;
  }
  return undefined;
}

// spec/cloud/find.md, "Story: Find a business's number / Who looks for help in an emergency is told at once to call 911, however it is written"
export async function lookInList(env: Env, asks: Asks): Promise<FindView | Help> {
  if (env.PLACES === undefined) throw new Error("There is no list of places");
  const view = await lookAround(env.PLACES, asks);
  if (typeof view === "string") return view;
  return isToldToCall911(false, maybeUrgent(asks.words), view.places.length) ? "Emergency" : view;
}

// spec/cloud/find.md, "Story: Find a business's number / At most one question comes back, and only when nobody could know the place"
async function lookAround(list: D1Database, asks: Asks): Promise<FindView | Help> {
  const whole = wordsOf(withoutHere(asks.words));
  const [placeSaid, homeSaid] = [wordsOf(asks.place), wordsOf(asks.area)];
  let known = byKey(await areasBy(list, FIND_AREAS, keysToKnow([whole, placeSaid, homeSaid])));
  const learnTypos = async (words: readonly Word[]): Promise<ReadonlySet<string>> => {
    const typed = typosToKnow([words], known);
    known = withTypos(known, typed.keys(), await areasBy(list, FIND_AREAS_WITH_A_SLIP, [...new Set([...typed.values()].flat())]));
    return new Set(typed.keys());
  };
  const meantBy = async (words: readonly Word[], from: Area | undefined): Promise<readonly Area[]> => {
    if (keysOf(words).length === 0) return [];
    const exact = areasCalled(words, known, from).areas;
    if (exact.length > 0) return theOnesThatCount(exact, from);
    await learnTypos(words);
    return theOnesThatCount(areasCalled(words, known, from).areas, from);
  };
  const answerFor = (saysWhere: boolean, areas: readonly Area[], found: number) => findAnswer(saysWhere, areas.length, areas[0]?.size ?? 0, areas[1]?.size ?? 0, found);
  const theOne = (areas: readonly Area[]) => (answerFor(true, areas, 1) === "PlacesFound" ? areas[0] : undefined);

  const homes = await meantBy(homeSaid, undefined);
  const home = theOne(homes);
  const about = { which: [], places: [], ...(homeSaid.length > 0 ? { home: home === undefined ? "" : labelOf(home) } : {}) };
  const show = ({ area, places }: Seen): FindView => ({ ...about, answer: "PlacesFound", near: labelOf(area), places });
  const nothing = (area: Area): FindView => ({ ...about, answer: "NothingFound", near: labelOf(area) });
  const question = (saysWhere: boolean, areas: readonly Area[]): FindView => ({
    ...about,
    answer: answerFor(saysWhere, areas, 0),
    near: "",
    which: areas.length > 1 ? areas.slice(0, mostShown).map(labelOf) : [],
  });
  const readings = readingsOf(whole, known, home, () => false);
  const readingsWithTypos = async (): Promise<readonly Reading[]> => {
    const typed = await learnTypos(whole);
    const usual = new Set((await spellingsOf(list, keysOf(whole))).filter(({ uses }) => uses >= USUAL).map(({ word }) => word));
    return readingsOf(whole, known, home, (key) => typed.has(key)).filter(
      ({ key, isSaid, rests }) => typed.has(key) && (isSaid || (!usual.has(key) && !isEveryday(key) && rests[0] !== whole)),
    );
  };
  const sightOfOneTown = async (areas: readonly Area[]): Promise<Area | undefined> => {
    if (areas[0]?.isTown !== 0) return undefined;
    const towns = [...readings, ...(await readingsWithTypos())].flatMap((reading) => theOne(theOnesThatCount(reading.areas, home)) ?? []);
    return theOne(areas.filter((area) => towns.some((town) => town.isTown === 1 && isSameTown(area, town))));
  };
  const help = helpIn(readings);
  if (help !== undefined) return help;
  const looseIn = async (area: Area, rests: readonly (readonly Word[])[]) => (says911(asks.words) ? undefined : await searchLoosely(list, area, rests, whole));

  if (keysOf(placeSaid).length > 0) {
    const areas = await meantBy(placeSaid, home);
    const area = theOne(areas);
    if (area === undefined) return question(true, areas);
    const [first] = readings.filter(({ isSaid, areas: its }) => isSaid || its.some((one) => labelOf(one) === labelOf(area)));
    const before = beforeAPlace(whole);
    const rests = [...(first?.rests ?? []), whole, ...(before === undefined ? [] : [before])];
    const seen = (await searchPlainly(list, area, rests, whole)) ?? (await looseIn(area, rests));
    return seen === undefined ? nothing(area) : show(seen);
  }

  const isHere = isNearHere(asks.words);
  const areasOf = (reading: Reading) => theOnesThatCount(reading.areas, home);
  let meant = readings.find(({ isSure }) => isSure) ?? (homeSaid.length === 0 && !isHere ? readings[0] : undefined);
  const atHome = home === undefined || (meant !== undefined && theOne(areasOf(meant)) === home) ? undefined : await searchPlainly(list, home, [whole], whole);
  if (atHome?.first !== undefined && (atHome.first.fit === exactName || saidAs(atHome.first.name).replaceAll(" ", "").startsWith(tight(whole)))) return show(atHome);
  if (meant !== undefined) {
    const areas = areasOf(meant);
    const area = theOne(areas) ?? (await sightOfOneTown(areas));
    if (area === undefined) return question(true, areas);
    const seen = await searchPlainly(list, area, meant.rests, whole);
    if (seen !== undefined) return show(seen);
  }
  const [wish, besideWhat] = wishAndSight(whole) ?? [];
  if (meant === undefined && home !== undefined && wish !== undefined && besideWhat !== undefined) {
    const sight = (await searchPlainly(list, home, [besideWhat], besideWhat))?.first;
    const seen = sight === undefined || sight.fit === 0 ? undefined : await searchPlainly(list, { ...home, ...sight, isTown: 0, size: 0 }, [wish], wish);
    if (seen !== undefined) return show(seen);
  }
  if (atHome !== undefined) return show(atHome);
  const guesses = isHere || meant !== undefined ? [] : readings;
  for (const reading of guesses.slice(0, 2)) {
    const area = theOne(areasOf(reading));
    const seen = area === undefined ? undefined : await searchPlainly(list, area, reading.rests, whole);
    if (seen !== undefined) return show(seen);
  }
  if (meant === undefined) {
    const slipped = await readingsWithTypos();
    const helpBehindATypo = helpIn(slipped);
    if (helpBehindATypo !== undefined) return helpBehindATypo;
    for (const reading of slipped.slice(0, 2)) {
      const area = theOne(areasOf(reading));
      if (area === undefined && reading.isSaid) return question(true, areasOf(reading));
      const seen = area === undefined ? undefined : await searchPlainly(list, area, reading.rests, whole);
      if (seen !== undefined) return show(seen);
      if (reading.isSaid) meant ??= reading;
    }
    meant ??= guesses.find((reading) => theOne(areasOf(reading))?.state === home?.state);
  }
  const area = (meant === undefined ? undefined : theOne(areasOf(meant))) ?? home;
  const seen = area === undefined ? undefined : await looseIn(area, meant?.rests ?? [whole]);
  if (seen !== undefined) return show(seen);
  if (meant === undefined && (saysAPlace(whole) || (home === undefined && beforeAPlace(whole) !== undefined))) return question(true, []);
  return area === undefined ? question(homeSaid.length > 0, homes) : nothing(area);
}
