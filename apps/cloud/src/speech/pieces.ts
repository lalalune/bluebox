// spec/cloud/money.md, "Story: Pay first, then use / Money is set aside before the work and charged once, only when the work succeeds"
import { mostPieceLetters } from "../../gen/cloud__money.ts";

const ENDS = [/[.!?…]["'”’)\]]*(?=\s)|[。！？\n]/gu, /[;:,](?=\s)|[；，、]/gu, /\s/gu];
const SPOKEN = /[\p{L}\p{N}]/u;
const MARK = /<\|[^|>]*\|>/gu;
const BROKEN_SIGN = /(?![\p{Cf}\t\n\r])\p{C}/gu;

/** @throws {never} */
export function isSpoken(text: string): boolean {
  return SPOKEN.test(text);
}

// spec/cloud/money.md, "Story: Pay first, then use / Text that cannot be spoken is found before anything is set aside"
/** @throws {never} */
export function cleanText(text: string): string {
  let before = "";
  let clean = text.replace(BROKEN_SIGN, " ");
  while (clean !== before) {
    before = clean;
    clean = before.replace(MARK, (mark) => " ".repeat(lettersOf(mark)));
  }
  return clean;
}

/** @throws {never} */
export function lettersOf(text: string): number {
  return Array.from(text).length;
}

/** @throws {never} */
function lengthOfNext(letters: readonly string[]): number {
  const start = letters.slice(0, mostPieceLetters + 1).join("");
  for (const end of ENDS) {
    const last = [...start.matchAll(end)].findLast(({ index }) => isSpoken(start.slice(0, index)));
    if (last !== undefined) return Math.min(mostPieceLetters, lettersOf(start.slice(0, last.index + last[0].length)));
  }
  return mostPieceLetters;
}

/** @throws {never} */
export function piecesOf(text: string): readonly string[] {
  const pieces: string[] = [];
  let left = Array.from(text);
  while (left.length > mostPieceLetters) {
    const next = lengthOfNext(left);
    pieces.push(left.slice(0, next).join(""));
    left = left.slice(next);
  }
  return [...pieces, left.join("")];
}

/** @throws {never} */
export function spokenPiecesOf(text: string): readonly string[] {
  return piecesOf(text).filter(isSpoken);
}
