// spec/cloud/voices.md, "Story: Speak with my own copied voice"
import { describe, expect, test } from "vitest";
import { CLOUD_LIMITS, VOICE_SCRIPT, voicePage } from "@bluebox/core";
import { leastReadMillis, sentenceSeconds, usedClipMillis, waysAPreparedRecordingFits, waysThreePageWordsFit, wordsInList } from "../gen/cloud__voices.ts";
import { findReading, readTimes, wasRead, whatWasMissed, wordsOf, type HeardWord } from "../src/voices/reading.ts";
import { PLAIN_WORDS, listWordOf, newWords, sentenceWith, soundsLike, spoken } from "../src/voices/words.ts";
import { TALK } from "./voice.ts";

const PAGE = VOICE_SCRIPT.join(" ");
const PAGE_WORDS = ["lantern", "pancake", "river", "kettle", "moonlight"];
const NOISE = "zzgrumf";
const SENTENCE = "My name is my own, this is my voice, and I agree that Bluebox makes a copy of it. My words are apple, lemon, rocket.";

function timed(text: string, millis = 300): readonly HeardWord[] {
  return wordsOf(text).map((word, at) => ({ word, from: at * millis, to: at * millis + millis - 20 }));
}

function readIn(heard: string, sentence = SENTENCE, millis = 300) {
  const words = timed(heard, millis);
  const reading = findReading(sentence, words, PAGE_WORDS);
  const isRead = reading !== undefined && wasRead(reading);
  const inPart = (word: HeardWord) => reading !== undefined && word.from >= reading.from && word.to <= reading.to;
  return { reading, isRead, part: isRead ? words.filter(inPart).map(({ word }) => word).join(" ") : "", missed: whatWasMissed(sentence, words, reading) };
}

const passes = (heard: string, sentence = SENTENCE) => readIn(heard, sentence).isRead;

describe("Listening for the sentence", () => {
  // spec/cloud/voices.md, "Story: Speak with my own copied voice / A voice is copied only after the person reads a fresh sentence out loud and agrees"
  test("understands accents, slips and people who start again", () => {
    expect(readIn(`${SENTENCE} ${PAGE}`)).toMatchObject({
      isRead: true,
      part: wordsOf(`${SENTENCE} ${PAGE}`).join(" "),
      reading: { missed: [], heardWords: 25, allWords: 25, shownWords: wordsOf(PAGE).length, pageWordsHeard: 5, strangeMillis: 0, listWordsNearby: 0 },
    });
    for (const heard of [
      SENTENCE,
      "my name is my own this is my voice and i agree that blue box makes a copy of it my words are apple lemon rocket",
      SENTENCE.replace("My words are", "My works are"),
      SENTENCE.replace("My words are", "my birds or"),
      SENTENCE.replace("My words are", "my word are a"),
      SENTENCE.replace("voice", "boss").replace("lemon, rocket", "lemon and rockets"),
      SENTENCE.replace("apple, lemon", "apple, um, lemon"),
      SENTENCE.replace("lemon", "lem on"),
      "My name is Mayorun, this is my voice, and the aggregated blue box make a copy of it, My word are apple, lemon, rocket. Today I'm creating something new and I think of the lanterns, in a moment a computer talk with my voice just like the pan cake. I like slow mornings warm bread and the rivers",
      `Okay. Um. My name is my own. Sorry, once more. ${SENTENCE} ${PAGE}`,
      `${SENTENCE} ${PAGE.replace("a computer talks", "the computer talk").replace("slow mornings", "slow morning")}`,
      `${SENTENCE} ${SENTENCE} ${PAGE}`,
    ]) {
      expect(passes(/today/i.test(heard) ? heard : `${heard} ${PAGE}`), heard).toBe(true);
    }
  });

  test("judges a strong accent by the fresh words, and names the sentence when they were good enough", () => {
    const loose = "Mai nem zu mai on, dis is my boys, and I agree dat boo box make copy. My words are apple, lemon, rocket.";
    expect(passes(`${loose} ${PAGE}`)).toBe(true);
    expect(passes(`${loose.replace("lemon", NOISE)} ${PAGE}`)).toBe(true);
    expect(readIn(`Something of blue. My words are apple, ${NOISE}, rocket. ${PAGE}`)).toMatchObject({ isRead: false, missed: expect.stringContaining("too little of the sentence before them") as string });
  });

  test("refuses an old recording with new words at its end, and needs three of the five words in the text", () => {
    expect(readIn(SENTENCE)).toMatchObject({ isRead: false, missed: expect.stringContaining("too little of the text on the page") as string });
    expect(passes(`${PAGE} ${SENTENCE}`)).toBe(false);
    const without = (...gone: readonly string[]) => gone.reduce((text, word) => text.replace(word, NOISE), `${SENTENCE} ${PAGE}`);
    expect([passes(without("lantern")), passes(without("lantern", "river")), passes(without("lantern", "river", "kettle"))]).toEqual([true, true, false]);
    const others = `${SENTENCE} ${voicePage(["tiger", "candle", "window", "cedar", "olive"]).join(" ")}`;
    expect(passes(others)).toBe(false);
    expect(readIn(`${SENTENCE} ${PAGE}`).reading?.fresh).toHaveLength(6);
  });

  test("lets one of the three words be unclear, when all the rest is right", () => {
    for (const [word, said] of [["apple", "a fiat"], ["apple", "app a"], ["lemon", NOISE], ["rocket", "my own thing"]] as const) {
      expect(passes(`${SENTENCE.replace(word, said)} ${PAGE}`), said).toBe(true);
      expect(readIn(SENTENCE.replace(word, said)), said).toMatchObject({ isRead: false, missed: expect.stringContaining(`We did not hear "${word}" clearly. Please try again`) as string });
    }
    for (const heard of [
      SENTENCE.replace("lemon", "tiger"),
      SENTENCE.replace("lemon, rocket", `${NOISE}, ${NOISE}`),
      SENTENCE.replace("lemon, ", ""),
      SENTENCE.replace("lemon", NOISE).replace("rocket", "rocket, tiger"),
    ]) {
      expect(passes(`${heard} ${PAGE}`), heard).toBe(false);
    }
  });

  test("says kindly what was not heard", () => {
    for (const [heard, says] of [
      ["", 'We did not hear the sentence. Please try again: start with "My name is my own"'],
      [`${SENTENCE.replace("apple, lemon, rocket", `${NOISE}, ${NOISE}, rocket`)} ${PAGE}`, 'We did not hear "apple" and "lemon" clearly. Please try again'],
      [`${SENTENCE.replace("apple, lemon", "lemon, apple")} ${PAGE}`, "We heard your three words, but not one right after the other. Please try again and end the sentence just like this: apple, lemon, rocket."],
      [`Hello there. My words are apple, lemon, rocket. ${PAGE}`, "We heard your three words, but too little of the sentence before them. Please try again"],
    ] as const) {
      expect(readIn(heard)).toMatchObject({ isRead: false, missed: expect.stringContaining(says) as string });
    }
    expect(readIn(`${SENTENCE} ${PAGE}`, SENTENCE, 50)).toMatchObject({ isRead: false, missed: expect.stringContaining("too little of the text on the page") as string });
  });

  test("takes no sentence in which the words are missing, turned around or hidden in a list", () => {
    for (const heard of [
      "",
      SENTENCE.replace("apple, lemon", "lemon, apple"),
      SENTENCE.replace("apple, lemon, rocket", "apple and then the lemon and then a rocket"),
      SENTENCE.replace("apple, lemon, rocket", PLAIN_WORDS.join(", ")),
      SENTENCE.replace("rocket", "rocket, zebra, tiger"),
      `apple lemon rocket ${PAGE}`,
      TALK,
    ]) {
      expect(passes(heard), heard).toBe(false);
      expect(passes(`${heard} ${PAGE}`), heard).toBe(false);
    }
  });

  // spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the part that was really read is copied"
  test("cuts away everything that was not read", () => {
    const page = wordsOf(PAGE).join(" ");
    const sentence = wordsOf(SENTENCE).join(" ");
    for (const [heard, part] of [
      [`${TALK} ${SENTENCE} ${PAGE}`, `${sentence} ${page}`],
      [`${SENTENCE} ${TALK} ${TALK}`, ""],
      [`${SENTENCE} ${PAGE} ${TALK}`, `${sentence} ${page}`],
      [`${TALK} ${SENTENCE} ${TALK} ${PAGE}`, ""],
      [`${PAGE} ${SENTENCE}`, ""],
    ] as const) {
      expect(readIn(heard).part, heard).toBe(part);
    }
    const pause = timed(`${SENTENCE} ${PAGE}`).map((word, at) => (at < 25 ? word : { ...word, from: word.from + 3_100, to: word.to + 3_100 }));
    expect(findReading(SENTENCE, pause, PAGE_WORDS)?.to).toBeLessThan(25 * 300 + 300);
    const afterMusic = timed(`${SENTENCE} ${PAGE}`).map((word, at) => ({ ...word, from: at === 0 ? 0 : word.from + 4_000, to: word.to + 4_000 }));
    expect(findReading(SENTENCE, afterMusic, PAGE_WORDS)?.from).toBe(4_280 - 800);
    const slowWords = timed(`${SENTENCE} ${PAGE}`).map((word, at) => (at < 23 ? word : { ...word, from: word.from + 3_100, to: word.to + 3_100 }));
    expect(findReading(SENTENCE, slowWords, PAGE_WORDS)).toBeUndefined();
    const mixed = wordsOf(PAGE).flatMap((word, at) => (at % 2 === 0 ? [word] : [word, NOISE, NOISE])).join(" ");
    const { reading } = readIn(`${SENTENCE} ${mixed}`);
    expect((reading?.strangeMillis ?? 0) * 100).toBeLessThanOrEqual(30 * ((reading?.to ?? 0) - (reading?.from ?? 0)));
    expect(leastReadMillis).toBe(5_000);
  });

  test("reads the word times of both listeners, and nothing that is not a time", () => {
    const words = [{ word: " Blue-box", start: 0.5, end: 1.04 }, { word: "odd", start: "1", end: 2 }, { word: "late", start: 3, end: 2 }];
    const want = [{ word: "blue", from: 500, to: 1_040 }, { word: "box", from: 500, to: 1_040 }];
    expect(readTimes({ words })).toEqual(want);
    expect(readTimes({ segments: [{ words: words.slice(0, 1) }, null, { words: "none" }, { words: words.slice(1) }] })).toEqual(want);
    expect([readTimes({}), readTimes({ words: "no", segments: 7 })]).toEqual([[], []]);
    expect(wordsOf("I can't, Dr. Müller: 4 o'clock")).toEqual(["i", "cant", "doctor", "muller", "for", "oclock"]);
  });

  test("has a list of words that nobody mixes up", () => {
    expect([PLAIN_WORDS.length, new Set(PLAIN_WORDS).size]).toEqual([wordsInList, wordsInList]);
    const others = [...new Set(wordsOf(`${PAGE} My name is my own, this is my voice, and I agree that Bluebox makes a copy of it. My words are`))];
    expect(others.filter((word) => listWordOf(word) !== undefined)).toEqual(PAGE_WORDS);
    const sounds = PLAIN_WORDS.map((word) => spoken(word).sound);
    expect(sounds.filter((sound, at) => sounds.indexOf(sound) !== at)).toEqual([]);
    expect(PLAIN_WORDS.map(listWordOf)).toEqual(PLAIN_WORDS);
    expect([soundsLike(spoken("words"), spoken("birds")), soundsLike(spoken("apple"), spoken("rocket"))]).toEqual([true, false]);
    expect(new Set(Array.from({ length: 50 }, () => sentenceWith(newWords(3)))).size).toBeGreaterThan(48);
    expect([CLOUD_LIMITS.voiceSentenceSeconds, CLOUD_LIMITS.voiceClipUsedSeconds * 1_000]).toEqual([sentenceSeconds, usedClipMillis]);
  });

  test("fits an old recording to less than one of a million fresh sentences, also when it was prepared for that", () => {
    const known = ["apple", "lemon", "rocket", "zebra"];
    const [one = "", two = "", three = "", four = ""] = known;
    const others = PLAIN_WORDS.filter((word, at) => at % 9 === 0 && !known.includes(word) && !PAGE_WORDS.includes(word));
    const withWords = (words: string) => SENTENCE.replace("apple, lemon, rocket", words);
    const waysToFit = (said: string, among: readonly string[] = known) => {
      const heard = `${withWords(said)} ${PAGE}`;
      const tried = others.filter((word) => !among.includes(word));
      const share = (fresh: (word: string) => readonly string[]) => tried.filter((word) => passes(heard, withWords(fresh(word).join(", ")))).length / tried.length;
      const pairs = among.flatMap((first) => among.filter((second) => second !== first).map((second) => [first, second] as const));
      return pairs.reduce(
        (ways, [first, second]) => ways + share((word) => [first, second, word]) + share((word) => [first, word, second]) + share((word) => [word, first, second]),
        0,
      );
    };
    expect(known.map((word) => listWordOf(`${word}s`))).toEqual(known);
    expect([passes(`${SENTENCE} ${PAGE}`), waysToFit(`${one}, ${two}, ${three}`)]).toEqual([true, 0]);
    for (const [prepared, ways] of [
      [`${one}, ${two}, ${NOISE}`, 2],
      [`${one}, ${NOISE}, ${two}`, 1],
      [`${NOISE}, ${one}, ${two}, ${NOISE}`, 2],
      [`${one}s, ${two}s, ${three}s`, 3],
      [`${one}s, ${two}s, ${three}s, ${four}s`, 2],
    ] as const) {
      expect(waysToFit(prepared), prepared).toBeCloseTo(ways, 5);
    }
    const worst = waysToFit("traily er, cack er, gary ge", ["trolley", "trailer", "kayak", "cracker", "curry", "garage"]);
    expect([worst > 14, worst <= waysAPreparedRecordingFits]).toEqual([true, true]);
    const ofPages = waysThreePageWordsFit / wordsInList ** 3;
    expect((waysAPreparedRecordingFits / (wordsInList * (wordsInList - 1))) * ofPages * 1_000_000).toBeLessThan(1);
    const twice = `${withWords(`${one}, ${two}, ${NOISE}`)} ${PAGE} ${withWords(`zebra, tiger, ${NOISE}`)} ${PAGE}`;
    expect(passes(twice, SENTENCE)).toBe(false);
    expect(passes(twice, withWords("zebra, tiger, rocket"))).toBe(true);
  }, 60_000);
});
