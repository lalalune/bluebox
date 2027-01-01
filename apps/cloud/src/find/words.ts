export interface Word {
  readonly key: string;
  readonly isAfterComma: boolean;
}

const OTHER_LETTERS: Readonly<Record<string, string>> = { ø: "o", đ: "d", ð: "d", ł: "l", ß: "ss", æ: "ae", œ: "oe", ı: "i", þ: "th" };
const LETTER = /[\p{L}\p{N}]/u;
const ONE_WAY: ReadonlyMap<string, string> = new Map(
  `saint st,street st,fort ft,mount mt,avenue ave,av ave,road rd,boulevard blvd,square sq,centre center,ctr center,highway hwy,parkway pkwy,heights hts,spgs springs,theatre theater,
one 1,two 2,three 3,four 4,five 5,six 6,seven 7,eight 8,nine 9,ten 10,eleven 11,twelve 12,
first 1st,second 2nd,third 3rd,fourth 4th,fifth 5th,sixth 6th,seventh 7th,eighth 8th,ninth 9th,tenth 10th`
    .split(",")
    .map((pair) => {
      const [long = "", short = ""] = pair.trim().split(" ");
      return [long, short];
    }),
);
const NOT_SAID: ReadonlySet<string> = new Set(["the", "and", "of", "n"]);
const LONGEST_SPELLED = 30;
const LONG = 8;
const SHORTEST_LONG_FORM = 5;

/** @throws {never} */
function plainDigit(sign: string): string {
  let first = sign.codePointAt(0) ?? 0;
  const last = first;
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first -= 1;
  return String((last - first) % 10);
}

/** @throws {never} */
function plainLetters(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036F\u20E3\uFE0F]/g, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[øđðłßæœıþ]/g, (letter) => OTHER_LETTERS[letter] ?? letter)
    .replace(/(?![0-9])\p{Nd}/gu, plainDigit)
    .replace(/['’‘`´ʼ]/g, "");
}

/** @throws {never} */
export function tokensOf(text: string): readonly string[] {
  return plainLetters(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/** @throws {never} */
function isInitial(word: string | undefined): boolean {
  return word !== undefined && /^\p{Script=Latin}$/u.test(word);
}

// spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
/** @throws {never} */
export function wordsOf(text: string): readonly Word[] {
  const joined = plainLetters(text)
    .replace(/\s(?:and|n)\s/g, " & ")
    .replace(/(?<![\p{L}\p{N}])(\p{L}{1,2})\s?&\s?(\p{L}{1,2})(?![\p{L}\p{N}])/gu, "$1$2");
  const words: { key: string; isAfterComma: boolean }[] = [];
  let isAfterComma = false;
  let wasInitial = false;
  let hasDot = false;
  for (const piece of joined.split(/([\p{L}\p{N}]+)/u)) {
    if (!LETTER.test(piece)) {
      isAfterComma ||= /[,;|]/.test(piece);
      hasDot = piece.includes(".");
      continue;
    }
    const last = words.at(-1);
    const isMoreInitials = wasInitial && isInitial(piece) && !isAfterComma && (hasDot || last?.key !== "a");
    const isOwner = piece === "s" && last !== undefined && last.key.length > 1 && !isAfterComma;
    if (last !== undefined && (isMoreInitials || isOwner)) last.key += piece;
    else words.push({ key: piece, isAfterComma });
    wasInitial = isInitial(piece);
    isAfterComma = false;
  }
  return words.map((word) => ({ ...word, key: NOT_SAID.has(word.key) && words.length > 1 ? "" : (ONE_WAY.get(word.key) ?? word.key) }));
}

/** @throws {never} */
export function keysOf(words: readonly Word[]): readonly string[] {
  return words.map(({ key }) => key).filter((key) => key !== "");
}

/** @throws {never} */
export function saidAs(text: string): string {
  const words = wordsOf(text);
  const keys = keysOf(words);
  return (keys.length > 0 ? keys : tokensOf(text)).join(" ");
}

/** @throws {never} */
export function tight(words: readonly Word[]): string {
  return keysOf(words).join("");
}

/** @throws {never} */
function withoutDoubles(word: string): string {
  return word.replace(/(\p{L})\1+/gu, "$1");
}

/** @throws {never} */
export function slipsOf(word: string): readonly string[] {
  if (word.length > LONGEST_SPELLED) return [];
  const ways = [word, withoutDoubles(word)];
  return [...new Set(ways.flatMap((way) => [way, ...Array.from(way, (_, at) => way.slice(0, at) + way.slice(at + 1))]))];
}

/** @throws {never} */
export function isOneLetterOff(one: string, other: string): boolean {
  if (Math.abs(one.length - other.length) > 1) return false;
  let start = 0;
  while (start < one.length && one[start] === other[start]) start += 1;
  let end = 0;
  while (end < Math.min(one.length, other.length) - start && one.at(-1 - end) === other.at(-1 - end)) end += 1;
  const [mine, theirs] = [one.slice(start, one.length - end), other.slice(start, other.length - end)];
  return (mine.length <= 1 && theirs.length <= 1) || (mine.length === 2 && theirs === `${mine[1] ?? ""}${mine[0] ?? ""}`);
}

/** @throws {never} */
export function isOneSlipAway(typed: string, right: string): boolean {
  if (isOneLetterOff(typed, right)) return true;
  const [mine, theirs] = [withoutDoubles(typed), withoutDoubles(right)];
  return mine === theirs || (typed.length >= LONG && isOneLetterOff(mine, theirs));
}

/** @throws {never} */
export function shortFormsNear(typed: string): readonly string[] {
  return [...ONE_WAY].flatMap(([long, short]) => (long.length >= SHORTEST_LONG_FORM && isOneSlipAway(typed, long) ? [short] : []));
}
