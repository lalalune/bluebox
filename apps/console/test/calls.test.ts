// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readHome, readSaved, readWish, type Errand, type Home, type HomeAsk, type HomeCall } from "../src/calls/home-api.ts";
import { aboutCallMinutes } from "../src/calls/minutes.ts";
import {
  answerWords,
  goDoes,
  linesOf,
  linesWithTheOffer,
  nameToSave,
  namesNobody,
  offerIn,
  partThatChanges,
  placeName,
  placeWords,
  taskWithoutName,
  whatIsWrongWith,
  whenWords,
  whoWords,
  type ReadyWish,
} from "../src/calls/words.ts";
import { startRealServer, type RealServer } from "./real-server.ts";

const NUMBER = "+14155550123";
const TASK = "Ask if they have a table for four at 7 tonight.";

describe("The call page and the program that really runs on the Mac", () => {
  let server: RealServer;

  beforeAll(async () => {
    server = await startRealServer();
  });

  afterAll(() => server.stop());

  async function act(asked: HomeAsk): Promise<Home> {
    const answer = await server.fetch("/api/console/action", {
      method: "POST",
      headers: { "content-type": "application/json", "X-Bluebox-Console": server.key },
      body: JSON.stringify(asked),
    });
    const home = readHome(await answer.json());
    if (home === null) throw new Error(`${asked.action} was not answered with what the page can read`);
    return home;
  }

  async function ask(method: string, path: string, body?: unknown): Promise<unknown> {
    const answer = await server.fetch(`/api/console/${path}`, {
      method,
      headers: { "X-Bluebox-Console": server.key, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return answer.json();
  }

  test("the page reads its real answers from the first look to a wish that is refused, and saves a wish and a name", async () => {
    const first = await server.fetch("/api/console/snapshot", { headers: { "X-Bluebox-Console": server.key } });
    expect(readHome(await first.json())).toMatchObject({ iPhoneIsSet: false, asksFirst: false, callsFor: "", people: [], neverAgain: [], calls: [], errands: [] });
    const locked = await server.fetch("/api/console/snapshot");
    expect([locked.status, readHome(await locked.json())]).toEqual([401, null]);

    expect(await act({ action: "iphoneIsReady" })).toMatchObject({ iPhoneIsSet: true, asksFirst: false });
    expect((await act({ action: "setCallerName", payload: { name: "Rose" } })).callsFor).toBe("Rose");
    const { people } = await act({ action: "saveNumber", payload: { destination: NUMBER, name: "Mom" } });
    expect(people).toEqual([{ number: NUMBER, name: "Mom" }]);
    expect((await act({ action: "saveNumber", payload: { destination: NUMBER, name: "Mother" } })).people).toEqual([{ number: NUMBER, name: "Mother" }]);
    expect((await act({ action: "forgetNumber", payload: { destination: NUMBER } })).people).toEqual([]);

    expect(await ask("POST", "wish", { who: "Mom", what: TASK })).toMatchObject({ ok: false, error: "NO_KEY" });
    expect(readWish(await ask("POST", "wish", { who: "911", what: "Send an ambulance" }))).toMatchObject({ state: "no", instead: "" });
    expect(await act({ action: "stopEverything" })).toMatchObject({ iPhoneIsSet: true });
    expect(await act({ action: "setAsksFirst", payload: { asks: true } })).toMatchObject({ asksFirst: true });
    expect(await ask("POST", "go", { wishId: "never-shown" })).toMatchObject({ ok: false, error: "wish_changed" });
    const [saved] = readSaved(await ask("POST", "saved", { name: "Dinner", who: "Mom", what: TASK })) ?? [];
    expect(saved).toMatchObject({ name: "Dinner", who: "Mom", what: TASK });
    expect(readSaved(await ask("GET", "saved"))).toEqual([saved]);
    expect(readSaved(await ask("DELETE", "saved", { savedId: saved?.savedId }))).toEqual([]);
  });
});

describe("The words of the call page", () => {
  test("a wish goes on only when it is whole, and one line is enough", () => {
    const people = [{ number: NUMBER, name: "Mom" }];
    expect(whatIsWrongWith({ who: "", what: " " }, people)).toMatchObject({ line: "who", words: "Write who to call, and what for." });
    for (const who of ["mom", "415 555 0123"]) expect(whatIsWrongWith({ who, what: "" }, people)).toMatchObject({ line: "what", words: "And what should Bluebox ask them?" });
    for (const who of ["555 0142", "615 555 014"]) expect(whatIsWrongWith({ who, what: TASK }, people)).toMatchObject({ line: "who", words: expect.stringContaining("Some digits are missing.") as string });
    for (const fine of [{ who: "", what: "Ask Mom what she wants for dinner" }, { who: "yo ask the gym if they open tmrw 24h", what: "" }, { who: "911", what: "Send somebody" }, { who: "Mom", what: "a".repeat(1000) }]) expect(whatIsWrongWith(fine, people)).toBeNull();
    expect(whatIsWrongWith({ who: "Mom", what: "a".repeat(1040) }, people)).toMatchObject({ line: "what", words: "That's a bit long. Take out about 40 letters." });
    expect(whatIsWrongWith({ who: "a".repeat(201), what: TASK }, people)).toMatchObject({ line: "who", words: "That's a bit long. Take out about 1 letter." });
  });

  test.each([
    ["A table for 4, Friday at 7", true],
    ["Move my appointment to next week", true],
    ["Ask what they want for dinner", true],
    ["Call Luigi's in Brentwood and book a table for 4", false],
    ["book a table for 4 at luigis brentwood", false],
    ["ask the pharmacy if they are open", false],
    ["find me the cheapest hotel near union square", false],
    ["table for 4, 615 555 0142", false],
    ["What does Mom want for dinner?", false],
  ])("a wish that names nobody is known before the set-up (%s)", (what, isNobody) => {
    expect(namesNobody({ who: "", what }, [{ number: NUMBER, name: "Mom" }])).toBe(isNobody);
    expect(namesNobody({ who: "Mom", what }, [])).toBe(false);
  });

  // spec/policy/index.md, "Story: Press Go, and Bluebox calls / The time at the other end stands beside stop, and at night there is more time to stop"
  test("the time there and the seconds come from the program, and an odd answer never makes them fewer", () => {
    const wish = { state: "ready", wishId: "wish-1", places: [], task: TASK, says: "", mayTell: [], calledFor: "Rose", asksAll: false };
    expect(readWish({ ...wish, there: "It is 3 in the morning there.", secondsToStop: 10 })).toMatchObject({ there: "It is 3 in the morning there.", secondsToStop: 10 });
    for (const odd of [undefined, null, 0, -1, "10", Number.NaN]) expect(readWish({ ...wish, secondsToStop: odd })).toMatchObject({ there: "", secondsToStop: 3 });
  });

  test("Go starts only the wish on the screen, with one to five places and a first sentence that says it is an AI", () => {
    const place = { name: "Mom", number: NUMBER, street: "" };
    const lines = { who: "Mom", what: TASK };
    const wish: ReadyWish = { state: "ready", wishId: "wish-1", places: [place], task: TASK, says: "Hi, I'm an AI, calling for Rose.", mayTell: [], calledFor: "Rose", asksAll: false, there: "It is noon there.", secondsToStop: 3 };
    expect(goDoes(wish, lines, lines, false, false)).toBe("CountsDownAndCalls");
    expect(goDoes(wish, lines, lines, false, true)).toBe("AsksThePerson");
    expect(goDoes({ ...wish, places: Array.from({ length: 5 }, () => place) }, lines, lines, false, false)).toBe("CountsDownAndCalls");
    for (const nothing of [
      goDoes(wish, lines, lines, true, false),
      goDoes(wish, lines, { ...lines, what: "Something else" }, false, false),
      goDoes({ ...wish, places: [] }, lines, lines, false, false),
      goDoes({ ...wish, places: Array.from({ length: 6 }, () => place) }, lines, lines, false, false),
      goDoes({ ...wish, says: "Hi, this is Rose." }, lines, lines, false, false),
    ]) {
      expect(nothing).toBe("StartsNothing");
    }
  });

  test.each([
    ["A table for 4, Friday at 7", "Friday at 7"],
    ["Move my appointment to next week", "next week"],
    ["A room tonight, under $150", "tonight"],
    ["Ask if they have a table at 7:30 pm tomorrow", "at 7:30 pm tomorrow"],
    ["Move it to January 5 at 10:30", "January 5 at 10:30"],
    ["A table for 4, Friday, January 1, at 7", "Friday, January 1, at 7"],
    ["Ask what they want for dinner", null],
    ["Ask if she may come to the market", null],
    ["Cancel my membership, code 4711", null],
  ])("the part that changes in %j is %j", (what, part) => {
    const found = partThatChanges(what);
    expect(found === null ? null : what.slice(...found)).toBe(part);
  });

  test("the headline is the answer, and a good one without a sentence of the other side is never called that", () => {
    const errand: Errand = { id: "errand-1", startedAt: 0, task: TASK, places: [], ending: "GotIt", answer: "Friday at 7:30.", proof: "Okay, see you Friday.", isWriting: false, startedBy: "", free: null };
    const ended = (end: HomeCall["end"]): HomeCall => ({ id: "call-1", number: NUMBER, task: TASK, step: "ended", turns: [], startedAt: 0, line: "", end, unproved: false });
    expect(answerWords(errand, ended("TheyHungUp"))).toMatchObject({ word: "GotIt", title: "Friday at 7:30." });
    expect(answerWords({ ...errand, proof: "" }, ended("TheyHungUp"))).toMatchObject({ word: "NobodyCouldSay", title: "It is not clear what came out" });
    expect(answerWords({ ...errand, ending: "NobodyCouldSay", answer: "You hung up.", proof: "" }, ended("YouHungUp"))).toMatchObject({ word: null, title: "You hung up", again: "small" });
    expect(answerWords({ ...errand, task: "A table for 4." }, ended("YouHungUp"))).toMatchObject({ word: "GotIt", title: "Friday at 7:30.", more: "You hung up, but they had agreed already. It stays agreed.", again: "no" });
    expect(answerWords({ ...errand, ending: "NobodyPickedUp", answer: "Nobody picked up at 4 places. This is not a no.", proof: "" }, ended("NoAnswer"))).toMatchObject({
      title: "Nobody picked up",
      more: "Nobody picked up at 4 places. This is not a no.",
    });
    expect(answerWords({ ...errand, ending: null, answer: "", proof: "" }, undefined).title).toBe("Nobody was called");
    expect(placeWords({ name: "Mom", number: NUMBER, state: "skipped", callId: "", ending: null, answer: "" })).toBe("Not called");
  });

  test.each([
    ["No table on Friday, January 1. They have Saturday, January 2, at 7.", "Saturday, January 2, at 7", "A table for 4, Saturday, January 2, at 7"],
    ["Not next week. The week after, Monday at 11 works.", "Monday at 11", "A table for 4, Monday at 11"],
    ["They are full tonight.", "", ""],
    ["No table on Friday.", "", ""],
  ])("what they offered instead is taken from their answer (%s)", (answer, offer, what) => {
    expect(offerIn(answer)).toBe(offer);
    if (offer !== "") expect(linesWithTheOffer({ who: "Mom", what: "A table for 4, Friday at 7" }, offer)).toEqual({ who: "Mom", what });
  });

  test("names are read as the person would say them, and only the places that were called are counted", () => {
    const place = (name: string, state: "done" | "skipped") => ({ name, number: NUMBER, state });
    expect([placeName({ name: "my daughter", number: NUMBER }), placeName({ name: "", number: NUMBER })]).toEqual(["Your daughter", "+1 (415) 555-0123"]);
    expect(whoWords([place("A", "done"), place("B", "done"), place("C", "skipped")])).toBe("2 of 3 places called");
    expect([nameToSave({ who: "Luigi's, +1 (615) 555-0142", what: "A table" }), nameToSave({ who: "615 555 0142", what: "A table" })]).toEqual(["Luigi's", "A table"]);
    expect(placeWords({ name: "A", number: NUMBER, state: "done", callId: "", ending: null, answer: "" }, true)).toBe("Writing it down…");
  });

  test("what is used again names a place from the address book by its name, and a new one by its name and number", () => {
    const places = [{ name: "Luigi's", number: NUMBER, state: "done", callId: "call-1", ending: null, answer: "" }] as const;
    const errand: Errand = { id: "errand-1", startedAt: 0, task: `${TASK}\nThis call is for Ann.`, places, ending: null, answer: "", proof: "", isWriting: false, startedBy: "", free: null };
    const called = { id: "errand-1", who: "Luigi's in Brentwood", what: "A table" };
    expect(linesOf(errand, called, [{ number: NUMBER, name: "Luigi's" }])).toEqual({ who: "Luigi's", what: "A table" });
    expect(linesOf(errand, { ...called, id: "another" }, [])).toEqual({ who: "Luigi's, +1 (415) 555-0123", what: TASK });
    expect(linesOf({ ...errand, places: [...places, ...places] }, { ...called, id: "another" }, [])).toBeNull();
    expect(taskWithoutName(errand.task)).toBe(TASK);
  });

  test("times are told like a person would, and minutes in full tens", () => {
    const now = new Date(2026, 11, 30, 21, 0).getTime();
    expect(whenWords(new Date(2026, 11, 30, 19, 12).getTime(), now)).toMatch(/^Today, 7:12\sPM$/);
    expect(whenWords(new Date(2026, 11, 29, 9, 5).getTime(), now)).toMatch(/^Yesterday, 9:05\sAM$/);
    expect(whenWords(new Date(2026, 11, 3, 9, 5).getTime(), now)).toMatch(/^Dec 3, 9:05\sAM$/);
    expect(whenWords(null, now)).toBe("");
    expect([9_000_000, 10_000_000, 1_000_000, 70_000, 0].map(aboutCallMinutes)).toEqual([
      "about 120 minutes of calls",
      "about 140 minutes of calls",
      "about 14 minutes of calls",
      "about 1 minute of calls",
      "about 0 minutes of calls",
    ]);
  });
});
