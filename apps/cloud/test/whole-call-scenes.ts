import type { OtherSide } from "./whole-call-home.ts";

type Messages = readonly { readonly role: string; readonly content: string }[];

export interface Scene {
  readonly name: string;
  readonly who: string;
  readonly what: string;
  readonly reading: { readonly call: string; readonly town: string; readonly task: string; readonly question: string };
  readonly answers: readonly (readonly [heard: RegExp, says: string])[];
  readonly note: { readonly ending: "got it" | "they said no" | "nobody could say"; readonly sentence: string; readonly proof: RegExp };
  readonly otherSide: OtherSide;
}

const DENTIST = "(937) 555-0131";
const NOTHING = { ending: "nobody could say", sentence: "Nobody said it.", proof: /^$/ } as const;
const ASKS_FOR_FRIDAY = {
  who: DENTIST,
  what: "Is there an appointment on Friday at 10?",
  reading: { call: "[number 1]", town: "-", task: "Ask if there is an appointment on Friday at 10.", question: "Do you have an appointment on Friday at 10?" },
} as const;
const HELLO = { what: "says", words: "Hello, Harbor Dental, this is Anna. How can I help you?", by: "desk" } as const;
const LISTENS = { what: "hears" } as const;
const BREATH = { what: "quiet", ms: 500 } as const;

export const OPENING_AT_LUIGIS = "Hi, I'm an AI, calling for Ann. Do you have a table for 4 on Friday at 7?";
const BOOKED = "Okay, a table for four on Friday at seven thirty. See you then.";
const BOOKED_SENTENCE = "Friday at 7:30, a table for 4.";
export const BOOKED_ANSWER = /Friday, [A-Z][a-z]+ \d+, at 7:30, a table for 4\./;

export const SCENES = {
  table: {
    name: "table",
    who: "Luigi's in Harborview",
    what: "A table for 4 on Friday at 7. Half an hour later is fine, too.",
    reading: {
      call: "Luigi's",
      town: "Harborview",
      task: "Ask for a table for 4 on Friday at 7. Half an hour later is fine, too.",
      question: "Do you have a table for 4 on Friday at 7?",
    },
    answers: [
      [/seven is full/i, "7:30 on Friday is good. Please book it for Ann."],
      [/see you then/i, "Friday at 7:30 for 4, wonderful. Thank you, goodbye. [END_CALL]"],
    ],
    note: { ending: "got it", sentence: BOOKED_SENTENCE, proof: /a table for four on Friday at seven thirty/ },
    otherSide: {
      ringsMs: 2_500,
      isPickedUp: true,
      parts: [
        { what: "quiet", ms: 600 },
        { what: "says", words: "Thank you for calling Luigi's. For opening hours press one. For a table press two.", by: "menu" },
        LISTENS,
        BREATH,
        { what: "music", seconds: 14 },
        { what: "quiet", ms: 400 },
        { what: "says", words: "Luigi's, this is Anna. How can I help you?", by: "desk" },
        LISTENS,
        BREATH,
        { what: "says", words: "Seven is full, but I have a table at seven thirty.", by: "desk" },
        LISTENS,
        BREATH,
        { what: "says", words: BOOKED, by: "desk" },
        LISTENS,
      ],
    },
  },
  nobody: { ...ASKS_FOR_FRIDAY, name: "nobody", answers: [], note: NOTHING, otherSide: { ringsMs: 12_000, isPickedUp: false, parts: [] } },
  voicemail: {
    ...ASKS_FOR_FRIDAY,
    name: "voicemail",
    answers: [],
    note: NOTHING,
    otherSide: {
      ringsMs: 4_000,
      isPickedUp: true,
      parts: [
        { what: "quiet", ms: 500 },
        { what: "says", words: "You have reached Harbor Dental. Nobody is here right now. Please leave a message after the tone.", by: "announcer" },
        BREATH,
        { what: "beep" },
        LISTENS,
      ],
    },
  },
  no: {
    ...ASKS_FOR_FRIDAY,
    name: "no",
    answers: [
      [/closed all day/i, "Is another day this week free?"],
      [/no, we are full/i, "Thank you, I will tell Ann. Goodbye. [END_CALL]"],
    ],
    note: { ending: "they said no", sentence: "They are closed on Friday and full this week.", proof: /we are closed all day/ },
    otherSide: {
      ringsMs: 2_000,
      isPickedUp: true,
      parts: [
        BREATH,
        HELLO,
        LISTENS,
        BREATH,
        { what: "says", words: "On Friday we are closed all day.", by: "desk" },
        LISTENS,
        BREATH,
        { what: "says", words: "No, we are full this week.", by: "desk" },
        LISTENS,
      ],
    },
  },
  hangUp: {
    ...ASKS_FOR_FRIDAY,
    name: "hang-up",
    answers: [[/let me look/i, "Sure, I'll wait."]],
    note: NOTHING,
    otherSide: { ringsMs: 2_000, isPickedUp: true, parts: [BREATH, HELLO, LISTENS, BREATH, { what: "says", words: "On Friday? Let me look in the book.", by: "desk" }, { what: "quiet", ms: 25_000 }] },
  },
  voiceBreaks: {
    ...ASKS_FOR_FRIDAY,
    name: "voice-breaks",
    answers: [[/./, "Ten o'clock is good. Please write down Ann."]],
    note: NOTHING,
    otherSide: {
      ringsMs: 2_000,
      isPickedUp: true,
      parts: [
        BREATH,
        HELLO,
        LISTENS,
        { what: "quiet", ms: 2_500 },
        { what: "says", words: "Which name should I write down for you?", by: "desk" },
        LISTENS,
        BREATH,
        { what: "says", words: "I asked which name I should write down.", by: "desk" },
        LISTENS,
      ],
    },
  },
  noMoney: {
    ...ASKS_FOR_FRIDAY,
    name: "no-money",
    answers: [[/./, "Ten o'clock is good. Please write down Ann."]],
    note: NOTHING,
    otherSide: {
      ringsMs: 2_000,
      isPickedUp: true,
      parts: [BREATH, HELLO, LISTENS, { what: "quiet", ms: 6_000 }, { what: "says", words: "Which name should I write down for you?", by: "desk" }, LISTENS],
    },
  },
} as const satisfies Readonly<Record<string, Scene>>;

export function thinkLike({ reading, answers, note }: Scene, unknown: (asked: string) => void): (messages: Messages) => string {
  return (messages) => {
    const told = messages.filter(({ role }) => role !== "user").map(({ content }) => content).join("\n");
    const heard = messages.at(-1)?.content ?? "";
    if (heard.startsWith("Say only")) return "ready";
    if (told.includes("Answer with one word: pretend, scare")) return "fine";
    if (told.includes("Answer with exactly these seven lines")) {
      const { call, town, task, question } = reading;
      return [`CALL: ${call}`, "KIND: business", `TOWN: ${town}`, `TASK: ${task}`, `FIRST: ${question}`, "PRIVATE: -", "NO: -"].join("\n");
    }
    if (told.includes("ENDING:")) return [`ENDING: ${note.ending}`, `SENTENCE: ${note.sentence}`, `PROOF: ${note.proof.exec(heard)?.[0] ?? ""}`].join("\n");
    if (told.includes("Until now nobody was there")) return /\bpress two\b/i.test(heard) ? "[KEYS 2]" : "[WAIT]";
    const says = answers.find(([words]) => words.test(heard))?.[1];
    if (says === undefined) unknown(heard);
    return says ?? "Sorry, could you say that once more?";
  };
}
