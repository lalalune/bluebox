// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import type { QuickRules } from "@bluebox/core";
import { asksToWait, isOnlyAHello } from "./hold/words.ts";

export type TheirTurn = Parameters<typeof QuickRules.settlesIt>[0];

const MOST_WORDS_OF_A_MHM = 4;
const LETTERS_A_SECOND = 15;

const MHM = /^(?:(?:m+|h+m+|m+ ?h+m+|u+h? ?h+u+h|uh|um|ah|oh|okay|ok|yeah|yep|yup|yes|right|sure|alright|all right|got it|i see|great|good|perfect|fine) ?)+$/;
const BYE = /\b(?:good ?bye|bye(?:[ -]?bye)?)\b/i;
const WISHES = /\b(?:have a (?:great|good|nice|lovely|wonderful) (?:day|evening|night|afternoon|morning|one|weekend)|take care)\b/i;
const FAREWELL = /^(?:(?:okay|ok|alright|all right|great|perfect|thanks?|thank you|so much|very much|you too|you re welcome|no problem|sure|good ?bye|bye|bye bye|have a (?:great|good|nice|lovely|wonderful) (?:day|evening|night|afternoon|morning|one|weekend)|take care|see you(?: then| soon| later)?|cheers|to you too|and) ?)+$/;

const IS_THAT_ALL = /\b(?:anything else|is that (?:all|it|everything)|will that be all|what else can i)\b/;
const ASKS_TO_CALL_BACK = /\b(?:call|try|ring|phone|come)(?: us| me| him| her| them| it)? (?:back|again|later|tomorrow)\b/;
const IS_DONE =
  /(?<!\b(?:fully|completely|already|all|been) )\bbooked\b|\b(?:(?:all set|you re confirmed|it s confirmed|confirmed for|reserved for|see you (?:then|on|at|soon|tomorrow|tonight|friday|saturday|sunday|monday|tuesday|wednesday|thursday))\b|(?:have|got|ve got|put) (?:you|it|that|her|him|them|\S+) (?:down|in the book)\b)/;
const ASKS = /^(?:(?:and|so|okay|ok|sure|um|uh|but|great|alright|well) )*(?:what|who|whose|when|where|which|why|how|can you|can i|could you|could i|may i|do you|did you|does|is it|is that|is this|are you|would you|will you|have you|has|shall i|should i|you want|you need)\b/;
const OFFERS =
  /\b(?:how about|what about|(?:i|we) (?:could|can|might) (?:only )?(?:do|offer|give|fit|squeeze|get|move|put|make|take)(?! (?:that|it|this)\b)|(?:i|we)(?: ve| do| only| still| just)? (?:have|got)(?: only| still| just)? (?:a |an |one |some |something |nothing until |\d)|(?:the )?(?:earliest|next (?:free|open|available)|only (?:free |open )?(?:time|table|slot|thing))\b|would (?:\S+ ){1,3}(?:work|do|be okay|be fine|be all right|suit))/;

function plain(words: string): string {
  return words
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function sentencesIn(words: string): readonly string[] {
  return words.split(/(?<=[.!?…])\s+/).filter((sentence) => plain(sentence) !== "");
}

export function isSame(one: string, other: string): boolean {
  return plain(one) === plain(other);
}

export function hasWords(words: string): boolean {
  return plain(words) !== "";
}

export function isOnlyAMhm(words: string): boolean {
  const text = plain(words);
  return MHM.test(text) && text.split(" ").length <= MOST_WORDS_OF_A_MHM;
}

export function isFarewell(words: string): boolean {
  return isOnlyAMhm(words) || FAREWELL.test(plain(words));
}

export function saysBye(sentence: string): boolean {
  return BYE.test(sentence);
}

export function isPartOf(words: string, whole: string, leastWords: number): boolean {
  const text = plain(words);
  return text !== "" && text.split(" ").length >= leastWords && ` ${plain(whole)} `.includes(` ${text} `);
}

function asks(sentence: string): boolean {
  return sentence.trim().endsWith("?") || ASKS.test(plain(sentence));
}

// spec/call/quick.md, "Story: Answer at once, and only when they are done / A goodbye comes only after they settled it, and then Bluebox hangs up"
export function whatTheySaid(words: string): TheirTurn {
  const text = plain(words);
  const open = sentencesIn(words).filter((sentence) => !IS_THAT_ALL.test(plain(sentence)) && !ASKS_TO_CALL_BACK.test(plain(sentence)));
  if (open.some(asks) && !BYE.test(open.at(-1) ?? "")) return "TheyAsk";
  if (BYE.test(words)) return "TheySayGoodbye";
  if (IS_THAT_ALL.test(text) || ASKS_TO_CALL_BACK.test(text) || IS_DONE.test(text)) return "TheyTellSomething";
  if (asksToWait(words)) return "TheyAskToWait";
  if (OFFERS.test(text)) return "TheyOffer";
  return isOnlyAHello(words) && !isOnlyAMhm(words) ? "TheyGreet" : "TheyTellSomething";
}

export function withoutGoodbye(sentence: string): string {
  if (!BYE.test(sentence) && !WISHES.test(sentence)) return sentence;
  const kept = sentence
    .split(/(?<=[,.!;:–—])\s+|\s+(?:and|so)\s+(?=(?:good ?bye|bye|have a|take care)\b)/i)
    .filter((part) => !BYE.test(part) && !WISHES.test(part))
    .join(" ")
    .replace(/[\s,;:–—-]+$/, "")
    .trim();
  return !hasWords(kept) || /[.!?]$/.test(kept) ? kept : `${kept}.`;
}

export function endsWithAQuestion(words: string): boolean {
  return words.trim().endsWith("?");
}

export function heardPart(words: string, playedMs: number, wholeMs: number): string {
  const share = playedMs / (wholeMs > 0 ? wholeMs : (words.length / LETTERS_A_SECOND) * 1000);
  if (share >= 1) return words;
  const cut = words.slice(0, Math.floor(words.length * Math.max(0, share)));
  const kept = cut.slice(0, Math.max(0, cut.lastIndexOf(" "))).replace(/[\s,;:.–—-]+$/, "");
  return kept === "" ? "" : `${kept}…`;
}
