import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Plans } from "@bluebox/core";
import { Effect } from "effect";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { cartesiaVars, startCartesia, type FakeCartesia } from "./fake-cartesia.ts";
import { BRAIN_SAYS, TOKENS_OUT, tokensIn } from "./fake-cerebras.ts";
import { INK, startEars, type FakeEars } from "./fake-ears.ts";
import { openOutside } from "./outside.ts";
import { ANN, microphoneOf } from "./speaks.ts";
import { OUTSIDE, OWNER, SERVICE, openTown, type Town } from "./town.ts";
import { listenerFor, oneDoor } from "./whole-call-ears.ts";
import { PretendHome, readRecording } from "./whole-call-home.ts";
import { BOOKED_ANSWER, OPENING_AT_LUIGIS, SCENES, thinkLike, type Scene } from "./whole-call-scenes.ts";

const { values: options } = parseArgs({ options: { pictures: { type: "string" }, only: { type: "string" } } });
const pictures = options.pictures === undefined ? undefined : path.resolve(options.pictures);
const only = options.only?.split(",");
const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };
const LIVE_BYTES_A_SECOND = 32_000;
const A_CALL_MS = 120_000;
const A_LOOK_MS = 800;
const MOST_LETTERS = 2_000;
const LETTER_MICROS = Plans.unitPriceMicros("SpokenLetters");
const THOUGHT_TOKENS = TOKENS_OUT - BRAIN_SAYS.split(" ").length;
const EMAIL = "ann@example.com";

const troubles: string[] = [];
const say = (text: string) => process.stdout.write(`${text}\n`);
const pause = (ms: number) => Effect.runPromise(Effect.sleep(`${ms} millis`));

async function until(what: string, ready: () => boolean | Promise<boolean>, mostMs = A_CALL_MS): Promise<void> {
  for (const end = performance.now() + mostMs; !(await ready()); await pause(50)) {
    if (performance.now() > end) throw new Error(`This never came: ${what}`);
  }
}

class Used {
  letters = 0;
  seconds = 0;
  liveBytes = 0;
  tokens = 0;

  micros(): number {
    return (
      Plans.chargeMicros("SpokenLetters", this.letters) + Plans.chargeMicros("HeardSeconds", this.seconds) + Plans.chargeMicros("ThoughtTokens", this.tokens)
    );
  }
}

class Screen {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    page.on("pageerror", (error) => troubles.push(`A page broke: ${error.message}`));
  }

  async press(name: string | RegExp): Promise<void> {
    const button = this.page.getByRole("button", { name, exact: typeof name === "string" }).first();
    await button.waitFor();
    await pause(A_LOOK_MS);
    await button.click();
  }

  async sees(...texts: readonly (string | RegExp)[]): Promise<void> {
    for (const text of texts) await this.page.getByText(text).first().waitFor();
  }

  async write(label: string, text: string): Promise<void> {
    await this.page.getByLabel(label, { exact: true }).fill(text);
  }

  async shoot(name: string): Promise<void> {
    if (pictures === undefined) return;
    await this.page.screenshot({ path: path.join(pictures, `${name}.png`), animations: "disabled" });
  }

  async shootBoth(name: string): Promise<void> {
    await this.shoot(name);
    await this.page.setViewportSize(NARROW);
    await this.shoot(`${name}-phone`);
    await this.page.setViewportSize(WIDE);
  }
}

async function newPerson(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: WIDE, colorScheme: "light", reducedMotion: "reduce", permissions: ["microphone"] });
  context.setDefaultTimeout(45_000);
  await context.route((url) => !["localhost", "127.0.0.1"].includes(url.hostname) && url.protocol.startsWith("http"), (route) => route.abort());
  return context;
}

async function signIn(screen: Screen, outside: Page, email: string): Promise<void> {
  await screen.write("Your email", email);
  await screen.press("Send code");
  await screen.page.getByLabel("Code from the email").waitFor();
  await outside.goto(OUTSIDE);
  const letter = await outside.getByRole("region", { name: "Letters" }).locator("pre").first().textContent();
  await screen.write("Code from the email", /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(letter ?? "")?.[0] ?? "");
  await screen.press("Sign in");
  await screen.page.getByRole("checkbox", { name: /^I am 18 or older and I agree/ }).check();
  await screen.press("Go on");
}

async function openTheDoors(browser: Browser): Promise<void> {
  const context = await newPerson(browser);
  const owner = new Screen(await context.newPage());
  await owner.page.goto(`${SERVICE}/desk`);
  await owner.page.getByRole("main").getByRole("link", { name: "Sign in", exact: true }).click();
  await signIn(owner, await context.newPage(), OWNER);
  for (const door of ["sign-ups", "speaking", "listening"]) {
    await owner.press(`Open ${door}`);
    await owner.page.getByRole("button", { name: `Close ${door}`, exact: true }).waitFor();
  }
  await context.close();
}

async function signUpAndPay(screen: Screen, outside: Page): Promise<void> {
  await screen.page.goto(`${SERVICE}/voice`);
  await screen.page.getByLabel("Your email").waitFor();
  await screen.shoot("01-sign-up");
  await signIn(screen, outside, EMAIL);
  await screen.sees("Read this out loud");
  await screen.shoot("02-voice");
  await screen.press("Start recording");
  await pause(10_000);
  await screen.press(/^Stop/);
  await screen.sees("Does this sound like you?");
  await screen.page.getByRole("button", { name: /^Play my recording/ }).click();
  await screen.page.getByRole("checkbox").check();
  await screen.press("Make my voice");
  await screen.sees("Here you are.");
  await screen.press("Hear yourself");
  await screen.page.getByRole("link", { name: "Sounds like me. Go on", exact: true }).click();
  await screen.sees("Keep your voice");
  await screen.shoot("03-plans");
  await screen.press("Pay $9 and start");
  await screen.shoot("04-pretend-payment");
  await screen.press("Pay with a pretend card");
  await screen.sees("You're in.");
  await screen.shoot("05-paid");
}

async function askFor(screen: Screen, { who, what }: Scene): Promise<void> {
  await screen.sees("Who should Bluebox call, and what for?");
  await screen.page.getByRole("textbox", { name: "Who" }).fill(who);
  await screen.page.getByRole("textbox", { name: "What" }).fill(what);
}

async function connectTheMac(screen: Screen, context: BrowserContext, home: PretendHome): Promise<void> {
  await screen.sees("Get your Mac ready", "Your call is waiting");
  await screen.shootBoth("07-connect");
  const opened = context.waitForEvent("page");
  await screen.press("Connect this Mac");
  const question = new Screen(await opened);
  await question.sees("Is this your Mac?");
  await question.shoot("08-is-this-your-mac");
  const word = await question.page.locator("p.tracking-widest").textContent();
  await screen.page.getByRole("status").getByText(word ?? "", { exact: true }).waitFor();
  await question.press("Yes, this is my Mac");
  await question.page.waitForURL(`${home.address}/api/console/signed-in*`);
  await question.shoot("09-connected");
  await question.page.close();
  await screen.page.bringToFront();
  await screen.press("I did that");
}

async function main(town: Town, cartesia: FakeCartesia, ink: FakeEars, used: Used, home: PretendHome, browser: Browser): Promise<void> {
  let scene: Scene = SCENES.table;
  let isReading = true;
  town.speech.hear(({ audio = "" }) => {
    if (isReading) return town.reading();
    const wav = Buffer.from(String(audio), "base64");
    const { samples, rate } = readRecording(wav);
    used.seconds += Math.ceil(samples.length / rate);
    return home.wordsIn(samples, rate);
  });
  let thoughts: string[] = [];
  town.brain.say((messages) => {
    const says = thinkLike(scene, (heard) => troubles.push(`${scene.name}: the brain was asked about words nobody planned: ${heard}`))(messages);
    thoughts.push(`${messages.at(-1)?.content ?? ""} -> ${says}`);
    used.tokens += tokensIn(messages) + THOUGHT_TOKENS + says.split(" ").length;
    return says;
  });

  await openTheDoors(browser);
  const context = await newPerson(browser);
  const screen = new Screen(await context.newPage());
  const outside = await context.newPage();
  await signUpAndPay(screen, outside);
  isReading = false;
  say("ann signed up, copied her voice and paid nine pretend dollars");
  cartesia.speakInFull();
  const spokenBefore = cartesia.spoken.length;

  await home.wake();
  await screen.page.goto(`${home.address}/call#key=${home.read("bluebox/console-key")}`);

  const left = async (): Promise<number> => {
    const answer = await fetch(`${SERVICE}/v1/left`, { headers: { authorization: `Bearer ${home.key()}` } });
    return ((await answer.json()) as { readonly left_micros: number }).left_micros;
  };
  const speakFor = async (letters: number): Promise<number> => {
    const answer = await fetch(`${SERVICE}/tts/bytes`, {
      method: "POST",
      headers: { authorization: `Bearer ${home.key()}`, "content-type": "application/json" },
      body: JSON.stringify({
        transcript: "a".repeat(letters),
        voice: { mode: "id", id: await theVoice() },
        output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 },
      }),
    });
    await answer.arrayBuffer();
    return answer.status;
  };
  const theVoice = async (): Promise<string> => {
    const answer = await fetch(`${SERVICE}/v1/voices`, { headers: { authorization: `Bearer ${home.key()}` } });
    return ((await answer.json()) as { readonly data: readonly { readonly id: string }[] }).data[0]?.id ?? "";
  };
  const spendAllBut = async (micros: number): Promise<void> => {
    cartesia.speakInFull(false);
    for (let have = await left(); have - micros >= LETTER_MICROS; have = await left()) {
      const letters = Math.min(MOST_LETTERS, Math.floor((have - micros) / LETTER_MICROS));
      const status = await speakFor(letters);
      if (status !== 200) throw new Error(`Spending ${String(letters)} letters was refused with ${String(status)}`);
    }
    cartesia.speakInFull();
  };

  const billIsRight = async (name: string): Promise<void> => {
    used.letters = cartesia.spoken.slice(spokenBefore).reduce((sum, { transcript }) => sum + String(transcript).length, 0);
    const least = Plans.creditMicros("Starter") - used.micros() - Plans.chargeMicros("HeardSeconds", Math.ceil(used.liveBytes / LIVE_BYTES_A_SECOND));
    const most = Plans.chargeMicros("HeardSeconds", ink.opened.length);
    const isRight = (have: number) => have <= least && have >= least - most;
    await until(`the bill of ${name}`, async () => isRight(await left()), 15_000).catch(async () => {
      throw new Error(`The bill is wrong after ${name}: ${String(await left())} are left and not ${String(least)} (${JSON.stringify(used)}, ${String(ink.opened.length)} live lines)`);
    });
  };

  const goAndTalk = async (next: Scene): Promise<void> => {
    scene = next;
    home.letNextCallGo(next.otherSide);
    await askFor(screen, next);
    if (next === SCENES.table) await screen.shootBoth("06-who-and-what");
    await screen.press("Go");
  };

  const over = async (name: string): Promise<void> => {
    await until("the line is closed", () => !home.lineIsOpen());
    await screen.page.getByText("The call is over.").waitFor();
    await screen.page.getByRole("button", { name: "Done", exact: true }).waitFor();
    await screen.shootBoth(name);
  };

  const said = () => screen.page.locator("main").innerText();

  const plays: Readonly<Record<keyof typeof SCENES, () => Promise<void>>> = {
    table: async () => {
      await goAndTalk(SCENES.table);
      await connectTheMac(screen, context, home);
      await screen.sees("Everything is ready");
      await screen.shoot("10-everything-is-ready");
      await screen.press("Go");
      await screen.sees("Which one?");
      await screen.shootBoth("11-which-one");
      await screen.press(/12 Main Street/);
      await screen.sees(/^Calling in \d second/);
      await screen.shootBoth("12-calling-in-3-seconds");
      await screen.sees("Ringing…");
      await screen.shoot("13-ringing");
      await screen.sees("A menu: pressed 2");
      await screen.shoot("14-pressed-2");
      await screen.sees("On hold");
      await screen.shootBoth("15-on-hold");
      await screen.sees(OPENING_AT_LUIGIS);
      await screen.shoot("16-somebody-is-there");
      await screen.sees(/seven thirty\.$/);
      await screen.shoot("17-the-answer");
      await over("18-got-it");
      const answer = await said();
      assert.match(answer, /Got it/);
      assert.match(answer, BOOKED_ANSWER);
      assert.match(answer, /“.*a table for four on Friday at seven thirty.*”\s+That is what they said/);
      const events = home.events();
      assert.deepEqual(events.filter((event) => /key|music|picks|pressed/.test(event)), ["call pressed", "picks up", "heard the key 2", "music", "end pressed"]);
      assert.ok(events.includes("dialed +19375550111"), "Another number was dialed");
    },
    nobody: async () => {
      await goAndTalk(SCENES.nobody);
      await screen.sees("Ringing…");
      await screen.shoot("20-nobody-ringing");
      await over("21-nobody-picked-up");
      assert.match(await said(), /Nobody picked up/);
      assert.ok(home.events().includes("rang out"));
    },
    voicemail: async () => {
      await goAndTalk(SCENES.voicemail);
      await screen.sees("A mailbox answers");
      await screen.shoot("30-voicemail");
      await over("31-left-a-message");
      assert.match(await said(), /Nobody picked up[\s\S]*Left a message/);
      assert.ok(home.events().includes("heard Bluebox talk"), "No message was left");
    },
    no: async () => {
      await goAndTalk(SCENES.no);
      await screen.sees("On Friday we are closed all day.");
      await screen.shoot("40-they-say-no");
      await over("41-they-said-no");
      const answer = await said();
      assert.match(answer, /They said no/);
      assert.match(answer, /They are closed on Friday.* and full this week\./);
    },
    hangUp: async () => {
      await goAndTalk(SCENES.hangUp);
      await screen.sees(/look in the book/);
      await screen.shoot("50-in-the-middle");
      const pressedAt = performance.now();
      await screen.press("Hang up");
      await until("the line is closed", () => !home.lineIsOpen(), 15_000);
      say(`the line was closed ${String(Math.round(performance.now() - pressedAt))} ms after Hang up`);
      await over("51-you-hung-up");
      assert.match(await said(), /You hung up/);
      assert.ok(home.events().includes("end pressed"));
    },
    voiceBreaks: async () => {
      await goAndTalk(SCENES.voiceBreaks);
      await screen.sees(/Do you have an appointment on Friday at 10\?/);
      cartesia.feel("refuses");
      await screen.sees("Which name should I write down for you?");
      await screen.shoot("60-the-voice-breaks");
      await over("61-the-call-broke-off");
      cartesia.feel("well");
      assert.match(await said(), /The call broke off/);
      const heard = home.events().filter((event) => event === "heard Bluebox talk").length;
      assert.ok(heard >= 3, `Somebody was left in silence, Bluebox was heard ${String(heard)} times`);
    },
    noMoney: async () => {
      await spendAllBut(300_000);
      await goAndTalk(SCENES.noMoney);
      await until("the first words", () => home.events().includes("heard Bluebox talk"));
      await spendAllBut(0);
      await screen.sees("Which name should I write down for you?").catch(() => undefined);
      await screen.shoot("70-the-money-runs-out");
      await over("71-your-minutes-ran-out");
      assert.match(await said(), /Your minutes ran out/);
      const heard = home.events().filter((event) => event === "heard Bluebox talk").length;
      assert.ok(heard >= 2, "Bluebox hung up without a goodbye");
    },
  };

  let isFirst = true;
  for (const [name, play] of Object.entries(plays)) {
    if (only !== undefined && !isFirst && !only.includes(name)) continue;
    const from = performance.now();
    thoughts = [];
    try {
      if (!isFirst) await screen.press("Done");
      await play();
      await billIsRight(name);
      say(`${name}: right, ${String(Math.round((performance.now() - from) / 1000))} s, ${String(Math.round(used.micros() / 100) / 100)} cents used so far`);
    } catch (cause) {
      const text = await screen.page.locator("body").innerText({ timeout: 5_000 }).catch(() => "This page cannot be read.");
      const words = cause instanceof Error ? cause.message : String(cause);
      troubles.push([`${name}: ${words}`, `The page: ${text.slice(0, 1_500)}`, `The line: ${home.events().join(" | ")}`, `The brain: ${thoughts.join("\n  ")}`, `The program: ${home.output.slice(-3_000)}`].join("\n"));
      say(`${name}: WRONG, ${words.split("\n")[0] ?? ""}`);
      await screen.shoot(`wrong-${name}`).catch(() => undefined);
      cartesia.feel("well");
      home.closeTheLine();
      await pause(8_000);
      await screen.page.goto(`${home.address}/call`);
      if (isFirst) throw cause;
      await screen.page.getByRole("button", { name: "Done", exact: true }).waitFor({ timeout: 3_000 }).catch(() => undefined);
    }
    isFirst = false;
  }

  const money = await left();
  await screen.page.goto(`${SERVICE}/account`);
  await screen.sees(money > 0 ? `About ${String(Plans.aboutMinutes(money))} minute` : "Nothing");
  await screen.shootBoth("80-the-bill");
  await screen.page.goto(`${home.address}/call/more`);
  await screen.sees("More");
  await screen.shoot("81-more");
  assert.equal(home.read("refused"), "", "The program asked for a real program of macOS");
}

if (pictures !== undefined) fs.mkdirSync(pictures, { recursive: true });
const { CHROME: installed } = process.env;
const browser = await chromium.launch({
  ...(installed === undefined ? {} : { executablePath: installed }),
  args: [...microphoneOf(ANN), "--autoplay-policy=no-user-gesture-required"],
});
const cartesia = await startCartesia();
const home = new PretendHome();
const used = new Used();
const ink = await startEars(
  INK,
  listenerFor(
    (samples, rate) => home.wordsIn(samples, rate),
    (bytes) => (used.liveBytes += bytes),
  ),
);
if (process.env.PRETEND_EARS === "pieces") ink.feel("are full");
const door = await oneDoor(cartesia.url, ink.url);
try {
  const town = await openTown({ ...cartesiaVars(cartesia), CLOUD_VOICE_API: door.url });
  const outside = await openOutside(town);
  try {
    await main(town, cartesia, ink, used, home, browser);
  } catch (cause) {
    troubles.push(cause instanceof Error ? (cause.stack ?? cause.message) : String(cause));
    for (const page of browser.contexts().flatMap((context) => context.pages())) {
      troubles.push(`${page.url()}: ${(await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "not to be read")).slice(0, 1_000)}`);
    }
  } finally {
    await home.sleep();
    await outside.close();
    await town.close();
  }
} finally {
  await browser.close();
  await Promise.all([door.close(), ink.close(), cartesia.close()]);
}
if (troubles.length > 0) {
  process.stderr.write(`${troubles.join("\n\n")}\n`);
  process.exitCode = 1;
} else {
  say("The whole call works.");
}
