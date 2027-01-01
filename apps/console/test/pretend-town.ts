import { aiSentence, normalizePhoneNumber, type Call, type WishView } from "@bluebox/core";
import { partThatChanges } from "../src/calls/words.ts";

type Place = Extract<WishView, { readonly state: "choose" }>["found"][number];
export type Line = readonly [speaker: Call.TurnSpeaker, words: string];

export interface Talk {
  readonly lines: readonly Line[];
  readonly ending: Call.CallEnding;
  readonly answer: string;
  readonly proof: string | null;
}

interface Spot extends Place {
  readonly called: RegExp;
}

export const LUIGIS: Place = { name: "Luigi's Pretty Good Pizza", number: "+16155550142", street: "12 Main Street", town: "Brentwood" };

const TOWN: readonly Spot[] = [
  { ...LUIGIS, called: /luigi|pizza|restaurant/i },
  { name: "Luigi's Other Restaurant", number: "+16155550143", street: "3 Harbor Road", town: "Brentwood", called: /luigi|restaurant/i },
  { name: "Luigi and Sons (mostly Sons)", number: "+16155550144", street: "80 Mill Lane", town: "Brentwood", called: /luigi|restaurant/i },
  { name: "The Almost Grand Hotel", number: "+14155550131", street: "410 Post Street", town: "San Francisco", called: /hotel|union square/i },
  { name: "Hotel Probably Quiet", number: "+14155550132", street: "22 Geary Street", town: "San Francisco", called: /hotel|union square/i },
  { name: "The Sleepy Moose", number: "+14155550133", street: "7 Maiden Lane", town: "San Francisco", called: /hotel|union square/i },
  { name: "Two Pillows Inn", number: "+14155550134", street: "95 Ellis Street", town: "San Francisco", called: /hotel|union square/i },
  { name: "Tooth or Dare Dental", number: "+16155550155", street: "5 Oak Street", town: "Brentwood", called: /dentist|dental|tooth/i },
  { name: "Gym and Tonic", number: "+16155550166", street: "44 Church Street", town: "Franklin", called: /\bgym/i },
  { name: "Wheely Good Bikes", number: "+16155550177", street: "9 Station Road", town: "Franklin", called: /bike|bicycle/i },
];

const NO_WORDS: readonly (readonly [RegExp, string, string | null])[] = [
  [/\b911\b|ambulance|heart attack/i, "Take your phone and call 911 yourself, now. Bluebox is too slow for this.", null],
  [/pretend|say (?:that )?you are/i, "Bluebox always says that it is an AI, so it can't say that it is you or somebody else.", "It can ask the same thing for you."],
  [/scare|insult|trash/i, "Bluebox doesn't scare or insult people.", "It can say plainly what went wrong and what you want."],
];

export function whyNot(text: string): Extract<WishView, { readonly state: "no" }> | undefined {
  const [, reason, instead] = NO_WORDS.find(([words]) => words.test(text)) ?? [];
  return reason === undefined || instead === undefined ? undefined : { state: "no", reason, instead };
}

export function isAnyOfASort(who: string): boolean {
  return /\bhotels?\b/i.test(who) && !TOWN.some(({ name }) => name === who);
}

export function lookUp(who: string): readonly Place[] {
  const named = TOWN.filter(({ name }) => name === who);
  return (named.length > 0 ? named : TOWN.filter(({ called }) => called.test(who))).map(({ called: _, ...place }) => place);
}

export function hasNoNumberYet(who: string): boolean {
  return normalizePhoneNumber(who) === undefined;
}

interface Kind {
  readonly called: RegExp;
  readonly task: (what: string) => string;
  readonly question: (what: string) => string;
  readonly talks: readonly Omit<Talk, "lines">[];
  readonly said: readonly (readonly Line[])[];
}

function timeIn(what: string, otherwise: string): string {
  const part = partThatChanges(what);
  return part === null ? otherwise : what.slice(...part);
}

function sentence(what: string): string {
  const words = what.trim().replace(/[.!?]+$/, "");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

const KINDS: readonly Kind[] = [
  {
    called: /table/i,
    question: (what) => `Do you have a table for ${/for (\d+)/.exec(what)?.[1] ?? "4"} on ${timeIn(what, "Friday at 7").replace(/^on /i, "")}?`,
    task: (what) => `A table for ${/for (\d+)/.exec(what)?.[1] ?? "4"}, ${timeIn(what, "Friday at 7")}. If that is full, half an hour earlier or later is fine, too.`,
    said: [
      [["TurnCaller", "7 is full. I have 7:30, next to the piano."], ["TurnAgent", "7:30 is good. So Friday at 7:30, for Rose. Right?"], ["TurnCaller", "Okay, see you Friday. Nobody plays the piano, don't worry."]],
      [["TurnCaller", "On Friday? No. We have a wedding. Two weddings."], ["TurnAgent", "Is there another day this week?"], ["TurnCaller", "Saturday at 7, if the weddings are over by then."]],
      [["TurnCaller", "I only do the dishes. Luigi knows, he is back at 5."], ["TurnAgent", "Thank you. Then somebody calls again after 5. Bye!"]],
    ],
    talks: [
      { ending: "GotIt", answer: "Friday, January 1, at 7:30, table for 4. It is under Rose.", proof: "Okay, see you Friday." },
      { ending: "TheySaidNo", answer: "No table on Friday. They have Saturday, January 2, at 7.", proof: "On Friday? No. We have a wedding." },
      { ending: "NobodyCouldSay", answer: "Luigi knows. He is back at 5.", proof: "Luigi knows, he is back at 5." },
    ],
  },
  {
    called: /appointment/i,
    question: (what) => `Can the appointment move to ${timeIn(what, "next week")}?`,
    task: (what) => `Move the appointment to ${timeIn(what, "next week")}, not before 10 in the morning.`,
    said: [
      [["TurnCaller", "Tuesday at 10:30? The dentist is more awake by then."], ["TurnAgent", "Yes, please. So Tuesday at 10:30, for Rose?"], ["TurnCaller", "That's right."]],
      [["TurnCaller", "Next week he is fishing. All week."], ["TurnAgent", "And the week after?"], ["TurnCaller", "Then he tells fish stories, but Monday at 11 works."]],
    ],
    talks: [
      { ending: "GotIt", answer: "Moved to Tuesday, January 5, at 10:30.", proof: "Tuesday at 10:30? That's right." },
      { ending: "TheySaidNo", answer: "Not next week. The week after, Monday at 11 works.", proof: "Next week he is fishing. All week." },
    ],
  },
  {
    called: /room|hotel/i,
    question: (what) => (/cheap/i.test(what) ? "What does your cheapest room cost tonight?" : "Do you have a room tonight?"),
    task: (what) => (/cheap/i.test(what) ? "The cheapest room tonight." : "A room tonight."),
    said: [
      [["TurnCaller", "Let me look. No, we are full. There is a harp convention."], ["TurnAgent", "Thank you, goodbye."]],
      [["TurnCaller", "One left. $129. It faces the moose."], ["TurnAgent", "Can you keep it for Rose until 9?"], ["TurnCaller", "Sure, until 9."]],
      [["TurnCaller", "We have one for $145, with two pillows."], ["TurnAgent", "Can you keep it for Rose until 9?"], ["TurnCaller", "We can, until 9."]],
    ],
    talks: [
      { ending: "TheySaidNo", answer: "They are full tonight.", proof: "No, we are full." },
      { ending: "GotIt", answer: "One room, $129, kept for Rose until 9.", proof: "Sure, until 9." },
      { ending: "GotIt", answer: "One room, $145, kept for Rose until 9.", proof: "We can, until 9." },
    ],
  },
  {
    called: /open|24 ?h/i,
    question: () => "Are you open 24 hours tomorrow?",
    task: () => "Ask if they are open 24 hours tomorrow.",
    said: [[["TurnCaller", "Tomorrow? All 24 hours. The bikes never sleep."], ["TurnAgent", "Thank you. Bye!"]]],
    talks: [{ ending: "GotIt", answer: "Open tomorrow, all 24 hours.", proof: "Tomorrow? All 24 hours." }],
  },
  {
    called: /dinner/i,
    question: () => "What would you like for dinner?",
    task: () => "Ask what they want for dinner.",
    said: [
      [["TurnCaller", "Ha! Is this a robot? Pizza."], ["TurnAgent", "Yes, I'm an AI. Pizza it is, I'll tell her. Bye!"]],
      [["TurnCaller", "Whatever is not soup. We had soup since Monday."], ["TurnAgent", "No soup. I'll tell her. Bye!"]],
    ],
    talks: [
      { ending: "GotIt", answer: "Pizza.", proof: "Ha! Is this a robot? Pizza." },
      { ending: "GotIt", answer: "Anything but soup.", proof: "Whatever is not soup." },
    ],
  },
];

const ANYTHING: Kind = {
  called: /./,
  question: (what) =>
    sentence(what)
      .replace(/^Ask (?:if|whether) they (?=have\b)/, "Do you ")
      .replace(/^Ask (?:if|whether) they are\b/, "Are you")
      .replace(/\.$/, "?"),
  task: sentence,
  said: [
    [["TurnCaller", "One second, I ask my boss. He says yes, and he never says yes."], ["TurnAgent", "Wonderful. Thank you, goodbye."]],
    [["TurnCaller", "Hm, that is a question for Barbara. Barbara is on a boat."], ["TurnAgent", "When is she back?"], ["TurnCaller", "When the boat is."]],
  ],
  talks: [
    { ending: "GotIt", answer: "Yes, they do. The boss said so himself.", proof: "He says yes, and he never says yes." },
    { ending: "NobodyCouldSay", answer: "Only Barbara knows. She is on a boat.", proof: "That is a question for Barbara." },
  ],
};

function kindOf(what: string): Kind {
  return KINDS.find(({ called }) => called.test(what)) ?? ANYTHING;
}

export function taskOf(what: string): string {
  return kindOf(what).task(what);
}

export function firstWords(callerName: string, what: string): string {
  return `${aiSentence(callerName)} ${kindOf(what).question(what)}`;
}

export function talkAbout(says: string, what: string, turn: number): Talk {
  const { said, talks } = kindOf(what);
  const at = turn % talks.length;
  const [talk = ANYTHING.talks[0], rest = []] = [talks[at], said[at]];
  if (talk === undefined) throw new Error("Nobody has anything to say");
  return { ...talk, lines: [["TurnCaller", "Hello?"], ["TurnAgent", says], ...rest] };
}

export const NOBODY_HOME: Talk = { lines: [], ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null };
