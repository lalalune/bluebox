import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Effect } from "effect";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { BRAIN_SAYS } from "./fake-cerebras.ts";
import { SOUND_BYTES } from "./fake-speech.ts";
import { openOutside } from "./outside.ts";
import { ANN, microphoneOf } from "./speaks.ts";
import { OUTSIDE, OWNER, SERVICE, openTown, type Town } from "./town.ts";

const { values: options } = parseArgs({ options: { pictures: { type: "string" } } });
const pictures = options.pictures === undefined ? undefined : path.resolve(options.pictures);
const VIEWS = [
  { width: 1280, height: 900, scheme: "light" },
  { width: 1280, height: 900, scheme: "dark" },
  { width: 390, height: 844, scheme: "light" },
  { width: 390, height: 844, scheme: "dark" },
] as const;

const PAGE_SIZE = `(({ scrollWidth, clientWidth, scrollHeight }) =>
  ({ tooWide: scrollWidth - clientWidth, tall: scrollHeight }))(document.documentElement)`;

interface Size {
  readonly tooWide: number;
  readonly tall: number;
}

function say(text: string): void {
  process.stdout.write(`${text}\n`);
}

class Someone {
  readonly page: Page;
  readonly outside: Page;
  readonly #name: string;
  readonly #troubles: string[];

  constructor(name: string, page: Page, outside: Page, troubles: string[]) {
    this.#name = name;
    this.page = page;
    this.outside = outside;
    this.#troubles = troubles;
    page.on("pageerror", (error) => troubles.push(`${name}: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) troubles.push(`${name}: ${message.text()}`);
    });
  }

  async open(address: string): Promise<void> {
    await this.page.goto(`${SERVICE}${address}`);
  }

  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  async press(...names: readonly string[]): Promise<void> {
    for (const name of names) await this.button(name).click();
  }

  async follow(name: string): Promise<void> {
    await this.page.getByRole("link", { name, exact: true }).click();
  }

  async sees(...texts: readonly (string | RegExp)[]): Promise<void> {
    for (const text of texts) await this.page.getByText(text).first().waitFor();
  }

  async write(label: string, text: string): Promise<void> {
    await this.page.getByLabel(label, { exact: true }).fill(text);
  }

  async shoot(screen: string): Promise<void> {
    if (pictures === undefined) return;
    await this.page.getByText(/^Loading/).first().waitFor({ state: "detached" });
    for (const { width, height, scheme } of VIEWS) {
      await this.page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await this.page.setViewportSize({ width, height });
      const { tooWide, tall } = await this.page.evaluate<Size>(PAGE_SIZE);
      if (tooWide > 0) this.#troubles.push(`${this.#name}: ${screen} is ${String(tooWide)} pixels too wide at ${String(width)}`);
      await this.page.setViewportSize({ width, height: Math.max(height, tall) });
      const file = path.join(pictures, `bluebox-${screen}-${String(width)}-${scheme}.png`);
      await this.page.screenshot({ path: file, animations: "disabled" });
    }
    await this.page.emulateMedia({ colorScheme: "light" });
    await this.page.setViewportSize({ width: 1280, height: 900 });
  }

  async makeVoice(): Promise<void> {
    await this.sees("Read this out loud");
    await this.shoot("voice-read");
    await this.press("Start recording");
    await Effect.runPromise(Effect.sleep("10 seconds"));
    await this.page.getByRole("button", { name: /^Stop/ }).click();
    await this.sees("Does this sound like you?");
    await this.page.getByRole("button", { name: /^Play my recording/ }).click();
    await this.page.getByRole("checkbox").check();
    await this.shoot("voice-check");
    await this.press("Make my voice");
    await this.sees("Here you are.");
  }

  async signIn(email: string): Promise<void> {
    await this.write("Your email", email);
    await this.press("Send code");
    await this.page.getByLabel("Code from the email").waitFor();
    await this.outside.goto(OUTSIDE);
    const letter = await this.outside.getByRole("region", { name: "Letters" }).locator("pre").first().textContent();
    await this.write("Code from the email", /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(letter ?? "")?.[0] ?? "");
    await this.press("Sign in");
    await this.agree();
  }

  async agree(): Promise<void> {
    const line = this.page.getByRole("checkbox", { name: /^I am 18 or older and I agree/ });
    const isAsked = await line.waitFor({ timeout: 5_000 }).then(
      () => true,
      () => false,
    );
    if (!isAsked) return;
    await this.shoot("one-yes");
    await line.check();
    await this.press("Go on");
  }

  async payAtStripe(): Promise<void> {
    await this.press("Pay with a pretend card");
    await this.sees("Thank you.");
  }

  async buy(button: string): Promise<void> {
    await this.press(button);
    await this.payAtStripe();
  }
}

async function someone(browser: Browser, name: string, troubles: string[]): Promise<Someone> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light", permissions: ["microphone"] });
  context.setDefaultTimeout(30_000);
  return new Someone(name, await context.newPage(), await context.newPage(), troubles);
}

async function walk(town: Town, browser: Browser, troubles: string[]): Promise<void> {
  const owner = await someone(browser, "owner", troubles);
  const ann = await someone(browser, "ann", troubles);
  const ben = await someone(browser, "ben", troubles);

  for (const [screen, address] of Object.entries({
    start: "/",
    run: "/run",
    developers: "/developers",
    calls: "/calls",
    terms: "/terms",
    privacy: "/privacy",
    console: "/console",
    "plans-closed": "/plans",
  })) {
    await ann.open(address);
    await ann.page.getByRole("heading").first().waitFor();
    if (screen === "plans-closed") await ann.sees("Nothing is for sale right now.");
    await ann.shoot(screen);
  }
  await ann.open("/sign-in");
  await ann.sees("New accounts are closed for now.");
  await ann.shoot("sign-in-closed");
  await ann.write("Your email", "ann@example.com");
  await ann.press("Send code");
  await ann.page.getByLabel("Code from the email").waitFor();
  assert.equal(town.mail.letters.length, 0);
  say("closed: nothing is for sale, and a stranger gets no code");

  await owner.open("/desk");
  await owner.page.getByRole("main").getByRole("link", { name: "Sign in", exact: true }).click();
  await owner.signIn(OWNER);
  await owner.sees("Owner page");
  await owner.shoot("desk-closed");
  for (const door of ["sign-ups", "links", "speaking", "listening"]) {
    await owner.press(`Open ${door}`);
    await owner.button(`Close ${door}`).waitFor();
  }
  say("owner: signed in with an emailed code and opened sign-ups, links, speaking and listening");

  await ann.open("/voice");
  await ann.press("Use another email");
  await ann.page.getByLabel("Your email").waitFor();
  await ann.shoot("voice-sign-in");
  await ann.signIn("ann@example.com");
  await ann.makeVoice();
  await ann.press("Hear yourself");
  await ann.shoot("voice-hear");
  await ann.follow("Sounds like me. Go on");
  await ann.sees("Keep your voice");
  await ann.shoot("plans");
  await ann.buy("Pay $9 and start");
  await ann.sees("You're in.");
  await ann.shoot("billing-paid");
  say("ann: signed in, read the sentence, heard her own voice before paying, and bought Starter; every Stripe message came twice at once and counted once");

  await ann.follow("Type something");
  await ann.write("Your words", `${"Happy birthday, Grandma! ".repeat(40).trim()}!`);
  await ann.press("Speak it");
  await ann.sees("Listen and save", "About 89 minutes left");
  await ann.shoot("create");
  const download = ann.page.waitForEvent("download");
  await ann.follow("Save the sound file");
  assert.match((await download).suggestedFilename(), /^bluebox-happy-birthday.*\.wav$/);
  say("ann: typed 1,000 letters, heard them and saved the file");

  await ann.open("/billing?item=TopUp10");
  await ann.buy("Pay $10");
  await ann.sees("Left to spend: $18.90");
  await ann.open("/keys");
  await ann.write("Name of the project", "Reception");
  await ann.press("Make a project");
  const keys = ann.page.getByRole("region", { name: "Keys in Reception" });
  await keys.getByLabel("Name of the key").fill("Laptop");
  await keys.getByRole("button", { name: "Make a key", exact: true }).click();
  const key = (await ann.page.getByText(/^bbx_key_/).textContent()) ?? "";
  await ann.shoot("keys");

  const { outside } = ann;
  const speak = async (text: string) => {
    await outside.goto(OUTSIDE);
    await outside.getByLabel("Key").fill(key);
    await outside.getByLabel("Text").fill(text);
    await outside.getByRole("button", { name: "Speak it" }).click();
    return (await outside.locator("p").first().textContent()) ?? "";
  };
  assert.match(await speak("a".repeat(1_000)), /bytes of sound came back/);
  await ann.open("/account");
  await ann.sees("Speaking, 1,000 letters", "$18.80");
  await ann.shoot("account");
  await ann.open("/billing");
  await ann.write("New limit in dollars", "0.25");
  await ann.press("Set the limit");
  await ann.sees("Your limit is $0.25 a day.");
  assert.match(await speak("b".repeat(700)), /Refused with 429: Your limit for today is reached/);
  assert.match(await speak("c".repeat(400)), /bytes of sound came back/);
  await ann.open("/billing");
  await ann.sees("Left to spend: $18.76", "$0.24 is used");
  await ann.shoot("billing-limit");
  say("speech: 1,000 letters cost $0.10 with a key too, and the daily limit refused the next job before it ran");

  await outside.goto(OUTSIDE);
  await outside.getByLabel("Key").fill(key);
  await outside.getByRole("button", { name: "Do one round of a call" }).click();
  for (const step of ["Heard: Hello, do you have a table at three?", `Thought: ${BRAIN_SAYS}`, `Spoke: ${String(SOUND_BYTES)} bytes of sound`]) {
    await outside.getByText(step, { exact: true }).waitFor();
  }
  await ann.open("/account");
  await ann.sees("Listening, 2 seconds", /Thinking, \d+ tokens/, `Speaking, ${String(BRAIN_SAYS.length)} letters`);
  await ann.shoot("account-call");
  say("call: the program for home heard, thought and spoke once with the same key, and each of the three was charged");

  for (const amount of [1_000, 900]) {
    const id = town.stripe.all("payment_intent").find((payment) => payment.amount === amount)?.id ?? "";
    await outside.goto(OUTSIDE);
    await outside.getByRole("button", { name: `Refund ${id}`, exact: true }).click();
  }
  await ann.open("/billing");
  await ann.sees("Left to spend: -$0.24", "More was used than is paid for");
  await ann.shoot("billing-refunded");
  assert.match(await speak("d"), /Refused with 402: This needs a plan/);
  say("refund: both payments went back out, the 24 cents already used stay owed, and the next job was refused");

  await ann.open("/voice");
  await ann.press("Delete my voice");
  await ann.press("Yes, delete it");
  await ann.sees("Read this out loud");
  assert.equal(town.speech.voices.size, 0);
  say("voice: deleted here and at the voice service");

  await ben.open("/sign-in?next=/billing?item=Link");
  await ben.signIn("ben@example.com");
  await ben.sees("You have no plan.");
  await ben.buy("Pay $5");
  await ben.sees("Then it renews.");
  await ben.open("/keys");
  const links = ben.page.getByRole("region", { name: /^Links in/ }).first();
  await links.getByLabel("Name of the computer").fill("Desk Mac");
  await links.getByRole("button", { name: "Make a link", exact: true }).click();
  const command = (await ben.page.getByText(/bluebox connect \S+ --cloud/).textContent()) ?? "";
  const world = ben.outside;
  await world.goto(OUTSIDE);
  await world.getByLabel("Command").fill(command);
  await world.getByRole("button", { name: "Run it" }).click();
  await world.getByText("This Bluebox is linked.").waitFor();
  await ben.page.getByText("Connected", { exact: true }).waitFor();
  assert.equal(await ben.page.getByText(command).count(), 0);
  const address = (await ben.page.getByText(/\/mcp\/lnk_/).textContent()) ?? "";

  await ben.page.goto(OUTSIDE);
  await ben.write("Address", address);
  await ben.press("Let it knock");
  await ben.sees("Let Travel helper use Desk Mac?");
  await ben.shoot("approve");
  await ben.press("Allow");
  await ben.sees("Tools: ", "Speaking: worked", "Dialing: refused with 403");
  assert.doesNotMatch((await ben.page.getByText("Tools: ").textContent()) ?? "", /call_dial|voice_clone|contacts/);
  say("link: a pretend computer connected, ben let one agent in, it spoke, and dialing was refused");

  const link = town.stripe.all("payment_intent").find((payment) => payment.amount === 500)?.id ?? "";
  await world.goto(OUTSIDE);
  await world.getByRole("button", { name: `Dispute ${link}`, exact: true }).click();
  await world.getByRole("button", { name: "Let it work again" }).click();
  await world.getByText("refused with 403: This account is on hold.").first().waitFor();
  await ben.open("/billing");
  await ben.sees("A payment is disputed at your bank.", "Its payment was given back or is disputed.");
  await ben.shoot("billing-disputed");
  await owner.open("/desk");
  await owner.sees("is disputed. The account is on hold until you lift it.");
  await owner.sees("ben@example.com");
  await owner.press("Stop everything");
  await owner.sees("Everything is stopped.");
  await owner.shoot("desk-stopped");
  await ben.open("/account");
  await ben.sees("Work is stopped for everybody right now.");
  await owner.press("Let work go on");
  await owner.button("Stop everything").waitFor();
  say("dispute: the link stopped at once, the owner was told, and one switch stopped and resumed all work");

  await ben.open("/account");
  await ben.shoot("account-on-hold");
  await ben.press("Delete account and everything in it");
  await ben.shoot("account-delete");
  await ben.press("Yes, delete it");
  await ben.page.waitForURL(`${SERVICE}/`);
  await ben.open("/account");
  await ben.sees("Sign in first");
  await world.goto(OUTSIDE);
  await world.getByRole("button", { name: "Let it work again" }).click();
  await world.getByText("refused with 404").first().waitFor();
  const linkPlan = town.stripe.all("subscription").find((plan) => plan.price === "price_link");
  assert.equal(linkPlan?.status, "canceled");
  await owner.open("/desk");
  await owner.sees("Accounts");
  await owner.shoot("desk");
  say("deleted: ben is signed out, his link is dead, and his plan is cancelled at Stripe");

  await ben.open("/sign-in?next=/billing");
  await ben.signIn("ben@example.com");
  await ben.sees("This account is on hold.", "help@example.com", "You can buy again when this account is no longer on hold.");
  await owner.open("/desk");
  await owner.sees("Somebody deleted an account that was on hold or owed money");
  await owner.press("Take ben@example.com off hold");
  await owner.sees("ben@example.com is not on hold now.");
  await ben.open("/billing?item=Link");
  await ben.button("Pay $5").waitFor();
  say("back: the same email starts on hold until the owner lifts it");
}

if (pictures !== undefined) fs.mkdirSync(pictures, { recursive: true });
const troubles: string[] = [];
const { CHROME: installed } = process.env;
const browser = await chromium.launch({
  ...(installed === undefined ? {} : { executablePath: installed }),
  args: [...microphoneOf(ANN), "--autoplay-policy=no-user-gesture-required"],
});
try {
  const town = await openTown();
  const outside = await openOutside(town);
  try {
    await walk(town, browser, troubles);
  } catch (cause) {
    troubles.push(cause instanceof Error ? cause.message : String(cause));
    for (const [index, page] of browser.contexts().flatMap((context) => context.pages()).entries()) {
      const text = await page.locator("body").innerText({ timeout: 5_000 }).catch(() => "This page cannot be read.");
      troubles.push(`page ${String(index)} ${page.url()}: ${text.slice(0, 1_500)}`);
    }
  } finally {
    await outside.close();
    await town.close();
  }
} finally {
  await browser.close();
}
if (troubles.length > 0) {
  process.stderr.write(`${troubles.join("\n\n")}\n`);
  process.exitCode = 1;
} else {
  say("The whole path works.");
}
