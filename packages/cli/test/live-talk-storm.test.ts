// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { expect, test } from "vitest";
import { saysBye, whatTheySaid } from "../src/live-words.ts";
import { OPENING, pretendCall } from "./live-talk-rig.ts";

const SAYINGS = [
  "Mhm.",
  "Okay.",
  "No.",
  "Hello?",
  "And what is the name?",
  "Seven is full, I could do seven thirty.",
  "Sorry, we are closed on Friday.",
  "One moment, please.",
  "Okay, you are booked for Friday at seven.",
  "We need a deposit of twenty dollars for that, can you give me a card number?",
  "All right, goodbye.",
] as const;
const STEPS = 28;
const LONGEST_STEP_MS = 3500;

function createDice(seed: number) {
  let state = seed * 2_654_435_761;
  const next = () => {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_507) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) / 4_294_967_296;
  };
  return { roll: next, isIn: (share: number) => next() < share, pick: <T>(of: readonly [T, ...T[]]): T => of[Math.floor(next() * of.length)] ?? of[0] };
}

async function storm(seed: number) {
  const dice = createDice(seed);
  const breaks = new Error("The line to the service broke.");
  let isCalm = false;
  const call = pretendCall({
    answersThem: dice.isIn(0.7),
    brain: (_, asked) => ({
      afterMs: isCalm ? 200 : 40 + dice.roll() ** 3 * 6000,
      sentences: dice.pick([[`Answer ${String(asked)}.`], [`Answer ${String(asked)}.`, "And would that work for you?"], [`Answer ${String(asked)}.`, "Thank you, goodbye."]]),
      endCall: dice.isIn(0.2),
      ...(!isCalm && dice.isIn(0.08) ? { breaks } : {}),
    }),
    voice: () => ({ afterMs: isCalm ? 90 : dice.roll() ** 4 * 5000, ...(!isCalm && dice.isIn(0.05) ? { breaks, ...(dice.isIn(0.5) ? { partMs: 200 } : {}) } : {}) }),
    afterTrouble: () => (dice.isIn(0.1) ? "goodbye" : "ask-again"),
  });
  const said: { readonly words: string; readonly at: number }[] = [];
  const speak = (words: string, isWithDraft: boolean, ms: number) => {
    const after = call.theySay(words, { ms, isDrafted: isWithDraft, draft: dice.pick([words, words, words.split(" ").slice(0, 3).join(" ")]) });
    call.clock.after(after, () => said.push({ words, at: call.clock.now() }));
    return after;
  };
  const openAt = Math.floor(dice.roll() * 6);
  for (let step = 0; step < STEPS; step += 1) {
    if (step === openAt) call.talk.open("");
    const chance = dice.roll();
    if (chance < 0.62) {
      const words = dice.pick(SAYINGS);
      const after = speak(words, dice.isIn(0.7), Math.max(230, words.length * 45));
      if (dice.isIn(0.75)) await call.run(after);
    } else if (chance < 0.72) call.makeNoise(200 + dice.roll() * 1500);
    else if (chance < 0.8) {
      call.talk.began();
      call.clock.after(500, dice.pick([call.talk.nothing, call.talk.draftOff]));
      call.clock.after(700, call.talk.nothing);
    } else if (chance < 0.83 && step > openAt) {
      call.talk.hold();
      await call.run(4000);
      call.talk.somebodyNew("Hello, this is Marco.", "Hi, I'm an AI, calling for Rose.");
    }
    await call.run(100 + dice.roll() * LONGEST_STEP_MS);
  }
  await call.run(9000);
  isCalm = true;
  const last = call.clock.now() + speak("And what is the name on it, please?", true, 1500);
  await call.run(20_000);
  return { call, said, last };
}

test.each(Array.from({ length: 80 }, (_, seed) => [seed + 1]))('a talk in which everything goes wrong keeps the rules, storm %i (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async (seed) => {
  const { call, said, last } = await storm(seed);
  const { heard, asks } = call;
  const hungUpAt = call.hungUpAt() ?? Number.POSITIVE_INFINITY;
  expect(heard[0]?.words ?? OPENING).toBe(OPENING);
  for (const [at, speech] of heard.entries()) {
    expect(speech.from).toBeGreaterThanOrEqual(heard[at - 1]?.to ?? 0);
    expect(speech.from).toBeLessThan(hungUpAt);
  }
  const answers = heard.flatMap(({ words, from }) => {
    const number = Number(/^Answer (\d+)\.$/.exec(words)?.[1] ?? 0);
    return number === 0 ? [] : [{ number, from }];
  });
  const answered = new Set<string>();
  for (const number of new Set(answers.map((one) => one.number))) {
    const first = answers.find((one) => one.number === number)?.from ?? 0;
    const theirs = asks[number - 1]?.heard ?? "";
    const turn = said.findLast(({ words, at }) => at <= first && theirs.endsWith(words)) ?? { words: "Hello, this is Marco.", at: first };
    expect(theirs.endsWith(turn.words)).toBe(true);
    expect(answered.has(`${turn.words} ${String(turn.at)}`)).toBe(false);
    answered.add(`${turn.words} ${String(turn.at)}`);
    const goodbyes = heard.filter(({ words, from }) => from >= first && saysBye(words) && words === "Thank you, goodbye.");
    if (goodbyes.length > 0 && number === answers.at(-1)?.number) expect(["TheyTellSomething", "TheySayGoodbye"]).toContain(whatTheySaid(turn.words));
  }
  if (hungUpAt === Number.POSITIVE_INFINITY) {
    const [answer] = heard.filter(({ from }) => from >= last);
    expect(answer?.words).toMatch(/^Answer \d+\.$/);
    expect((answer?.from ?? 0) - last).toBeLessThanOrEqual(600);
  }
});
