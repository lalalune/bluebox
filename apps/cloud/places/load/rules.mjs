import fs from "node:fs";
import path from "node:path";
import { normalizePhoneNumber } from "@bluebox/core";
import { tollFreeAreas } from "../../gen/cloud__find.ts";
import { isFromAnotherState } from "../../src/find/area-codes.ts";
import { offeredNumber } from "../../src/find/offer.ts";
import { tokensOf } from "../../src/find/words.ts";

const TABLES = fs.readFileSync(path.join(import.meta.dirname, "../0001_places.sql"), "utf8");
export const STATE_NAMES = new Map([...TABLES.matchAll(/\('([A-Z]{2})', '([^']+)'\)/g)].map(([, code, name]) => [code, name]));
export const STATES = [...STATE_NAMES.keys()];
export const LICENSES = new Set(["CDLA-Permissive-2.0", "Apache-2.0", "CC0-1.0"]);

const STATE = /^(?:US-)?([A-Z]{2})$/;
const ZIP = /^(?:[A-Z]{2} )?(\d{5})(?:-\d{4}|\d{4})?$/;
const SIGNALS = /^Overture/;
const MACHINE = /\bATM\b/;
const TRIED_OUT = /\bnewloc\b|\bfor testing$|\bdo not use\b|^test(?:[\s_-]*(?:\d|location|store|business|listing|place|page|post|apple|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i;
const MADE_UP = /\bfazbears?\b|\b(?:krusty krab|krusty burger|chum bucket|bikini bottom|hogwarts|dunder mifflin|umbrella corporation|wayne enterprises|stark industries|batcave|diagon alley|mos eisley)\b/;
const SOMEBODYS_HOME = /^(?:my|our) (?:own )?(?:house|home|bed|bedroom|room|apartment|crib|couch|car|desk|office)$|(?<!adult) (?:family|moms|dads|grandmas|grandpas) (?:home|house|crib)$/;
const LONGEST_NAME = 80;
const LONG_NAME = 60;
const LONGEST_STREET = 80;

export function stateOf(region) {
  const [, code = ""] = STATE.exec((region ?? "").trim().toUpperCase()) ?? [];
  return STATES.includes(code) ? code : undefined;
}

export function zipOf(code) {
  return ZIP.exec((code ?? "").trim())?.[1] ?? "";
}

export function areaOf(phone) {
  return phone.slice(2, 5);
}

export function isTollFree(phone) {
  return tollFreeAreas.includes(Number(areaOf(phone)));
}

export function belongsTo(phone, state) {
  return !isFromAnotherState(phone, state);
}

function tidy(text) {
  return (text ?? "")
    .normalize("NFC")
    .replace(/[\p{C}\p{Z}\s]+/gu, " ")
    .trim();
}

function shorten(text, most) {
  if (text.length <= most) return text;
  const cut = text.slice(0, most + 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), most / 2)).replace(/[\s,;:|/&-]+$/, "");
}

export function nameOf(text) {
  const name = tidy(text);
  const first = name.split(" | ")[0];
  return shorten(name.length > LONG_NAME && tokensOf(first).length > 1 ? first : name, LONGEST_NAME);
}

export function streetOf(text) {
  return shorten(tidy(text).replace(/^[\s,]+|[\s,]+$/g, ""), LONGEST_STREET);
}

export function townOf(text, state) {
  const [first = ""] = tidy(text).split(",");
  const bare = first.replace(new RegExp(`\\s+${state}$`, "i"), "").replace(/[\s.\d-]+$/, "").trim();
  if (!/\p{L}{2}/u.test(bare) || bare.length > 40) return "";
  const isShouted = bare === bare.toUpperCase() || bare === bare.toLowerCase();
  return isShouted ? bare.toLowerCase().replace(/(?<![\p{L}'’])\p{L}/gu, (letter) => letter.toUpperCase()).replace(/^O'\p{L}/u, (start) => start.toUpperCase()) : bare;
}

export function kindOf(basic, kinds) {
  const words = [...new Set([...kinds, basic].filter((kind) => kind != null).map((kind) => kind.replaceAll("_", " ")))];
  return words.filter((one) => !words.some((other) => other !== one && ` ${other} `.includes(` ${one} `))).join(" ");
}

export function suppliersOf(sources) {
  return new Set(sources.filter((source) => !SIGNALS.test(source))).size;
}

export function isClosed(status) {
  return /closed/.test(status ?? "");
}

export function numberOf(phones, name, kind, state) {
  const offered = phones.map((phone) => offeredNumber({ phone: phone ?? "", name, kind })).filter((phone) => phone !== undefined);
  return offered.find((phone) => !isTollFree(phone) && belongsTo(phone, state)) ?? offered.find((phone) => belongsTo(phone, state)) ?? offered[0];
}

export function hasNumber(phones) {
  return phones.some((phone) => normalizePhoneNumber(phone ?? "") !== undefined);
}

export function notABusiness(name, basic, isMarkedOpen) {
  const say = tokensOf(name).join(" ");
  if (basic === "atm" || MACHINE.test(name)) return "a cash machine";
  if (TRIED_OUT.test(name)) return "a test entry";
  if (MADE_UP.test(say) || (!isMarkedOpen && SOMEBODYS_HOME.test(say))) return "a joke or a home";
  return undefined;
}

const METERS_A_DEGREE = 111_320;
const SAME_SPOT = 75;
const SAME_BLOCK = 250;

export function metersBetween(one, other) {
  return METERS_A_DEGREE * Math.hypot(other.lat - one.lat, (other.lon - one.lon) * Math.cos((one.lat * Math.PI) / 180));
}

function holds(one, other) {
  const words = new Set(one.split(" "));
  return other.split(" ").every((word) => words.has(word));
}

function streetKey(street) {
  return tokensOf(street).slice(0, 2).join(" ");
}

export function isDouble(one, other) {
  const meters = metersBetween(one, other);
  if (one.phone === other.phone) return meters <= SAME_BLOCK && (holds(one.say, other.say) || holds(other.say, one.say));
  if (one.say !== other.say) return false;
  return meters <= SAME_SPOT || (meters <= SAME_BLOCK && one.street !== "" && streetKey(one.street) === streetKey(other.street));
}

export function isBetter(one, other) {
  const worth = ({ sure, open, phone, suppliers, street, say }) => [sure, open, isTollFree(phone) ? 0 : 1, suppliers, street === "" ? 0 : 1, say.length];
  const [mine, theirs] = [worth(one), worth(other)];
  const at = mine.findIndex((value, each) => value !== theirs[each]);
  return at === -1 ? one.id < other.id : mine[at] > theirs[at];
}

const SIGHTS = new Set(
  "park national_park state_park public_plaza botanical_garden beach pier lake zoo aquarium amusement_park theme_park airport train_station stadium_arena baseball_stadium football_stadium basketball_stadium soccer_stadium shopping_mall outlet_mall museum art_museum science_museum history_museum childrens_museum contemporary_art_museum college_university convention_center lighthouse island".split(
    " ",
  ),
);
const SCHOOL = /\b(?:university|college|institute)\b/;
const COMMON =
  /^(?:the )?(?:dog|city|town|central business|public|community|local|mobile home|office|business|industrial|playground|skate|picnic|parking|food|bus|train|gas)? ?(?:park|playground|beach|lake|pier|airport|museum|mall|plaza|square|station|stadium|college|university|zoo|island)$/;
const MOST_SAID = 5;
const AROUND = new Set("square plaza park heights beach village wharf district hill hills valley pier island point landing harbor marina terrace commons bay town quarter circle triangle junction mission".split(" "));
const NOT_A_START = new Set(
  "a an the of at in on by near and for to from de la my our your new old medical dental office business professional shopping auto dog food home mobile trailer trade industrial executive corporate apartment apartments historic downtown".split(
    " ",
  ),
);

export function isSight(basic, kinds, say) {
  const words = say.split(" ");
  if (!SIGHTS.has(basic) && !SIGHTS.has(kinds.at(-1))) return false;
  if (words.length > MOST_SAID || say.length < 5 || COMMON.test(say) || /^\d+$/.test(say)) return false;
  return !(basic === "college_university" || kinds.includes("college_university")) || SCHOOL.test(say);
}

export function sightCalled(say, town, state) {
  let words = ` ${say} `;
  for (const end of [state.toLowerCase(), tokensOf(STATE_NAMES.get(state) ?? "").join(" "), tokensOf(town).join(" ")]) {
    if (end !== "" && words.endsWith(` ${end} `)) words = words.slice(0, -end.length - 1);
  }
  return words.trim();
}

export function surroundingsIn(say) {
  const words = say.split(" ");
  const found = new Set();
  for (let length = 2; length <= 3; length += 1) {
    for (let from = 0; from + length <= words.length; from += 1) {
      const last = words[from + length - 1];
      if (AROUND.has(last) && !NOT_A_START.has(words[from]) && !/^\d/.test(words[from]) && words.length > length) found.add(words.slice(from, from + length).join(" "));
    }
  }
  return [...found].map((phrase) => [phrase, ` ${say} `.replace(` ${phrase} `, " ").trim()]);
}
