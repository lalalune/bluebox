import { mostMetersAway, whoCounts } from "../../gen/cloud__find.ts";
import { isEveryday, isFiller } from "./wanted.ts";
import { isOneSlipAway, slipsOf, tight, wordsOf, type Word } from "./words.ts";

export interface Point {
  readonly lat: number;
  readonly lon: number;
}

export interface Area extends Point {
  readonly key: string;
  readonly name: string;
  readonly town: string;
  readonly state: string;
  readonly stateName: string;
  readonly isTown: number;
  readonly size: number;
}

export type Known = ReadonlyMap<string, readonly Area[]>;

export interface Reading {
  readonly key: string;
  readonly areas: readonly Area[];
  readonly rests: readonly (readonly Word[])[];
  readonly isSaid: boolean;
  readonly isSure: boolean;
  readonly weight: number;
}

const STATES: Readonly<Record<string, string>> = Object.fromEntries(
  `alabama ala AL,alaska AK,arizona ariz AZ,arkansas ark AR,california calif cali CA,colorado colo CO,connecticut conn CT,delaware DE,districtcolumbia dc DC,florida fla FL,georgia GA,hawaii HI,
idaho ID,illinois ill IL,indiana IN,iowa IA,kansas kans KS,kentucky KY,louisiana LA,maine ME,maryland MD,massachusetts mass MA,michigan mich MI,minnesota minn MN,mississippi miss MS,missouri MO,montana mont MT,
nebraska nebr NE,nevada nev NV,newhampshire NH,newjersey jersey NJ,newmexico NM,newyork NY,northcarolina ncarolina NC,northdakota ndakota ND,ohio OH,oklahoma okla OK,oregon ore OR,
pennsylvania penn penna PA,rhodeisland RI,southcarolina scarolina SC,southdakota sdakota SD,tennessee tenn TN,texas tex TX,utah UT,vermont VT,virginia VA,washington wash WA,westvirginia wvirginia WV,wisconsin wis wisc WI,wyoming WY`
    .split(",")
    .flatMap((line) => {
      const names = line.trim().split(" ");
      const code = names.at(-1) ?? "";
      return [...names.slice(0, -1), code.toLowerCase()].map((name) => [name, code]);
    }),
);
const NICKNAMES: ReadonlyMap<string, readonly [string, string]> = new Map(
  `sf sanfrancisco CA,sanfran sanfrancisco CA,frisco sanfrancisco CA,nyc newyork NY,newyorkcity newyork NY,bigapple newyork NY,la losangeles CA,kc kansascity MO,kcmo kansascity MO,kck kansascity KS,
dc washington DC,washingtondc washington DC,philly philadelphia PA,philli philadelphia PA,vegas lasvegas NV,nola neworleans LA,atl atlanta GA,chitown chicago IL,okc oklahomacity OK,slc saltlakecity UT,stl stlouis MO,
stlouie stlouis MO,indy indianapolis IN,cincy cincinnati OH,cinci cincinnati OH,jax jacksonville FL,pdx portland OR,abq albuquerque NM,atx austin TX,htx houston TX,huston houston TX,dtx dallas TX,ftw ftworth TX,
stpete stpetersburg FL,stpetersberg stpetersburg FL,cosprings coloradosprings CO,colosprings coloradosprings CO,nash nashville TN,msp minneapolis MN,mpls minneapolis MN,rva richmond VA,sanantone sanantonio TX,
pittsburg pittsburgh PA,pgh pittsburgh PA,cbus columbus OH,cle cleveland OH,det detroit MI,phx phoenix AZ,ftlaud ftlauderdale FL,sandiago sandiego CA,cincinatti cincinnati OH,cincinnatti cincinnati OH,bmore baltimore MD`
    .split(",")
    .map((line) => {
      const [nickname = "", name = "", state = ""] = line.trim().split(" ");
      return [nickname, [name, state]];
    }),
);
const ONLY_BEHIND: ReadonlySet<string> = new Set(["la", "nash", "det", "cle", "frisco"]);
const ALSO_A_TOWN: ReadonlySet<string> = new Set(["newyork", "washington"]);
const BESIDE: ReadonlySet<string> = new Set(["in", "near", "around", "outside", "inside"]);
const TO_BESIDE: ReadonlySet<string> = new Set(["close", "next", "nearest", "closest"]);
const AT: ReadonlySet<string> = new Set(["by", "at", "from"]);
const PARTS: ReadonlySet<string> = new Set("downtown uptown midtown greater metro old city town area north south east west northern southern suburban suburbs".split(" "));
const COUNTRY: ReadonlySet<string> = new Set(["usa", "us", "america", "unitedstates"]);
const LONGEST_PLACE = 7;
const LONGEST_TYPO = 4;
const SHORTEST_TYPO = 5;
const BIG = 5_000;
export const METERS_A_DEGREE = 111_320;

/** @throws {never} */
export function isBeside(words: readonly Word[], at: number): boolean {
  const { key } = words[at] ?? { key: "" };
  return BESIDE.has(key) || (key === "to" && TO_BESIDE.has(words[at - 1]?.key ?? ""));
}

/** @throws {never} */
export function labelOf({ name, town, stateName }: Pick<Area, "name" | "town" | "stateName">): string {
  return [name, town === name ? "" : town, stateName].filter((part) => part !== "").join(", ");
}

/** @throws {never} */
export function metersBetween(from: Point, to: Point): number {
  return Math.round(METERS_A_DEGREE * Math.hypot(to.lat - from.lat, (to.lon - from.lon) * narrowing(from)));
}

/** @throws {never} */
export function narrowing({ lat }: Pick<Point, "lat">): number {
  return Math.cos((lat * Math.PI) / 180);
}

/** @throws {never} */
function spans(words: readonly Word[], longest: number): readonly (readonly [number, number])[] {
  const found: [number, number][] = [];
  for (let start = 0; start < words.length; start += 1) {
    for (let end = start + 1; end <= Math.min(words.length, start + longest); end += 1) {
      if (words[start]?.key !== "" && words[end - 1]?.key !== "") found.push([start, end]);
    }
  }
  return found;
}

/** @throws {never} */
export function keysToKnow(texts: readonly (readonly Word[])[]): readonly string[] {
  const keys = texts.flatMap((words) => spans(words, LONGEST_PLACE).map(([start, end]) => tight(words.slice(start, end))));
  return [...new Set(keys.flatMap((key) => [key, NICKNAMES.get(key)?.[0] ?? key]))];
}

/** @throws {never} */
export function typosToKnow(texts: readonly (readonly Word[])[], known: Known): ReadonlyMap<string, readonly string[]> {
  const typed = new Map<string, readonly string[]>();
  for (const words of texts) {
    for (const [start, end] of spans(words, LONGEST_TYPO)) {
      const key = tight(words.slice(start, end));
      if (key.length >= SHORTEST_TYPO && !/^\d+$/.test(key) && !known.has(key) && !Object.hasOwn(STATES, key) && !NICKNAMES.has(key)) typed.set(key, slipsOf(key));
    }
  }
  return typed;
}

/** @throws {never} */
export function withTypos(known: Known, typed: Iterable<string>, areas: readonly Area[]): Known {
  const all = new Map(known);
  for (const key of typed) {
    const longer = areas.filter((area) => area.key.startsWith(key));
    const slipped = areas.filter((area) => isOneSlipAway(key, area.key));
    const meant = longer.length > 0 ? longer : slipped;
    if (meant.length > 0) all.set(key, [...new Set(meant)]);
  }
  return all;
}

/** @throws {never} */
function townsFirst(areas: readonly Area[]): readonly Area[] {
  const towns = areas.filter(({ isTown }) => isTown === 1);
  return towns.length > 0 ? towns : areas;
}

/** @throws {never} */
function calledSo(key: string, state: string | undefined, known: Known): readonly Area[] {
  const [name, inState] = NICKNAMES.get(key) ?? [];
  const nicknamed = name === undefined ? [] : (known.get(name) ?? []).filter((area) => area.isTown === 1 && area.state === inState);
  const all = [...new Set([...nicknamed, ...(known.get(key) ?? [])])].sort((one, other) => other.size - one.size);
  return townsFirst(state === undefined ? all : all.filter((area) => area.state === state));
}

/** @throws {never} */
function sightIn(words: readonly Word[], state: string | undefined, known: Known): readonly Area[] {
  for (let cut = words.length - 1; cut > 0; cut -= 1) {
    const [before, behind] = [words.slice(0, cut), words.slice(cut)];
    const isJoin = (key: string) => key === "" || BESIDE.has(key) || AT.has(key);
    while (isJoin(before.at(-1)?.key ?? " ")) before.pop();
    const towns = calledSo(tight(behind), state, known).filter(({ isTown }) => isTown === 1);
    const sights = (known.get(tight(before)) ?? []).filter(({ isTown, town, state: its }) => isTown === 0 && towns.some((other) => (other.town === "" ? other.name : other.town) === town && other.state === its));
    if (sights.length > 0) return sights;
  }
  return [];
}

/** @throws {never} */
function named(words: readonly Word[], state: string | undefined, known: Known): readonly Area[] {
  const whole = calledSo(tight(words), state, known);
  if (whole.length > 0) return whole;
  const sights = sightIn(words, state, known);
  if (sights.length > 0) return sights;
  const bare = [...words];
  while (bare.length > 1 && PARTS.has(bare[0]?.key ?? "")) bare.shift();
  while (bare.length > 1 && PARTS.has(bare.at(-1)?.key ?? "")) bare.pop();
  return bare.length === words.length ? [] : calledSo(tight(bare), state, known);
}

/** @throws {never} */
function stateAtTheEnd(words: readonly Word[], length: number): string | undefined {
  const key = tight(words.slice(-length));
  return length < words.length && Object.hasOwn(STATES, key) ? STATES[key] : undefined;
}

/** @throws {never} */
export function stateCalled(words: readonly Word[]): string | undefined {
  const states = [3, 2, 1].map((length) => tight(words.slice(-length))).filter((key) => Object.hasOwn(STATES, key));
  return STATES[states[0] ?? ""];
}

// spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
/** @throws {never} */
export function areasCalled(text: readonly Word[], known: Known, home: Area | undefined): { readonly areas: readonly Area[]; readonly saysState: boolean } {
  let words = text.filter(({ key }) => key !== "");
  while (words.length > 1 && COUNTRY.has(words.at(-1)?.key ?? "")) words = words.slice(0, -1);
  const zip = words.at(-1)?.key ?? "";
  if (/^\d{5}$/.test(zip)) {
    const areas = known.get(zip) ?? [];
    words = words.slice(0, -1);
    if (areas.length > 0) return { areas: words.length === 0 || areasCalled(words, known, home).areas.length > 0 ? areas : [], saysState: true };
  }
  const key = tight(words);
  const state = STATES[key];
  if (Object.hasOwn(STATES, key) && !ALSO_A_TOWN.has(key)) {
    const atHome = home === undefined ? [] : calledSo(key, home.state, known).filter(({ name, stateName }) => name !== stateName);
    if (atHome.length > 0) return { areas: atHome, saysState: true };
    if (home?.state === state) return { areas: home === undefined ? [] : [home], saysState: true };
    return { areas: NICKNAMES.has(key) ? calledSo(key, undefined, known) : [], saysState: true };
  }
  const whole = calledSo(key, undefined, known);
  if (whole.length > 0) return { areas: whole, saysState: false };
  for (const length of [3, 2, 1]) {
    const saysIt = stateAtTheEnd(words, length);
    const areas = saysIt === undefined ? [] : named(words.slice(0, -length), saysIt, known);
    if (areas.length > 0) return { areas, saysState: true };
  }
  const sights = sightIn(words, undefined, known);
  return sights.length > 0 ? { areas: sights, saysState: true } : { areas: words.length === 0 ? [] : named(words, undefined, known), saysState: false };
}

/** @throws {never} */
export function isSameTown(one: Area, other: Area | undefined): boolean {
  const townOf = ({ town, name }: Area) => (town === "" ? name : town);
  return one.state === other?.state && townOf(one) === townOf(other);
}

/** @throws {never} */
export function theOnesThatCount(areas: readonly Area[], home: Area | undefined): readonly Area[] {
  const inOwnState = home === undefined ? [] : areas.filter(({ state }) => state === home.state);
  const atHome = areas.filter((area) => isSameTown(area, home));
  const counting = { HomeTown: atHome, OwnState: inOwnState, Anywhere: areas }[whoCounts(atHome.length, inOwnState.length)];
  const labels = counting.map(labelOf);
  const [first] = counting;
  return counting.filter(
    (area, at) => area === first || (labels.indexOf(labelOf(area)) === at && !(first?.isTown === 1 && area.name === first.name && metersBetween(first, area) <= mostMetersAway)),
  );
}

/** @throws {never} */
function besideAt(words: readonly Word[], start: number): number | undefined {
  let at = start - 1;
  while (words[at]?.key === "") at -= 1;
  return isBeside(words, at) || AT.has(words[at]?.key ?? "") ? at : undefined;
}

/** @throws {never} */
function firstBeside(words: readonly Word[], alsoAt = false): number {
  return words.findIndex(({ key }, at) => at > 0 && (isBeside(words, at) || (alsoAt && AT.has(key))));
}

/** @throws {never} */
export function saysAPlace(words: readonly Word[]): boolean {
  const at = firstBeside(words);
  return at > 0 && at < words.length - 1;
}

/** @throws {never} */
export function wishAndSight(words: readonly Word[]): readonly [wish: readonly Word[], sight: readonly Word[]] | undefined {
  const at = firstBeside(words, true);
  return at > 0 && at < words.length - 1 ? [words.slice(0, at), words.slice(at + 1)] : undefined;
}

/** @throws {never} */
export function beforeAPlace(words: readonly Word[]): readonly Word[] | undefined {
  const beside = firstBeside(words);
  const cut = beside > 0 ? beside : words.findIndex(({ isAfterComma }, at) => isAfterComma && at > 0);
  return cut > 0 ? words.slice(0, cut) : undefined;
}

// spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
/** @throws {never} */
export function readingsOf(words: readonly Word[], known: Known, home: Area | undefined, isTypo: (key: string) => boolean): readonly Reading[] {
  return spans(words, LONGEST_PLACE)
    .flatMap(([start, end]): Reading[] => {
      const span = words.slice(start, end);
      const key = tight(span);
      const { areas, saysState } = areasCalled(span, known, home);
      const [first] = theOnesThatCount(areas, home);
      const beside = besideAt(words, start);
      const isAtTheEnd = words.slice(end).every(isFiller);
      if (first === undefined || (ONLY_BEHIND.has(key) && beside === undefined && !isAtTheEnd) || (key.length < 3 && STATES[key] !== undefined && beside === undefined && !NICKNAMES.has(key))) return [];
      const isAtTheStart = words.slice(0, start).every(isFiller);
      const isBetweenCommas =
        (words[start]?.isAfterComma === true || isAtTheStart) && (end === words.length || words[end]?.isAfterComma === true) && (start > 0 || end < words.length);
      const next = words[end];
      const endsHere = next === undefined || next.isAfterComma || isFiller(next) || isBeside(words, end) || isEveryday(next.key);
      const isSaid = (beside !== undefined && endsHere && (first.isTown === 0 || !AT.has(words[beside]?.key ?? ""))) || isBetweenCommas;
      const isHome = isSameTown(first, home);
      const isKnownWell = NICKNAMES.has(key) || (first.isTown === 1 && first.size >= BIG);
      const before = words.slice(0, beside ?? start);
      const cut = firstBeside(words);
      const rest = [...before, ...words.slice(end)];
      const rests = [rest, ...(cut > 0 && cut < start ? [words.slice(0, cut)] : [])].filter((some) => some.some(({ key: one }) => one !== ""));
      return [
        {
          key,
          areas,
          rests: first.isTown === 0 && (rests.length === 0 || areasCalled(rest, known, home).areas.length > 0) ? [wordsOf(first.name)] : rests.length === 0 ? [words] : rests,
          isSaid,
          isSure: isSaid || (saysState && span.length > 1) || isHome || (isAtTheEnd && isKnownWell),
          weight:
            (isSaid ? 32 : 0) +
            (saysState && span.length > 1 ? 8 : 0) +
            (isAtTheEnd ? 4 : 0) +
            (isHome ? 3 : 0) +
            (isKnownWell ? 2 : 0) +
            (isAtTheStart ? 1 : 0) +
            span.length / 2 -
            (isTypo(key) ? 6 : 0),
        },
      ];
    })
    .sort((one, other) => other.weight - one.weight);
}
