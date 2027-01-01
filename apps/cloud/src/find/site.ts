import { isRecord } from "@bluebox/core";
import { offeredNumber, type Candidate } from "./offer.ts";

const NOTE_BEGINS = /<script\b[^>]{0,300}\btype\s{0,3}=\s{0,3}["']?application\/ld\+json\b[^>]{0,300}>/gi;
const NOTE_ENDS = "</script";
const PHONE_LINK = /\bhref\s{0,3}=\s{0,3}["']\s{0,3}tel:([^"']{7,40})["']/gi;
const SIGNS: Readonly<Record<string, string>> = { amp: "&", quot: '"', apos: "'", nbsp: " ", rsquo: "’", ndash: "–", mdash: "—" };
const LONGEST_NAME = 80;
const LONGEST_STREET = 120;
const LONGEST_TEXT = 1_000;
const DEEPEST = 6;
const MOST_NOTES = 200;
const BUSINESS =
  /(?:Business|Organization|Corporation|Restaurant|Establishment|Store|Shop|Hotel|Motel|Hostel|Resort|BedAndBreakfast|Physician|Dentist|Clinic|Hospital|Pharmacy|Optician|Veterinary\w*|Service|Repair|Dealer|Rental|Salon|Spa|Gym|Club|Theater|Museum|Library|School|CollegeOrUniversity|Bakery|Brewery|Winery|Bar|Pub|Cafe|Plumber|Electrician|Locksmith|Contractor|Painter|Attorney|Notary|Agency|Agent|Bank|Office|Station|Center|Laundry|Airline|Airport|Church|Florist)$/;
const ABOUT_PEOPLE: ReadonlySet<string> = new Set(
  "founder founders employee employees member members author creator owner contributor editor performer actor accountablePerson alumni review reviews customer sponsor person knows spouse parent children".split(" "),
);
const IN_AMERICA = /^(?:|us|usa|united states(?: of america)?)$/i;

type Fields = Readonly<Record<string, unknown>>;
type Business = Omit<Candidate, "from">;

/** @throws {never} */
function plain(value: unknown, longest: number): string {
  if (typeof value !== "string") return "";
  return value
    .slice(0, LONGEST_TEXT)
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]{2,6}));/gi, (sign: string, ten?: string, sixteen?: string, name?: string) => {
      const code = Number.parseInt(ten ?? sixteen ?? "", ten === undefined ? 16 : 10);
      return Number.isNaN(code) ? (SIGNS[name?.toLowerCase() ?? ""] ?? sign) : code > 31 && code < 0x11_0000 ? String.fromCodePoint(code) : " ";
    })
    .replace(/<[^>]*>|[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, longest);
}

/** @throws {never} */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** @throws {never} */
function notesOn(page: string): readonly string[] {
  const notes: string[] = [];
  let done = 0;
  for (const { 0: begins, index } of page.matchAll(NOTE_BEGINS)) {
    if (index < done) continue;
    const start = index + begins.length;
    const end = page.indexOf(NOTE_ENDS, start);
    if (end < 0 || notes.length === MOST_NOTES) break;
    notes.push(page.slice(start, end));
    done = end;
  }
  return notes;
}

/** @throws {never} */
function recordsIn(value: unknown, depth = 0): readonly Fields[] {
  if (depth > DEEPEST) return [];
  if (Array.isArray(value)) return value.slice(0, MOST_NOTES).flatMap((part) => recordsIn(part, depth + 1));
  if (!isRecord(value) || [value["@type"]].flat().includes("Person")) return [];
  return [value, ...Object.entries(value).flatMap(([name, part]) => (typeof part === "object" && !ABOUT_PEOPLE.has(name) ? recordsIn(part, depth + 1) : []))];
}

/** @throws {never} */
function addressOf(value: unknown): Pick<Business, "street" | "town" | "state"> & { readonly isForeign: boolean } {
  const [address] = Array.isArray(value) ? (value as readonly unknown[]) : [value];
  if (!isRecord(address)) return { street: "", town: "", state: "", isForeign: false };
  const { streetAddress, addressLocality, addressRegion, addressCountry } = address;
  const country = plain(isRecord(addressCountry) ? addressCountry.name : addressCountry, LONGEST_NAME);
  return {
    street: plain(streetAddress, LONGEST_STREET),
    town: plain(addressLocality, LONGEST_NAME),
    state: plain(addressRegion, LONGEST_NAME),
    isForeign: !IN_AMERICA.test(country),
  };
}

/** @throws {never} */
function businessOf({ name, telephone, address, "@type": type }: Fields): readonly Business[] {
  const { isForeign, ...place } = addressOf(address);
  const phone = plain(Array.isArray(telephone) ? telephone[0] : telephone, LONGEST_NAME);
  const kind = [type].flat().map((one) => plain(one, LONGEST_NAME).replace(/(?<=[a-z])(?=[A-Z])/g, " ")).join(" ");
  const called = plain(name, LONGEST_NAME);
  const isBusiness = [type].flat().some((one) => typeof one === "string" && BUSINESS.test(one));
  return called === "" || !isBusiness || isForeign ? [] : [{ ...place, name: called, kind, phone }];
}

// spec/cloud/find.md, "Story: Find a business's number / The owner picks the source, and it stays closed until that source is ready"
/** @throws {never} */
export function businessesOn(page: string): readonly Business[] {
  const noted = notesOn(page).flatMap((note) => recordsIn(parsed(note))).flatMap(businessOf);
  const whole = noted.filter(({ street, phone }) => street !== "" && phone !== "");
  const [first] = noted;
  if (whole.length > 0 || first === undefined) return whole;
  const linked = [...page.matchAll(PHONE_LINK)].map(([, link = ""]) => link.replaceAll("%20", " "));
  const numbers = new Set([...noted.map(({ phone }) => phone), ...linked].flatMap((phone) => offeredNumber({ ...first, phone }) ?? []));
  const [phone, another] = numbers;
  return phone === undefined || another !== undefined ? [] : [{ ...first, phone }];
}
