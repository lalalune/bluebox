import { voicePage } from "@bluebox/core";
import { enoughFreshWords, goesOn, isMostlyRead, isReadAgain, mostListWordsNearby, randomWordsHeard, readLongEnough, sentenceHeard } from "../../gen/cloud__voices.ts";
import { RANDOM_WORDS, listWordOf, soundsLike, spoken, type Spoken } from "./words.ts";

export interface HeardWord {
  readonly word: string;
  readonly from: number;
  readonly to: number;
}

export interface Span {
  readonly from: number;
  readonly to: number;
}

export interface Reading {
  readonly missed: readonly string[];
  readonly listWordsNearby: number;
  readonly heardWords: number;
  readonly allWords: number;
  readonly shownWords: number;
  readonly fresh: readonly Span[];
  readonly pageWordsHeard: number;
  readonly strangeMillis: number;
  readonly from: number;
  readonly to: number;
}

interface Said extends HeardWord {
  readonly listWord: string | undefined;
}

interface Match {
  readonly wanted: number;
  readonly words: number;
  readonly first: number;
  readonly last: number;
}

const MOST_WORDS = 400;
const LOOKS_BACK = 80;
const NEARBY = 6;
const MOST_SKIPPED = 1;
const EDGE_MILLIS = 200;
const LONGEST_WORD_MILLIS = 800;
const WAYS = [[1, 1], [2, 1], [1, 2]] as const;
const FILLERS: ReadonlySet<string> = new Set(["a", "ah", "an", "and", "er", "erm", "the", "uh", "um"]);
const WRITTEN: Readonly<Record<string, string>> = {
  1: "one", 2: "to", 3: "three", 4: "for", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
  dr: "doctor", mr: "mister", u: "you", r: "are",
};
const START = "My name is my own";

export const TOO_LITTLE_READ =
  "We heard too little of the text on the page. Please try again: read the sentence and then all of the text below it.";

/** @throws {never} */
export function wordsOf(text: string): readonly string[] {
  const plain = text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/gu, "");
  return (plain.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => WRITTEN[word] ?? word);
}

interface SaidOut {
  readonly word?: unknown;
  readonly start?: unknown;
  readonly end?: unknown;
}

/** @throws {never} */
function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? (value as readonly unknown[]) : [];
}

// spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the part that was really read is copied"
/** @throws {never} */
export function readTimes(answer: { readonly words?: unknown; readonly segments?: unknown }): readonly HeardWord[] {
  const inParts = listOf(answer.segments).flatMap((part) => listOf((part as { readonly words?: unknown } | null)?.words));
  return (inParts.length > 0 ? inParts : listOf(answer.words)).flatMap((each) => {
    const { word, start, end } = (each ?? {}) as SaidOut;
    if (typeof word !== "string" || typeof start !== "number" || typeof end !== "number" || !(start >= 0 && end >= start)) return [];
    return wordsOf(word).map((one) => ({ word: one, from: Math.round(start * 1_000), to: Math.round(end * 1_000) }));
  });
}

type Phrase = readonly [Spoken, Spoken | undefined];

/** @throws {never} */
function phrases(words: readonly string[]): readonly Phrase[] {
  return words.map((word, at) => {
    const next = words[at + 1];
    return [spoken(word), next === undefined ? undefined : spoken(word + next)];
  });
}

/** @throws {never} */
function align(wanted: readonly Phrase[], said: readonly Phrase[], backwards = false): readonly Match[] {
  const [rows, columns] = [wanted.length, said.length];
  const wide = columns + 1;
  const best = new Uint16Array((rows + 1) * wide);
  const ways = new Uint8Array(best.length);
  const placeOf = (all: number, done: number, count: number) => (backwards ? all - done - count : done);
  const fits = (row: number, column: number, takes: number, hears: number) => {
    const want = wanted[placeOf(rows, row, takes)]?.[takes - 1];
    const heard = said[placeOf(columns, column, hears)]?.[hears - 1];
    return want !== undefined && heard !== undefined && soundsLike(want, heard);
  };
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      const here = row * wide + column;
      let most = Math.max(best[here + wide] ?? 0, best[here + 1] ?? 0);
      let picked = 0;
      for (const [way, [takes, hears]] of WAYS.entries()) {
        if (row + takes > rows || column + hears > columns) continue;
        const count = (best[here + takes * wide + hears] ?? 0) + takes;
        if ((count > most || (count === most && picked === 0)) && fits(row, column, takes, hears)) {
          most = count;
          picked = way + 1;
        }
      }
      best[here] = most;
      ways[here] = picked;
    }
  }
  const found: Match[] = [];
  let [row, column] = [0, 0];
  while (row < rows && column < columns) {
    const here = row * wide + column;
    const way = WAYS[(ways[here] ?? 0) - 1];
    if (way !== undefined) {
      const first = placeOf(columns, column, way[1]);
      found.push({ wanted: row, words: way[0], first, last: first + way[1] - 1 });
      row += way[0];
      column += way[1];
    } else if ((best[here + wide] ?? 0) >= (best[here + 1] ?? 0)) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return found;
}

interface Three {
  readonly missed: readonly string[];
  readonly end: number;
}

/** @throws {never} */
function isListed({ word, listWord }: Said): boolean {
  return listWord === word;
}

/** @throws {never} */
function readThree(three: readonly string[], said: readonly Said[], at: number): Three | undefined {
  const missed: string[] = [];
  let next = at;
  for (const [turn, want] of three.entries()) {
    const from = next;
    while (FILLERS.has(said[next]?.word ?? "")) next += 1;
    const [here, after, later] = [said[next], said[next + 1], said[next + 2]];
    if (here === undefined || !goesOn(next - from, here.from - (said[from - 1]?.to ?? 0))) return undefined;
    if (here.listWord === want) {
      next += 1;
    } else if (isListed(here)) {
      return undefined;
    } else if (after !== undefined && listWordOf(here.word + after.word) === want) {
      next += 2;
    } else {
      if (missed.length > 0) return undefined;
      missed.push(want);
      const follower = three[turn + 1];
      const isPartOfIt = after !== undefined && follower !== undefined && after.listWord !== follower && !isListed(after);
      const wasTwoWords = isPartOfIt && later?.listWord === follower;
      next += wasTwoWords ? 2 : 1;
    }
  }
  return { missed, end: next };
}

interface Followed {
  readonly end: number;
  readonly words: number;
  readonly strangeMillis: number;
}

/** @throws {never} */
function follow(
  said: readonly Said[],
  matches: readonly Match[],
  edge: number,
  mayEnd: (last: number, strangeMillis: number) => boolean,
): Followed {
  let [last, waiting, strange, expected] = [edge, 0, 0, 0];
  let done: Followed = { end: edge, words: 0, strangeMillis: 0 };
  for (const { wanted, words, first, last: end } of matches) {
    const isLater = first > last;
    const [near, far] = isLater ? [first, end] : [end, first];
    const between = Math.abs(near - last) - 1;
    const [earlier, later] = isLater ? [said[last], said[near]] : [said[near], said[last]];
    const gap = Math.max(0, (later?.from ?? 0) - (earlier?.to ?? 0));
    if (!goesOn(between, gap)) break;
    if (between > 0) strange += gap;
    waiting += words;
    last = far;
    const isInOneGo = between === 0 && wanted - expected <= MOST_SKIPPED;
    expected = wanted + words;
    if (isInOneGo && mayEnd(far, strange)) {
      done = { end: far, words: done.words + waiting, strangeMillis: strange };
      waiting = 0;
    }
  }
  return done;
}

/** @throws {never} */
function moved(matches: readonly Match[], by: number): readonly Match[] {
  return matches.map((match) => ({ ...match, first: match.first + by, last: match.last + by }));
}

/** @throws {never} */
function countWords(matches: readonly Match[]): number {
  return matches.reduce((sum, { words }) => sum + words, 0);
}

interface Sentence {
  readonly lead: readonly Phrase[];
  readonly three: readonly string[];
  readonly shown: readonly Phrase[];
  readonly pageWords: readonly string[];
}

/** @throws {never} */
function pageWordsIn({ shown, pageWords }: Sentence, said: readonly Said[], page: readonly Match[], end: number): readonly Span[] {
  return page.flatMap(({ wanted, first, last }) => {
    const listWord = first === last ? said[last]?.listWord : listWordOf(said.slice(first, last + 1).map(({ word }) => word).join(""));
    const isFresh = last <= end && listWord !== undefined && pageWords.includes(listWord) && shown[wanted]?.[0].word === listWord;
    return isFresh ? [{ from: said[first]?.from ?? 0, to: said[last]?.to ?? 0 }] : [];
  });
}

/** @throws {never} */
function readingAt(wantedText: Sentence, said: readonly Said[], words: readonly Phrase[], at: number): Reading | undefined {
  const { lead, three, shown } = wantedText;
  const found = readThree(three, said, at);
  if (found === undefined) return undefined;
  const { missed, end } = found;
  const from = Math.max(0, at - LOOKS_BACK);
  const before = moved(align(lead, words.slice(from, at), true), from);
  const spokenBefore = follow(said, before, at, () => true);
  const after = words.slice(end);
  if (missed.length > 0 && isReadAgain(countWords(align(lead, after)), lead.length)) return undefined;
  const firstWord = said[spokenBefore.end];
  const start = firstWord?.from ?? 0;
  const page = moved(align(shown, after), end);
  const strangeBefore = spokenBefore.strangeMillis;
  const read = follow(said, page, end - 1, (last, strange) => isMostlyRead(strangeBefore + strange, (said[last]?.to ?? 0) - start));
  const lastWord = said[read.end];
  const onThePage = pageWordsIn(wantedText, said, page, read.end);
  const isNearby = ({ listWord }: Said) => listWord !== undefined;
  const near = [...said.slice(Math.max(0, (before[0]?.last ?? at - NEARBY - 1) + 1), at), ...said.slice(end, end + NEARBY)];
  return {
    missed,
    listWordsNearby: near.filter(isNearby).length,
    heardWords: spokenBefore.words + RANDOM_WORDS - missed.length,
    allWords: lead.length + RANDOM_WORDS,
    shownWords: read.words,
    fresh: [{ from: said[at]?.from ?? 0, to: said[end - 1]?.to ?? 0 }, ...onThePage],
    pageWordsHeard: onThePage.length,
    strangeMillis: strangeBefore + read.strangeMillis,
    from: Math.max(said[spokenBefore.end - 1]?.to ?? 0, start - EDGE_MILLIS, (firstWord?.to ?? 0) - LONGEST_WORD_MILLIS),
    to: Math.min(said[read.end + 1]?.from ?? Infinity, (lastWord?.to ?? 0) + EDGE_MILLIS, (lastWord?.from ?? 0) + LONGEST_WORD_MILLIS),
  };
}

/** @throws {never} */
export function wasRead(reading: Reading): boolean {
  const { missed, listWordsNearby, heardWords, allWords, shownWords, pageWordsHeard, strangeMillis, from, to } = reading;
  const together = randomWordsHeard(RANDOM_WORDS - missed.length, missed.length, listWordsNearby, shownWords);
  const isWhole = sentenceHeard(together, missed.length, heardWords, allWords) && enoughFreshWords(pageWordsHeard);
  return isWhole && isMostlyRead(strangeMillis, to - from) && readLongEnough(to - from);
}

/** @throws {never} */
function saidWith(heard: readonly HeardWord[]): readonly Said[] {
  return heard.slice(0, MOST_WORDS).map((each) => ({ ...each, listWord: listWordOf(each.word) }));
}

// spec/cloud/voices.md, "Story: Speak with my own copied voice / A voice is copied only after the person reads a fresh sentence out loud and agrees"
/** @throws {never} */
export function findReading(sentence: string, heard: readonly HeardWord[], pageWords: readonly string[]): Reading | undefined {
  const said = saidWith(heard);
  const words = phrases(said.map(({ word }) => word));
  const wanted = wordsOf(sentence);
  const shown = phrases(wordsOf(voicePage(pageWords).join(" ")));
  const parts = { lead: phrases(wanted.slice(0, -RANDOM_WORDS)), three: wanted.slice(-RANDOM_WORDS), shown, pageWords };
  let best: Reading | undefined;
  for (let at = 1; at < said.length; at += 1) {
    if (FILLERS.has(said[at]?.word ?? "")) continue;
    const reading = readingAt(parts, said, words, at);
    if (reading === undefined) continue;
    const isBetter =
      best === undefined ||
      (wasRead(reading) ? !wasRead(best) || reading.to - reading.from > best.to - best.from : !wasRead(best) && reading.heardWords > best.heardWords);
    if (isBetter) best = reading;
  }
  return best;
}

/** @throws {never} */
function named(words: readonly string[]): string {
  const quoted = words.map((word) => `"${word}"`);
  return quoted.length < 2 ? (quoted[0] ?? "") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1) ?? ""}`;
}

/** @throws {never} */
export function whatWasMissed(sentence: string, heard: readonly HeardWord[], reading: Reading | undefined): string {
  const three = wordsOf(sentence).slice(-RANDOM_WORDS);
  const known = new Set(saidWith(heard).map(({ listWord }) => listWord));
  const missed = reading === undefined ? three.filter((word) => !known.has(word)) : reading.missed;
  const { listWordsNearby = 0, heardWords = 0, allWords = 0, shownWords = 0 } = reading ?? {};
  const threeWereHeard = reading !== undefined && randomWordsHeard(RANDOM_WORDS - missed.length, missed.length, listWordsNearby, shownWords);
  if (threeWereHeard && !sentenceHeard(true, missed.length, heardWords, allWords)) {
    return `We heard your three words, but too little of the sentence before them. Please try again and start with "${START}".`;
  }
  if (missed.length === RANDOM_WORDS) {
    return `We did not hear the sentence. Please try again: start with "${START}", a little slower, and then read the text below it.`;
  }
  if (missed.length > 0) {
    return `We did not hear ${named(missed)} clearly. Please try again: read the sentence a little slower, with a short break after each of the last three words, and then the text below it.`;
  }
  if (reading === undefined || listWordsNearby > mostListWordsNearby) {
    return `We heard your three words, but not one right after the other. Please try again and end the sentence just like this: ${three.join(", ")}.`;
  }
  return TOO_LITTLE_READ;
}
