// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { describe, expect, test } from "vitest";
import { LINES_OF_A_TALK } from "../src/live-call.ts";
import { HostedTrouble } from "../src/hosted.ts";
import { OPENING, pretendCall, type Reply } from "./live-talk-rig.ts";

const BROKEN = new Error("The line to the service broke.");
const { moment, stillThere, isItSettled, goodbye, sayAgain, sorryGoodbye } = LINES_OF_A_TALK;

describe('a draft may be made early, but only a turn that is over is answered, and only once (spec/call/quick.md, "Story: Answer at once, and only when they are done")', () => {
  test('the AI sentence is first, whatever is heard before it and however fast the brain is (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brainMs: 10, voiceMs: 10, answersThem: false });
    call.theySay("Luigi's, good evening.");
    call.theySay("Hello? Is anybody there?");
    await call.run(6000);
    expect(call.heard).toEqual([]);
    call.talk.open("");
    await call.run(9000);
    expect(call.wordsHeard().slice(0, 2)).toEqual([OPENING, "Seven thirty works."]);
    expect(call.heard[1]?.from).toBeGreaterThanOrEqual(call.heard[0]?.to ?? Number.POSITIVE_INFINITY);
    expect(call.asks.map(({ heard }) => heard).at(-1)).toContain("Luigi's, good evening.");
  });

  test('their hello before the opening is answered by the question in it, and what they say during it is answered after it (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    call.theySay("Luigi's, good evening.");
    await call.run(3000);
    call.talk.open("");
    await call.run(1000);
    call.theySay("Hello?");
    await call.run(2000);
    expect(call.asks).toEqual([]);
    call.theySay("Sorry, we are closed on Friday.");
    await call.run(9000);
    expect(call.heard[0]).toMatchObject({ words: OPENING, isWhole: true });
    expect(call.asks.map(({ heard }) => heard)).toEqual(["Sorry, we are closed on Friday."]);
    expect(call.heard[1]?.from).toBeGreaterThanOrEqual(call.heard[0]?.to ?? Number.POSITIVE_INFINITY);
  });

  test('a draft with the same words is said the moment the turn is over, and nothing is asked twice (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brainMs: 40, voiceMs: 30 });
    await call.openIt();
    const over = call.clock.now() + call.theySay("I could do seven thirty.");
    await call.run(8000);
    expect(call.asks).toHaveLength(1);
    expect(call.fetched).toEqual([OPENING, "Seven thirty works.", "Could you book it for Rose?"]);
    expect((call.heard[1]?.from ?? 0) - over).toBeGreaterThanOrEqual(0);
    expect((call.heard[1]?.from ?? 0) - over).toBeLessThanOrEqual(60);
    expect(call.written).toEqual([`We: ${OPENING}`, "They: I could do seven thirty.", "We: Seven thirty works. Could you book it for Rose?"]);
  });

  test('other words and a turn that goes on throw the draft away unheard, and only its first sentence was ever paid as sound (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: ({ heard }) => ({ sentences: [`About ${heard}`, "And one more thing."] }) });
    await call.openIt();
    call.theySay("I could do seven thirty, or eight.", { draft: "I could do seven thirty,", saidAfterMs: 1800 });
    await call.run(3100);
    call.talk.draftOff();
    await call.run(200);
    call.talk.draft("I could do seven thirty, or");
    await call.run(7000);
    expect(call.wordsHeard()).toEqual([OPENING, "About I could do seven thirty, or eight.", "And one more thing."]);
    expect(call.fetched.filter((words) => words === "And one more thing.")).toHaveLength(1);
    expect(call.asks.slice(0, -1).every(({ ask }) => ask.isDropped() && ask.signal.aborted)).toBe(true);
  });

  test('ears that change their mind all the time get at most three drafts for one turn (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    call.talk.began();
    for (let i = 0; i < 9; i += 1) {
      call.talk.draft(`I could do ${String(i)}`);
      await call.run(300);
      call.talk.draftOff();
    }
    call.talk.said("I could do 9");
    await call.run(6000);
    expect(call.asks).toHaveLength(4);
    expect(call.wordsHeard().slice(1)).toEqual(["Seven thirty works.", "Could you book it for Rose?"]);
  });

  test('two turns in a row get one answer that is for both (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: ({ heard }) => ({ sentences: [`About ${heard}`] }), brainMs: 900 });
    await call.openIt();
    call.theySay("Is that inside?", { isDrafted: false });
    await call.run(1600);
    call.theySay("Or do you want the garden?", { saysPartAfterMs: 700 });
    await call.run(9000);
    expect(call.wordsHeard()).toEqual([OPENING, "About Is that inside? Or do you want the garden?"]);
    expect(call.asks.at(-1)?.history.at(-1)).toEqual({ role: "user", content: "Is that inside? Or do you want the garden?" });
  });

  test('an answer waits while they make a sound, and is said when it was nothing (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brainMs: 600 });
    await call.openIt();
    call.theySay("Is that inside?", { isDrafted: false });
    await call.run(1500);
    call.talk.began();
    await call.run(2000);
    expect(call.heard).toHaveLength(1);
    call.talk.nothing();
    await call.run(500);
    expect(call.wordsHeard()[1]).toBe("Seven thirty works.");
    expect(call.asks).toHaveLength(1);
  });
});

describe('they get through when they talk over Bluebox, and a short mhm does not stop it (spec/call/quick.md, "Story: Answer at once, and only when they are done")', () => {
  const long = "I am calling for Rose, and she would like a table for four people by the window.";
  const answers: readonly Reply[] = [{ sentences: [long, "Would that work?"] }, { sentences: ["Then Saturday does not work either."] }, { sentences: ["Thanks for telling me."] }];

  test('Bluebox stops as soon as their voice lasts longer than a mhm, and only the heard part is written down (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: (_, asked) => answers[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("What is it about?");
    await call.run(3500);
    expect(call.isPlaying()).toBe(true);
    const begin = call.clock.now();
    call.theySay("Sorry, we are closed on Friday.");
    await call.run(1000);
    expect(call.heard[1]?.isWhole).toBe(false);
    expect((call.heard[1]?.to ?? 0) - begin).toBeLessThanOrEqual(660);
    await call.run(6000);
    expect(call.wordsHeard()).toEqual([OPENING, long, "Then Saturday does not work either."]);
    const part = call.written.find((line) => line.startsWith("We: I am calling")) ?? "";
    expect(part).toMatch(/…$/);
    expect(long.startsWith(part.slice(4, -1))).toBe(true);
    expect(call.asks.at(-1)?.history.map(({ role }) => role)).toEqual(["assistant", "user", "assistant", "user"]);
  });

  test('when they were only taking a breath it stops at once, and the next answer is for everything they said (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: ({ heard }) => ({ sentences: [`About ${heard}`] }) });
    await call.openIt();
    call.theySay("The number is five five five");
    await call.run(1900);
    while (!call.isPlaying()) await call.run(10);
    await call.run(200);
    const begin = call.clock.now();
    call.theySay("zero one zero one.", { ms: 1000 });
    await call.run(1000);
    expect((call.heard[1]?.to ?? 0) - begin).toBeLessThanOrEqual(310);
    await call.run(5000);
    expect(call.wordsHeard().at(-1)).toBe("About The number is five five five zero one zero one.");
    expect(call.asks.at(-1)?.history.at(-1)?.content).toBe("The number is five five five zero one zero one.");
    expect(call.heard).toHaveLength(3);
  });

  test('real words stop it even when they are short (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: (_, asked) => answers[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("What is it about?");
    await call.run(3500);
    call.theySay("No.", { ms: 230 });
    await call.run(5000);
    expect(call.heard[1]?.isWhole).toBe(false);
    expect(call.wordsHeard()[2]).toBe("Then Saturday does not work either.");
  });

  test.each(["Mhm.", "Okay.", "Uh-huh.", "Yeah."])('"%s" does not stop it and gets no answer (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async (mhm) => {
    const call = pretendCall({ brain: (_, asked) => answers[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("What is it about?");
    await call.run(3000);
    call.theySay(mhm, { ms: 360 });
    await call.run(7000);
    expect(call.heard.slice(1).map(({ words, isWhole }) => [words, isWhole])).toEqual([[long, true], ["Would that work?", true]]);
    expect(call.asks).toHaveLength(1);
    expect(call.written).toContain(`They: ${mhm}`);
  });

  test('an okay over the end of our question is the answer to it (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: (_, asked) => answers[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("What is it about?");
    await call.run(1800);
    while (call.wordsHeard().at(-1) !== "Would that work?") await call.run(10);
    call.theySay("Okay.", { ms: 260, saidAfterMs: 300, isDrafted: false });
    await call.run(3000);
    expect(call.asks.map(({ heard }) => heard)).toEqual(["What is it about?", "Okay."]);
    expect(call.wordsHeard().at(-1)).toBe("Then Saturday does not work either.");
  });

  test('after a stop for a long mhm or a noise it goes on near the place where it stopped, and twice at most (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: (_, asked) => answers[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("What is it about?");
    await call.run(3000);
    call.theySay("Yeah, right.", { ms: 740 });
    await call.run(1400);
    expect(call.heard[1]?.isWhole).toBe(false);
    const stoppedAt = call.heard[1]?.to ?? 0;
    await call.run(1000);
    expect(call.heard[2]?.words).toBe(long);
    expect((call.heard[2]?.from ?? 0) - stoppedAt).toBeLessThan(1000);
    call.makeNoise(900);
    await call.run(3000);
    expect(call.heard[3]?.words).toBe(long);
    call.makeNoise(900);
    await call.run(9000);
    expect(call.heard.slice(3).map(({ words, isWhole }) => [words, isWhole])).toEqual([[long, true], ["Would that work?", true]]);
    expect(call.asks).toHaveLength(1);
    expect(call.written.filter((line) => line.startsWith("We:")).at(-1)).toBe(`We: ${long} Would that work?`);
  });

  test('its own words that come back over the line are not a turn (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: (_, asked) => answers[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("What is it about?");
    await call.run(4000);
    call.talk.began();
    call.talk.draft("she would like a table for four");
    call.talk.said("she would like a table for four");
    await call.run(7000);
    expect(call.asks).toHaveLength(1);
    expect(call.heard.slice(1).every(({ isWhole }) => isWhole)).toBe(true);
  });
});

describe('a goodbye comes only after they settled it, and then Bluebox hangs up (spec/call/quick.md, "Story: Answer at once, and only when they are done")', () => {
  test('a goodbye as the answer to an offer is left out, and the one after their yes ends the call (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const eager: Reply = { sentences: ["Seven thirty works, thank you.", "Goodbye."], endCall: true };
    const call = pretendCall({ brain: () => eager });
    await call.openIt();
    call.theySay("Seven is full, I could do seven thirty.");
    await call.run(7000);
    expect(call.wordsHeard()).toEqual([OPENING, "Seven thirty works, thank you."]);
    expect(call.hungUpAt()).toBeUndefined();
    call.theySay("Okay, you are booked for seven thirty.");
    await call.run(7500);
    expect(call.wordsHeard().slice(2)).toEqual(["Seven thirty works, thank you.", "Goodbye."]);
    expect(call.hungUpAt()).toBeGreaterThanOrEqual((call.heard.at(-1)?.to ?? 0) + 700);
    const count = call.heard.length;
    call.talk.said("Wait, one more thing.");
    call.talk.open("Hello?");
    call.talk.leave("Goodbye.");
    await call.run(9000);
    expect(call.heard).toHaveLength(count);
  });

  test('when nothing but a goodbye was planned too early, it asks whether all is set (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: () => ({ sentences: ["Goodbye!"], endCall: true }) });
    await call.openIt();
    call.theySay("And what is the name?");
    await call.run(5000);
    expect(call.wordsHeard()).toEqual([OPENING, isItSettled]);
    expect(call.hungUpAt()).toBeUndefined();
  });

  test('their goodbye gets one, also when the brain forgets it (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: () => ({ sentences: ["That is great."] }) });
    await call.openIt();
    call.theySay("You are all set. Bye bye.");
    await call.run(7000);
    expect(call.wordsHeard().slice(1)).toEqual(["That is great.", goodbye]);
    expect(call.hungUpAt()).toBeDefined();
  });

  test('when they still have something to say after the goodbye, it listens and answers (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const replies: readonly Reply[] = [{ sentences: ["Thank you, goodbye."], endCall: true }, { sentences: ["Yes, for four people."] }];
    const call = pretendCall({ brain: (_, asked) => replies[asked - 1] ?? {} });
    await call.openIt();
    call.theySay("You are booked for Friday.");
    await call.run(3700);
    expect(call.wordsHeard().at(-1)).toBe("Thank you, goodbye.");
    call.theySay("Oh wait, was that for four people?");
    await call.run(6000);
    expect(call.wordsHeard().at(-1)).toBe("Yes, for four people.");
    expect(call.hungUpAt()).toBeUndefined();
  });

  test('a bye over our goodbye does not stop it, and real words do and are answered (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const goodbyes: Reply = { sentences: ["Thank you so much for all of your help, and goodbye."], endCall: true };
    const call = pretendCall({ brain: () => goodbyes });
    await call.openIt();
    call.theySay("You are booked for Friday.");
    await call.run(2500);
    call.theySay("Okay, thank you, bye bye!");
    await call.run(5000);
    expect(call.heard.at(-1)).toMatchObject({ words: goodbyes.sentences?.[0], isWhole: true });
    expect(call.asks).toHaveLength(1);
    expect(call.hungUpAt()).toBeDefined();

    const other = pretendCall({ brain: (_, asked) => (asked === 1 ? goodbyes : { sentences: ["For four people."] }) });
    await other.openIt();
    other.theySay("You are booked for Friday.");
    await other.run(2500);
    other.theySay("Wait, for how many people?");
    await other.run(8000);
    expect(other.heard[1]?.isWhole).toBe(false);
    expect(other.wordsHeard().at(-1)).toBe("For four people.");
    expect(other.hungUpAt()).toBeUndefined();
  });

  test('the last words when the money is gone need no agreement, and nothing is said when nobody has heard the AI sentence (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    call.theySay("And what is the name?");
    await call.run(1000);
    call.talk.leave(sorryGoodbye);
    await call.run(6000);
    expect(call.wordsHeard()).toEqual([OPENING, sorryGoodbye]);
    expect(call.hungUpAt()).toBeDefined();
    const early = pretendCall();
    early.talk.leave(sorryGoodbye);
    await early.run(3000);
    expect(early.heard).toEqual([]);
    expect(early.hungUpAt()).toBeDefined();
  });
});

// spec/call/quick.md, "Story: Answer at once, and only when they are done / When the time is up, both sides finish their sentence first"
describe('when the three free minutes are over (spec/call/quick.md, "Story: Answer at once, and only when they are done")', () => {
  const BYE = "I have to hang up now. Thank you for your time, and goodbye.";

  test('Bluebox finishes what it is saying, begins nothing new, says goodbye and hangs up (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    call.theySay("And what is the name?");
    await call.run(2600);
    expect(call.isPlaying()).toBe(true);
    call.talk.timeIsUp(BYE);
    await call.run(9000);
    expect(call.heard.map(({ words, isWhole }) => [words, isWhole])).toEqual([[OPENING, true], ["Seven thirty works.", true], ["Could you book it for Rose?", true], [BYE, true]]);
    expect(call.hungUpAt()).toBeDefined();
  });

  test('it waits until they are done, at most eight seconds, and answers nothing more (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    const over = call.clock.now() + call.theySay("We have a table at seven thirty, but only on the terrace.", { isDrafted: false });
    await call.run(1000);
    call.talk.timeIsUp(BYE);
    await call.run(12_000);
    expect(call.wordsHeard()).toEqual([OPENING, BYE]);
    expect((call.heard[1]?.from ?? 0) - over).toBeGreaterThan(-500);

    const endless = pretendCall();
    await endless.openIt();
    endless.makeNoise(60_000);
    endless.talk.began();
    endless.talk.timeIsUp(BYE);
    const since = endless.clock.now();
    await endless.run(16_000);
    expect(endless.wordsHeard()).toEqual([OPENING, BYE]);
    expect((endless.heard[1]?.from ?? 0) - since).toBeGreaterThanOrEqual(7900);
    expect((endless.hungUpAt() ?? Number.POSITIVE_INFINITY) - since).toBeLessThan(16_000);
  });

  test('on hold and before anybody is there it hangs up without a word (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const held = pretendCall();
    await held.openIt();
    held.talk.hold();
    held.talk.timeIsUp(BYE);
    const nobody = pretendCall();
    nobody.talk.timeIsUp(BYE);
    for (const call of [held, nobody]) {
      await call.run(1000);
      expect([call.wordsHeard().includes(BYE), call.hungUpAt() !== undefined]).toEqual([false, true]);
    }
  });
});

describe('nobody waits in silence for long, and on hold nothing is said (spec/call/quick.md, "Story: Answer at once, and only when they are done")', () => {
  test.each([
    ["brain", { brain: () => ({ afterMs: 9000 }) }],
    ["voice", { voice: (words: string) => (words === "Seven thirty works." ? { afterMs: 9000 } : {}) }],
  ])('a slow %s is announced once after four seconds, and the answer still comes (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async (_, slow) => {
    const call = pretendCall(slow);
    await call.openIt();
    const over = call.clock.now() + call.theySay("And what is the name?", { isDrafted: false });
    await call.run(16_000);
    expect(call.wordsHeard()).toEqual([OPENING, moment, "Seven thirty works.", "Could you book it for Rose?"]);
    expect((call.heard[1]?.from ?? 0) - over).toBeGreaterThanOrEqual(3950);
    expect((call.heard[1]?.from ?? 0) - over).toBeLessThanOrEqual(4100);
  });

  test('after eight silent seconds it asks once whether they are there (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    const quietSince = call.heard[0]?.to ?? 0;
    await call.run(40_000);
    expect(call.wordsHeard()).toEqual([OPENING, stillThere]);
    expect((call.heard[1]?.from ?? 0) - quietSince).toBeGreaterThanOrEqual(7950);
    expect((call.heard[1]?.from ?? 0) - quietSince).toBeLessThanOrEqual(8150);
    call.theySay("Yes, sorry, I am here.");
    await call.run(20_000);
    expect(call.wordsHeard().slice(2)).toEqual(["Seven thirty works.", "Could you book it for Rose?", stillThere]);
  });

  test('it does not ask that while their voice is on the line and the ears are only late (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    await call.run(6500);
    call.makeNoise(1900);
    await call.run(4000);
    expect(call.wordsHeard()).toEqual([OPENING]);
    call.talk.draft("Sorry, I had to look that up.");
    call.talk.said("Sorry, I had to look that up.");
    await call.run(3000);
    expect(call.wordsHeard()[1]).toBe("Seven thirty works.");
  });

  test('on hold and after they asked it to wait it is silent, and a new person hears the AI sentence first (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: ({ hello }) => ({ sentences: [...(hello === "" ? [] : [hello]), "Sure, I'll wait."] }) });
    await call.openIt();
    call.theySay("One moment, please.");
    await call.run(30_000);
    expect(call.wordsHeard()).toEqual([OPENING, "Sure, I'll wait."]);
    call.talk.hold();
    call.talk.began();
    call.talk.draft("Your call is important to us");
    call.talk.nothing();
    await call.run(60_000);
    expect(call.heard).toHaveLength(2);
    call.talk.somebodyNew("Hello, this is Marco.", "Hi, I'm an AI, calling for Rose.");
    await call.run(5000);
    expect(call.wordsHeard()[2]).toBe("Hi, I'm an AI, calling for Rose.");
  });
});

describe('it goes on when a part breaks (spec/call/quick.md, "Story: Answer at once, and only when they are done")', () => {
  test('a brain that breaks once is asked again, twice means an excuse, and a refusal a goodbye (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ brain: (_, asked) => (asked === 1 || asked === 2 ? { breaks: BROKEN, afterMs: 50 } : {}) });
    await call.openIt();
    call.theySay("And what is the name?");
    await call.run(6000);
    expect(call.wordsHeard()[1]).toBe("Seven thirty works.");

    const twice = pretendCall({ brain: () => ({ breaks: BROKEN, afterMs: 50 }) });
    await twice.openIt();
    twice.theySay("And what is the name?");
    await twice.run(6000);
    expect(twice.wordsHeard()).toEqual([OPENING, sayAgain]);
    twice.theySay("I said, what is the name?");
    await twice.run(9000);
    expect(twice.wordsHeard().slice(2)).toEqual([sorryGoodbye]);
    expect(twice.hungUpAt()).toBeDefined();

    const refused = pretendCall({ brain: () => ({ breaks: new HostedTrouble("NO_MONEY", "Your money is used up."), afterMs: 50 }), afterTrouble: () => "goodbye" });
    await refused.openIt();
    refused.theySay("And what is the name?");
    await refused.run(9000);
    expect(refused.wordsHeard()).toEqual([OPENING, sorryGoodbye]);
  });

  test('a voice that breaks is asked again, and a sentence that broke off does not stop the talk (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall({ voice: (_, asked) => (asked === 2 ? { breaks: BROKEN } : {}) });
    await call.openIt();
    call.theySay("And what is the name?");
    await call.run(7000);
    expect(call.wordsHeard()).toEqual([OPENING, "Seven thirty works.", "Could you book it for Rose?"]);

    const half = pretendCall({ voice: (words) => (words === "Seven thirty works." ? { breaks: BROKEN, partMs: 300 } : {}) });
    await half.openIt();
    half.theySay("And what is the name?");
    await half.run(7000);
    expect(half.wordsHeard()).toEqual([OPENING, "Seven thirty works.", "Could you book it for Rose?"]);
  });

  test('when the live ears are gone the draft of the open turn goes too, and it goes on with pieces (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    call.theySay("Seven is full.");
    await call.run(4500);
    call.talk.began();
    call.talk.draft("I could do");
    await call.run(100);
    call.talk.earsAreGone();
    await call.run(3000);
    expect(call.wordsHeard()).toHaveLength(3);
    call.talk.said("I could do seven thirty.");
    call.talk.said("Is that okay?");
    await call.run(5000);
    expect(call.asks.at(-1)?.heard).toBe("I could do seven thirty. Is that okay?");
    expect(call.wordsHeard().slice(3)).toEqual(["Seven thirty works.", "Could you book it for Rose?"]);
    expect(call.written.filter((line) => line.startsWith("They:"))).toEqual(["They: Seven is full.", "They: I could do seven thirty.", "They: Is that okay?"]);
  });

  test('ears that forget to end a turn do not keep it silent for ever (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
    const call = pretendCall();
    await call.openIt();
    call.talk.began();
    await call.run(20_000);
    expect(call.wordsHeard()).toEqual([OPENING, stillThere]);
  });
});
