export type Kind = "room" | "phone" | "paper";

export const FIRST_CALL = ["Your first call is free.", "Then from $9 a month (planned)."] as const;
const FIRST = FIRST_CALL.join(" ");
export const NO_CARD = "No card needed for the first one.";

export interface PageInfo {
  readonly path: string;
  readonly kind: Kind;
  readonly key: string;
  readonly title: string;
  readonly about: string;
  readonly words?: readonly [string, ...string[]];
}

export const PAGES: readonly PageInfo[] = [
  { path: "/", kind: "room", key: "9", title: "Bluebox: AI that makes your phone calls for you", about: `Say who to call. An AI calls, from your own number. ${FIRST} Not open yet.` },
  { path: "/call", kind: "room", key: "1", title: "Hear a call: an AI phones the gym, the plumber and Kyle", about: "Slide to call and listen. Three example calls by an AI that says it is one: the gym, the plumber, and Kyle. All made up, nobody was called." },
  { path: "/dave", kind: "room", key: "3", title: "Dave made his own phone calls. A short, sad film", about: "Dave wanted to cancel the gym. He has been on hold since 1997. The story of a man, a phone and a lot of pan flute. Don't be Dave." },
  { path: "/blog", kind: "paper", key: "5", title: "Things to read on hold. Bluebox", about: "Honest advice about phone calls nobody wants to make." },
  {
    path: "/prices", kind: "phone", key: "2", title: "Bluebox prices: what one phone call costs",
    about: `${FIRST} A call minute is about 7 cents, ten minutes are about 70. Bluebox is not open yet.`,
    words: [FIRST, "At most 3 minutes, with a ready voice, and no card. After that a plan pays.", "A call costs about 7 cents a minute, and it comes out of the $9. That is about two hours of calls.", "Three plans: $9, $19 and $39 a month. All of it is yours to call with, and what you do not use never expires.", "These are planned prices. Nothing is for sale yet."],
  },
  {
    path: "/how", kind: "phone", key: "6", title: "How Bluebox works: who, what, go",
    about: "Write who to call. Write what you want. Press Go. Your iPhone calls from your own number, and you read the answer. There is no fourth step.",
    words: ["Who. What. Go.", "Who? The number to call.", "What? A mission, in one sentence.", "Go. Nothing else is asked. It calls from your own number and says first that it is an AI, and for whom it calls. You read along, you can hang up, and you get the answer."],
  },
  {
    path: "/truth", kind: "phone", key: "*", title: "The truth about Bluebox: what it is and what it can't do",
    about: "It is an AI and says so in the first sentence. It needs an iPhone and a newer Mac. It does not take calls. Everything it can't do yet, on one page.",
    words: ["The truth. All of it.", "It is an AI, and says so first.", "It needs an iPhone and a Mac with an Apple chip, and it calls from your own number.", "It speaks in one of five ready voices, or in a copy of your own.", "It can't do yet: waiting on hold, pressing the keys of a phone menu, and picking up when somebody calls you.", "Only want to know if a shop is open? Gemini does that for free.", "It is not open yet. It starts in the US."],
  },
  {
    path: "/kyle", kind: "phone", key: "4", title: "Talk to Kyle. Or to his manager. Bluebox", about: "You asked the gym for the manager. The manager is Kyle, too. Next time, send us.",
    words: ["Talk to Kyle.", "Kyle works at the gym. You want to cancel, so you ask for the manager. The manager is Kyle.", "Next time, send us."],
  },
  {
    path: "/help", kind: "phone", key: "0", title: "A human. Bluebox", about: "There is one. They are asleep. Nothing is open yet, so nothing is broken yet.",
    words: ["A human? There is one.", "They are asleep. Nothing is open yet, so nothing is broken yet."],
  },
  {
    path: "/get", kind: "phone", key: "#", title: "Get in line for Bluebox: what it needs and costs",
    about: `Not open yet. Leave your email, get one mail. ${FIRST} You need an iPhone and a Mac with an Apple chip.`,
    words: ["Get in line.", "Bluebox is an AI that makes your phone calls, from your own number. It is not open yet. Leave your email, and you get one mail when it is your turn.", `${FIRST} ${NO_CARD}`, "You need an iPhone and a Mac with an Apple chip and macOS 14.4 or later. It starts in the US only."],
  },
];
const LOST: PageInfo = { path: "", kind: "phone", key: "", title: "Wrong number. Bluebox", about: "The page you have dialed is not in service.", words: ["Wrong number.", "The page you have dialed is not in service. Please hang up and try again."] };

export const pageOf = (path: string): PageInfo => {
  const known = PAGES.find((page) => page.path === path);
  if (known) return known;
  return /^\/(blog|for)\//.test(path) ? { ...PAGES.find((page) => page.path === "/blog")!, path } : { ...LOST, path };
};
export const pageOfKey = (key: string) => PAGES.find((page) => page.key === key);

export interface Key {
  readonly key: string;
  readonly name: string;
}
export const KEYS: readonly Key[] = [
  { key: "1", name: "Hear a call" },
  { key: "2", name: "Prices" },
  { key: "3", name: "Hold music" },
  { key: "4", name: "Talk to Kyle" },
  { key: "5", name: "Things to read" },
  { key: "6", name: "How it works" },
  { key: "7", name: "Complaints" },
  { key: "8", name: "Wait time" },
  { key: "9", name: "Start over" },
  { key: "*", name: "The truth" },
  { key: "0", name: "A human" },
  { key: "#", name: "Get in line" },
];

const OF_THE_APP = new Set(["account", "approve", "billing", "calls", "console", "create", "desk", "developers", "keys", "line", "mac", "plans", "privacy", "run", "set-up", "sign-in", "terms", "voice"]);
export const isOfTheApp = (path: string) => OF_THE_APP.has(path.split("/")[1] ?? "");

export const roomOf = (page: PageInfo) => (page.kind === "paper" ? "/blog" : page.path);
