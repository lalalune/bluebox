export type Line = {
  who: "blue" | "kyle" | "answer";
  says: string;
  file?: string;
  seconds?: number;
  read?: number;
  door?: boolean;
};
export type Kind = "call" | "mom" | "own" | "jaw";
export type Joke = {
  id: string;
  kind: Kind;
  label: string;
  call: Line[];
  done: [string, string];
  glass: [number, number, number];
  mass: number;
  wide?: boolean;
  roomy?: boolean;
};

export const JOKES: Joke[] = [
  {
    id: "gym",
    kind: "call",
    label: "cancel the gym",
    call: [
      { who: "blue", says: "Hi Kyle. I'm an AI, calling for Dave. He'd like to cancel.", file: "/sound/blue-b1.m4a", seconds: 3.02, read: 2.4 },
      { who: "kyle", says: "Can I ask why?", file: "/sound/kyle-k3.m4a", seconds: 0.91, read: 1.1 },
      { who: "blue", says: "He'll regret asking.", read: 5, door: true },
    ],
    done: ["To be continued.", "Kyle has questions."],
    glass: [0.93, 0.12, 0.08],
    mass: 1,
  },
  {
    id: "dentist",
    kind: "call",
    label: "the dentist, since March",
    call: [{ who: "blue", says: "Hi. I'm an AI, calling for Dave. He's mostly teeth." }],
    done: ["Tuesday, 9:40.", "Start lying about flossing."],
    glass: [0.1, 0.62, 0.56],
    mass: 1,
  },
  {
    id: "fee",
    kind: "call",
    label: "dispute the $14 fee",
    call: [{ who: "blue", says: "Hi. I'm an AI. I have all day." }],
    done: ["$14 back.", "It was never about the $14."],
    glass: [0.16, 0.56, 0.2],
    mass: 1,
    roomy: true,
  },
  {
    id: "open",
    kind: "call",
    label: "ask if they are open",
    call: [{ who: "blue", says: "Hi. I'm an AI. Are you open?" }],
    done: ["Open till six.", "It's 6:04."],
    glass: [1.0, 0.62, 0.06],
    mass: 1,
    wide: true,
  },
  {
    id: "vet",
    kind: "call",
    label: "the vet, about the smell",
    call: [{ who: "blue", says: "Hi. I'm an AI. I can't smell it." }],
    done: ["It's not the dog.", ""],
    glass: [0.62, 0.62, 0.14],
    mass: 1,
  },
  {
    id: "landlord",
    kind: "call",
    label: "landlord, again",
    call: [{ who: "blue", says: "Hi. I'm an AI, calling for Dave. The sink. Again." }],
    done: ["He's sending a guy.", "Same guy."],
    glass: [0.98, 0.36, 0.05],
    mass: 1,
  },
  {
    id: "table",
    kind: "call",
    label: "a table for nine",
    call: [{ who: "blue", says: "Hi. I'm an AI. Nine chairs. I won't need one." }],
    done: ["Booked, 7:30.", "Now find eight friends."],
    glass: [0.62, 0.08, 0.26],
    mass: 1,
    wide: true,
  },
  {
    id: "insurance",
    kind: "call",
    label: "the insurance",
    call: [{ who: "blue", says: "Hi. I'm an AI. Are you sitting down?" }],
    done: ["Covered.", "They're as shocked as you."],
    glass: [0.5, 0.52, 0.56],
    mass: 1,
    roomy: true,
  },
  { id: "mom", kind: "mom", label: "call mom", call: [], done: ["", ""], glass: [1.0, 0.4, 0.52], mass: 2.4 },
  { id: "own", kind: "own", label: "", call: [], done: ["", ""], glass: [0.12, 0.36, 0.98], mass: 1.7 },
  { id: "jaw", kind: "jaw", label: "Dave's jaw", call: [], done: ["", ""], glass: [0, 0, 0], mass: 0.4 },
];

export const SAY = {
  hint: "Throw one at me.",
  turn: "Your turn. Throw one at me.",
  other: "Or throw me another one.",
  missed: ["Were you aiming?", "I'm over here.", "Big. Blue. Here."],
  mom: "Do that one yourself.",
  momAgain: ["Nice try. Call your mom.", "She asks about you.", "No."],
  hungUp: "You hung up. Still your problem.",
  end: "That's all of them. Now call your mom.",
  dave: ["That's Dave. He can't feel it.", "He's on hold. Leave him.", "Stop. He's next."],
  jaw: ["That's his jaw.", "I do the talking now."],
  dread: "the call you dread",
  fine: "it's fine",
  written: "Now throw it.",
  first: "Throw that one first.",
};

export function answer(text: string, times: number): { says: string[]; back?: boolean } {
  const has = (...words: string[]) => new RegExp(`(^|[^a-z0-9])(${words.join("|")})([^a-z0-9]|$)`, "i").test(text);
  if (has("911", "988", "ambulance", "emergency", "suicide", "police")) return { says: ["Call that one yourself. Now."], back: true };
  if (has("mom", "mum", "mommy", "mama", "mother", "ma")) return { says: [SAY.mom], back: true };
  if (has("ex", "exes", "ex-wife", "ex-husband", "ex-girlfriend", "ex-boyfriend")) return { says: ["No. And you know why."], back: true };
  if (has("boss", "work", "quit", "job")) return { says: ["Not open yet.", "So you still work there."] };
  if (has("gym", "kyle")) return { says: ["Not open yet.", "Kyle needs a minute anyway."] };
  if (has("dave")) return { says: ["Not open yet.", "And he's not picking up."] };
  return { says: [["Not open yet. You're next.", "So was Dave."], ["Still not open.", "You're very next."], ["Not yet.", "Get in line, down there."]][times % 3] };
}
