#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { openDoor } from "./first-real-test/door.mjs";
import { pageOf, verdictOf } from "./first-real-test/page.mjs";
import { BEFORE, PRESSED, REAL_CALLS, STOPS, TABLE, commandsFor, holdingIsConnected } from "./first-real-test/plan.mjs";
import { PLACES, createMeter, createProviders, loadProgram } from "./first-real-test/providers.mjs";
import { READY_VOICES, TRIES } from "./first-real-test/report.mjs";
import { createSoundRoom } from "./first-real-test/sound.mjs";
import { createSteps } from "./first-real-test/steps.mjs";
import { Problem, openTerminal } from "./first-real-test/terminal.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const PAGE = path.join(ROOT, "apps/cloud/.cache/first-real-test.html");
const USAGE = `node scripts/first-real-test.mjs         Test voice, brain and ears with real keys, step by step. It asks before it sends anything.
node scripts/first-real-test.mjs --plan  Only show what it does, what it costs and which keys it needs. Nothing is sent.
  --page FILE  Where the page with the result goes. Without it: apps/cloud/.cache/first-real-test.html`;
const KEYS = [
  "Cartesia key: play.cartesia.ai, API Keys. It needs a paid plan if you want to copy a voice.",
  "Cerebras key: cloud.cerebras.ai, API Keys. The free trial allows too few questions for this.",
  "Cloudflare account ID and token, for the ears and the spare brain: dash.cloudflare.com, Workers AI, Use REST API, Create a Workers AI API Token.",
];
const WORK = [
  `The voice at Cartesia: three ready voices, ${String(TRIES)} sentences with a clock, and if you like a copy of your own voice that is deleted right after.`,
  `The brain at Cerebras and the spare one at Cloudflare: ${String(TRIES)} answers from each. It checks that the number of tokens comes at the end, because without it we are not paid.`,
  "The ears at Cloudflare: 14 sentences of our film voices over a telephone line.",
  "One whole call without a phone, with everything together, and what it costs and earns.",
  "Then a page with all numbers that says Go or Not yet. After a Go you can make the first real call, to your own second phone.",
];
const STAND_INS = { cartesia: "CLOUD_VOICE_API", cloudflare: "CLOUD_SPEECH_API", cerebras: "CLOUD_BRAIN_API" };
const REAL_CALL_DOLLARS = 1;

const { values: asked } = parseArgs({ options: { plan: { type: "boolean" }, page: { type: "string", default: PAGE }, help: { type: "boolean" } } });
const terminal = openTerminal();
const { say, ask, askYes } = terminal;
const showList = (items) => {
  for (const [at, item] of items.entries()) say(`  ${String(at + 1)}. ${item}`);
};

function findPlaces() {
  const given = Object.entries(STAND_INS).flatMap(([who, name]) => (process.env[name] ? [[who, process.env[name].replace(/\/+$/, "")]] : []));
  if (given.length === 0) return { places: PLACES, isPretend: false };
  if (given.length < 3 || !given.every(([, address]) => /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(address))) {
    throw new Problem(`${Object.values(STAND_INS).join(", ")} are only for tests: all three or none, and only addresses like http://127.0.0.1:5342. Nothing was sent.`);
  }
  return { places: Object.fromEntries(given), isPretend: true };
}

function showPlan() {
  say("Bluebox with real keys, the first test\n");
  showList(WORK);
  say("\nIt costs about 20 cents at the services and stops by itself at 1 dollar.");
  say("\nHave these ready:");
  for (const key of KEYS) say(`  - ${key}`);
  say("  - If you like, a WAV file of your own voice, 8 to 90 seconds.");
  say("\nYour keys do not show, are never saved and go only to the service they belong to.");
}

function showRealCallPlan() {
  say("\nThe first real call. Before:");
  for (const item of BEFORE) say(`  - ${item}`);
  say("\nWhat you press:");
  showList(PRESSED);
  say("\nHow to stop it:");
  for (const item of STOPS) say(`  - ${item}`);
  say(`\nIts task in every call: "${TABLE}" You play the restaurant.`);
  for (const { title, does, hears } of REAL_CALLS) {
    say(`\n${title}. You:`);
    showList(does);
    say("  It is right when you can say yes to all of these:");
    for (const question of hears) say(`  - ${question}`);
  }
}

async function askNumber({ normalizePhoneNumber }) {
  const [once, twice] = [await ask("  The number of your second phone, with + and the country:"), await ask("  The same number again:")].map(normalizePhoneNumber);
  if (once === undefined || once !== twice) throw new Problem("The two numbers are not the same, or not a whole number. Nobody was called.");
  if (!(await askYes(`  Bluebox will call ${once}. Is this a phone of your own?`))) throw new Problem("The first call goes only to a phone of your own. Nobody was called.");
  return once;
}

function runBluebox(args, door, isPretend) {
  const program = isPretend ? process.env.FIRST_TEST_PROGRAM : path.join(ROOT, "packages/cli/src/main.ts");
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, [program, ...args], { cwd: ROOT, stdio: "inherit", env: { ...process.env, BLUEBOX_CLOUD: door.address, BLUEBOX_KEY: door.pass } });
    child.once("error", failed);
    child.once("exit", (code) => done(code === 0));
  });
}

async function makeRealCalls({ program, door, meter, result, writePage, whileCalling }) {
  showRealCallPlan();
  say("");
  if (!(await askYes("Do you want to make the first real call now?"))) return;
  const number = await askNumber(program.core);
  const name = program.core.cleanCallerName(await ask("  Your first name. The other side hears it first:"));
  if (name === "") throw new Problem("Bluebox cannot say this name. Nobody was called.");
  const [call] = commandsFor({ number, name, task: TABLE, dry: result.isPretend });
  const run = async ({ says, args }) => {
    say(`\n> ${says}: pnpm bluebox ${args.join(" ")}`);
    if (!(await whileCalling(() => runBluebox(args, door, result.isPretend)))) throw new Problem(`This did not work: ${says}. The lines above say why. If a call is still there, hang up on your phone.`);
  };
  for (const { title, needsHolding, does, hears } of REAL_CALLS) {
    if (needsHolding && !result.canHold) {
      say("\nWaiting on hold and pressing keys are not connected to a call in this copy yet. Calls 2, 3 and 4 come when they are.");
      return;
    }
    say(`\n${title}. You:`);
    showList(does);
    if (!(await askYes("Ready? Your phone rings next."))) return;
    meter.allow(REAL_CALL_DOLLARS);
    await run(call);
    say("");
    const answers = [];
    result.calls.push({ title, answers });
    for (const question of hears) answers.push({ question, isRight: await askYes(`  ${question}`) });
    writePage();
    if (answers.some(({ isRight }) => !isRight)) return;
  }
}

async function main() {
  if (asked.help) {
    say(USAGE);
    return;
  }
  const { places, isPretend } = findPlaces();
  showPlan();
  if (asked.plan) {
    showRealCallPlan();
    return;
  }
  if (isPretend) say("\nPRETEND: all three services are stand-ins on this computer.");
  const program = await loadProgram(ROOT);
  say("");
  if (!(await askYes("Start?"))) {
    say("Nothing was sent.");
    return;
  }

  const stop = new globalThis.AbortController();
  let isCalling = false;
  const onStop = () => {
    if (!isCalling) stop.abort(new Problem("You stopped it."));
  };
  process.on("SIGINT", onStop);
  const whileCalling = async (work) => {
    isCalling = true;
    try {
      return await work();
    } finally {
      isCalling = false;
    }
  };
  const result = { startedAt: Date.now(), isPretend, canHold: holdingIsConnected(ROOT), checks: [], notes: [], sounds: [], heard: [], talk: [], calls: [], stopped: "", person: undefined };
  const page = path.resolve(asked.page);
  const writePage = () => {
    fs.mkdirSync(path.dirname(page), { recursive: true });
    fs.writeFileSync(page, terminal.clean(pageOf(result)), { mode: 0o600 });
  };
  const meter = createMeter(program.core);
  const providers = createProviders({ program, places, meter, stopped: stop.signal });
  const room = createSoundRoom({ createSteadyRate: program.line.createSteadyRate, encodePcm16ToWav: program.sound.encodePcm16ToWav });
  const steps = createSteps({ terminal, program, providers, meter, room, result });
  let door;
  let trouble = "";
  try {
    await steps.voice();
    await steps.brain();
    await steps.ears();
    door = await openDoor({
      program,
      providers,
      brain: result.brain.kind,
      voices: READY_VOICES,
      onTrouble: (why) => {
        trouble = why;
        if (isCalling) say(`\n[the service] ${why}`);
      },
    });
    await steps.call({ ...door, trouble: () => trouble });
    writePage();
    say(`\nNow listen to the call and read it. In another window: open "${page}"`);
    result.person = await askYes("Was it polite, did it make nothing up, and would you let it call for you?");
    writePage();
    if (verdictOf(result).isGo && (!isPretend || process.env.FIRST_TEST_PROGRAM)) await makeRealCalls({ program, door, meter, result, writePage, whileCalling });
  } catch (cause) {
    result.stopped = cause instanceof Problem ? cause.message : `Something in this script broke: ${String(cause?.message ?? cause)}. Tell the builder.`;
  } finally {
    await door?.close();
    process.off("SIGINT", onStop);
  }
  writePage();
  const { isGo, word, line, reasons } = verdictOf(result);
  say(`\n${isPretend ? "PRETEND, nothing here is real. " : ""}${word.toUpperCase()}. ${line}`);
  for (const reason of reasons) say(`  - ${reason}`);
  say(`\nIt cost about ${(meter.costOf(meter.now()) / 10_000).toFixed(1)} cents. The page with everything: ${page}`);
  process.exitCode = isGo ? 0 : 1;
}

try {
  await main();
} catch (cause) {
  process.stderr.write(`${terminal.clean(cause instanceof Problem ? cause.message : String(cause?.stack ?? cause))}\n`);
  process.exitCode = 1;
}
