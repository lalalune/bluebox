import { FIRST_CALL } from "../pages.ts";
import { DAVE, type Film, type Look, type Move, type Rgb } from "./pool.ts";

const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const liquid = (deep: string, mid: string, shine: string, swell = 1, gloss = 1): Look => ({ deep: rgb(deep), mid: rgb(mid), shine: rgb(shine), swell, gloss });

export interface World {
  readonly look: Look;
  readonly ink: string;
  readonly under: string;
  readonly dark: boolean;
}

export const WORLDS = {
  blue: { look: liquid("#00072e", "#0b3bff", "#a9c6ff"), ink: "#f4ead5", under: "#0728c4", dark: true },
  call: { look: liquid("#000418", "#0726a8", "#8fb4ff", 0.9), ink: "#f4ead5", under: "#0728c4", dark: true },
  sale: { look: liquid("#a81200", "#ff5a0a", "#ffe2a0", 0.9), ink: "#fff3d6", under: "#c22400", dark: true },
  office: { look: liquid("#3f3520", "#a8946a", "#fff2cf", 0.55, 0.7), ink: "#fff4d8", under: "#4c4128", dark: true },
  gym: { look: liquid("#3d0009", "#d3102a", "#ffb9b0", 1, 0.65), ink: "#fff1ea", under: "#a60a1e", dark: true },
  five: { look: liquid("#c4a800", "#ffe815", "#ffffff", 0.9, 0.8), ink: "#15120a", under: "#ffe815", dark: false },
  fax: { look: liquid("#9ea19c", "#eceee9", "#ffffff", 0.5, 0.7), ink: "#1b1d1a", under: "#f2f3ef", dark: false },
  night: { look: liquid("#000004", "#070b24", "#5e74c9", 1.3, 0.35), ink: "#aab6e8", under: "#05081c", dark: true },
  milk: { look: liquid("#b9c0cf", "#ffffff", "#ffffff", 1, 0.9), ink: "#060a1a", under: "#ffffff", dark: false },
  bright: { look: liquid("#0019b8", "#2458ff", "#c6d8ff", 1, 0.75), ink: "#ffffff", under: "#0a35e6", dark: true },
} satisfies Record<string, World>;

export interface Picture {
  readonly src: string;
  readonly wide: number;
  readonly tall: number;
  readonly pin?: { readonly at: readonly [number, number]; readonly key: readonly [number, number]; readonly per: number; readonly by: "column" | "row" };
  readonly film?: Film;
  readonly narrow?: "always" | "phone";
  readonly far?: number;
}

export interface Beat {
  readonly l?: string;
  readonly r?: string;
  readonly both?: string;
  readonly loud?: number;
  readonly who?: readonly [string, string];
  readonly past?: "l" | "r";
  readonly say?: readonly string[];
  readonly stay?: number;
  readonly rest?: number;
  readonly picture?: Picture;
  readonly bare?: boolean;
  readonly moves?: readonly Move[];
  readonly world?: World;
  readonly noise?: "shred" | "tip" | "snore" | "click" | "busy" | "ring";
  readonly rows?: boolean;
  readonly aloud?: string;
  readonly note?: Note;
}

export type Note = readonly [string, string, ...(readonly [string, string])[]];

export interface Scene {
  readonly world: World;
  readonly beats: readonly Beat[];
  readonly note: Note;
  readonly form?: boolean;
  readonly get?: string;
  readonly again?: readonly Scene[];
}

const { blue, call, sale, office, gym, five, fax, night, milk, bright } = WORLDS;
const FACE: Picture = { src: DAVE, wide: 960, tall: 720, pin: { at: [380, 291], key: [0, 1], per: 130, by: "column" } };
const SALE: Picture = { src: "/dave/commercial.jpg", wide: 960, tall: 720, narrow: "always" };
const TAPE: Move = { what: "tape", from: 0.9, to: 0.3, in: 0.7 };
const WORN: Move = { what: "tape", from: 0.3, to: 0.3, in: 0.1 };
const CHEWS: Move = { what: "jaw", to: 0.8, in: 2.2, after: 0.9, how: "chew" };
const joke = (world: World, l: string, r: string, note: Note, more: Partial<Beat> = {}): Scene => ({ world, beats: [{ l, r, ...more }], note });

const WELCOME = ["Your call is important to somebody else now.", "Bluebox is an AI that makes your phone calls, from your own number."] as const;

export const MENU: Scene = {
  world: blue,
  note: WELCOME,
  beats: [{ l: "THANK\nYOU", r: "FOR\nNOT\nCALLING.", both: "THANK YOU\nFOR NOT\nCALLING.", aloud: "Thank you for not calling." }],
};

export const OVER: readonly Scene[] = [
  joke(blue, "SAME", "OPTIONS.", ["Please listen carefully.", "Nothing has changed."]),
  joke(call, "WE CAN DO\nTHIS", "FOREVER.", ["Press 9 to hear this again.", "Again."]),
  joke(call, "DAVE", "DID.", ["Dave pressed 9.", "For years."], { picture: FACE, bare: true, moves: [CHEWS] }),
];

export const NOWHERE: Readonly<Record<string, Scene>> = {
  "7": {
    world: fax,
    note: ["Every complaint matters.", "We keep them all in one bag."],
    beats: [
      { l: "THANK YOU\nFOR YOUR", r: "COMPLAINT.", stay: 3.1, noise: "shred", moves: [{ what: "shred", from: 0, to: 1, in: 1.7, after: 1.5 }] },
      { l: "FILED.", r: "NEXT!" },
    ],
  },
  "8": {
    world: call,
    note: ["Approximately.", "Dave got the same number."],
    beats: [{ l: "YOUR\nWAIT:", r: "8\nMINUTES.", loud: 2.7, noise: "tip", moves: [{ what: "tip", from: 0, to: 1, in: 1, after: 1.5, how: "drop" }], aloud: "Your wait: eight minutes. The eight falls over: forever." }],
  },
};

export const LEAVING: Readonly<Record<string, Scene>> = {
  "1": joke(call, "IT'S", "RINGING.", ["Not for you.", "For once."], { noise: "ring" }),
  "3": joke(office, "SAME SONG", "SINCE 1997.", ["You wanted hold music.", "There is one track."]),
  "5": joke(five, "NOBODY", "PRESSES FIVE.", ["You did.", "So here is something to read."]),
  "9": joke(blue, "FROM", "THE TOP.", ["Everything you put off is back.", "It missed you."]),
};

const PRICE: Beat = { loud: 1.25, l: "FROM $9\nA MONTH", r: "ABOUT 7¢\nA MINUTE", both: "FROM $9\nA MONTH.\nABOUT 7¢\nA MINUTE.", picture: SALE, aloud: "From $9 a month, and about 7 cents a call minute. Planned prices." };
const FREE: Beat = { l: "YOUR\nFIRST CALL\nIS FREE.", r: "THEN\nFROM $9\nA MONTH.", both: "YOUR FIRST CALL\nIS FREE. THEN FROM\n$9 A MONTH.", aloud: FIRST_CALL.join(" ") };
const NEEDS: Note = ["Needs an iPhone, and a Mac with an Apple chip.", "Planned price. In the US first. Not open yet."];
const LEGAL = [["Privacy", "/privacy"], ["Terms", "/terms"]] as const;
const HOW_FREE = ["First call: at most 3 minutes, no card", "/for/your-first-call"] as const;

export const SHORT: Readonly<Record<string, Scene>> = {
  "/prices": {
    world: sale,
    get: "Not open yet",
    note: ["About 7 cents a minute. What is left never expires. Dave did.", "Planned prices. Also $19 and $39, for people with more problems.", HOW_FREE],
    beats: [{ ...PRICE, moves: [TAPE], stay: 3.6 }, { l: "BUT WAIT.", r: "THE FIRST\nONE IS\nFREE.", stay: 2.4, picture: SALE, moves: [TAPE] }, { ...FREE, picture: SALE, moves: [WORN] }],
    again: [{ ...joke(sale, "STILL", "$9.", ["We checked.", "Planned prices. They were planned last time, too."], { picture: SALE, moves: [TAPE] }), get: "Not open yet" }],
  },
  "/how": {
    world: call,
    note: ["It calls from your own number and says first that it is an AI.", "You read along, you can hang up, and you get the answer."],
    beats: [{ l: "WHO?\nWHAT?\nGO.", r: "A NUMBER.\nA MISSION.\nIT CALLS.", both: "WHO? A NUMBER.\nWHAT? A MISSION.\nGO. IT CALLS.", rows: true, aloud: "Who? A number. What? A mission. Go. It calls." }],
    again: [joke(call, "THERE IS NO", "STEP FOUR.", ["We looked.", "Who. What. Go."])],
  },
  "/truth": {
    world: milk,
    note: ["It can't wait on hold, press menu keys or pick up yet. We know.", "It is not open yet.", ...LEGAL],
    beats: [
      { l: "IT IS\nAN AI.", r: "IT SAYS\nSO FIRST.", both: "IT IS AN AI.\nIT SAYS SO\nFIRST.", stay: 2.8 },
      { l: "IT CAN'T\nHOLD.", r: "YET. DAVE\nCAN.", both: "IT CAN'T HOLD.\nYET. DAVE CAN." },
    ],
    again: [
      joke(milk, "IT IS STILL", "AN AI.", ["It said so first.", "You can hang up on it, any time. It takes it well."]),
      joke(milk, "ARE THEY", "OPEN?", ["If that is all you want to know, Gemini calls for free.", "We call from your own number. And we bring Dave."]),
    ],
  },
  "/help": {
    world: night,
    note: ["Nothing is open yet, so nothing is broken yet.", "The AI is up, though. Press 1."],
    beats: [{ l: "THERE IS\nONE.", r: "THEY ARE\nASLEEP.", both: "THERE IS ONE.\nTHEY ARE\nASLEEP.", noise: "snore" }],
    again: [joke(night, "FIVE MORE", "MINUTES.", ["That was at seven.", "The AI is up, though. Press 1."], { noise: "snore" })],
  },
  "/kyle": {
    world: gym,
    note: ["It has always been Kyle.", "Next time, send us."],
    beats: [
      { l: "HELLO?", r: "SAY\nSOMETHING.", who: ["Kyle, the gym", "Your turn"], say: ["kyle-k2"], stay: 2.4, rest: 2 },
      { l: "GET ME THE\nMANAGER.", who: ["You", ""], stay: 1.5 },
      { l: "GET ME THE\nMANAGER.", r: "THIS IS\nKYLE.", past: "l", who: ["You", "The manager"], say: ["kyle-kf"] },
    ],
    again: [
      { world: gym, note: ["It is Kyle all the way up.", "Next time, send us."], beats: [{ l: "HIS\nMANAGER?", r: "ALSO\nKYLE.", who: ["You", "The manager's manager"] }] },
      { world: gym, note: ["He says hi.", "Next time, send us."], beats: [{ l: "KYLE'S\nMOTHER?", r: "PROUD\nOF KYLE.", who: ["You", "His mother"] }] },
    ],
  },
  "/get": {
    world: bright,
    form: true,
    note: NEEDS,
    beats: [FREE],
    again: [
      { world: bright, form: true, note: NEEDS, beats: [{ l: "PLEASE", r: "HOLD.", stay: 1.3 }, { l: "JUST", r: "KIDDING." }] },
      { ...joke(bright, "YOUR EMAIL", "FIRST.", ["Then the pound key.", "We know how phones work."], { noise: "busy" }), form: true },
      { ...joke(gym, "KYLE WOULD\nHAVE", "SOLD YOU\nONE.", ["Kyle is good at this.", "We only have a line."], { noise: "busy" }), form: true },
      { world: bright, form: true, beats: [FREE], note: NEEDS },
    ],
  },
};

export const IN_LINE: Scene = {
  world: bright,
  form: true,
  note: ["No hold music. We promise.", "Until then, press 1 and hear it deal with Kyle."],
  beats: [{ loud: 9, l: "YOU ARE\nIN LINE.", r: "RIGHT\nBEHIND\nDAVE.", both: "YOU ARE IN LINE.\nRIGHT BEHIND\nDAVE." }],
  again: [{ ...joke(call, "GO", "OUTSIDE.", ["It is still there.", "We will write."]), form: true }],
};

export const LOST: Scene = {
  world: fax,
  beats: [{ l: "WRONG", r: "NUMBER.", noise: "busy" }],
  note: ["The page you have dialed is not in service.", "Please hang up and try again."],
  again: [joke(fax, "STILL", "WRONG.", ["Try 9.", "It starts over."], { noise: "busy" })],
};
