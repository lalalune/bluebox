// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { generateDtmfPcm16, pcm16ToBytes } from "@bluebox/voice";
import { Hold } from "./rules.ts";

const KEYS_ANSWER = /^(?:\[KEYS ([0-9*#,]+)\]|([0-9*#]+))$/;
const MARK = /\[[^\]]*\]?/g;
const PAUSE_AFTER_A_TONE_MS = 100;
const QUIET_BEFORE_MS = 200;
const MOST_COMMAS = 6;
const KEYS_SHOWN = 2;
const MOST_WORDS_FOR_A_MACHINE = 16;
export const UNKNOWN_NUMBER = "This number is not in the errand, so it is not given. Choose another way, or wait for a person.";
export const NOT_NAMED = "The words you heard do not name this key. Press only a key that they name, say in words what is wanted, or answer [WAIT].";
export const NO_MENU = "No menu asked for keys or for a few words. Only [WAIT] or [PERSON] is right here.";
export const TOO_LONG_FOR_A_MACHINE = "Too long. At most 8 words.";
export const NOT_THE_TRUTH = "You are an AI. Never say that you are a person, and never ask to record.";
const DIGIT_WORDS: Readonly<Record<string, string>> = {
  zero: "0",
  oh: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  ten: "10",
  eleven: "11",
  twelve: "12",
  thirteen: "13",
  fourteen: "14",
  fifteen: "15",
  sixteen: "16",
  seventeen: "17",
  eighteen: "18",
  nineteen: "19",
};
const TENS: Readonly<Record<string, string>> = { twenty: "2", thirty: "3", forty: "4", fifty: "5", sixty: "6", seventy: "7", eighty: "8", ninety: "9" };
const TIMES: Readonly<Record<string, number>> = { double: 2, triple: 3 };

export type MenuAnswer =
  | { readonly kind: "keys"; readonly keys: string }
  | { readonly kind: "words"; readonly words: string }
  | { readonly kind: "wait" }
  | { readonly kind: "person" }
  | { readonly kind: "not-allowed"; readonly why: string };

export function readMenuAnswer(answer: string): MenuAnswer {
  const text = answer.trim();
  if (text === "[WAIT]") return { kind: "wait" };
  if (text === "[PERSON]") return { kind: "person" };
  const [, marked, alone] = KEYS_ANSWER.exec(text) ?? [];
  const keys = marked ?? alone;
  if (keys !== undefined) return { kind: "keys", keys };
  if (text.includes("[")) return { kind: "not-allowed", why: "Keys stand alone, like [KEYS 2], with nothing before or after them." };
  return text === "" ? { kind: "wait" } : { kind: "words", words: text.replace(/\s+/g, " ") };
}

export function withoutMarks(words: string): string {
  return words.replace(MARK, " ").replace(/\s+/g, " ").trim();
}

export function isShortEnoughForAMachine(words: string): boolean {
  return words.split(" ").length <= MOST_WORDS_FOR_A_MACHINE;
}

export function numbersIn(text: string): readonly string[] {
  const asDigits = text
    .toLowerCase()
    .replace(/\b(double|triple)[\s-]+(\p{L}+|\d)\b/gu, (whole, times: string, digit: string) => {
      const one = DIGIT_WORDS[digit] ?? digit;
      return /^\d$/.test(one) ? one.repeat(TIMES[times] ?? 1) : whole;
    })
    .replace(new RegExp(`\\b(${Object.keys(TENS).join("|")})(?:[\\s-]+(one|two|three|four|five|six|seven|eight|nine))?\\b`, "g"), (_, ten: string, one?: string) =>
      `${TENS[ten] ?? ""}${one === undefined ? "0" : (DIGIT_WORDS[one] ?? "0")}`,
    )
    .replace(/\p{L}+/gu, (word) => DIGIT_WORDS[word] ?? word);
  return (asDigits.match(/\d(?:[\s().,/-]*\d)*/g) ?? []).map((number) => number.replace(/\D/g, ""));
}

const KEY_WORDS: Readonly<Record<string, string>> = { star: "*", asterisk: "*", estrella: "*", pound: "#", hash: "#", numeral: "#", uno: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9", cero: "0" };
const KEY = "([0-9*#])(?![0-9])";
const PRESSES = "(?:press|pressing|prep|dial|push|enter|choose|select|hit|marque|oprima|pulse)";
const BETWEEN = "(?: (?:or say|say|the|number|key|button|option|now|el|la|n[uú]mero|tecla))*";
const NAMES_A_KEY = [
  new RegExp(`\\b${PRESSES}${BETWEEN} ${KEY}`, "g"),
  new RegExp(`(?:^|[.,;?!] )(?:for|to|if)\\b[^.;?!]{2,80}?[,.;?!]+ (?:it s |that s |is )?${KEY}(?= *(?:[.,;?!]|$))`, "g"),
  new RegExp(`(?:^|[.,;?!] )${KEY},? (?:for|to|if|para)\\b`, "g"),
] as const;

export function keysNamed(said: string): ReadonlySet<string> {
  const text = said
    .toLowerCase()
    .replace(/['’]/g, " ")
    .replace(/\p{L}+/gu, (word) => DIGIT_WORDS[word] ?? KEY_WORDS[word] ?? word)
    .replace(/\b(press|prep) (?:to|too)(?= *[.,;?!]|$)/g, "press 2")
    .replace(/\b(press|prep) (?:for|fore)(?= *[.,;?!]|$)/g, "press 4")
    .replace(/\b(press|prep) ate\b/g, "press 8")
    .replace(/\b(press|prep) won\b/g, "press 1")
    .replace(/\s+/g, " ");
  if (!new RegExp(`\\b${PRESSES}\\b`).test(text)) return new Set();
  return new Set(NAMES_A_KEY.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1] ?? "")).filter(Boolean));
}

function isKnownNumber(digits: string, errand: string, said: string): boolean {
  const isWritten = numbersIn(errand).some((number) => number.includes(digits));
  return Hold.numberIsKnown(digits.length, isWritten, numbersIn(said).includes(digits));
}

export function saysAnUnknownNumber(words: string, errand: string, said: string): boolean {
  return numbersIn(words).some((digits) => digits.length > 1 && !isKnownNumber(digits, errand, said));
}

export function whyNotPressed(keys: string, menu: { readonly waits: boolean; readonly errand: string; readonly said: string }): string {
  const pressed = keys.replaceAll(",", "");
  const digits = pressed.replace(/\D/g, "");
  const written = numbersIn(menu.errand);
  const isWritten = digits.length === 1 ? written.includes(digits) : digits !== "" && written.some((number) => number.includes(digits));
  const isSaid = numbersIn(menu.said).includes(digits);
  const isNamed = pressed.length === 1 && keysNamed(menu.said).has(pressed);
  const onlyPhoneKeys = /^[0-9*#,]+$/.test(keys) && keys.length - pressed.length <= MOST_COMMAS;
  if (Hold.mayPress(menu.waits, onlyPhoneKeys, pressed.length, isNamed, digits.length, isWritten, isSaid)) return "";
  if (!menu.waits) return "No menu is waiting for keys.";
  if (!onlyPhoneKeys || pressed.length < 1 || pressed.length > Hold.mostKeysAtOnce) {
    return `Only 0 to 9, * and #, at most ${String(Hold.mostKeysAtOnce)} keys at a time.`;
  }
  return digits.length > 1 ? UNKNOWN_NUMBER : NOT_NAMED;
}

export function keyTones(keys: string, rate: number, loudness: number): Int16Array {
  const tones = generateDtmfPcm16(keys, { sampleRate: rate, toneMs: Hold.toneMilliseconds, pauseMs: PAUSE_AFTER_A_TONE_MS, amplitude: loudness });
  const quiet = Math.round((rate * QUIET_BEFORE_MS) / 1000);
  const sound = new Int16Array(quiet + tones.length + quiet);
  sound.set(tones, quiet);
  return sound;
}

export function keysInWords(keys: string): string {
  const pressed = keys.replaceAll(",", "");
  if (pressed.length > KEYS_SHOWN) return `A menu: typed a number with ${String(pressed.length)} keys`;
  return `A menu: pressed ${[...pressed].map((key) => (key === "*" ? "star" : key === "#" ? "pound" : key)).join(" and ")}`;
}

interface Voice {
  readonly say: (text: string, onSound: (pcm: Uint8Array) => void) => Promise<void>;
}

export function withKeyTones<V extends Voice>(voice: V, rate: number, loudness: number): { readonly voice: V; readonly keysLine: (keys: string) => string } {
  const waiting = new Map<string, Uint8Array>();
  let count = 0;
  return {
    voice: {
      ...voice,
      say: async (text, onSound) => {
        const tones = waiting.get(text);
        if (tones === undefined) {
          await voice.say(text, onSound);
          return;
        }
        waiting.delete(text);
        onSound(tones);
      },
    },
    keysLine: (keys) => {
      count += 1;
      const line = `(${keysInWords(keys)}, ${String(count)})`;
      waiting.set(line, pcm16ToBytes(keyTones(keys, rate, loudness)));
      return line;
    },
  };
}
