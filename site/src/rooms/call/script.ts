export type Who = "blue" | "other";
export type Photo = "skull" | "thumb" | "blue" | "spider" | "calendar" | "close";

export interface Beat {
  readonly who: Who;
  readonly name: string;
  readonly say: string;
  readonly show: readonly (readonly [number, string])[];
  readonly voice?: { readonly file: string; readonly from?: number; readonly to?: number };
  readonly takes: number;
  readonly then: number;
  readonly photo?: Photo;
}

export interface Errand {
  readonly errand: string;
  readonly pull: string;
  readonly before?: readonly (readonly [number, string])[];
  readonly them: string;
  readonly beats: readonly Beat[];
  readonly answer: string;
  readonly kicker: string;
  readonly fine?: string;
  readonly short: string;
  readonly next: string;
}

const KYLE = "Kyle";
const BLUE = "Bluebox";

const hello: Beat = {
  who: "blue",
  name: BLUE,
  say: "Hi Kyle. I'm an AI, calling for Dave. He'd like to cancel.",
  show: [
    [0, "HI KYLE."],
    [600, "I'M AN AI"],
    [1330, "CALL|ING FOR DAVE"],
    [2150, "HE'D LIKE TO CANCEL"],
  ],
  voice: { file: "blue-b1" },
  takes: 3020,
  then: 550,
};

const plumber = (file: string, say: string, show: Beat["show"], takes: number, then: number): Beat => ({ who: "other", name: "Plumber", say, show, voice: { file }, takes, then });

export const ERRANDS: readonly Errand[] = [
  {
    errand: "CANCEL THE GYM",
    pull: "BLUE|BOX",
    them: KYLE,
    beats: [
      { who: "other", name: KYLE, say: "This is Kyle.", show: [[0, "THIS IS KYLE."]], voice: { file: "kyle-kf", from: 0.48 }, takes: 620, then: 650 },
      hello,
      { who: "other", name: KYLE, say: "Can I ask why?", show: [[0, "CAN I ASK WHY?"]], voice: { file: "kyle-k3" }, takes: 910, then: 520 },
      { who: "blue", name: BLUE, say: "He's dead.", show: [[0, "HE'S DEAD."]], voice: { file: "blue-b2" }, takes: 810, then: 1700, photo: "skull" },
      { who: "other", name: KYLE, say: "Like, permanently?", show: [[0, "LIKE,"], [420, "PERMA|NENT|LY?"]], voice: { file: "kyle-k4" }, takes: 1110, then: 700 },
      { who: "blue", name: BLUE, say: "So far.", show: [[0, "SO FAR."]], voice: { file: "blue-b3" }, takes: 610, then: 950 },
      {
        who: "other",
        name: KYLE,
        say: "So, we can offer Dave two free months.",
        show: [
          [0, "SO,"],
          [280, "WE CAN OFFER DAVE"],
          [1200, "TWO FREE MONTHS"],
        ],
        voice: { file: "kyle-k6" },
        takes: 2190,
        then: 650,
      },
      { who: "blue", name: BLUE, say: "He'll take it.", show: [[0, "HE'LL TAKE IT."]], voice: { file: "blue-b5" }, takes: 800, then: 1500, photo: "thumb" },
    ],
    answer: "2 FREE MONTHS",
    kicker: "Still a member. Still dead.",
    fine: "Made up. The real one is told to take nothing you did not ask for.",
    short: "The gym",
    next: "the gym",
  },
  {
    errand: "FIND A PLUM|BER",
    pull: "BLUE|BOX",
    them: "The plumber",
    before: [
      [0, "LOOK|ING"],
      [750, "FOUND ONE."],
    ],
    beats: [
      plumber("plumber-p1", "It's Sunday.", [[0, "IT'S SUNDAY."]], 990, 450),
      { who: "blue", name: BLUE, say: "I'm an AI, calling for Dave.", show: [[0, "I'M AN AI"], [760, "CALL|ING FOR DAVE"]], voice: { file: "blue-b1", from: 0.6, to: 2.1 }, takes: 1500, then: 500 },
      plumber("plumber-p2", "Is Dave okay?", [[0, "IS DAVE OKAY?"]], 1640, 500),
      { who: "blue", name: BLUE, say: "He's dead.", show: [[0, "HE'S DEAD."]], voice: { file: "blue-b2" }, takes: 810, then: 1500, photo: "blue" },
      plumber("plumber-p3", "So, no rush.", [[0, "SO, NO RUSH."]], 1300, 800),
      { who: "blue", name: BLUE, say: "Says nothing. It is good at that.", show: [[0, "..."]], takes: 700, then: 2700, photo: "spider" },
      plumber("plumber-p4", "Okay, okay! Monday at nine.", [[0, "OKAY, OKAY!"], [1960, "MONDAY AT 9"]], 3240, 450),
      { who: "blue", name: BLUE, say: "He'll take it.", show: [[0, "HE'LL TAKE IT."]], voice: { file: "blue-b5" }, takes: 800, then: 1300, photo: "calendar" },
    ],
    answer: "MONDAY AT 9",
    kicker: "Dave will be home.",
    short: "The plumber",
    next: "a plumber",
  },
  {
    errand: "DUMP KYLE",
    pull: "BLUE|BOX",
    them: KYLE,
    beats: [
      { who: "other", name: KYLE, say: "Hello?", show: [[0, "HELLO?"]], voice: { file: "kyle-k2" }, takes: 430, then: 750 },
      hello,
      {
        who: "other",
        name: KYLE,
        say: "Okay. Then Dave has to call us himself.",
        show: [
          [0, "OKAY."],
          [620, "THEN DAVE HAS TO"],
          [1300, "CALL US HIM|SELF."],
        ],
        voice: { file: "kyle-k5" },
        takes: 2310,
        then: 750,
      },
      { who: "blue", name: BLUE, say: "He's dead.", show: [[0, "HE'S DEAD."]], voice: { file: "blue-b2" }, takes: 810, then: 2100, photo: "close" },
    ],
    answer: "SINGLE.",
    kicker: "Kyle keeps the gym.",
    short: "Kyle",
    next: "dump Kyle",
  },
];

export const COWARD: readonly (readonly [string, string])[] = [
  ["COW|ARD.", "It's one call. You weren't even on it."],
  ["AG|AIN?", "Kyle can smell fear."],
  ["WOW.", "Dave slid further than that. Dave is dead."],
];

export const VOICES = ["kyle-kf", "kyle-k2", "kyle-k3", "kyle-k4", "kyle-k5", "kyle-k6", "blue-b1", "blue-b2", "blue-b3", "blue-b5", "plumber-p1", "plumber-p2", "plumber-p3", "plumber-p4"] as const;
