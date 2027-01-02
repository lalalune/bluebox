// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Get Bluebox ready to call"; spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"
import { formatPhoneDisplay } from "@bluebox/core";
import { Effect } from "effect";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import type {} from "@vitest/browser-playwright";
import { cdp, page, userEvent, type Locator } from "vitest/browser";
import "../src/main.css";
import { App } from "../src/App.tsx";
import { DENTIST, GOOD_KEY, HomeStandIn, MOM, ROSE, SAVED, SAYS_FIRST, TABLE, withPast } from "./home-stand-in.ts";
import { looksRight } from "./looks.ts";
import { LUIGIS } from "./pretend-town.ts";
import { NEW_KEY, RIGHT_CODE, StandIn } from "./stand-in.ts";

const CALL_STORY = 'spec/console/calls.md, "Story: Call somebody from my own phone"';
const ASK = "Who should Bluebox call, and what for?";
const TABLE_FOR_4 = "A table for 4, Friday at 7";
const DINNER = "Ask what they want for dinner";
const SIZES = [
  { width: 375, height: 700, scheme: "light" },
  { width: 375, height: 700, scheme: "dark" },
  { width: 1280, height: 800, scheme: "light" },
  { width: 1280, height: 800, scheme: "dark" },
] as const;

let home: HomeStandIn;
let cloud: StandIn;
let root: Root | undefined;
let container: HTMLElement | undefined;
let opened: MockInstance<typeof window.open>;

function close(): void {
  root?.unmount();
  container?.remove();
  root = undefined;
  container = undefined;
}

function open(path: string): void {
  close();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  root.render(<App initialPath={path} />);
}

function onNavigate(event: NavigateEvent): void {
  event.preventDefault();
  const to = new URL(event.destination.url);
  if (to.origin === window.location.origin) open(`${to.pathname}${to.search}`);
}

const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const link = (name: string) => page.getByRole("link", { name, exact: true });
const newTab = (name: string) => page.getByRole("link", { name: `${name} (opens in a new tab)`, exact: true });
const title = (name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const words = (text: string) => page.getByText(text, { exact: false });
const who = () => page.getByLabelText("Who", { exact: true });
const what = () => page.getByLabelText("What", { exact: true });
const asked = (path: string) => home.seen.filter((name) => name === `POST /api/console/${path}`).length;

const AFTER_THE_COUNT = { timeout: 12_000 };
const QUIET_MS = 760;

function wait(milliseconds: number): Promise<void> {
  return Effect.runPromise(Effect.sleep(milliseconds));
}

async function press(place: Locator): Promise<void> {
  await expect.element(place).toBeVisible();
  const since = Number(place.element().closest<HTMLElement>("[data-since]")?.dataset.since ?? 0);
  await wait(Math.max(0, since + QUIET_MS - performance.now()));
  await place.click();
}

async function write(whom: string, wish: string): Promise<void> {
  await who().fill(whom);
  await what().fill(wish);
  await press(button("Go"));
}

async function callMom(): Promise<void> {
  await write("Mom", DINNER);
  await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
  await expect.element(title("Mom")).toBeVisible();
}

async function callMomAgain(): Promise<void> {
  await expect.element(who()).toHaveValue("Mom");
  await press(button("Go"));
  await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
}

beforeEach(() => {
  home = new HomeStandIn();
  cloud = new StandIn(window.location.origin);
  cloud.desk = { ...cloud.desk, listeningOpen: true };
  window.localStorage.clear();
  opened = vi.spyOn(window, "open").mockReturnValue(null);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input instanceof Request ? input : new URL(input, window.location.origin), init);
    return (await home.answer(request)) ?? (await cloud.answer(request)) ?? new Response("<!doctype html>", { status: 200 });
  });
  navigation.addEventListener("navigate", onNavigate);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  navigation.removeEventListener("navigate", onNavigate);
  close();
  vi.restoreAllMocks();
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

describe.each(SIZES)("On a screen of $width pixels in $scheme colors", ({ width, height, scheme }) => {
  beforeEach(async () => {
    await page.viewport(width, height);
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  });

  test("a new person writes the wish, gets the Mac ready, presses Go and reads the answer", async () => {
    home.callerName = "";
    open("/");
    await expect.element(title(ASK)).toBeVisible();
    await expect.element(words("Nobody is called yet.")).toBeVisible();
    await expect.element(button("Go")).toBeInViewport({ ratio: 1 });
    await expect.element(who()).toHaveFocus();
    await looksRight();
    await write("Luigi's in Brentwood", TABLE_FOR_4);

    await expect.element(title("Get your Mac ready")).toBeVisible();
    await expect.element(page.getByRole("region", { name: "Your call is waiting" })).toMatchTextContent(`Luigi's in Brentwood. ${TABLE_FOR_4}`);
    await expect.element(words("4 things are left")).toBeVisible();
    await looksRight();
    await press(button("Connect this Mac"));
    await expect.element(page.getByText("RIVER", { exact: true })).toBeVisible();
    expect(opened).toHaveBeenCalledTimes(1);
    await looksRight();
    home.key = GOOD_KEY;
    expect(home.iphoneIsReady).toBe(false);
    await press(button("I did that"));
    await expect.element(words("Your first call will show it.")).toBeVisible();
    await press(button("Open the setting"));
    await expect.element(words("In the list called Accessibility, switch on “BlueboxHelper”.")).toBeVisible();
    await press(button("It is not in the list"));
    await expect.element(words("Pull it with the mouse into the list called Accessibility.")).toBeVisible();
    await looksRight();
    home.mayHangUp = true;
    await expect.element(newTab("Open the BlackHole page")).toBeVisible();
    await expect.element(words("The easy way costs $10 there")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\bfree\b/);
    await looksRight();
    open("/");
    await expect.element(words("One thing is left")).toBeVisible();
    const askedBefore = asked("wish");
    home.mayHearAndSpeak = true;

    await expect.element(title("Everything is ready"), { timeout: 10_000 }).toBeVisible();
    await expect.element(page.getByRole("region", { name: "Your call is waiting" })).toMatchTextContent(TABLE_FOR_4);
    await looksRight();
    await wait(1500);
    expect([asked("wish") - askedBefore, asked("go")]).toEqual([0, 0]);
    await press(button("Go"));
    await expect.element(title("Which one?")).toBeVisible();
    await looksRight();
    await press(button(/^Luigi's Pretty Good Pizza/));
    await page.getByLabelText("What is your first name? They will hear it.").fill(ROSE);
    await looksRight();
    await press(button("Next"));
    await expect.element(words("Calling in 3 seconds")).toBeVisible();
    await expect.element(title(LUIGIS.name)).toBeInViewport({ ratio: 1 });
    await expect.element(words("It is noon there.")).toBeInViewport({ ratio: 1 });
    await expect.element(button("Stop")).toBeInViewport({ ratio: 1 });
    await expect.element(words("Nobody is called yet.")).toBeVisible();
    for (const shown of ["12 Main Street", formatPhoneDisplay(LUIGIS.number), "A table for 4, Friday at 7. If that is full", `“${SAYS_FIRST} Do you have a table for 4 on Friday at 7?”`]) {
      await expect.element(words(shown).first()).toBeInTheDocument();
    }
    expect([asked("go"), home.calls]).toEqual([0, []]);
    await looksRight();

    await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
    await expect.element(title(LUIGIS.name)).toBeVisible();
    await expect.element(words(formatPhoneDisplay(LUIGIS.number))).toBeVisible();
    await expect.element(words("Ringing…")).toBeVisible();
    await expect.element(words("You can walk away.")).toBeVisible();
    expect(document.title).toBe("Calling Luigi's Pretty Good Pizza…");
    expect(home.policy.addressBook).toEqual([LUIGIS.number]);
    expect(window.scrollY).toBe(0);
    await looksRight();
    for (let line = 0; line < 9; line += 1) home.say(line % 2 === 0 ? "TurnCaller" : "TurnAgent", `Line ${String(line)}. We talk about the table, the piano and the wedding.`);
    const log = page.getByRole("log");
    await expect.element(log).toMatchTextContent("Line 8.");
    for (const stays of [title(LUIGIS.name), page.getByText("Talking", { exact: true }), page.getByText(/^0:0\d$/), button("Hang up")]) await expect.element(stays).toBeInViewport({ ratio: 1 });
    expect(button("Hang up").element().closest("[data-story]")?.getAttribute("data-story")).toBe(CALL_STORY);
    await looksRight();

    home.writing = home.live()?.callId ?? "";
    home.end("TheyHungUp");
    await expect.element(words("Bluebox is writing the answer down.")).toBeVisible();
    await looksRight();
    const id = home.writing;
    home.writing = "";
    home.end("TheyHungUp", TABLE, id);
    const answer = title(TABLE.answer ?? "");
    await expect.element(answer).toBeInViewport({ ratio: 1 });
    await expect.element(page.getByText("Got it", { exact: true })).toBeInViewport({ ratio: 1 });
    await expect.element(words("“Okay, see you Friday.”")).toBeInViewport({ ratio: 1 });
    await expect.element(words("The call is over.")).toBeVisible();
    await expect.element(words("You asked: A table for 4, Friday at 7.")).toBeVisible();
    expect(document.title).toBe("Your answer is here");
    await looksRight();

    await press(button("Save this"));
    const name = page.getByLabelText("Give it a name");
    await expect.element(name).toHaveValue(LUIGIS.name);
    expect(button("Done").elements()).toHaveLength(0);
    await name.fill("");
    await press(button("Save"));
    await expect.element(words("Write a name first.")).toBeVisible();
    await name.fill("Friday pizza");
    await looksRight();
    await press(button("Save"));
    await expect.element(words("It is a button on the first page now.")).toBeVisible();
    expect(home.saved).toMatchObject([{ name: "Friday pizza", who: LUIGIS.name, what: TABLE_FOR_4 }]);
    await press(button("Done"));
    await expect.element(title(ASK)).toBeVisible();
    await expect.element(who()).toHaveValue("");
    await expect.element(button(/^Friday pizza/)).toBeVisible();
    await expect.element(page.getByRole("region", { name: "Your answers" })).toMatchTextContent(TABLE.answer ?? "");
    await expect.element(words("Nobody is being called right now.")).toBeVisible();
    expect(home.calls).toHaveLength(1);
    await looksRight();
  });

  test("any place of a sort is called without a question, one after the other, and gives one answer", async () => {
    home.ready();
    let yeses = 0;
    home.personSays = () => (yeses += 1) > 0;
    open("/");
    await write("hotels near Union Square", "A room tonight");
    await expect.element(title("4 places")).toBeVisible();
    await expect.element(words("It stops at the first yes.")).toBeVisible();
    const called = page.getByRole("list", { name: "Who is called" });
    for (const number of ["+1 (415) 555-0131", "+1 (415) 555-0132", "+1 (415) 555-0133", "+1 (415) 555-0134"]) expect(called.element().textContent).toContain(number);
    await looksRight();
    await expect.element(words("On the phone now. 1 of 4"), AFTER_THE_COUNT).toBeVisible();
    await expect.element(words("Then Hotel Probably Quiet and 2 more")).toBeInTheDocument();
    await looksRight();
    home.end("NoAnswer", { ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null });
    await expect.element(title("One moment…")).toBeVisible();
    await expect.element(words("Still on it. 1 of 4 done")).toBeVisible();
    await expect.element(words("The Almost Grand Hotel: Nobody picked up.")).toBeVisible();
    expect(words("The calls are over.").elements()).toHaveLength(0);
    await expect.element(button("Hang up and stop")).toBeInViewport({ ratio: 1 });
    await looksRight();
    home.callNext();
    await expect.element(words("On the phone now. 2 of 4")).toBeVisible();
    home.say("TurnCaller", "One left. $129.");
    home.end("TheyHungUp", { ending: "GotIt", answer: "One room, $129.", proof: "One left. $129." });
    await expect.element(title("Hotel Probably Quiet: One room, $129.")).toBeInViewport({ ratio: 1 });
    await expect.element(words("The calls are over.")).toBeVisible();
    expect(page.getByRole("list", { name: "All places" }).getByRole("listitem").elements().map((item) => item.textContent)).toEqual([
      "The Almost Grand HotelNobody picked up.",
      "Hotel Probably QuietOne room, $129.",
      "The Sleepy MooseNot called",
      "Two Pillows InnNot called",
    ]);
    await expect.element(words("2 of 4 places called")).toBeVisible();
    expect([yeses, home.calls.length]).toEqual([0, 2]);
    await looksRight();
  });

  test("a call that may still be on the line sends the person to the iPhone", async () => {
    home.ready().hangUpWorks = false;
    open("/");
    await callMom();
    await press(button("Hang up"));
    await expect.element(words("Please look at your iPhone.")).toBeVisible();
    await expect.element(title("Do you still see a call there?")).toBeVisible();
    await looksRight();
    await press(button("Let Bluebox hang up again"));
    await expect.element(words("Bluebox still can't see that the call has ended.")).toBeVisible();
    home.personSays = () => false;
    await press(button("No call there any more"));
    await expect.element(words("Nobody said yes in the small window")).toBeVisible();
    expect(home.live()).toBeDefined();
    home.personSays = () => true;
    await press(button("No call there any more"));
    await expect.element(title("You hung up")).toBeVisible();
    await expect.element(words("nothing is agreed")).toBeVisible();
    expect(home.live()).toBeUndefined();
  });

  test("the last answers stay, open again with every word, and can be deleted", async () => {
    withPast(home);
    open("/");
    const answers = page.getByRole("region", { name: "Your answers" });
    await press(button("Show all 5"));
    expect(answers.getByRole("listitem").elements().map((item) => item.textContent?.replace(/(?:Today|Yesterday|[A-Z][a-z]{2} \d+), [\d:]+.[AP]M/, "when"))).toEqual([
      "Friday, January 1, at 7:30, table for 4. It is under Rose.Luigi's Pretty Good Pizza · when",
      "The Sleepy Moose: One room, $129, kept for Rose until 9.2 places called · when",
      "Nobody picked upDentist · when",
      "The short answer is missingMom · when",
      "Moved to Tuesday, January 5, at 10:30.Dentist · when",
    ]);
    await looksRight();
    await press(answers.getByRole("button", { name: /^Friday, January 1/ }));
    await expect.element(title(TABLE.answer ?? "")).toBeInViewport({ ratio: 1 });
    await expect.element(words("next to the piano")).not.toBeVisible();
    await press(page.getByText("Every word", { exact: true }));
    await expect.element(words("next to the piano")).toBeVisible();
    await looksRight();
    await press(button(/^Delete this text/));
    await expect.element(words("What was agreed with Luigi's Pretty Good Pizza stays as it is.")).toBeVisible();
    await looksRight();
    await press(button("Yes, delete it"));
    await expect.element(title(ASK)).toBeVisible();
    expect(home.errands).toHaveLength(4);
    expect(words("Friday, January 1").elements()).toHaveLength(0);
    await press(button(/^The short answer is missing/));
    await expect.element(words("Tell Rose to call me herself.")).toBeVisible();
    await looksRight();
  });

  test("the name, the people, the minutes and the help are under More", async () => {
    home.ready();
    open("/");
    await expect.element(title(ASK)).toBeVisible();
    expect(page.getByRole("navigation", { name: "Main" }).getByRole("link").elements().map((each) => each.textContent)).toEqual(["More"]);
    await press(link("More"));
    await expect.element(words("They hear: “calling for Rose”.")).toBeVisible();
    await expect.element(words("You have enough for about 120 minutes of calls.")).toBeVisible();
    await expect.element(words("Off. Bluebox calls when you press Go.")).toBeVisible();
    await looksRight();
    await press(page.getByLabelText("Ask me before each call"));
    await expect.element(words("Your Mac asks for your fingerprint each time.")).toBeVisible();
    home.personSays = () => false;
    await press(page.getByLabelText("Ask me before each call"));
    await expect.element(words("so nothing was changed.")).toBeVisible();
    home.personSays = () => true;
    await press(page.getByLabelText("Ask me before each call"));
    await expect.element(words("Off. Bluebox calls when you press Go.")).toBeVisible();
    await press(button("Change your name"));
    await page.getByLabelText("Your name").fill("123");
    await press(button("Save"));
    await expect.element(words("Bluebox can't say this name.")).toBeVisible();
    await page.getByLabelText("Your name").fill("Ann");
    await press(button("Save"));
    await expect.element(words("They hear: “calling for Ann”.")).toBeVisible();
    await press(page.getByRole("link", { name: /^People and places/ }));
    await expect.element(title("People and places")).toBeVisible();
    await looksRight();
    await press(button("Change the name"));
    await page.getByLabelText("New name").fill("Mother");
    await press(button("Save the name"));
    await expect.element(page.getByRole("heading", { name: "Mother" })).toBeVisible();
    expect(home.names).toEqual({ [MOM]: "Mother" });
    await page.getByLabelText("Name", { exact: true }).fill("Dentist");
    await page.getByLabelText("Phone number").fill("415 555 0188");
    await press(button("Save"));
    await expect.element(page.getByRole("heading", { name: "Dentist" })).toBeVisible();
    await press(button("Take Mother off the list"));
    await looksRight();
    await press(button("Yes, take it away"));
    await vi.waitFor(() => expect(home.policy.addressBook).toEqual([DENTIST]));
    await expect.element(page.getByRole("heading", { name: "Mother" })).not.toBeInTheDocument();
    home.policy = { ...home.policy, neverAgain: [MOM] };
    open("/call/people");
    await expect.element(page.getByRole("heading", { name: "They asked not to be called again" })).toBeVisible();
    await looksRight();
    await press(button(/^Let Bluebox call .* again$/));
    await press(button("Yes, they are fine with it"));
    await vi.waitFor(() => expect(home.policy.neverAgain).toEqual([]));
  });

  test("help says what is missing and what to try, and plays how a call begins", async () => {
    home.ready();
    open("/call/help");
    await expect.element(words("On this Mac everything looks fine")).toBeVisible();
    await expect.element(words("Is your iPhone on, and close to this Mac?")).toBeVisible();
    await looksRight();
    await press(page.getByText("Let me hear how a call begins"));
    await press(button("Play the test"));
    await expect.element(words(SAYS_FIRST)).toBeVisible();
    await press(button("I heard nothing"));
    await expect.element(words("Turn up the sound of your Mac.")).toBeVisible();
    expect(home.calls).toEqual([]);
    await looksRight();
    home.mayHangUp = false;
    open("/call/help");
    await expect.element(words("Bluebox may not hang up yet.")).toBeVisible();
    await expect.element(link("Fix it")).toHaveAttribute("href", "/set-up");
    await looksRight();
  });

  test("the website says what calls are, what they cost and what they never do, and makes a key once", async () => {
    vi.stubEnv("VITE_BLUEBOX_MAC_APP_URL", "https://blueboxphone.com/Bluebox.dmg");
    home.running = false;
    open("/calls");
    await expect.element(title("Calls from your own phone")).toBeVisible();
    for (const said of ["It says that it is an AI before anything else.", "It calls when you press Go, and only then.", "hang up at any time", "About 7 cents a minute", "$9 is about 120 minutes of calls.", "For now it works only with an iPhone and a Mac with an Apple chip."]) {
      await expect.element(words(said).first()).toBeVisible();
    }
    await expect.element(link("Download Bluebox")).toHaveAttribute("href", "https://blueboxphone.com/Bluebox.dmg");
    await expect.element(words("curl -fsSL")).not.toBeVisible();
    expect(document.querySelector("main")?.textContent).not.toMatch(/hold music|a free one/i);
    await looksRight();
    expect(button("Make my key").elements()).toHaveLength(0);
    open("/calls?to=key");
    await press(page.getByRole("main").getByRole("link", { name: "Sign in" }));
    await page.getByLabelText("Your email").fill("ann@example.com");
    await press(button("Send code"));
    await page.getByLabelText("Code from the email").fill(RIGHT_CODE);
    await press(button("Sign in"));
    await expect.element(title("Your key for your Mac")).toBeVisible();
    expect(words("Before you can call, you still need").elements()).toHaveLength(0);
    cloud.wallet = { ...cloud.wallet, freeCall: { answer: "ItIsUsedUp", triesLeft: 0 } };
    open("/calls?to=key");
    await expect.element(words("Before you can call, you still need")).toBeVisible();
    await looksRight();
    await press(button("Make my key"));
    await expect.element(page.getByText(NEW_KEY, { exact: true })).toBeVisible();
    await expect.element(words("open “I have a key”")).toBeVisible();
    await looksRight();
    open("/calls?to=key");
    await expect.element(button("Make my key")).toBeVisible();
    expect(page.getByText(NEW_KEY, { exact: true }).elements()).toHaveLength(0);

    for (const [path, says] of [["/", "It can call for you, too"], ["/plans", "$9 is about 120 minutes of calls, or about 90 minutes of typed speech."], ["/call", "Here on the web Bluebox can call for you, too, from its own number."], ["/set-up", "Here on the web Bluebox can call for you, too, from its own number."]] as const) {
      open(path);
      await expect.element(words(says)).toBeVisible();
      await looksRight();
    }
    await expect.element(link("Make a call here")).toHaveAttribute("href", "/dashboard");
    await expect.element(link("How to start on your Mac")).toHaveAttribute("href", "/calls?to=start");
    open("/calls");
    await expect.element(link("Make a call here")).toHaveAttribute("href", "/dashboard");
  });
});

describe("Who and what", () => {
  beforeEach(() => page.viewport(390, 844));

  test("nothing is sent before it is whole, and Return never presses Go", async () => {
    home.ready();
    open("/");
    await press(button("Go"));
    await expect.element(words("Write who to call, and what for.")).toBeVisible();
    await looksRight();
    await who().fill("615 555 014");
    await press(button("Go"));
    await expect.element(words("Some digits are missing.")).toBeVisible();
    await expect.element(who()).toHaveValue("615 555 014");
    await expect.element(who()).toHaveFocus();
    await who().fill("mom");
    await userEvent.keyboard("{Enter}");
    await expect.element(what()).toHaveFocus();
    await press(button("Go"));
    await expect.element(words("And what should Bluebox ask them?")).toBeVisible();
    await what().fill("a".repeat(1001));
    await press(button("Go"));
    await expect.element(words("Take out about 1 letter.")).toBeVisible();
    await what().fill("Ask what they want");
    await userEvent.keyboard("{Enter}for dinner");
    await expect.element(what()).toHaveValue("Ask what they want\nfor dinner");
    await wait(500);
    expect([asked("wish"), home.calls]).toEqual([0, []]);
  });

  test.each([
    ["Who", "yo ask the gym if they open tmrw 24h"],
    ["What", "yo ask the gym if they open tmrw 24h"],
  ] as const)("one line is enough, in either of the two (%s)", async (line, wish) => {
    home.ready();
    open("/");
    await page.getByLabelText(line, { exact: true }).fill(wish);
    await press(button("Go"));
    await expect.element(title("Gym and Tonic")).toBeVisible();
    await expect.element(words("Are you open 24 hours tomorrow?")).toBeVisible();
    await press(button("Stop"));
    expect(home.calls).toEqual([]);
  });

  test("a new person who names nobody, or writes an emergency, is told before any set-up", async () => {
    open("/");
    await press(button("A table for 4, Friday at 7"));
    await press(button("Go"));
    await expect.element(words("Who should it call? Write the name and the town, or the phone number.")).toBeVisible();
    await expect.element(who()).toHaveFocus();
    await expect.element(what()).toHaveValue(TABLE_FOR_4);
    await looksRight();
    await write("", "My house is on fire, call 911");
    await expect.element(words("Take your phone and call 911 yourself, now.")).toBeVisible();
    await press(button("Write it another way"));
    await write("Luigi's in Brentwood", TABLE_FOR_4);
    await expect.element(title("Get your Mac ready")).toBeVisible();
  });

  test("an example writes one line for the person and marks the part to change", async () => {
    home.ready();
    open("/");
    await who().fill("Mom");
    await press(button("Move my appointment to next week"));
    await expect.element(what()).toHaveValue("Move my appointment to next week");
    await expect.element(what()).toHaveFocus();
    await userEvent.keyboard("Tuesday");
    await expect.element(what()).toHaveValue("Move my appointment to Tuesday");
    await expect.element(who()).toHaveValue("Mom");
    expect(asked("wish")).toBe(0);
  });

  test("a number that is missing is asked for on one screen until it is whole", async () => {
    home.ready();
    open("/");
    await write("my daughter", DINNER);
    const number = page.getByLabelText("What is the phone number of your daughter?");
    await expect.element(number).toHaveFocus();
    await expect.element(words("You find it on your iPhone under Contacts.")).toBeVisible();
    await looksRight();
    for (const wrong of ["I don't know it", "555 0199"]) {
      await number.fill(wrong);
      await press(button("Next"));
      await expect.element(words("That is not a whole phone number.")).toBeVisible();
      await expect.element(number).toHaveValue(wrong);
    }
    await number.fill("(212) 555-0199");
    await press(button("Next"));
    await expect.element(title("Your daughter")).toBeVisible();
    await expect.element(words("+1 (212) 555-0199")).toBeVisible();
    await press(button("Stop"));
    await expect.element(who()).toHaveValue("my daughter, +1 (212) 555-0199");
    await expect.element(what()).toHaveValue(DINNER);
    expect(home.calls).toEqual([]);
  });

  test("a business that was not found is said, with a way to look it up", async () => {
    home.ready();
    open("/");
    await write("McDonald's in Brentwood", DINNER);
    await expect.element(words("Bluebox did not find McDonald's in Brentwood.")).toBeVisible();
    await expect.element(newTab("Look it up")).toHaveAttribute("href", `https://www.google.com/search?q=${encodeURIComponent("McDonald's in Brentwood")}`);
    await looksRight();
  });

  test.each([
    ["911", "Send an ambulance", "Take your phone and call 911 yourself, now."],
    ["Mom", "Pretend that you are her doctor", "It can ask the same thing for you."],
    ["1 900 555 0199", "Ask what it costs", "Calls to this number cost extra."],
  ])("what Bluebox does not do is said with the reason, and the wish stays (%s)", async (whom, wish, says) => {
    home.ready();
    open("/");
    await write(whom, wish);
    await expect.element(title("Bluebox can't do this one")).toBeVisible();
    await expect.element(words(says)).toBeVisible();
    await looksRight();
    await press(button("Write it another way"));
    await expect.element(what()).toHaveValue(wish);
  });

  test("a saved wish is one press away, and what changes is asked first", async () => {
    withPast(home);
    home.saved = SAVED;
    open("/");
    const before = home.calls.length;
    await press(button(/^Friday pizza/));
    await expect.element(who()).toHaveValue(LUIGIS.name);
    await expect.element(what()).toHaveFocus();
    await userEvent.keyboard("Saturday at 8");
    await expect.element(what()).toHaveValue("A table for 4, Saturday at 8");
    expect(asked("wish")).toBe(0);
    await press(button("Tidy up"));
    await looksRight();
    await press(button("Take Friday pizza away"));
    await expect.element(button(/^Friday pizza/)).not.toBeInTheDocument();
    expect(home.saved.map(({ name }) => name)).toEqual(["What's for dinner?", "Move the dentist"]);
    await press(button("Done"));
    await press(button(/^What's for dinner\?/));
    await expect.element(words("Calling in 3 seconds")).toBeVisible();
    await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
    expect(home.calls).toHaveLength(before + 1);
  });
});

describe("Go is the yes", () => {
  beforeEach(() => page.viewport(390, 844));

  test("stop before the call means that nobody was called, and the next Go works at once with the place that was picked", async () => {
    home.ready();
    open("/");
    await write("Luigi's in Brentwood", TABLE_FOR_4);
    await press(button(/^Luigi's Pretty Good Pizza/));
    await expect.element(words("Calling in 3 seconds")).toBeVisible();
    await expect.element(button("Stop")).toBeInViewport({ ratio: 1 });
    await press(button("Stop"));
    await expect.element(who()).toHaveValue("Luigi's Pretty Good Pizza, +1 (615) 555-0142");
    await expect.element(what()).toHaveValue(TABLE_FOR_4);
    await wait(3500);
    expect([asked("go"), home.calls]).toEqual([0, []]);
    await looksRight();
    await press(button("Go"));
    await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
    expect(page.getByText("Which one?").elements()).toHaveLength(0);
    expect(home.calls).toMatchObject([{ destination: LUIGIS.number }]);
  });

  // spec/policy/index.md, "Story: Press Go, and Bluebox calls / The time at the other end stands beside stop, and at night there is more time to stop"
  test("at night there the page says the time and waits ten seconds, asks nothing, and stop works all the time", async () => {
    home.ready().timeNow = Date.UTC(2026, 11, 31, 12);
    open("/");
    await write("615 555 0142", TABLE_FOR_4);
    await expect.element(words("Calling in 10 seconds")).toBeVisible();
    await expect.element(words("It is 6 in the morning there.")).toBeInViewport({ ratio: 1 });
    await looksRight();
    await expect.element(words("Calling in 5 seconds"), AFTER_THE_COUNT).toBeVisible();
    expect(asked("go")).toBe(0);
    await press(button("Stop"));
    await expect.element(what()).toHaveValue(TABLE_FOR_4);
    await wait(6000);
    expect([asked("go"), home.calls]).toEqual([0, []]);
    await press(button("Go"));
    await expect.element(words("On the phone now."), { timeout: 20_000 }).toBeVisible();
    expect(home.calls).toHaveLength(1);
  });

  // spec/policy/index.md, "Story: Press Go, and Bluebox calls / The same number is called at most five times in a day"
  test("a number that was called five times today is not called, and the page says what to do instead", async () => {
    home.ready().refusesToGo = "too_often";
    open("/");
    await write("615 555 0142", TABLE_FOR_4);
    await expect.element(words("Bluebox called this number 5 times in the last day, and that is the most. Call them yourself, or try again tomorrow."), AFTER_THE_COUNT).toBeVisible();
    await expect.element(what()).toHaveValue(TABLE_FOR_4);
    await looksRight();
    expect(home.calls).toEqual([]);
  });

  test("stop works while the call is on its way out", async () => {
    const { promise, resolve: goOut } = Promise.withResolvers<undefined>();
    home.ready().goWaits = promise;
    open("/");
    await write("Mom", DINNER);
    await vi.waitFor(() => expect(asked("go")).toBe(1), AFTER_THE_COUNT);
    await expect.element(page.getByText("Calling…", { exact: true })).toBeVisible();
    await press(button("Stop"));
    await vi.waitFor(() => expect(home.asked.at(-1)?.action).toBe("stopEverything"));
    goOut(undefined);
    await expect.element(what()).toHaveValue(DINNER);
    expect(home.calls).toEqual([]);
    home.goWaits = undefined;
    await callMomAgain();
  });

  test.each([150, 300, 600])("a second tap after %i milliseconds picks nothing and calls nobody", async (later) => {
    home.ready();
    open("/");
    await who().fill("Luigi's in Brentwood");
    await what().fill(TABLE_FOR_4);
    await wait(QUIET_MS);
    const at = button("Go").element().getBoundingClientRect();
    await button("Go").click();
    await expect.element(title("Which one?")).toBeVisible();
    const shown = performance.now();
    await wait(Math.max(0, later - 100));
    const under = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2) ?? document.body;
    for (const each of [under, button(/^Luigi and Sons/).element()]) if (performance.now() - shown < 700) each.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await wait(400);
    await expect.element(title("Which one?")).toBeVisible();
    expect([asked("wish"), asked("go"), home.calls]).toEqual([1, 0, []]);
  });

  test("the name it calls for can be changed where it is shown, and nobody is called meanwhile", async () => {
    home.ready();
    open("/");
    await write("Mom", DINNER);
    await press(button("Not Rose?"));
    await expect.element(page.getByLabelText("Who is it for?")).toHaveValue(ROSE);
    await looksRight();
    await wait(3500);
    expect(asked("go")).toBe(0);
    await page.getByLabelText("Who is it for?").fill("Carl");
    await press(button("Save"));
    await expect.element(what()).toHaveValue(DINNER);
    expect([home.callerName, home.calls]).toEqual(["Carl", []]);
  });

  test("who wants to be asked before each call sees everything first, and two presses start one call", async () => {
    const { promise: said, resolve: say } = Promise.withResolvers<boolean>();
    home.ready().personSays = () => said;
    home.left = 560_000;
    home.policy = { ...home.policy, asksFirst: true };
    open("/");
    await write("Mom", "Ask about the refund. The booking code is K7Q2MX.");
    await expect.element(title("Is this right?")).toBeVisible();
    await expect.element(page.getByRole("region", { name: "This call" })).toMatchTextContent("What it may tell themK7Q2MX");
    await expect.element(words("You have about 8 minutes left.")).toBeVisible();
    await looksRight();
    const call = button("Yes, call Mom");
    await press(call);
    await expect.element(words("A small window opened on your Mac.")).toBeVisible();
    await expect.element(call).toBeDisabled();
    (call.element() as HTMLButtonElement).click();
    await looksRight();
    say(true);
    await expect.element(words("Ringing…")).toBeVisible();
    expect([asked("go"), home.calls.length]).toEqual([1, 1]);
  });

  test("without the yes they wanted to give, nobody is called and everything is still there", async () => {
    home.ready().personSays = () => false;
    home.policy = { ...home.policy, asksFirst: true };
    open("/");
    await write("+44 20 7946 0958", DINNER);
    await press(button(/^Yes, call \+44/));
    await expect.element(words("No yes, so nobody was called.")).toBeVisible();
    await expect.element(button(/^Yes, call \+44/)).toBeEnabled();
    expect([home.calls, home.policy.addressBook]).toEqual([[], [MOM]]);
    await looksRight();
    await press(button("Save this"));
    await page.getByLabelText("Give it a name").fill("London");
    await press(button("Save"));
    await expect.element(words("Saved.")).toBeVisible();
    await press(button("Change something"));
    await expect.element(who()).toHaveValue("+442079460958");
    expect(home.saved).toMatchObject([{ name: "London", what: DINNER }]);
  });

  test("a wish that is too old calls nobody and stays", async () => {
    home.ready();
    open("/");
    await write("Mom", DINNER);
    home.isOldWish = true;
    await expect.element(words("Press Go again."), AFTER_THE_COUNT).toBeVisible();
    expect(home.calls).toEqual([]);
    await callMomAgain();
  });

  test("an iPhone that cannot be reached says that nobody was called and what to try", async () => {
    home.ready().iPhoneNear = false;
    open("/");
    await write("Mom", DINNER);
    await expect.element(words("Your Mac can't reach your iPhone, so nobody was called."), AFTER_THE_COUNT).toBeVisible();
    await expect.element(link("What to try")).toHaveAttribute("href", "/call/help");
    await expect.element(what()).toHaveValue(DINNER);
    expect(home.calls).toEqual([]);
    await looksRight();
  });

  test("money that is missing at the last moment leads to the account, and the wish waits", async () => {
    home.ready().refusesToGo = "NO_MONEY";
    open("/");
    await write("Mom", DINNER);
    await expect.element(title("You have no minutes left"), AFTER_THE_COUNT).toBeVisible();
    await expect.element(newTab("Add minutes")).toHaveAttribute("href", "https://blueboxphone.com/plans#more");
    await expect.element(page.getByRole("region", { name: "Your call is waiting" })).toMatchTextContent(DINNER);
    expect(home.live()).toBeUndefined();
  });
});

describe("When something is in the way, the wish waits", () => {
  beforeEach(() => page.viewport(390, 844));

  test.each<[string, (at: HomeStandIn) => void, string, string]>([
    ["no money", (at) => (at.left = 0), "You have no minutes left", "I did that"],
    ["no voice", (at) => (at.voice = null), "There is no voice to speak with", "I did that"],
    ["no connection", (at) => (at.problem = "NO_ANSWER"), "We can't reach your account", "Look again"],
    ["closed", (at) => (at.problem = "NOT_OPEN"), "Calls are closed for a moment", "Look again"],
  ])("%s is said in plain words, and the wish goes on once it is settled", async (_, breaks, says, go) => {
    breaks(home.ready());
    open("/");
    await write("Mom", DINNER);
    await expect.element(title(says)).toBeVisible();
    await looksRight();
    await press(button(go));
    await expect.element(page.getByText(/^(?:We still see no|Still )/)).toBeVisible();
    home.left = 9_000_000;
    home.voice = "My voice";
    home.problem = null;
    await press(button(go));
    await expect.element(title("Everything is ready")).toBeVisible();
    await looksRight();
    await wait(1500);
    expect([asked("go"), home.calls]).toEqual([0, []]);
    await press(button("Go"));
    await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
  });

  test("a wish that Bluebox could not read stays in both lines", async () => {
    home.ready().wishFails = "failed";
    open("/");
    await write("Mom", DINNER);
    await expect.element(words("Bluebox did not understand this. Nobody was called.")).toBeVisible();
    await expect.element(what()).toHaveValue(DINNER);
    home.wishFails = "";
    await callMomAgain();
  });

  test("a page that was not opened from the Mac, and a Bluebox that is off, say what to do", async () => {
    home.locked = true;
    open("/");
    await expect.element(title("Please open Bluebox this way")).toBeVisible();
    await expect.element(words("open Bluebox from your Applications folder")).toBeVisible();
    const line = page.getByText("~/.local/bin/bluebox console", { exact: true });
    await expect.element(line).not.toBeVisible();
    await press(page.getByText("For developers").first());
    await expect.element(line).toBeVisible();
    await looksRight();
    home.running = false;
    cloud.signupsOpen = false;
    vi.spyOn(cloud, "answer").mockResolvedValue(undefined);
    open("/set-up");
    await expect.element(title("Bluebox is not open")).toBeVisible();
    await looksRight();
  });

  test("the page comes back by itself when Bluebox runs again, with what was written", async () => {
    home.ready();
    open("/");
    await what().fill(DINNER);
    home.running = false;
    await expect.element(title("Bluebox is not open"), { timeout: 25_000 }).toBeVisible();
    home.running = true;
    await expect.element(title(ASK), { timeout: 10_000 }).toBeVisible();
    await expect.element(what()).toHaveValue(DINNER);
  });

  test.each(["/", "/set-up"])("a Bluebox that is too old for calls says so at once on %s and asks for nothing", async (path) => {
    home.ready().isTooOld = true;
    open(path);
    await expect.element(title("This Bluebox is too old to make calls")).toBeVisible();
    await expect.element(newTab("Get the new Bluebox")).toHaveAttribute("href", "https://blueboxphone.com/calls?to=start");
    expect(button("Go").elements()).toHaveLength(0);
    await looksRight();
  });

  test("a call that started somewhere else is shown too, and a lost connection never hides the way to hang up", async () => {
    home.key = null;
    home.startCall("+442079460958");
    open("/");
    await expect.element(title("+442079460958")).toBeVisible();
    await expect.element(button("Hang up")).toBeInViewport();
    open("/call/help");
    await expect.element(words("Bluebox is in a call with")).toBeVisible();
    await press(link("Go to the call"));
    await expect.element(button("Hang up")).toBeInViewport();
    home.running = false;
    await expect.element(words("end it on your iPhone"), { timeout: 10_000 }).toBeVisible();
    await press(button("Hang up"));
    await expect.element(words("That did not work. End the call on your iPhone now.")).toBeVisible();
    await expect.element(button("Hang up")).toBeInViewport();
    await looksRight();
  });
});

describe("While Bluebox calls and after it", () => {
  beforeEach(() => page.viewport(390, 844));

  test("hanging up between two calls stops the rest", async () => {
    home.ready();
    open("/");
    await write("hotels near Union Square", "A room tonight");
    await expect.element(words("1 of 4"), AFTER_THE_COUNT).toBeVisible();
    home.end("NoAnswer", { ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null });
    await expect.element(title("One moment…")).toBeVisible();
    await press(button("Hang up and stop"));
    await expect.element(words("The calls are over.")).toBeVisible();
    await expect.element(words("1 of 4 places called")).toBeVisible();
    home.callNext();
    expect(home.calls).toHaveLength(1);
    await looksRight();
  });

  test.each([
    ["TheyHungUp", { ending: "TheySaidNo", answer: "No table on Friday.", proof: "No." }, "No table on Friday.", "They said no"],
    ["TheyHungUp", { ending: "NobodyCouldSay", answer: "Ann knows. She is back at 3.", proof: "Ask Ann." }, "Ann knows. She is back at 3.", "Nobody could say"],
    ["TheyHungUp", { ending: "GotIt", answer: "Friday at 7:30.", proof: null }, "It is not clear what came out", "Nobody could say"],
    ["NoAnswer", { ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null }, "Nobody picked up", "This is not a no."],
    ["TheyHungUp", { ending: null, answer: null, proof: null }, "The short answer is missing", "The other side ended the call."],
    ["NoMoney", { ending: "NobodyCouldSay", answer: "The money ran out.", proof: null }, "Your minutes ran out", "Bluebox said goodbye and hung up."],
    ["TooLong", { ending: null, answer: null, proof: null }, "The call took too long", "It reached 30 minutes"],
    ["FreeCallOver", { ending: "NobodyCouldSay", answer: "They will look.", proof: null }, "The 3 free minutes were over", "Bluebox said goodbye and hung up."],
    ["NobodyCame", { ending: null, answer: null, proof: null }, "Nobody came to the phone", "Bluebox waited as long as it may"],
  ] as const)("an end by %s with %o is told in words", async (how, note, says, more) => {
    home.ready();
    open("/");
    await callMom();
    if (!how.startsWith("No")) home.say("TurnCaller", "Hello?");
    home.end(how, note);
    await expect.element(title(says)).toBeVisible();
    await expect.element(words(more).first()).toBeVisible();
    expect(page.getByText("Got it", { exact: true }).elements()).toHaveLength(0);
    await looksRight();
    await press(button("Done"));
    await expect.element(who()).toHaveValue("");
  });

  test("a line that is not a talk, such as music, is said as long as it is true", async () => {
    home.ready();
    open("/");
    await callMom();
    home.lines = { [home.live()?.callId ?? ""]: "A menu. Bluebox pressed 2." };
    await expect.element(words("A menu. Bluebox pressed 2.")).toBeVisible();
    await expect.element(button("Hang up")).toBeInViewport();
    home.lines = {};
    home.say("TurnCaller", "Hi, this is Kyle.");
    await expect.element(words("Hi, this is Kyle.")).toBeVisible();
    await expect.element(page.getByText("Talking", { exact: true })).toBeVisible();
  });

  // spec/console/calls.md, "Story: Call somebody from my own phone / The first call is free, and its price stands only below the answer"
  test.each([
    [{ wasUsed: true, triesLeft: 0 }, "That was your free call. From $9 a month.", 1],
    [{ wasUsed: false, triesLeft: 2 }, "That did not use up your free call. You have 2 tries left.", 0],
    [{ wasUsed: false, triesLeft: 1 }, "You have 1 try left.", 0],
    [{ wasUsed: false, triesLeft: 0 }, "Your three free tries are used. From $9 a month.", 1],
  ])("the first call is free, and only below the answer stands what comes next (%o)", async (free, says, links) => {
    home.ready();
    home.left = 0;
    home.freeCall = { answer: "ItIsThere", triesLeft: 3 };
    open("/");
    await expect.element(words("Your first call is free. At most 3 minutes.")).toBeVisible();
    await looksRight();
    await callMom();
    home.say("TurnCaller", "Pizza, please.");
    home.free = free;
    home.end("TheyHungUp", { ending: "GotIt", answer: "They want pizza.", proof: "Pizza, please." });
    await expect.element(title("They want pizza.")).toBeVisible();
    await expect.element(words(says)).toBeVisible();
    expect(title("They want pizza.").element().compareDocumentPosition(words(says).element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link("See the plans").elements()).toHaveLength(links);
    await looksRight();
  });

  test.each([
    ["FREE_LIMIT", "UsedUpForToday", "Free calls are used up for today", "Try tomorrow, or start for $9."],
    ["FREE_BUSY", "TooManyAtOnce", "Many free calls are running right now", "Try again in ten minutes, or start for $9."],
    ["NO_PLAN", "ItIsUsedUp", "Your free call is used", "Calls go on from $9 a month. Your wish waits here."],
    ["NO_PLAN", "NoFreeCalls", "You need a plan to call", "Pick one in your account, then come back here."],
  ] as const)("without a free call the page says why, and the wish stays (%s, %s)", async (problem, answer, says, more) => {
    home.ready();
    Object.assign(home, { left: 0, problem, freeCall: { answer, triesLeft: 0 } });
    open("/");
    await write("Mom", DINNER);
    await expect.element(title(says)).toBeVisible();
    await expect.element(words(more)).toBeVisible();
    await expect.element(page.getByRole("region", { name: "Your call is waiting" })).toMatchTextContent(DINNER);
    expect(home.calls).toEqual([]);
    await looksRight();
  });

  test("when nobody picked up, a press on try again is a new Go", async () => {
    home.ready();
    open("/");
    await callMom();
    home.end("NoAnswer", { ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null });
    await press(button("Try again"));
    await expect.element(words("Calling in 3 seconds")).toBeVisible();
    await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
    expect(home.calls).toHaveLength(2);
  });

  test.each([
    ["they had agreed", TABLE, true, TABLE.answer ?? "", "they had agreed already. It stays agreed."],
    ["nothing was said", { ending: null, answer: null, proof: null }, false, "You hung up", "nothing is agreed"],
    ["nobody can know", { ending: "NobodyCouldSay", answer: "It is not clear what came out.", proof: null }, true, "You hung up", "We don't know if they agreed"],
  ] as const)("a person who hangs up reads what came out when %s, and try again is never the big button", async (_, note, theySpoke, says, more) => {
    home.ready();
    open("/");
    await write("Mom", TABLE_FOR_4);
    await expect.element(words("On the phone now."), AFTER_THE_COUNT).toBeVisible();
    if (theySpoke) home.say("TurnCaller", "Okay, see you Friday.");
    home.cameOutBeforeHangingUp = note;
    await press(button("Hang up"));
    await expect.element(title(says)).toBeVisible();
    await expect.element(words(more)).toBeVisible();
    expect(page.getByRole("button", { name: "Try again" }).elements()).toHaveLength(note.ending === "GotIt" ? 0 : 1);
    expect(button("Done").element().compareDocumentPosition(page.getByRole("button", { name: /Try again|Change or cancel it/ }).element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    if (note.ending === "NobodyCouldSay") await expect.element(page.getByRole("log")).toBeVisible();
    await looksRight();
  });

  test("another time that they offered is one press away", async () => {
    withPast(home);
    home.hadCall([{ ...LUIGIS, street: null }], "A table for 4, Friday at 7.", "TheyHungUp", { ending: "TheySaidNo", answer: "No table on Friday. They have Saturday, January 2, at 7.", proof: "On Friday? No." }, 0);
    open("/");
    await press(button(/^No table on Friday/));
    await expect.element(button("Ask for something else")).toBeVisible();
    await looksRight();
    await press(button("Take Saturday, January 2, at 7"));
    await expect.element(title(LUIGIS.name)).toBeVisible();
    await press(button("Stop"));
    await expect.element(what()).toHaveValue("A table for 4, Saturday, January 2, at 7.");
  });

  test("what was agreed can be changed or cancelled with a call", async () => {
    withPast(home);
    open("/");
    await press(button(/^Friday, January 1/));
    await press(button("Change or cancel it"));
    await expect.element(who()).toHaveValue(LUIGIS.name);
    await expect.element(what()).toHaveValue(`Cancel this: ${TABLE.answer ?? ""}`);
    expect(asked("wish")).toBe(0);
  });

  test("the cheapest is said only after all were asked, with the price of each", async () => {
    home.ready();
    open("/");
    await what().fill("find me the cheapest hotel near union square tonight");
    await press(button("Go"));
    await expect.element(words("It asks all 4, then tells you the best one.")).toBeVisible();
    await expect.element(words("1 of 4"), AFTER_THE_COUNT).toBeVisible();
    for (const price of ["$145", "$129", "$160", "$150"]) {
      home.end("TheyHungUp", { ending: "GotIt", answer: `One room, ${price}.`, proof: `We have one for ${price}.` });
      home.callNext();
    }
    await expect.element(title("The cheapest is Hotel Probably Quiet: One room, $129.")).toBeVisible();
    await expect.element(page.getByRole("list", { name: "All places" })).toMatchTextContent("$160");
    await expect.element(words("4 places called")).toBeVisible();
    await looksRight();
  });

  test("a page that is opened again while the answer is being written shows it when it is there", async () => {
    home.ready();
    open("/");
    await callMom();
    home.say("TurnCaller", "Pizza.");
    home.writing = home.live()?.callId ?? "";
    const id = home.writing;
    home.end("TheyHungUp");
    open("/");
    await expect.element(words("Bluebox is writing the answer down.")).toBeVisible();
    home.writing = "";
    home.end("TheyHungUp", { ending: "GotIt", answer: "Pizza.", proof: "Pizza." }, id);
    await expect.element(title("Pizza.")).toBeVisible();
  });

  test("a sound says that the answer is there, but not after hanging up", async () => {
    const played = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    home.ready();
    open("/");
    await callMom();
    expect(played).not.toHaveBeenCalled();
    home.say("TurnCaller", "Pizza.");
    home.end("TheyHungUp", { ending: "GotIt", answer: "Pizza.", proof: "Pizza." });
    await vi.waitFor(() => expect(played).toHaveBeenCalledTimes(1), AFTER_THE_COUNT);
    await press(button("Done"));
    await callMom();
    await press(button("Hang up"));
    await expect.element(title("You hung up")).toBeVisible();
    expect(played).toHaveBeenCalledTimes(1);
  });
});

describe("The set-up", () => {
  beforeEach(() => page.viewport(390, 844));

  test("a Bluebox that is only half there asks to be put there again", async () => {
    home.ready().isWhole = false;
    open("/set-up");
    await expect.element(words("A part of Bluebox is missing on this Mac.")).toBeVisible();
    await expect.element(words("curl -fsSL https://raw.githubusercontent.com/NubsCarson/bluebox/main/scripts/install.sh | sh")).not.toBeVisible();
    await looksRight();
    home.isWhole = true;
    await expect.element(title("Your Mac is ready"), { timeout: 10_000 }).toBeVisible();
  });

  test("in the Mac app, which has done the settings already, only the account and one press are left", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 BlueboxMac");
    home.mayHangUp = true;
    home.mayHearAndSpeak = true;
    open("/set-up");
    await expect.element(words("2 things are left")).toBeVisible();
    home.key = GOOD_KEY;
    await expect.element(button("Go on"), { timeout: 10_000 }).toBeVisible();
    expect(page.getByText("Open FaceTime.").elements()).toHaveLength(0);
    await looksRight();
    await press(button("Go on"));
    await expect.element(title("Your Mac is ready")).toBeVisible();
    expect(home.iphoneIsReady).toBe(true);
    await looksRight();
  });

  test("a key can be pasted, is never shown again, and what is done stays done", async () => {
    open("/set-up");
    await press(page.getByText("I have a key"));
    const key = page.getByLabelText("Your key");
    await key.fill("not-a-key");
    await press(button("Use this key"));
    await expect.element(words("This key does not work.")).toBeVisible();
    expect(home.key).toBeNull();
    await looksRight();
    await key.fill(GOOD_KEY);
    await press(button("Use this key"));
    await press(button("I did that"));
    await expect.element(button("Open the setting")).toBeVisible();
    expect(document.body.innerHTML).not.toContain(GOOD_KEY);
    open("/set-up");
    await expect.element(button("Open the setting")).toBeVisible();
    expect(button("I did that").elements()).toHaveLength(0);
  });

  test("another account can be used only when everything is ready, and a Mac that lost its account says so", async () => {
    home.key = GOOD_KEY;
    open("/set-up");
    await expect.element(button("I did that")).toBeVisible();
    expect(page.getByText("Use another account").elements()).toHaveLength(0);
    home.ready();
    open("/set-up");
    await press(page.getByText("Use another account"));
    await expect.element(words("Bluebox can't call until you connect an account again.")).toBeVisible();
    await press(button("Yes, take it off"));
    await expect.element(button("Connect this Mac")).toBeVisible();
    expect(home.key).toBeNull();
    home.key = "bbx_key_that_was_removed";
    open("/set-up");
    await expect.element(words("This Mac is not connected any more.")).toBeVisible();
    await looksRight();
  });
});

describe.each([
  [320, 568],
  [768, 1024],
  [1440, 900],
])("On a screen of %i pixels", (width, height) => {
  beforeEach(() => page.viewport(width, height));

  test.each([
    ["/", ASK],
    ["/call/more", "More"],
    ["/call/people", "People and places"],
    ["/call/help", "What to try"],
    ["/set-up", "Your Mac is ready"],
  ])("%s fits", async (path, name) => {
    withPast(home);
    home.saved = SAVED;
    open(path);
    await expect.element(title(name)).toBeVisible();
    await looksRight();
  });

  test("both lines and the button that goes on are in sight at once", async () => {
    home.ready();
    open("/");
    for (const seen of [who(), what(), button("Go")]) await expect.element(seen).toBeInViewport({ ratio: 1 });
  });

  test("a call to the last of five places fits, and the button to hang up stays in sight", async () => {
    home.ready();
    home.startWish(["Luigi's Pretty Good Pizza", "Luigi's Other Restaurant", "Luigi and Sons (mostly Sons)", "The Almost Grand Hotel", "Hotel Probably Quiet"].map((name, at) => ({ name, number: `+1615555014${String(at)}`, street: null })), TABLE_FOR_4);
    for (let place = 0; place < 4; place += 1) {
      home.callNext();
      home.end("TheyHungUp", { ending: "TheySaidNo", answer: "They are full, and they are sorry.", proof: "We are full." });
    }
    home.callNext();
    home.say("TurnCaller", "Hello? This is the hotel that is probably quiet.");
    open("/");
    await expect.element(words("5 of 5")).toBeVisible();
    await expect.element(button("Hang up and stop")).toBeInViewport({ ratio: 1 });
    await looksRight();
  });
});

describe("With letters twice as big", () => {
  beforeEach(() => page.viewport(720, 450));

  test("the last words of a call to the second of three places stand whole above the button to hang up", async () => {
    home.ready();
    home.startWish([LUIGIS, { name: "Luigi's Other Restaurant", number: "+16155550143" }, { name: "Luigi and Sons (mostly Sons)", number: "+16155550144" }].map(({ name, number }) => ({ name, number, street: null })), TABLE_FOR_4);
    home.callNext();
    home.end("NoAnswer", { ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null });
    home.callNext();
    for (let line = 0; line < 6; line += 1) home.say(line % 2 === 0 ? "TurnCaller" : "TurnAgent", `Line ${String(line)}. We talk about the table, the piano and the wedding.`);
    open("/");
    const last = words("Line 5.");
    await expect.element(last).toBeInViewport({ ratio: 1 });
    await expect.element(button("Hang up and stop")).toBeInViewport({ ratio: 1 });
    expect(last.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(button("Hang up and stop").element().getBoundingClientRect().top);
    await looksRight();
  });
});
