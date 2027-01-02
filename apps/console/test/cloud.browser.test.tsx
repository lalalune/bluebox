// spec/core/plans.md, "Story: See what hosting costs"; spec/cloud/access.md, "Story: Open an account and keep my keys to myself"; spec/cloud/money.md, "Story: Pay first, then use"; spec/core/link.md, "Story: Reach my own Bluebox from an online agent"; spec/cloud/desk.md, "Story: Stop everything with one switch"; spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"; spec/console/index.md, "Story: Make my own voice in the browser"; spec/console/index.md, "Story: Type words and hear them in my voice"; spec/cloud/voices.md, "Story: Speak with my own copied voice"
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type {} from "@vitest/browser-playwright";
import { cdp, page } from "vitest/browser";
import { CLOUD_LIMITS, type OwnLinkView } from "@bluebox/core";
import "../src/main.css";
import { App } from "../src/App.tsx";
import { forgetRecording } from "../src/voice/recorder.ts";
import { LIVE_SNAPSHOT } from "./live-snapshot.ts";
import { useLetters } from "./looks.ts";
import { LEAVE_TOKEN, NEW_KEY, OWNER, RIGHT_CODE, SUPPORT, StandIn, testRecording } from "./stand-in.ts";

const SIZES = [
  { width: 320, height: 640, scheme: "light" },
  { width: 375, height: 812, scheme: "light" },
  { width: 375, height: 812, scheme: "dark" },
  { width: 1280, height: 900, scheme: "light" },
  { width: 1280, height: 900, scheme: "dark" },
] as const;

let standIn: StandIn;
let root: Root | undefined;
let container: HTMLElement | undefined;
let left: string[] = [];
let lose: (request: Request) => boolean | Promise<boolean> = () => false;
let onNavigate: (event: NavigateEvent) => void = () => undefined;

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

const button = (name: string) => page.getByRole("button", { name, exact: true });
const link = (name: string) => page.getByRole("link", { name, exact: true });
const words = (text: string) => page.getByText(text, { exact: false });

function mix(color: string, behind: readonly number[]): readonly number[] {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (canvas === null) throw new Error("No canvas");
  canvas.putImageData(new ImageData(new Uint8ClampedArray([...behind, 255]), 1, 1), 0, 0);
  canvas.fillStyle = color;
  canvas.fillRect(0, 0, 1, 1);
  return Array.from(canvas.getImageData(0, 0, 1, 1).data).slice(0, 3);
}

function luminance(rgb: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((part) => {
    const share = part / 255;
    return share <= 0.040_45 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function hardToRead(): readonly string[] {
  const found: string[] = [];
  for (const element of container?.querySelectorAll("*") ?? []) {
    const text = Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent?.trim() ?? "")
      .join("");
    if (text === "" || element.closest("svg, .sr-only, :disabled") !== null || !element.checkVisibility()) continue;
    const parents: Element[] = [];
    for (let at: Element | null = element; at !== null; at = at.parentElement) parents.unshift(at);
    const behind = parents.reduce<readonly number[]>((under, at) => mix(getComputedStyle(at).backgroundColor, under), [255, 255, 255]);
    const [darker = 0, lighter = 0] = [luminance(mix(getComputedStyle(element).color, behind)), luminance(behind)].sort((a, b) => a - b);
    if ((lighter + 0.05) / (darker + 0.05) < 4.5) found.push(text);
  }
  return found;
}

async function looksRight(): Promise<void> {
  await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(container?.querySelector("header")?.offsetHeight).toBeLessThanOrEqual(66);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  await Promise.allSettled(document.getAnimations().filter((each) => each instanceof CSSTransition).map(({ finished }) => finished));
  expect(hardToRead()).toEqual([]);
}

async function signIn(email: string): Promise<void> {
  await page.getByLabelText("Your email").fill(email);
  await button("Send code").click();
  await page.getByLabelText("Code from the email").fill(RIGHT_CODE);
  await button("Sign in").click();
}

async function inColors(scheme: "light" | "dark"): Promise<void> {
  await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
}

const realFetch = globalThis.fetch;

async function saved(file: HTMLAnchorElement): Promise<Blob> {
  return await (await realFetch(file.href)).blob();
}

async function chooseRecording(seconds: number): Promise<void> {
  await page.getByText("I want to record with another app").click();
  await page.getByLabelText(/^Read the same text out loud/).upload(testRecording(seconds));
}

const RECORDING = /^Play my recording/;
const CALLS_NEED = "A call from Bluebox's own number needs only a browser, and so do typed words. To call from your own number you need an iPhone and a Mac with an Apple chip.";
const OWN_VOICE = /^This is my own voice, I am 18 or older/;

function sentencesAsked(): number {
  return standIn.seen.filter((seen) => seen === "POST /api/cloud/voices/sentence").length;
}

async function copyMyVoice(): Promise<void> {
  await chooseRecording(9);
  await page.getByRole("button", { name: RECORDING }).click();
  await page.getByLabelText(OWN_VOICE).click();
  await button("Make my voice").click();
}

function customer(item: "Starter" | "Creator"): void {
  standIn.enter("ann@example.com");
  const plan = { item, paidUntil: 1_800_000_000, ending: false, open: true } as const;
  standIn.wallet = { ...standIn.wallet, left: item === "Starter" ? 9_000_000 : 19_000_000, plan };
}

beforeEach(() => {
  standIn = new StandIn(window.location.origin);
  sessionStorage.clear();
  localStorage.clear();
  left = [];
  lose = () => false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input instanceof Request ? input : new URL(input, window.location.origin), init);
    if (await lose(request)) throw new TypeError("The connection was lost");
    return (await standIn.answer(request)) ?? new Response("<!doctype html>", { status: 200 });
  });
  onNavigate = (event) => {
    event.preventDefault();
    const to = new URL(event.destination.url);
    left.push(to.href);
    if (to.origin === window.location.origin && !to.pathname.startsWith("/stand-in/")) open(`${to.pathname}${to.search}`);
  };
  navigation.addEventListener("navigate", onNavigate);
});

afterEach(async () => {
  navigation.removeEventListener("navigate", onNavigate);
  close();
  forgetRecording();
  vi.restoreAllMocks();
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
});

describe.each(SIZES)("On a screen of $width pixels in $scheme colors", ({ width, height, scheme }) => {
  beforeEach(async () => {
    await page.viewport(width, height);
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    expect(matchMedia("(prefers-color-scheme: dark)").matches).toBe(scheme === "dark");
  });

  test("a new person hears their own voice, then pays once, types and saves the sound", async () => {
    open("/");
    await expect.element(words("From $9 a month. You hear your voice before you pay.")).toBeVisible();
    await expect.element(words(CALLS_NEED)).toBeVisible();
    await looksRight();
    await page.getByRole("link", { name: "Pricing" }).last().click();
    for (const price of ["$9", "$19", "$39", "About 90 minutes of speech each month", "About 190 minutes", "About 390 minutes"]) {
      await expect.element(page.getByText(price, { exact: false }).first()).toBeVisible();
    }
    await page.getByText("Are there limits?").click();
    await expect.element(words("The highest limit is $25 a day, and $10 a day until seven days after your first payment.")).toBeVisible();
    await expect.element(words("All customers together can use $200 a day.")).toBeVisible();
    expect(page.getByRole("button", { name: /^Pay / }).elements()).toHaveLength(0);
    await looksRight();

    await expect.element(words(CALLS_NEED)).toBeVisible();
    await expect.element(link("Sign in to start").first()).toHaveAttribute("href", "/sign-in?next=/plans");
    open("/voice");
    await expect.element(words("Where should we save your voice?")).toBeVisible();
    await looksRight();
    await page.getByLabelText("Your email").fill("ann@example.com");
    await button("Send code").click();
    await expect.element(words("a code is on its way")).toBeVisible();
    await page.getByLabelText("Code from the email").fill("AAAA-AAAA");
    await button("Sign in").click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("That code did not work. Look at it again, or ask for a new one.");
    await looksRight();
    await button("Send a new code").click();
    await vi.waitFor(() => expect(standIn.seen.filter((seen) => seen === "POST /api/cloud/codes")).toHaveLength(2));
    await page.getByLabelText("Code from the email").fill(" abcd-2345 ");
    await button("Sign in").click();

    await expect.element(words("My words are apple, river, seven.")).toBeVisible();
    await expect.element(button("Start recording")).toBeVisible();
    await looksRight();
    await chooseRecording(9);
    await expect.element(words("Does this sound like you?")).toBeVisible();
    await expect.element(button("Make my voice")).toBeDisabled();
    await looksRight();
    await page.getByRole("button", { name: RECORDING }).click();
    await expect.element(words("Then tick the box above.")).toBeVisible();
    await expect.element(button("Make my voice")).toBeDisabled();
    expect(standIn.copies).toHaveLength(0);
    await page.getByLabelText(OWN_VOICE).click();
    await button("Make my voice").click();

    await expect.element(words("Here you are.")).toBeVisible();
    expect(standIn.copies.map(({ name, agree }) => [name, agree])).toEqual([["My voice", "yes"]]);
    expect(link("Sounds like me. Go on").elements()).toHaveLength(0);
    await looksRight();
    await button("Hear yourself").click();
    await link("Sounds like me. Go on").click();

    await expect.element(words("Keep your voice")).toBeVisible();
    await looksRight();
    await button("Pay $9 and start").click();
    await vi.waitFor(() => expect(left.at(-1)).toContain("/stand-in/stripe?session=cs_"));
    open(`/billing${new URL(left.at(-1) ?? "").search}`);
    await expect.element(words("You're in.")).toBeVisible();
    await expect.element(words("Then it renews.")).toBeVisible();
    await expect.element(words("To change plans, cancel the one you have")).toBeVisible();
    await looksRight();

    await link("Make a call").click();
    await expect.element(page.getByRole("heading", { level: 1, name: "Calls", exact: true })).toBeVisible();
    await link("My voice").click();
    await expect.element(link("Call with my voice")).toHaveAttribute("href", "/dashboard");
    await link("Type something").click();
    await expect.element(words("About 90 minutes left")).toBeVisible();
    await expect.element(button("Speak it")).toBeDisabled();
    await looksRight();
    await page.getByLabelText("Your words").fill("Happy birthday, Grandma!");
    await button("Speak it").click();
    const save = link("Save the sound file");
    await expect.element(save).toHaveAttribute("download", "bluebox-happy-birthday-grandma.wav");
    expect(standIn.spoken).toEqual([{ text: "Happy birthday, Grandma!", voiceId: standIn.voices[0]?.id }]);
    await looksRight();
    const file = await (await saved(save.element() as HTMLAnchorElement)).arrayBuffer();
    expect(new TextDecoder("latin1").decode(file.slice(0, 200))).toMatch(/^RIFF.{4}WAVEfmt .*LIST.*AI-made speech.*data/s);

    open("/voice");
    await button("Delete My voice").click();
    await expect.element(words("we can't bring it back")).toBeVisible();
    await looksRight();
    await button("Yes, delete it").click();
    await expect.element(words("My words are apple, river, seven.")).toBeVisible();
    expect(standIn.voices).toEqual([]);
  });

  // spec/core/plans.md, "Story: Call as myself with three minutes free"
  test("a person makes a free call in a ready voice, reads the report, and calls in their own copy once it is made on the voice page and a plan pays", async () => {
    const story = 'spec/core/plans.md, "Story: Call as myself with three minutes free"';
    const voice = page.getByLabelText("Voice", { exact: true });
    const ask = async (number: string) => {
      await page.getByLabelText("Number to call").fill(number);
      await page.getByLabelText("What should Bluebox do?").fill("Ask whether they have it in stock.");
      await button("Call").click();
    };
    open("/sign-in");
    await expect.element(page.getByRole("heading", { level: 1 })).toHaveTextContent("Sign up or sign in");
    await looksRight();
    await signIn("ann@example.com");
    await vi.waitFor(() => expect(left.at(-1)).toBe(`${window.location.origin}/dashboard`));
    await expect.element(page.getByRole("heading", { level: 1 })).toHaveTextContent("Calls");
    const menu = page.getByRole("navigation").first();
    expect(Array.from(container?.querySelectorAll("header nav a") ?? []).filter((each) => each.checkVisibility()).map((each) => [each.textContent, each.getAttribute("href")])).toEqual([
      ["Calls", "/dashboard"],
      ["My voice", "/voice"],
      ["Account", "/account"],
    ]);
    await menu.getByRole("link", { name: "Account", exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 1 })).toHaveTextContent("Your account");
    await menu.getByRole("link", { name: "Calls", exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 1 })).toHaveTextContent("Calls");
    await expect.element(menu.getByRole("link", { name: "Calls", exact: true })).toHaveAttribute("aria-current", "page");
    await expect.element(page.getByRole("region", { name: "Your account" }).getByText("ann@example.com")).toBeVisible();
    await expect.element(link("Billing")).toHaveAttribute("href", "/billing");
    await expect.element(words("3 minutes free")).toBeVisible();
    await expect.element(words("After the free minutes a plan pays, and a call costs")).toBeVisible();
    await expect.element(link("See the plans")).toHaveAttribute("href", "/plans");
    await expect.element(link("Call from your own iPhone instead (needs a Mac)")).toHaveAttribute("href", "/calls");
    expect(container?.querySelector('form[data-quint="mayStartCall"]')?.getAttribute("data-story")).toBe(story);
    expect(page.getByRole("region", { name: "Your voice" }).elements()).toHaveLength(0);
    await expect.element(voice).toHaveValue("ready_skylar");
    expect(page.getByRole("option").elements().map((option) => option.textContent)).toEqual(["Skylar", "Archie"]);
    await expect.element(link("Make a copy of your own voice")).toHaveAttribute("href", "/voice");
    await looksRight();

    await ask("911");
    await expect.element(page.getByRole("alert")).toHaveTextContent("Bluebox calls ordinary phone numbers in the United States and Canada only.");
    expect(standIn.calls.calls).toHaveLength(0);
    await expect.element(page.getByLabelText("Number to call")).toHaveValue("911");
    await expect.element(page.getByLabelText("What should Bluebox do?")).toHaveValue("Ask whether they have it in stock.");
    await ask("(415) 555-0134");
    await expect.element(words("+14155550134")).toBeVisible();
    await expect.element(words("Ringing")).toBeVisible();
    await expect.element(page.getByLabelText("Number to call")).toHaveValue("");
    expect(standIn.calls.calls[0]).toMatchObject({ number: "+14155550134", task: "Ask whether they have it in stock.", voice: "ready_skylar", voiceName: "Skylar" });
    await ask("(415) 555-0135");
    await expect.element(page.getByRole("alert")).toHaveTextContent("A call is already running. Wait for it to end, or hang up.");
    expect(standIn.calls.calls).toHaveLength(1);
    await expect.element(words("This page does not change by itself. Press Look again to see how the call is going.")).toBeVisible();

    standIn.endCall(standIn.calls.calls[0]?.id ?? "", 120, "Yes. It is in stock until 6 pm.");
    await button("Look again").click();
    await expect.element(words("Yes. It is in stock until 6 pm.")).toBeVisible();
    await expect.element(words("1 minute free")).toBeVisible();
    await expect.element(words("120 seconds, free. Voice: Skylar.")).toBeVisible();
    await words("What was said").click();
    await expect.element(words("Hello, this is an AI assistant calling for a customer. This call is recorded.")).toBeVisible();
    const recording = page.getByLabelText("Recording of the call to +14155550134").element() as HTMLAudioElement;
    expect([recording.getAttribute("src"), recording.getAttribute("data-story"), recording.getAttribute("data-quint")]).toEqual([
      `/api/cloud/calls/${standIn.calls.calls[0]?.id ?? ""}/recording`,
      story,
      "mayHearCall",
    ]);
    expect((await fetch(recording.src)).headers.get("content-type")).toBe("audio/wav");


    await link("Make a copy of your own voice").click();
    await expect.element(words("My words are apple, river, seven.")).toBeVisible();
    await copyMyVoice();
    await expect.element(words("Here you are.")).toBeVisible();
    const [mine] = standIn.voices;
    expect(standIn.copies.map(({ name, agree }) => [name, agree])).toEqual([["My voice", "yes"]]);
    expect(standIn.seen.filter((asked) => asked.endsWith(" /api/cloud/voice"))).toEqual([]);

    open("/dashboard");
    await expect.element(words("Your own voice speaks in calls once you have")).toBeVisible();
    await expect.element(voice).toHaveValue("ready_skylar");
    await expect.element(page.getByRole("option", { name: "My voice, your own voice (needs a plan)" })).toBeDisabled();
    await expect.element(link("a plan")).toHaveAttribute("href", "/plans");
    expect(link("Make a copy of your own voice").elements()).toHaveLength(0);
    await looksRight();

    standIn.wallet = { ...standIn.wallet, left: 9_000_000, plan: { item: "Starter", paidUntil: 1_800_000_000, ending: false, open: true } };
    await button("Look again").click();
    await expect.element(voice).toHaveValue(mine?.id ?? "");
    await expect.element(page.getByRole("option", { name: "My voice, your own voice" })).toBeEnabled();
    expect(words("Your own voice speaks in calls once you have").elements()).toHaveLength(0);
    await ask("(415) 555-0134");
    await expect.element(words("Ringing")).toBeVisible();
    expect(standIn.calls.calls[0]).toMatchObject({ voice: mine?.id, voiceName: "My voice" });
    standIn.endCall(standIn.calls.calls[0]?.id ?? "", 30, "They are open until 6 pm.");
    await button("Look again").click();
    await expect.element(words("They are open until 6 pm.")).toBeVisible();
    await expect.element(words("30 seconds, free. Voice: My voice.")).toBeVisible();
    await expect.element(link("Get more minutes")).toHaveAttribute("href", "/plans#more");
    await looksRight();

    standIn.calls = { ...standIn.calls, open: false };
    await button("Look again").click();
    await expect.element(words("Calls are not open yet.")).toBeVisible();
    await expect.element(button("Call")).toBeDisabled();
    await expect.element(page.getByLabelText("Number to call")).toBeDisabled();
    await expect.element(page.getByLabelText("What should Bluebox do?")).toBeDisabled();
    await expect.element(voice).toBeDisabled();
    await looksRight();
  });

  // spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"
  test("a visitor copies their voice, talks with the copy, and is asked to sign up when the time is over", async () => {
    const story = 'spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"';
    const sound = new AudioContext();
    const tone = sound.createOscillator();
    tone.start();
    const microphone = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockImplementation(() => {
      const line = sound.createMediaStreamDestination();
      tone.connect(line);
      return Promise.resolve(line.stream);
    });
    const trial = page.getByRole("region", { name: "Try your own voice" });
    const sent = () => standIn.seen.filter((asked) => asked.startsWith("POST /api/cloud/demo"));
    const say = async (heard: string, answer: string) => {
      standIn.micHears = heard;
      standIn.copySays = answer;
      await button("Talk").click();
      await button("Send").click();
      await expect.element(trial.getByText(answer, { exact: false })).toBeVisible();
    };

    open("/try-your-voice");
    await expect.element(trial.getByText("I agree that Bluebox may copy my voice.", { exact: false })).toBeVisible();
    expect(container?.querySelector('button[data-quint="mayStartDemo"]')?.getAttribute("data-story")).toBe(story);
    await looksRight();
    microphone.mockRejectedValueOnce(new DOMException("No", "NotAllowedError"));
    await button("Record").click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Bluebox cannot hear you. Allow the microphone, then press again.");
    expect(sent()).toEqual([]);

    standIn.micHears = "Hello, this is me.";
    await button("Record").click();
    await button("Stop and copy my voice").click();
    await expect.element(page.getByRole("alert")).toHaveTextContent('Say "I agree that Bluebox may copy my voice." in the recording, then send it again.');
    expect(standIn.demoSecondsLeft).toBe(0);
    standIn.micHears = "I agree that Bluebox may copy my voice. And I keep talking.";
    await button("Record").click();
    await button("Stop and copy my voice").click();
    await expect.element(trial.getByText("Hey, what's up? Does this sound alright?", { exact: false })).toBeVisible();
    expect(page.getByLabelText("Your copy speaking").element().getAttribute("src")).toMatch(/^data:audio\/wav;base64,UklGR/);
    expect(container?.querySelector('button[data-quint="mayAnswerInDemo"]')?.getAttribute("data-story")).toBe(story);
    expect(standIn.demoSecondsLeft).toBe(120);

    await say("Do I really sound like this?", "You do. This is a copy of your voice.");
    await expect.element(trial.getByText("Do I really sound like this?", { exact: false })).toBeVisible();
    await expect.element(trial.getByText("About 80 seconds left.", { exact: false })).toBeVisible();
    expect(page.getByLabelText("Your copy speaking").element().getAttribute("src")).toMatch(/^data:audio\/wav;base64,UklGR/);
    await looksRight();
    await say("Tell me a secret.", "I have none.");
    await say("Goodbye then.", "See you on the phone.");
    await expect.element(trial.getByText("That was your voice", { exact: false })).toBeVisible();
    await expect.element(trial.getByText("The trial copy of your voice is deleted.", { exact: false })).toBeVisible();
    await expect.element(trial.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/sign-in?next=/voice");
    expect(container?.querySelector('button[data-quint="mayAnswerInDemo"]')).toBeNull();
    expect(sent()).toHaveLength(5);
    await looksRight();
    tone.stop();
    await sound.close();
  });

  test("a customer adds money, makes a link and a key, approves an agent, takes both away and stops", async () => {
    standIn.enter("ann@example.com");
    open("/billing?item=TopUp10");
    await expect.element(words("You can add minutes once you have a plan with a voice.")).toBeVisible();
    await expect.element(button("Pay $39")).toBeVisible();
    expect(page.getByRole("button", { name: /^Pay / }).elements().map((each) => each.textContent)).toEqual(["Pay $9", "Pay $19", "Pay $39"]);
    await looksRight();
    open("/billing?item=Studio");
    await button("Pay $39").click();
    await vi.waitFor(() => expect(left).toHaveLength(1));
    standIn.pay("cs_1");
    open("/billing?item=TopUp10");
    await button("Pay $10").click();
    await vi.waitFor(() => expect(left).toHaveLength(2));
    open("/billing?session=cs_2");
    await expect.element(words("Left to spend: $49")).toBeVisible();
    open("/billing?session=cs_2");
    await expect.element(words("Left to spend: $49")).toBeVisible();

    open("/account");
    await expect.element(words("Money added").first()).toBeVisible();
    await looksRight();
    await link("Keys and links").click();
    await page.getByLabelText("Name of the computer").fill("Desk Mac");
    await button("Make a link").click();
    const command = words(`~/.local/bin/bluebox connect BLUE-2600 --cloud ${window.location.origin}`);
    await expect.element(command).toBeVisible();
    await expect.element(words("Waiting for your computer")).toBeVisible();
    await expect.element(words("docker compose exec bluebox bluebox")).toBeVisible();
    await looksRight();

    standIn.connectComputer();
    await expect.element(page.getByText("Connected", { exact: true }), { timeout: 10_000 }).toBeVisible();
    await expect.element(page.getByText(/\/mcp\/lnk_/)).toBeVisible();
    expect(command.elements()).toHaveLength(0);
    await page.getByLabelText("Name of the computer").fill("Laptop");
    await button("Make a link").click();
    await expect.element(words("Your plan has one link, and you are using it.")).toBeVisible();
    open("/approve/ask_1");
    await expect.element(words("Let Travel helper use Desk Mac?")).toBeVisible();
    await expect.element(words("agent.example")).toBeVisible();
    await expect.element(words("Prepare calls, without dialing them, and see how those calls end, but only if you also allowed that")).toBeVisible();
    const rights = page.getByRole("region", { name: "Allow an agent" }).getByRole("list");
    for (const never of ["Call people for you, without asking you again", "Copy a voice", "Read your contacts"]) {
      await expect.element(rights.nth(1).getByText(never, { exact: true })).toBeVisible();
      expect(rights.nth(0).getByText(never).elements()).toHaveLength(0);
    }
    await looksRight();
    await button("Allow").click();
    await vi.waitFor(() => expect(left.at(-1)).toBe("https://agent.example/done?code=1"));

    open("/keys");
    await expect.element(page.getByText("Connected", { exact: true })).toBeVisible();
    await button("Remove the agent Travel helper").click();
    await looksRight();
    await button("Keep it").click();
    await button("Remove the agent Travel helper").click();
    await button("Yes, remove it").click();
    await expect.element(words("No agent is approved yet.")).toBeVisible();

    await expect.element(button("Move the link Desk Mac to another computer")).toBeVisible();

    await page.getByLabelText("Name of the key").fill("Laptop");
    await button("Make a key").click();
    await expect.element(page.getByText(NEW_KEY, { exact: true })).toBeVisible();
    await expect.element(words("~/.local/bin/bluebox key add")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/\/v1|\/tts|Cartesia/);
    await expect.element(words("we cannot show it again")).toBeVisible();
    await looksRight();
    open("/keys");
    await expect.element(words("ends in 9f27, never used")).toBeVisible();
    expect(page.getByText(NEW_KEY, { exact: true }).elements()).toHaveLength(0);
    await button("Remove the key Laptop").click();
    await button("Yes, remove it").click();
    await vi.waitFor(() => expect(page.getByText("Laptop", { exact: true }).elements()).toHaveLength(0));
    await button("Remove the link Desk Mac").click();
    await button("Yes, remove it").click();
    await vi.waitFor(() => expect(page.getByText("Desk Mac", { exact: true }).elements()).toHaveLength(0));

    open("/billing");
    expect(document.body.textContent).not.toMatch(/UTC/);
    await button("Pause my voice").click();
    await expect.element(words("Your voice is paused. Nothing runs and nothing is charged.")).toBeVisible();
    await looksRight();
    expect(standIn.wallet.stopped).toBe(true);
    await button("Unpause").click();
    await expect.element(button("Pause my voice")).toBeVisible();
    expect(standIn.wallet.stopped).toBe(false);
  });

  test("the owner stops everything, closes what is for sale, clears a note and holds one account", async () => {
    standIn.enter(OWNER);
    standIn.desk.attention = [
      { id: "pi_1:unclear", at: 1_798_300_000, what: "Payment pi_1 added nothing. Look at it in Stripe.", doneByHand: true },
      { id: "pi_2:OpenDispute", at: 1_798_300_000, what: "Payment pi_2 is disputed. Answer it in Stripe.", doneByHand: false },
    ];
    open("/account");
    await link("Owner page").click();
    await button("Stop everything").click();
    await expect.element(words("Everything is stopped.")).toBeVisible();
    await looksRight();
    await button("Let work go on").click();
    await expect.element(button("Stop everything")).toBeVisible();

    expect(page.getByRole("button", { name: /pi_2/ }).elements()).toHaveLength(0);
    await button("I took care of it: Payment pi_1 added nothing. Look at it in Stripe.").click();
    await vi.waitFor(() => expect(page.getByText(/pi_1/).elements()).toHaveLength(0));
    await expect.element(words("Payment pi_2 is disputed.")).toBeVisible();

    await button("Close links").click();
    await expect.element(button("Open links")).toBeVisible();
    await button("Close speaking").click();
    await expect.element(button("Open speaking")).toBeVisible();

    await page.getByLabelText("New daily limit for everybody, in dollars").fill("12.50");
    await page.getByRole("region", { name: "All customers" }).getByRole("button", { name: "Set the limit" }).click();
    await expect.element(words("$1.23 of $12.50")).toBeVisible();

    await button("Open free calls").click();
    await expect.element(button("Close free calls")).toBeVisible();
    await page.getByLabelText("New daily limit for free calls, in dollars").fill("5");
    await page.getByRole("region", { name: "Free calls" }).getByRole("button", { name: "Set the limit" }).click();
    await expect.element(words("$0 of $5")).toBeVisible();
    expect(standIn.desk.free.limit).toBe(5_000_000);

    await expect.element(words("No account is on hold.")).toBeVisible();
    await page.getByLabelText("Email of the account").fill("nobody@example.com");
    await button("Put on hold").click();
    await expect.element(words("No account has this email.")).toBeVisible();
    await page.getByLabelText("Email of the account").fill(OWNER);
    await button("Put on hold").click();
    await expect.element(words(`${OWNER} is on hold now.`)).toBeVisible();
    expect(standIn.wallet.frozen).toBe(true);
    expect(page.getByRole("list", { name: "On hold" }).getByRole("listitem").elements()).toHaveLength(1);
    await looksRight();
    await button(`Take ${OWNER} off hold`).click();
    await expect.element(words(`${OWNER} is not on hold now.`)).toBeVisible();
    await expect.element(words("No account is on hold.")).toBeVisible();
    expect(standIn.wallet.frozen).toBe(false);

    open("/plans");
    await expect.element(words("Nothing is for sale right now.")).toBeVisible();
    expect(page.getByRole("link", { name: /^Get / }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /^Pay / }).elements()).toHaveLength(0);
    open("/billing");
    await expect.element(words("Nothing is for sale right now.")).toBeVisible();
    expect(page.getByRole("button", { name: /^Pay / }).elements()).toHaveLength(0);
  });

  test.each(["/", "/plans", "/developers", "/run", "/terms", "/privacy", "/console", "/sign-in"])("%s can be read", async (path) => {
    open(path);
    await looksRight();
  });
});

describe("When something goes wrong", () => {
  beforeEach(() => page.viewport(1280, 900));

  test("a lost answer says so, never repeats the order by itself and leaves the button ready", async () => {
    standIn.enter("ann@example.com");
    open("/billing?item=Link");
    let orders = 0;
    lose = (request) => {
      if (!request.url.endsWith("/api/cloud/checkout")) return false;
      orders += 1;
      return true;
    };
    await button("Pay $5").click();
    await expect.element(words("we do not know if it worked")).toBeVisible();
    await expect.element(button("Pay $5")).toBeEnabled();
    expect(orders).toBe(1);
    expect(left).toEqual([]);
  });

  test("a second press while the first is under way sends nothing", async () => {
    standIn.enter("ann@example.com");
    const { promise: answered, resolve: answer } = Promise.withResolvers<boolean>();
    lose = (request) => (request.url.endsWith("/api/cloud/checkout") ? answered : false);
    open("/billing?item=Link");
    const pay = button("Pay $5");
    await expect.element(pay).toBeVisible();
    const element = pay.element() as HTMLButtonElement;
    element.click();
    await expect.element(pay).toBeDisabled();
    element.click();
    answer(false);
    await vi.waitFor(() => expect(left).toHaveLength(1));
    expect(standIn.seen.filter((seen) => seen === "POST /api/cloud/checkout")).toHaveLength(1);
  });

  test("an unknown payment is not called paid, and can be checked again", async () => {
    standIn.enter("ann@example.com");
    open("/billing?session=cs_someone_elses");
    await expect.element(words("We could not check this payment yet.")).toBeVisible();
    await button("Check again").click();
    await vi.waitFor(() =>
      expect(standIn.seen.filter((seen) => seen === "POST /api/cloud/checkout/arrived")).toHaveLength(2),
    );
    expect(standIn.wallet.left).toBe(0);
  });

  test("a disputed, held or overdrawn account says why nothing runs", async () => {
    standIn.enter("ann@example.com");
    const plan = { item: "Link", paidUntil: 0, ending: false, open: false } as const;
    standIn.wallet = { ...standIn.wallet, left: -5_000_000, frozen: true, disputed: true, plan };
    open("/billing");
    await expect.element(words("This plan is closed. Its payment was given back or is disputed.")).toBeVisible();
    await expect.element(words("A payment is disputed at your bank.")).toBeVisible();
    await expect.element(words("Left to spend: -$5")).toBeVisible();
    await expect.element(words("More was used than is paid for")).toBeVisible();
    await expect.element(words("You can buy again when this account is no longer on hold.")).toBeVisible();
    expect(page.getByRole("button", { name: /^Pay / }).elements()).toHaveLength(0);
    standIn.wallet = { ...standIn.wallet, left: 0, disputed: false };
    open("/account");
    await expect.element(words("This account is on hold.")).toBeVisible();
    await expect.element(link(SUPPORT)).toHaveAttribute("href", `mailto:${SUPPORT}`);
  });

  test("a stop by the owner is said on the account and billing pages, and gone when work goes on", async () => {
    standIn.enter("ann@example.com");
    for (const address of ["/account", "/billing"]) {
      standIn.desk.stopped = true;
      open(address);
      await expect.element(words("Work is stopped for everybody right now.")).toBeVisible();
      standIn.desk.stopped = false;
      open(address);
      await expect.element(words("You have no plan.")).toBeVisible();
      expect(words("Work is stopped for everybody").elements()).toHaveLength(0);
    }
  });

  test("long amounts of money stay apart on a narrow phone", async () => {
    standIn.enter("ann@example.com");
    standIn.wallet = { ...standIn.wallet, left: 24_939_370, usedToday: 60_630 };
    for (const width of [320, 360, 390, 1280]) {
      await page.viewport(width, 844);
      open("/account");
      const [left, used] = [page.getByText("$24.93937", { exact: true }), page.getByText("$0.06063", { exact: true })];
      await expect.element(left).toBeVisible();
      const drawn = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect();
      };
      const [a, b] = [drawn(left.element()), drawn(used.element())];
      expect(a.right < b.left || a.bottom <= b.top, `${String(width)}: ${String(a.right)} and ${String(b.left)}`).toBe(true);
    }
  });

  test("an old sign-in is told to sign in again before it makes a key or adds a passkey", async () => {
    standIn.signedIn = { ...standIn.enter("ann@example.com"), mayAddKeys: false };
    open("/account");
    await expect.element(words("A new passkey needs a sign-in from the last hour.")).toBeVisible();
    open("/keys");
    await expect.element(words("A new key needs a sign-in from the last hour.")).toBeVisible();
    expect(page.getByLabelText("Name of the key").elements()).toHaveLength(0);
    await link("Sign in again").click();
    await signIn("ann@example.com");
    await expect.element(page.getByLabelText("Name of the key")).toBeVisible();
    open("/account");
    await button("Sign out on every device").click();
    await vi.waitFor(() => expect(left.at(-1)).toBe(`${window.location.origin}/`));
    expect(standIn.signedIn).toBeNull();
    expect(standIn.seen).toContain("DELETE /api/cloud/sessions/all");
  });

  test("moving a link asks first, and shows the new command only until it is used", async () => {
    standIn.enter("ann@example.com");
    open("/billing?item=Link");
    await button("Pay $5").click();
    await vi.waitFor(() => expect(left).toHaveLength(1));
    standIn.pay("cs_1");
    open("/keys");
    await page.getByLabelText("Name of the computer").fill("Desk Mac");
    await button("Make a link").click();
    await expect.element(words("BLUE-2600")).toBeVisible();
    standIn.connectComputer();
    open("/keys");
    await button("Move the link Desk Mac to another computer").click();
    await expect.element(words("The computer connected now stops as soon as the new one connects.")).toBeVisible();
    expect(standIn.seen).not.toContain("POST /api/cloud/links/lnk_2/code");
    await button("Yes, show the command").click();
    await expect.element(words("BLUE-1971")).toBeVisible();
    standIn.connectComputer();
    await vi.waitFor(() => expect(words("BLUE-1971").elements()).toHaveLength(0), { timeout: 10_000 });
  });

  test("the owner sees that payments are tests and that no support address is set", async () => {
    standIn.enter(OWNER);
    standIn.desk = { ...standIn.desk, testPayments: true, supportEmail: null };
    open("/desk");
    await expect.element(words("Payments are tests. Only you can buy")).toBeVisible();
    await expect.element(words("Customers see no address to write to.")).toBeVisible();
    standIn.desk = { ...standIn.desk, testPayments: false, supportEmail: SUPPORT };
    open("/desk");
    await expect.element(button("Stop everything")).toBeVisible();
    expect(words("Payments are tests.").elements()).toHaveLength(0);
    expect(words("Customers see no address").elements()).toHaveLength(0);
  });

  test("each finished charge is shown once in words and exact dollars, and money set aside is not called a charge", async () => {
    const line = { at: 1_798_000_000, meter: null, units: 0, amount: 0, projectId: null } as const;
    standIn.enter("ann@example.com");
    standIn.wallet = {
      ...standIn.wallet,
      left: 4_962_980,
      held: 60_000,
      lines: [
        { ...line, kind: "hold", meter: "SpokenLetters", units: 2_000, amount: 60_000 },
        { ...line, kind: "setting" },
        { ...line, kind: "release" },
        { ...line, kind: "finish", meter: "SpokenLetters", units: 1_234, amount: 123_400 },
        { ...line, kind: "payment", amount: -5_000_000 },
        { ...line, kind: "payment", amount: 10_000_000 },
      ],
    };
    open("/account");
    await expect.element(words("$0.06 is set aside for work that is running now.")).toBeVisible();
    const charges = page.getByRole("region", { name: "Payments" }).getByRole("listitem").elements();
    expect(charges.map((item) => [item.firstChild?.firstChild?.textContent, item.lastChild?.textContent])).toEqual([
      ["A job did not finish. Nothing was charged", "$0.00"],
      ["Speaking, 1,234 letters", "-$0.1234"],
      ["Money taken back out", "-$5.00"],
      ["Money added", "$10.00"],
    ]);
  });

  test("a limit is read in exact cents, and one that is too high is refused", async () => {
    standIn.enter("ann@example.com");
    open("/billing");
    const limit = page.getByLabelText("New limit in dollars");
    await limit.fill("7.505");
    await button("Set the limit").click();
    await expect.element(words("Write an amount in dollars")).toBeVisible();
    await limit.fill("26");
    await button("Set the limit").click();
    await expect.element(words("Something in this request is missing or wrong.")).toBeVisible();
    await limit.fill("4.35");
    await button("Set the limit").click();
    await expect.element(words("Your limit is $4.35 a day.")).toBeVisible();
    expect(standIn.wallet.dayLimit).toBe(4_350_000);
  });

  test("a link in a sign-in address cannot send a person to another site", async () => {
    for (const next of ["https://evil.example/account", "//evil.example/account", "/\\evil.example", "javascript:alert(1)", "/console"]) {
      standIn.signedIn = null;
      open(`/sign-in?next=${encodeURIComponent(next)}`);
      await signIn("ann@example.com");
      await vi.waitFor(() => expect(left.at(-1)).toBe(`${window.location.origin}/dashboard`));
    }
  });

  test("an agent that wants to come back to a script is not followed", async () => {
    standIn.enter("ann@example.com");
    standIn.ask = { ...standIn.ask, returnsTo: "javascript:document.title='taken'" };
    open("/approve/ask_1");
    await button("Do not allow").click();
    await expect.element(words("We could not open the next page.")).toBeVisible();
    expect(left).toEqual([]);
    expect(document.title).not.toBe("taken");
  });

  test("a stranger does not see the owner page, and an unknown question shows nothing", async () => {
    standIn.enter("ann@example.com");
    open("/desk");
    await expect.element(words("There is nothing here.")).toBeVisible();
    open("/approve/ask_9");
    await expect.element(words("There is nothing here.")).toBeVisible();
  });
});

describe("Making and using a voice", () => {
  beforeEach(() => page.viewport(390, 844));

  test("the microphone is on only while it records, and a sign-in that ran out keeps the recording", async () => {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const target = context.createMediaStreamDestination();
    tone.connect(target);
    tone.start();
    const [track] = target.stream.getAudioTracks();
    const ask = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(target.stream);
    standIn.enter("ann@example.com");
    open("/voice");
    await expect.element(button("Start recording")).toBeVisible();
    expect(ask).not.toHaveBeenCalled();
    await button("Start recording").click();
    await expect.element(page.getByText("0:09", { exact: true }), { timeout: 15_000 }).toBeVisible();
    expect(track?.readyState).toBe("live");
    await looksRight();
    await button("Stop").click();
    await expect.element(words("Does this sound like you?")).toBeVisible();
    expect(track?.readyState).toBe("ended");
    await expect.element(page.getByRole("button", { name: /^Play my recording \(0:(?:09|1\d)\)$/ })).toBeVisible();
    await context.close();

    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText(OWN_VOICE).click();
    standIn.signedIn = null;
    await button("Make my voice").click();
    await expect.element(words("Your recording is still here. You don't need to read it again.")).toBeVisible();
    await signIn("ann@example.com");
    await expect.element(words("Does this sound like you?")).toBeVisible();
    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText(OWN_VOICE).click();
    await button("Make my voice").click();
    await expect.element(words("Here you are.")).toBeVisible();
    expect(ask).toHaveBeenCalledTimes(1);
    const [copy] = standIn.copies;
    const wav = new DataView(copy?.file ?? new ArrayBuffer(44));
    expect([wav.getUint16(20, true), wav.getUint16(22, true), wav.getUint32(24, true), wav.getUint16(34, true)]).toEqual([1, 1, CLOUD_LIMITS.speechSampleRate, 16]);
    expect(wav.byteLength).toBeGreaterThan(CLOUD_LIMITS.voiceClipLeastSeconds * CLOUD_LIMITS.speechSampleRate * 2);
  });

  test("a microphone that starts late is waited for, and the clock counts only what was recorded", async () => {
    const context = new AudioContext();
    await context.suspend();
    const tone = context.createOscillator();
    const target = context.createMediaStreamDestination();
    tone.connect(target);
    tone.start();
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(target.stream);
    standIn.enter("ann@example.com");
    open("/voice");
    await button("Start recording").click();
    await expect.element(words("One moment. Your microphone is starting.")).toBeVisible();
    const since = performance.now();
    await vi.waitFor(() => expect(performance.now() - since).toBeGreaterThan(2_500), { timeout: 5_000 });
    expect(words("Start reading.").elements()).toHaveLength(0);
    await expect.element(page.getByText("0:00", { exact: true })).toBeVisible();
    await looksRight();
    await context.resume();
    await expect.element(words("We are listening. Start reading.")).toBeVisible();
    await expect.element(page.getByText("0:01", { exact: true })).toBeVisible();
    await button("Start over").click();
    await context.close();
  });

  test.each([
    ["NotAllowedError", "Your browser is blocking the microphone."],
    ["NotFoundError", "We can't find a microphone."],
    ["NotReadableError", "Another app is using your microphone."],
  ])("a microphone that gives %s says what to do next", async (name, says) => {
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValue(new DOMException("no", name));
    standIn.enter("ann@example.com");
    open("/voice");
    await button("Start recording").click();
    await expect.element(words(says)).toBeVisible();
    await expect.element(button("Try again")).toBeEnabled();
    await looksRight();
  });

  test("a phone gets steps for a phone when the microphone is blocked", async () => {
    const real = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((query) => real(query === "(pointer: coarse)" ? "all" : query));
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValue(new DOMException("no", "NotAllowedError"));
    standIn.enter("ann@example.com");
    open("/voice");
    await button("Start recording").click();
    await expect.element(words("iPhone: Tap the button next to the web address")).toBeVisible();
    await expect.element(words("Android: Tap the icon next to the web address")).toBeVisible();
    await expect.element(words("Open it in Safari or Chrome instead.")).toBeVisible();
    expect(words("Click the icon").elements()).toHaveLength(0);
    await looksRight();
  });

  test("a recording that is too short or not a sound never leaves the browser", async () => {
    standIn.enter("ann@example.com");
    open("/voice");
    await chooseRecording(4);
    await expect.element(words("That was too short.")).toBeVisible();
    await button("Record again").click();
    await page.getByText("I want to record with another app").click();
    await page.getByLabelText(/^Read the same text out loud/).upload(new File(["not a sound"], "me.wav", { type: "audio/wav" }));
    await expect.element(words("We can't open this recording.")).toBeVisible();
    expect(standIn.copies).toHaveLength(0);
  });

  test("a sentence that was not heard is read again, and an old sentence is replaced by a new one", async () => {
    standIn.enter("ann@example.com");
    standIn.nextCopy = { refused: "VOICE_CHECK" };
    open("/voice");
    await copyMyVoice();
    await expect.element(words("We could not hear the sentence. Read it again, a little slower.")).toBeVisible();
    await looksRight();
    expect(link("ready voice").elements()).toHaveLength(0);
    await button("Record again").click();
    standIn.nextCopy = { refused: "VOICE_CHECK", check: "quiet" };
    await copyMyVoice();
    await expect.element(words("We could hardly hear you.")).toBeVisible();
    await expect.element(words("This is not your fault: some voices and accents are hard for this step.")).toBeVisible();
    await expect.element(link("ready voice")).toHaveAttribute("href", "/dashboard");
    await looksRight();
    await button("Record again").click();
    standIn.nextCopy = { refused: "NOT_FOUND", why: "This sentence cannot be used any more. Ask for a new one and record again." };
    await copyMyVoice();
    await expect.element(words("This sentence cannot be used any more.")).toBeVisible();
    expect(sentencesAsked()).toBe(1);
    await button("Record again").click();
    await vi.waitFor(() => expect(sentencesAsked()).toBe(2));
    await copyMyVoice();
    await expect.element(words("Here you are.")).toBeVisible();
    expect(new Set(standIn.copies.map(({ sentenceId }) => sentenceId)).size).toBe(2);
  });

  test("recording again before paying replaces the one voice, and only after the new recording is agreed to", async () => {
    standIn.enter("ann@example.com");
    const before = standIn.addVoice();
    open("/voice");
    await button("Not quite, record again").click();
    await chooseRecording(9);
    await page.getByRole("button", { name: RECORDING }).click();
    await expect.element(words("The new voice takes the place of My voice, as soon as it is made.")).toBeVisible();
    expect(standIn.voices).toEqual([before]);
    await page.getByLabelText(OWN_VOICE).click();
    standIn.nextCopy = { refused: "TOO_OFTEN", why: "3 voices were made for you today, and that is the most." };
    await button("Make my voice").click();
    await expect.element(words("3 voices were made for you today")).toBeVisible();
    expect(standIn.voices).toEqual([before]);
    await button("Make my voice").click();
    await expect.element(words("Here you are.")).toBeVisible();
    expect(standIn.voices).toHaveLength(1);
    expect(standIn.voices[0]?.id).not.toBe(before.id);
    expect(standIn.copies.map(({ replaces }) => replaces)).toEqual([before.id, before.id]);
    expect(standIn.seen.filter((seen) => seen.startsWith("DELETE"))).toEqual([]);
  });

  test("a plan with more voices lets a person add one with a name and choose it when typing", async () => {
    customer("Creator");
    standIn.addVoice();
    open("/voice");
    await button("Add another voice").click();
    await chooseRecording(9);
    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText("Name of this voice").fill("Radio voice");
    await page.getByLabelText(OWN_VOICE).click();
    await button("Make my voice").click();
    await expect.element(page.getByRole("heading", { name: "Radio voice" })).toBeVisible();
    const old = standIn.voices.find(({ name }) => name === "My voice");
    open("/create");
    await page.getByLabelText("Voice", { exact: true }).selectOptions("My voice");
    await page.getByLabelText("Your words").fill("Hello");
    await button("Speak it").click();
    await expect.element(link("Save the sound file")).toBeVisible();
    expect(standIn.spoken).toEqual([{ text: "Hello", voiceId: old?.id }]);
  });

  test("a text that is too long is not sent, and a sound that fails says what was charged", async () => {
    customer("Starter");
    standIn.addVoice();
    open("/create");
    const box = page.getByLabelText("Your words");
    await box.fill("a".repeat(2_001));
    await expect.element(words("That's a bit long. Keep it under 2,000 letters. You have 2,001.")).toBeVisible();
    await expect.element(button("Speak it")).toBeDisabled();
    await box.fill("Hello there");
    standIn.nextSound = { refused: "PROVIDER_FAILED" };
    await button("Speak it").click();
    await expect.element(words("That didn't work. Nothing was charged. Try again.")).toBeVisible();
    standIn.nextSound = "breaks";
    await button("Speak it").click();
    await expect.element(words("The sound broke off before its end. Nothing was charged for it. Try again.")).toBeVisible();
    expect(link("Save the sound file").elements()).toHaveLength(0);
    await expect.element(words("About 90 minutes left")).toBeVisible();
    expect(standIn.wallet.left).toBe(9_000_000);
    await button("Speak it").click();
    await expect.element(link("Save the sound file")).toBeVisible();
    expect(standIn.wallet.left).toBe(9_000_000 - 1_100);
    await expect.element(words("You have this sound already, below. If you speak it again, you pay again.")).toBeVisible();
    await box.fill("Hello you");
    await vi.waitFor(() => expect(words("You have this sound already").elements()).toHaveLength(0));
  });

  test("a sound that breaks off on the way says what was charged, gives what arrived, and warns before the same text is paid again", async () => {
    customer("Starter");
    standIn.addVoice();
    open("/create");
    const text = "Dear Grandma, ".repeat(60).trim();
    await page.getByLabelText("Your words").fill(text);
    standIn.nextSound = "breaks for the listener";
    await button("Speak it").click();
    await expect
      .element(words("The sound broke off before its end. $0.03 was charged for the part that was made. What arrived is below. If you speak this text again, you pay again."))
      .toBeVisible();
    await expect.element(words("Only the beginning. The rest did not arrive.")).toBeVisible();
    expect(link("Save the sound file").elements()).toHaveLength(1);
    expect(standIn.wallet.left).toBe(9_000_000 - 30_000);
    await looksRight();

    lose = async (request) => {
      if (!request.url.endsWith("/api/cloud/speak")) return false;
      await standIn.answer(request.clone());
      return true;
    };
    await button("Speak it").click();
    await expect.element(words("No sound arrived. $0.0839 was charged for the part that was made. If you speak this text again, you pay again.")).toBeVisible();
    expect(standIn.wallet.left).toBe(9_000_000 - 30_000 - 83_900);
    lose = () => false;
    expect(standIn.spoken).toHaveLength(2);
  });

  test("a cost that nobody can see yet is not called free, and a text that never left is", async () => {
    customer("Starter");
    standIn.addVoice();
    open("/create");
    await page.getByLabelText("Your words").fill("Hello there");
    lose = (request) => request.url.endsWith("/api/cloud/speak");
    await button("Speak it").click();
    await expect.element(words("We are looking up what it cost…")).toBeVisible();
    await expect.element(words("No sound arrived. Nothing was charged for it. Try again."), { timeout: 12_000 }).toBeVisible();
    lose = () => false;
    standIn.nextSound = "breaks and stays open";
    await button("Speak it").click();
    await expect
      .element(words("We can't see yet if it was charged. What arrived is below. If you speak this text again, you pay again."), { timeout: 12_000 })
      .toBeVisible();
    await expect.element(page.getByRole("link", { name: /^Look at your account/ })).toHaveAttribute("target", "_blank");
    expect(document.body.textContent).not.toContain("Nothing was charged");
  }, 40_000);

  test("a text is spoken and kept in a browser that cannot loop over a stream, such as Safari", async () => {
    const kept = [Symbol.asyncIterator, "values"].map((name) => [name, Object.getOwnPropertyDescriptor(ReadableStream.prototype, name)] as const);
    for (const [name] of kept) Reflect.deleteProperty(ReadableStream.prototype, name);
    try {
      expect(Symbol.asyncIterator in ReadableStream.prototype).toBe(false);
      customer("Starter");
      standIn.addVoice();
      open("/create");
      await page.getByLabelText("Your words").fill("Happy birthday, Grandma!");
      await button("Speak it").click();
      const save = link("Save the sound file");
      await expect.element(save).toBeVisible();
      expect((await saved(save.element() as HTMLAnchorElement)).size).toBeGreaterThan(CLOUD_LIMITS.speechSampleRate * 2);
      expect(page.getByRole("alert").elements()).toHaveLength(0);
      expect(standIn.wallet.left).toBe(9_000_000 - 2_400);
    } finally {
      for (const [name, how] of kept) if (how !== undefined) Object.defineProperty(ReadableStream.prototype, name, how);
    }
  });

  test("a sign-in that ended while sounds are not saved can be done beside them", async () => {
    customer("Starter");
    standIn.addVoice();
    open("/create");
    await page.getByLabelText("Your words").fill("Hello there");
    await button("Speak it").click();
    await expect.element(link("Save the sound file")).toBeVisible();
    const { signedIn } = standIn;
    standIn.signedIn = null;
    await button("Speak it").click();
    await expect.element(words("You are signed out. Nothing was charged, and your sounds are still here.")).toBeVisible();
    const again = page.getByRole("link", { name: /^Sign in \(opens/ });
    await expect.element(again).toHaveAttribute("target", "_blank");
    await expect.element(again).toHaveAttribute("href", "/sign-in?next=/create");
    await expect.element(link("Save the sound file")).toBeVisible();
    await looksRight();
    standIn.signedIn = signedIn;
    await page.getByLabelText("Your words").fill("Hello again");
    await button("Speak it").click();
    await vi.waitFor(() => expect(link("Save the sound file").elements()).toHaveLength(2));
    expect(page.getByRole("alert").elements()).toHaveLength(0);
  });

  test("two voices without a plan are each shown once, and the newest can still be deleted", async () => {
    standIn.enter("ann@example.com");
    const old = standIn.addVoice("Old voice");
    standIn.addVoice("Story voice");
    open("/voice");
    await expect.element(button("Hear yourself")).toBeVisible();
    expect(page.getByRole("heading", { level: 2 }).elements().map((each) => each.textContent)).toEqual(["Old voice"]);
    await button("Hear yourself").click();
    await expect.element(button("Stop")).toBeVisible();
    expect(button("Stop").elements()).toHaveLength(1);
    await looksRight();
    await button("Delete Story voice").click();
    await button("Yes, delete it").click();
    await expect.element(button("Delete my voice")).toBeVisible();
    expect(standIn.voices).toEqual([old]);
  });

  test("without a voice, a plan or minutes the typing page shows the one next step", async () => {
    standIn.enter("ann@example.com");
    open("/create");
    await expect.element(words("With a plan, a ready voice says anything you type.")).toBeVisible();
    await expect.element(link("See the plans")).toHaveAttribute("href", "/plans");
    expect(link("Make my voice").elements()).toHaveLength(0);
    await looksRight();
    standIn.ready = [];
    open("/create");
    await expect.element(words("There is no voice here yet")).toBeVisible();
    await expect.element(link("Make my voice")).toHaveAttribute("href", "/voice");
    await looksRight();
    standIn.addVoice();
    open("/create");
    await expect.element(words("Your voice is ready. With a plan it says anything you type.")).toBeVisible();
    await expect.element(link("See the plans")).toHaveAttribute("href", "/plans");
    customer("Starter");
    standIn.wallet = { ...standIn.wallet, left: 0 };
    open("/create");
    await expect.element(words("You've used all your minutes")).toBeVisible();
    await expect.element(link("Get more now")).toHaveAttribute("href", "/plans#more");
    await looksRight();
    open("/plans");
    await button("Add $10").click();
    await vi.waitFor(() => expect(left.at(-1)).toContain("/stand-in/stripe?session="));
    expect(page.getByRole("button", { name: /^Pay / }).elements()).toHaveLength(0);
  });

  test("words that are hard to say are changed for other ones with one press", async () => {
    standIn.enter("ann@example.com");
    standIn.nextCopy = { refused: "VOICE_CHECK" };
    open("/voice");
    await copyMyVoice();
    await expect.element(words("We could not hear the sentence.")).toBeVisible();
    expect(sentencesAsked()).toBe(1);
    await button("Give me other words").click();
    await vi.waitFor(() => expect(sentencesAsked()).toBe(2));
    await copyMyVoice();
    await expect.element(words("Here you are.")).toBeVisible();
    expect(new Set(standIn.copies.map(({ sentenceId }) => sentenceId)).size).toBe(2);
  });

  // spec/console/index.md, "Story: Type words and hear them in my voice / A ready voice can speak at once, and nobody has to make a voice first"
  test("a person without a voice of their own pays at once, picks a ready voice and types", async () => {
    standIn.enter("ann@example.com");
    open("/plans");
    await expect.element(button("Pay $9 and start")).toBeVisible();
    expect(link("Make my voice first").elements()).toHaveLength(0);
    await looksRight();
    customer("Starter");
    open("/create");
    await expect.element(words("Type it, pick a voice and listen.")).toBeVisible();
    await expect.element(words("Warm and friendly, an American woman")).toBeVisible();
    await looksRight();
    await page.getByLabelText("Voice", { exact: true }).selectOptions("Archie");
    await expect.element(words("Calm and steady, a British man")).toBeVisible();
    await page.getByLabelText("Your words").fill("Happy birthday, Grandma!");
    await button("Speak it").click();
    await expect.element(link("Save the sound file")).toBeVisible();
    expect(standIn.spoken).toEqual([{ text: "Happy birthday, Grandma!", voiceId: "ready_archie" }]);
  });

  test("copying that is closed says so, and offers no recording", async () => {
    standIn.enter("ann@example.com");
    standIn.sentenceRefused = { refused: "NOT_OPEN" };
    open("/voice");
    await expect.element(words("This is not open yet.")).toBeVisible();
    expect(button("Start recording").elements()).toHaveLength(0);
  });
});

describe("Hearing a voice", () => {
  beforeEach(() => page.viewport(390, 844));

  function listen(): { readonly presses: () => number; readonly keepsPlaying: () => Promise<void> } {
    const { mock } = vi.spyOn(HTMLMediaElement.prototype, "play");
    return {
      presses: () => mock.calls.length,
      keepsPlaying: () =>
        vi.waitFor(() => {
          const sound = mock.contexts.at(-1) as HTMLMediaElement | undefined;
          expect(sound?.paused).toBe(false);
          expect(sound?.currentTime).toBeGreaterThan(0.4);
        }),
    };
  }

  test("a person hears it as often as they like, before paying and with a plan", async () => {
    standIn.enter("ann@example.com");
    standIn.addVoice();
    const { presses, keepsPlaying } = listen();
    open("/voice");
    await button("Hear yourself").click();
    await keepsPlaying();
    await button("Stop").click();
    for (const round of [1, 2]) {
      const before = presses();
      await button("Hear it again").click();
      expect(presses(), String(round)).toBe(before + 1);
      await keepsPlaying();
      await expect.element(button("Stop")).toBeVisible();
      await button("Stop").click();
    }
    expect(page.getByRole("alert").elements()).toHaveLength(0);

    customer("Starter");
    open("/voice");
    for (const round of [1, 2]) {
      await button("Listen").click();
      await keepsPlaying();
      await button("Stop").click();
      await expect.element(button("Listen"), { message: String(round) }).toBeVisible();
    }
    expect(standIn.seen.filter((seen) => seen.endsWith("/preview"))).toHaveLength(1);
  });

  test("a sound that arrives late plays after the one press, and only a sound that played counts as heard", async () => {
    let inATap = false;
    const begins = () => (inATap = true);
    const ends = () => (inATap = false);
    window.addEventListener("click", begins, true);
    window.addEventListener("click", ends);
    const unlocked = new WeakSet<HTMLMediaElement>();
    const play = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "play")?.value as (this: HTMLMediaElement) => Promise<void>;
    const spy = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      if (inATap) unlocked.add(this);
      return unlocked.has(this) ? play.call(this) : Promise.reject(new DOMException("no tap", "NotAllowedError"));
    });
    try {
      standIn.enter("ann@example.com");
      standIn.addVoice();
      const { promise: late, resolve: arrive } = Promise.withResolvers<boolean>();
      lose = (request) => (request.url.endsWith("/preview") ? late : false);
      open("/voice");
      await button("Hear yourself").click();
      await expect.element(words("It plays by itself in a moment.")).toBeVisible();
      await expect.element(words("Still working on it. The first time can take half a minute."), { timeout: 12_000 }).toBeVisible();
      await looksRight();
      expect(link("Sounds like me. Go on").elements()).toHaveLength(0);
      arrive(false);
      await expect.element(button("Stop")).toBeVisible();
      await expect.element(link("Sounds like me. Go on")).toBeVisible();
      expect(page.getByRole("alert").elements()).toHaveLength(0);

      standIn.voices = [];
      standIn.addVoice();
      spy.mockRejectedValue(new DOMException("no", "NotAllowedError"));
      open("/voice");
      await button("Hear yourself").click();
      await expect.element(words("We could not play this.")).toBeVisible();
      expect(page.getByRole("link", { name: /Go on|See the plans/ }).elements()).toHaveLength(0);
    } finally {
      window.removeEventListener("click", begins, true);
      window.removeEventListener("click", ends);
    }
  }, 40_000);

  test("whoever heard it finds the plans again after coming back, also when the listens of the day are used up", async () => {
    standIn.enter("ann@example.com");
    standIn.addVoice();
    standIn.previewRefused = { refused: "TOO_OFTEN", why: "You heard this 10 times today, and that is the most. Try again after midnight UTC." };
    open("/voice");
    await button("Hear yourself").click();
    await expect.element(words("You heard this as often as we can play it in one day. Listen again tomorrow.")).toBeVisible();
    await expect.element(link("See the plans")).toHaveAttribute("href", "/plans");
    await looksRight();
    standIn.previewRefused = null;
    open("/voice");
    expect(link("See the plans").elements()).toHaveLength(0);
    await button("Hear yourself").click();
    await expect.element(link("Sounds like me. Go on")).toBeVisible();
    open("/voice");
    await expect.element(button("Hear it again")).toBeVisible();
    await expect.element(link("Sounds like me. Go on")).toHaveAttribute("href", "/plans");
  });
});

describe("Coming back", () => {
  beforeEach(() => page.viewport(375, 812));

  test.each([
    ["a second voice", "Add another voice", 2],
    ["the one voice, once more", "Not quite, record again", 1],
  ])("signing in again in the middle of %s goes on with the same recording", async (_, start, after) => {
    if (after === 2) customer("Creator");
    else standIn.enter("ann@example.com");
    const before = standIn.addVoice();
    open("/voice");
    await button(start).click();
    await chooseRecording(9);
    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText("Name of this voice").fill("Story voice");
    await page.getByLabelText(OWN_VOICE).click();
    const { wallet } = standIn;
    standIn.signedIn = null;
    await button("Make my voice").click();
    await expect.element(words("Your recording is still here. You don't need to read it again.")).toBeVisible();
    expect(standIn.voices).toEqual([before]);
    await signIn("ann@example.com");
    standIn.wallet = wallet;
    await expect.element(words("Does this sound like you?")).toBeVisible();
    expect(words("The new voice takes the place of My voice").elements()).toHaveLength(after === 2 ? 0 : 1);
    await expect.element(page.getByLabelText("Name of this voice")).toHaveValue("Story voice");
    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText(OWN_VOICE).click();
    expect(sentencesAsked()).toBe(1);
    await button("Make my voice").click();
    await vi.waitFor(() => expect(standIn.voices.map(({ name }) => name)).toEqual(after === 2 ? ["Story voice", "My voice"] : ["Story voice"]));
    expect(standIn.voices[0]?.id).not.toBe(before.id);
    expect(standIn.copies).toHaveLength(1);
  });

  test("a new sentence is asked for only when the kept recording is thrown away", async () => {
    standIn.enter("ann@example.com");
    open("/voice");
    await chooseRecording(9);
    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText(OWN_VOICE).click();
    standIn.signedIn = null;
    await button("Make my voice").click();
    await signIn("ann@example.com");
    await expect.element(words("Does this sound like you?")).toBeVisible();
    expect(sentencesAsked()).toBe(1);
    await button("Record again").click();
    await expect.element(words("My words are apple, river, seven.")).toBeVisible();
    expect(sentencesAsked()).toBe(2);
    await copyMyVoice();
    await expect.element(words("Here you are.")).toBeVisible();
    expect(sentencesAsked()).toBe(2);
  });

  test("a sentence that waited too long is replaced before the recording starts, and the page says why", async () => {
    standIn.enter("ann@example.com");
    const ask = vi.spyOn(navigator.mediaDevices, "getUserMedia");
    open("/voice");
    await expect.element(button("Start recording")).toBeVisible();
    const later = Date.now() + CLOUD_LIMITS.voiceSentenceSeconds * 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await button("Start recording").click();
    await expect.element(words("You waited a while, so the first sentence is a new one. Press the button again.")).toBeVisible();
    expect(sentencesAsked()).toBe(2);
    expect(ask).not.toHaveBeenCalled();
  });

  test("a code from the email can still be typed in after the page was loaded again, and is forgotten once used", async () => {
    open("/voice");
    await page.getByLabelText("Your email").fill("ann@example.com");
    await button("Send code").click();
    await expect.element(page.getByLabelText("Code from the email")).toBeVisible();
    open("/voice");
    await expect.element(words("ann@example.com")).toBeVisible();
    await page.getByLabelText("Code from the email").fill(RIGHT_CODE);
    await button("Sign in").click();
    await expect.element(words("Read this out loud")).toBeVisible();
    expect(sessionStorage).toHaveLength(0);
    standIn.signedIn = null;
    open("/voice");
    await expect.element(page.getByLabelText("Your email")).toBeVisible();
  });

  test("a new step starts at the top with its heading, and what we keep opens beside the recording", async () => {
    standIn.enter("ann@example.com");
    open("/voice");
    await expect.element(button("Start recording")).toBeVisible();
    window.scrollTo(0, 400);
    await chooseRecording(9);
    const heading = page.getByRole("heading", { level: 1, name: "Does this sound like you?" });
    await expect.element(heading).toHaveFocus();
    expect(window.scrollY).toBe(0);
    const read = page.getByRole("link", { name: /^What we keep about you/ });
    await expect.element(read).toHaveAttribute("target", "_blank");
    const leaving = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(leaving()).toBe(true);
    await button("Record again").click();
    await expect.element(page.getByRole("heading", { level: 1, name: "Read this out loud" })).toHaveFocus();
    expect(leaving()).toBe(false);
  });

  test.each([
    [375, 812],
    [667, 375],
    [320, 454],
  ])("making the voice, and a refusal, start at the top with their heading at %i by %i pixels", async (width, height) => {
    await page.viewport(width, height);
    standIn.enter("ann@example.com");
    open("/voice");
    await chooseRecording(9);
    await page.getByRole("button", { name: RECORDING }).click();
    await page.getByLabelText(OWN_VOICE).click();
    const atTheTop = async (name: string) => {
      await expect.element(page.getByRole("heading", { level: 1, name })).toHaveFocus();
      expect(window.scrollY).toBe(0);
    };
    for (const says of ["We could not hear the sentence.", "We could hardly hear you."]) {
      const { promise: late, resolve: arrive } = Promise.withResolvers<boolean>();
      lose = (request) => (request.url.endsWith("/api/cloud/voices") && request.method === "POST" ? late : false);
      standIn.nextCopy = says.includes("hardly") ? { refused: "VOICE_CHECK", check: "quiet" } : { refused: "VOICE_CHECK" };
      window.scrollTo(0, 400);
      await button("Make my voice").click();
      await atTheTop("Making your voice…");
      arrive(false);
      await atTheTop("That did not work");
      const refusal = page.getByRole("alert").element().getBoundingClientRect();
      expect([refusal.top >= 0, refusal.bottom <= height]).toEqual([true, true]);
      expect(words(says).elements()).toHaveLength(1);
      await looksRight();
      await button("Record again").click();
      await atTheTop("Read this out loud");
      await chooseRecording(9);
      await page.getByRole("button", { name: RECORDING }).click();
      await page.getByLabelText(OWN_VOICE).click();
    }
    lose = () => false;
    await button("Make my voice").click();
    await atTheTop("Here you are.");
  });

  test.each([
    [320, 454],
    [667, 375],
    [375, 553],
  ])("the first words to read are in sight when the recording starts at %i by %i pixels", async (width, height) => {
    await page.viewport(width, height);
    const context = new AudioContext();
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(context.createMediaStreamDestination().stream);
    standIn.enter("ann@example.com");
    open("/voice");
    await button("Start recording").click();
    const stop = button("Stop");
    await expect.element(stop).toBeVisible();
    const sentence = words("My words are apple, river, seven.").element();
    const bar = stop.element().closest(".sticky");
    const header = document.querySelector("header");
    const inSight = (bar?.getBoundingClientRect().top ?? 0) - Math.max(sentence.getBoundingClientRect().top, header?.getBoundingClientRect().bottom ?? 0);
    expect(inSight).toBeGreaterThan(60);
    expect(sentence.getBoundingClientRect().top).toBeGreaterThanOrEqual(header?.getBoundingClientRect().bottom ?? 0);
    await button("Start over").click();
    await context.close();
  });

  test("a blocked microphone is explained from the first word in a low window", async () => {
    await page.viewport(667, 375);
    const real = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((query) => real(query === "(pointer: coarse)" ? "all" : query));
    vi.spyOn(navigator.mediaDevices, "getUserMedia").mockRejectedValue(new DOMException("no", "NotAllowedError"));
    standIn.enter("ann@example.com");
    open("/voice");
    await button("Start recording").click();
    const first = words("We can't hear you yet. Your browser is blocking the microphone.");
    await expect.element(first).toBeVisible();
    const { top, bottom } = first.element().getBoundingClientRect();
    expect(top).toBeGreaterThanOrEqual(document.querySelector("header")?.getBoundingClientRect().bottom ?? 0);
    expect(bottom).toBeLessThan(375);
    await expect.element(button("Try again")).toBeEnabled();
  });

  test.each([
    { letters: "wide", size: "100%", widths: [320, 360, 375, 412], high: 66 },
    { letters: "usual", size: "130%", widths: [375, 412], high: 85 },
  ] as const)("the first row stays one row with $letters letters at $size", async ({ letters, size, widths, high }) => {
    const back = await useLetters(letters);
    document.documentElement.style.fontSize = size;
    const found: string[] = [];
    try {
      for (const email of ["", "ann@example.com", OWNER]) {
        standIn = new StandIn(window.location.origin);
        if (email !== "") standIn.enter(email);
        open("/plans");
        await expect.element(page.getByRole("link", { name: email === "" ? "Sign in" : "Account", exact: true })).toBeVisible();
        for (const width of widths) {
          await page.viewport(width, 812);
          const header = document.querySelector("header");
          const cut = Array.from(header?.querySelectorAll("nav a") ?? []).filter((each) => each.checkVisibility() && each.getBoundingClientRect().right > width);
          if (header === null || header.offsetHeight > high || cut.length > 0) found.push(`${email} at ${String(width)}: ${String(header?.offsetHeight)}`);
        }
      }
      expect(found).toEqual([]);
    } finally {
      document.documentElement.style.fontSize = "";
      back();
    }
  });

  test.each(["usual", "wide"] as const)("text that is twice as large does not push the pages sideways, with %s letters", async (letters) => {
    const back = await useLetters(letters);
    document.documentElement.style.fontSize = "200%";
    const found: string[] = [];
    try {
      for (const [address, heading] of [
        ["/", "Your voice, saying anything you type."],
        ["/run", "Run it yourself"],
        ["/plans", "Simple prices"],
        ["/voice", "Where should we save your voice?"],
        ["/calls", "Calls from your own phone"],
        ["/developers", "For developers"],
        ["/sign-in", "Sign up or sign in"],
        ["/terms", "Terms for the hosted service"],
        ["/privacy", "What we keep about you"],
        ["/voice", "Your voice"],
        ["/create", "What should you say?"],
        ["/plans", "Your plan and more"],
        ["/billing", "Billing"],
        ["/account", "Your account"],
        ["/keys", "Keys and links"],
      ] as const) {
        if (address === "/voice" && heading === "Your voice") {
          customer("Starter");
          standIn.addVoice();
        }
        open(address);
        await expect.element(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
        for (const width of [320, 375]) {
          await page.viewport(width, 812);
          const { scrollWidth, clientWidth } = document.documentElement;
          if (scrollWidth > clientWidth) found.push(`${address} at ${String(width)}: ${String(scrollWidth - clientWidth)}`);
        }
      }
      expect(found).toEqual([]);
    } finally {
      document.documentElement.style.fontSize = "";
      back();
    }
  });

  test("getting more minutes keeps the typed text and the sounds, and goes straight to the minutes", async () => {
    customer("Starter");
    standIn.addVoice();
    open("/create");
    await page.getByLabelText("Your words").fill("Dear Grandma");
    await expect.element(link("Get more")).not.toHaveAttribute("target");
    await button("Speak it").click();
    await expect.element(link("Save the sound file")).toBeVisible();
    await expect.element(page.getByRole("link", { name: /^Get more/ })).toHaveAttribute("target", "_blank");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    open("/plans#more");
    await expect.element(button("Add $10")).toBeVisible();
    await vi.waitFor(() => {
      const box = page.getByRole("region", { name: "More minutes" }).element().getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(64);
      expect(box.top).toBeLessThan(200);
    });
    open("/create");
    await expect.element(page.getByLabelText("Your words")).toHaveValue("Dear Grandma");
    open("/account");
    await button("Sign out").click();
    await vi.waitFor(() => expect(sessionStorage).toHaveLength(0));
  });

  test("minutes without a plan wait, and the page says so before and after paying", async () => {
    standIn.enter("ann@example.com");
    standIn.addVoice();
    standIn.wallet = { ...standIn.wallet, left: 25_000_000 };
    open("/create");
    await expect.element(words("You still have about 250 minutes. They wait for you and work again when you have a plan.")).toBeVisible();
    open("/plans");
    await expect.element(words("They work while you have a plan.")).toBeVisible();
    await page.getByText("Can I cancel?").click();
    await expect.element(words("Minutes you have left wait for you and work again when you have a plan.")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/UTC|web address|link to a Bluebox/);
  });

  test("a paused voice can be unpaused on the page where a person types", async () => {
    customer("Starter");
    standIn.addVoice();
    standIn.wallet = { ...standIn.wallet, stopped: true };
    open("/create");
    await button("Unpause").click();
    await vi.waitFor(() => expect(words("Your voice is paused.").elements()).toHaveLength(0));
    expect(standIn.wallet.stopped).toBe(false);
  });
});

describe("While no new people are taken", () => {
  test.each([
    { closed: "sign-ups", signupsOpen: false, speakingOpen: true },
    { closed: "speaking", signupsOpen: true, speakingOpen: false },
  ])("the pages say so when $closed is closed, and people with an account still get in", async ({ signupsOpen, speakingOpen }) => {
    await page.viewport(375, 812);
    standIn.signupsOpen = signupsOpen;
    standIn.desk = { ...standIn.desk, speakingOpen };
    open("/");
    await expect.element(words("We are not open for new people right now.")).toBeVisible();
    expect(page.getByRole("link", { name: "Make my voice" }).elements()).toHaveLength(0);
    await expect.element(page.getByRole("form", { name: "Get in line" })).toBeVisible();
    await looksRight();
    open("/plans");
    await expect.element(page.getByRole("form", { name: "Get in line" })).toBeVisible();
    expect(page.getByRole("link", { name: /^(?:Make my voice|Sign in to start)/ }).elements()).toHaveLength(0);
    await looksRight();
    open("/voice");
    await expect.element(page.getByRole("heading", { level: 1, name: "We are not open for new people right now" })).toBeVisible();
    await page.getByLabelText("Your email").fill("ann@example.com");
    await button("Send code").click();
    await expect.element(words("a code is on its way")).toBeVisible();
    expect(words("an email address without an account gets no code").elements()).toHaveLength(standIn.signupsOpen ? 0 : 1);
    await button("Use another email").click();
    await expect.element(standIn.signupsOpen ? page.getByLabelText("Your email") : words("we send you a code by email.")).toBeVisible();
    expect(words("If you are new").elements()).toHaveLength(0);
    await looksRight();
    standIn.enter("ann@example.com");
    open("/");
    await expect.element(link("Make my voice")).toBeVisible();
  });
});

describe("Coming in for the first time", () => {
  // spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An account opens only after one yes to being 18 and to the terms"
  test.each(SIZES)("one line to tick opens the account, on a screen of $width pixels in $scheme colors", async ({ width, height, scheme }) => {
    await page.viewport(width, height);
    await inColors(scheme);
    standIn.isNew = true;
    open("/sign-in");
    await signIn("new@example.com");
    await expect.element(words("One last thing")).toBeVisible();
    expect(standIn.signedIn).toBeNull();
    await button("Go on").click();
    await expect.element(words("Tick the line first.")).toBeVisible();
    await looksRight();
    await page.getByLabelText("I am 18 or older and I agree to the terms and the privacy page.").click();
    await button("Go on").click();
    await vi.waitFor(() => expect(standIn.signedIn?.email).toBe("new@example.com"));
    open("/account");
    await expect.element(words("you said that you are 18 or older and agree to the")).toBeVisible();
    await inColors("light");
  });

  test("not now goes back to the code, and nothing was opened", async () => {
    standIn.isNew = true;
    open("/sign-in");
    await signIn("new@example.com");
    await button("Not now").click();
    await expect.element(page.getByLabelText("Code from the email")).toBeVisible();
    expect(standIn.signedIn).toBeNull();
  });

  // spec/cloud/access.md, "Story: Open an account and keep my keys to myself / When no more sign-in mails go out, the page says so and shows the line"
  test.each([
    ["PeopleWithAnAccount", "we send no more codes to new addresses until"],
    ["Nobody", "Our mails do not go out right now"],
  ] as const)("says it when mails go to %s, before and after asking, and shows the line", async (goesTo, says) => {
    await page.viewport(375, 812);
    standIn.mailGoesTo = goesTo;
    open("/sign-in");
    await expect.element(words(says)).toBeVisible();
    await looksRight();
    standIn.mailGoesTo = "Everybody";
    open("/sign-in");
    expect(words(says).elements()).toHaveLength(0);
    standIn.mailGoesTo = goesTo;
    await page.getByLabelText("Your email").fill("new@example.com");
    await button("Send code").click();
    await expect.element(words(says)).toBeVisible();
    await expect.element(link("Get in line")).toHaveAttribute("href", "/line");
  });
});

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An address stands in line once, and only the owner lets somebody in while sign-ups are closed"
describe("The line", () => {
  test.each(SIZES)("keeps an address and says what happens with it, on a screen of $width pixels in $scheme colors", async ({ width, height, scheme }) => {
    await page.viewport(width, height);
    await inColors(scheme);
    standIn.signupsOpen = false;
    open("/line");
    await expect.element(words("We keep your email address for this and nothing else.")).toBeVisible();
    await looksRight();
    await page.getByLabelText("Your email").fill("ann@example.com");
    await button("Get in line").click();
    await expect.element(words("You are in line.")).toBeVisible();
    expect(standIn.inLine).toEqual(["ann@example.com"]);
    await looksRight();
    await inColors("light");
  });

  test("the link from the mail takes the address away after one press, and an old link offers a new one", async () => {
    await page.viewport(375, 812);
    open(`/line#leave=${LEAVE_TOKEN}`);
    await button("Take my address away").click();
    await expect.element(words("We forgot it.")).toBeVisible();
    open("/line#leave=an-old-link-from-a-mail");
    await button("Take my address away").click();
    await expect.element(words("This link does not work any more.")).toBeVisible();
    await page.getByLabelText("The address that is in line").fill("ann@example.com");
    await button("Send me the link").click();
    await expect.element(words("a mail with a link is on its way.")).toBeVisible();
    await looksRight();
  });

  test("is not there while everybody can come in", async () => {
    open("/line");
    await expect.element(words("There is no line")).toBeVisible();
    await expect.element(link("Open my account")).toHaveAttribute("href", "/sign-in");
  });
});

describe("The owner page", () => {
  test.each(SIZES)("lets people in, invites one, adds a number and deletes the voices of a held account, on a screen of $width pixels in $scheme colors", async ({ width, height, scheme }) => {
    await page.viewport(width, height);
    await inColors(scheme);
    standIn.enter(OWNER);
    standIn.desk = { ...standIn.desk, line: { waiting: 1_213, invited: 0, notMailedYet: 0 }, held: [{ email: "thief@example.com", voices: 2 }] };
    open("/desk");
    await expect.element(words("1,213 people are in line.")).toBeVisible();
    await button("Let the next 10 in").click();
    await expect.element(words("1,203 people are in line.")).toBeVisible();
    await page.getByLabelText("Invite somebody, also while sign-ups are closed").fill("friend@example.com");
    await button("Invite").click();
    await expect.element(words("friend@example.com can open an account now and gets one mail.")).toBeVisible();
    await page.getByLabelText("Phone number").fill("+1 415 555 0123");
    await button("Never call it again").click();
    await expect.element(words("Nobody's Bluebox calls this number any more.")).toBeVisible();
    expect(standIn.never).toEqual(["+1 415 555 0123"]);
    await button("Delete all 2 voices of thief@example.com").click();
    await looksRight();
    await button("Yes, delete").click();
    await expect.element(words("thief@example.com has no voice any more.")).toBeVisible();
    expect(standIn.desk.held).toEqual([{ email: "thief@example.com", voices: 0 }]);
    await looksRight();
    await inColors("light");
  });
});

describe("Passkeys", () => {
  test("a device adds one, signs in with it and takes it away", async () => {
    await page.viewport(1280, 900);
    await cdp().send("WebAuthn.enable");
    const { authenticatorId } = await cdp().send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    try {
      standIn.enter("ann@example.com");
      open("/account");
      await page.getByLabelText("Name of this device").fill("This laptop");
      await button("Switch it on").click();
      await expect.element(button("Remove the passkey This laptop")).toBeVisible();
      await button("Sign out").click();
      await vi.waitFor(() => expect(left.at(-1)).toBe(`${window.location.origin}/`));
      expect(standIn.signedIn).toBeNull();

      open("/sign-in");
      await button("Use my face or fingerprint").click();
      await vi.waitFor(() => expect(left.at(-1)).toBe(`${window.location.origin}/dashboard`));
      open("/account");
      await expect.element(words("Signed in as ann@example.com")).toBeVisible();
      await button("Remove the passkey This laptop").click();
      await button("Yes, remove it").click();
      await vi.waitFor(() => expect(standIn.signedIn?.passkeys).toEqual([]));
    } finally {
      await cdp().send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
      await cdp().send("WebAuthn.disable");
    }
  });
});

describe("On a person's own computer", () => {
  // spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
  test("the console shows the link on every tab, and switches it off after one question", async () => {
    await page.viewport(390, 844);
    let link: OwnLinkView | null = {
      address: "https://cloud.example.com/mcp/lnk_1",
      connected: true,
      allowed: ["VoiceRead", "VoiceSpeak", "PolicyRead"],
    };
    const sent: string[] = [];
    vi.mocked(fetch).mockImplementation((input, init) => {
      const path = new URL(input instanceof Request ? input.url : input, window.location.origin).pathname;
      if (path === "/api/console/action") {
        sent.push(typeof init?.body === "string" ? init.body : "");
        link = null;
      }
      return Promise.resolve(Response.json({ ...LIVE_SNAPSHOT, link }));
    });
    open("/console");
    const status = page.getByRole("region", { name: "Link to online agents" });
    const says = (text: string) => expect.element(status.getByText(text, { exact: false })).toBeVisible();
    await says("Online agents can reach this computer through a link");
    await says("https://cloud.example.com/mcp/lnk_1");
    await says("Allowed: see your list of voices; speak with your voices; read your safety settings and the numbers in them.");
    await looksRight();
    await button("Agent Pairing").click();
    await expect.element(status).toBeVisible();
    await button("Switch the link off").click();
    expect(sent).toEqual([]);
    await button("Yes, switch it off").click();
    await says("Link to online agents: off");
    expect(sent).toEqual(['{"action":"switchOffLink"}']);

    link = { address: "https://cloud.example.com/mcp/lnk_1", connected: false, allowed: ["VoiceRead"] };
    open("/console");
    await says("set up, but not connected right now");
  });

  test("a running Bluebox is never asked what is for sale, and nothing is sold", async () => {
    const asked: string[] = [];
    let link: OwnLinkView | null = null;
    vi.mocked(fetch).mockImplementation((input) => {
      asked.push(new URL(input instanceof Request ? input.url : input, window.location.origin).pathname);
      return Promise.resolve(Response.json({ service: "bluebox", link }));
    });
    vi.stubEnv("VITE_BLUEBOX_HOSTED_URL", "https://cloud.example.com");
    open("/plans");
    await expect.element(words("It sells nothing, and it calls us only when you link it or give it your key for calls.")).toBeVisible();
    link = { address: "https://cloud.example.com/mcp/lnk_1", connected: true, allowed: ["VoiceRead"] };
    open("/plans");
    await expect.element(words("It is linked to the hosted service, because you set that up.")).toBeVisible();
    expect(page.getByRole("link", { name: /^Get |hosted service/ }).elements()).toHaveLength(0);
    for (const address of ["/account", "/voice", "/create", "/keys"]) {
      open(address);
      await expect.element(words("There are no accounts here")).toBeVisible();
    }
    expect(new Set(asked)).toEqual(new Set(["/health", "/api/console/snapshot"]));
    vi.unstubAllEnvs();
  });
});
