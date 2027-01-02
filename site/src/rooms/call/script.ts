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
const DAVE = "Dave";
const JESS = "Jess";

const dave = (file: string, say: string, show: Beat["show"], takes: number, then: number, photo?: Photo): Beat => ({
  who: "blue",
  name: DAVE,
  say,
  show,
  ...(file === "" ? {} : { voice: { file } }),
  takes,
  then,
  ...(photo === undefined ? {} : { photo }),
});

const hello = dave(
  "dave-d1",
  "Hey, it's Dave. I'd like to cancel my gym membership.",
  [
    [0, "HEY,"],
    [500, "IT'S DAVE."],
    [2300, "I'D LIKE TO CANCEL"],
    [3600, "MY GYM MEMBER|SHIP"],
  ],
  4800,
  550,
);
const dead = (then: number, photo: Photo): Beat => dave("dave-d2", "I'm dead.", [[0, "I'M DEAD."]], 1200, then, photo);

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
      dead(1700, "skull"),
      { who: "other", name: KYLE, say: "Like, permanently?", show: [[0, "LIKE,"], [420, "PERMA|NENT|LY?"]], voice: { file: "kyle-k4" }, takes: 1110, then: 700 },
      dave("dave-d3", "So far.", [[0, "SO FAR."]], 690, 950),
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
      dave(
        "dave-d4",
        "No, dude. I'm actually dead. I can't use that.",
        [
          [0, "NO, DUDE."],
          [1900, "I'M ACTU|ALLY DEAD."],
          [3600, "I CAN'T USE THAT."],
        ],
        4500,
        1500,
        "skull",
      ),
    ],
    answer: "CAN|CELLED.",
    kicker: "No longer a member. Still dead.",
    fine: "Made up. The real one takes nothing you did not ask for, either.",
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
      plumber("plumber-p1", "It's Sunday.", [[0, "IT'S SUNDAY."]], 1360, 450),
      dave(
        "dave-n1",
        "Hey, it's Dave. Yeah, my toilet is clogged with, uh, poop.",
        [
          [0, "HEY,"],
          [700, "IT'S DAVE."],
          [2400, "MY TOILET IS CLOGGED"],
          [4700, "WITH, UH,"],
          [6900, "POOP."],
        ],
        7400,
        600,
        "blue",
      ),
      plumber("plumber-p5", "How is that an emergency?", [[0, "HOW IS THAT"], [900, "AN EMER|GENCY?"]], 2070, 500),
      dave("dave-n2", "I don't have a stomach. So it's not mine.", [[0, "I DON'T HAVE A STOMACH."], [2300, "SO IT'S NOT MINE."]], 3400, 800),
      dave("", "Says nothing. He is good at that.", [[0, "..."]], 700, 2700, "spider"),
      plumber("plumber-p4", "Okay, okay! Monday at nine.", [[0, "OKAY, OKAY!"], [1410, "MONDAY AT 9"]], 2500, 450),
      dave("dave-d6", "I'll take it.", [[0, "I'LL TAKE IT."]], 1210, 1300, "calendar"),
    ],
    answer: "MONDAY AT 9",
    kicker: "Dave will be home.",
    short: "The plumber",
    next: "a plumber",
  },
  {
    errand: "DUMP JESS",
    pull: "BLUE|BOX",
    them: JESS,
    beats: [
      { who: "other", name: JESS, say: "Hello?", show: [[0, "HELLO?"]], voice: { file: "jess-g1" }, takes: 520, then: 750 },
      dave(
        "dave-n3",
        "Listen, you're cute, but I can't see you anymore.",
        [
          [0, "LISTEN,"],
          [840, "YOU'RE CUTE,"],
          [2030, "BUT I CAN'T SEE YOU"],
          [3920, "ANY|MORE."],
        ],
        5500,
        650,
      ),
      { who: "other", name: JESS, say: "Why?", show: [[0, "WHY?"]], voice: { file: "jess-g2" }, takes: 840, then: 900 },
      dave("dave-n4", "Uh, I died.", [[0, "UH,"], [1360, "I DIED."]], 2250, 2100, "close"),
    ],
    answer: "SINGLE.",
    kicker: "Jess keeps the hoodie.",
    short: "Jess",
    next: "dump Jess",
  },
];

export const COWARD: readonly (readonly [string, string])[] = [
  ["COW|ARD.", "It's one call. You weren't even on it."],
  ["AG|AIN?", "Kyle can smell fear."],
  ["WOW.", "Dave slid further than that. Dave is dead."],
];

export const VOICES = ["kyle-kf", "kyle-k3", "kyle-k4", "kyle-k6", "dave-d1", "dave-d2", "dave-d3", "dave-d4", "dave-d6", "dave-n1", "dave-n2", "dave-n3", "dave-n4", "plumber-p1", "plumber-p4", "plumber-p5", "jess-g1", "jess-g2"] as const;
