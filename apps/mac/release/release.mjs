// spec/mac/updates.md, "Story: Get Bluebox from the website and open it"
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { URL } from "node:url";
import { parseArgs } from "node:util";
import { mayBeOffered, together } from "../gen/mac__updates.ts";
import { forEverybody, readFeed, whatIsWrongWithTheFeed, whyNotNext, without } from "./feed.mjs";
import { CLICKS, findCertificate, sayMissing, whatIsMissing } from "./missing.mjs";
import { proveSeals, sealAll, startSealed } from "./seal.mjs";

const HERE = path.resolve(import.meta.dirname, "..");
const ROOT = path.resolve(HERE, "../..");
const FEED = "feed.xml";
const ALIAS = "Bluebox.dmg";
const DAY = 86_400_000;
const USAGE = `node apps/mac/release/release.mjs STEP --sparkle FOLDER

  missing     Say in plain words what is still missing, with the clicks. Changes nothing. --ask-apple also tries the sign-in.
  make        Build the app and seal it. This is the heavy step, so give it a place in the line of this Mac.
  send        Let Apple look at it, attach the answer and put it on the shelf. Mostly waiting, about 5 minutes.
  feed        Write the list of versions. --early is only for our own Macs, --everybody is for all.
  take-back   Take a bad version off the list: take-back NUMBER.
  put         Show what would go online. --publish --owner you@example.com does it, after you type "publish".
  online      Look if everything is online as it is on the shelf, and if the service knows what every app asks for.

  --shelf     Where the finished versions lie (default: apps/mac/release/build/shelf). Keep it: small updates are made from it.`;

const ADDRESS = /method: "(GET|POST)",\s*route: "([^"]+)"/g;

const list = (folder, ending) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(ending)).sort() : []);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, undefined, 2)}\n`);
const imageOf = (version) => `Bluebox-${version}.dmg`;
const shelfOf = (t) => list(t.shelf, ".json").map((name) => readJson(path.join(t.shelf, name))).sort((a, b) => a.build - b.build);
const plist = (t) => (file, key) => t.run("plutil", ["-extract", key, "raw", "-o", "-", file]).out.trim();

export function askedAddresses(source) {
  return [...source.matchAll(ADDRESS)].map(([, method, route]) => `${method} ${route}`).sort();
}

function dress(t, app) {
  const { settings, run } = t;
  const contents = path.join(app, "Contents");
  const framework = path.join(contents, "Frameworks/Sparkle.framework");
  if (!fs.existsSync(framework)) {
    fs.mkdirSync(path.dirname(framework), { recursive: true });
    run("ditto", [path.join(t.sparkle, "Sparkle.framework"), framework]);
  }
  for (const spare of fs.globSync("**/XPCServices", { cwd: framework })) fs.rmSync(path.join(framework, spare), { recursive: true, force: true });
  const driver = path.join(contents, "Resources/BlueboxSound.driver");
  if (!fs.existsSync(driver)) {
    run(path.join(t.here, "sound/build.sh"), ["--out", path.join(t.next, "sound")]);
    run("ditto", [path.join(t.next, "sound/BlueboxSound.driver"), driver]);
  }
  fs.copyFileSync(path.join(t.here, "release/report.mjs"), path.join(contents, "Resources/report.mjs"));
  for (const [key, kind, value] of [
    ["SUFeedURL", "-string", `${settings.downloads}${FEED}`],
    ["SUPublicEDKey", "-string", settings.updateKey],
    ["SUEnableAutomaticChecks", "-bool", "YES"],
    ["SUAutomaticallyUpdate", "-bool", "YES"],
    ["SUScheduledCheckInterval", "-integer", "86400"],
    ["SUVerifyUpdateBeforeExtraction", "-bool", "YES"],
    ["SURequireSignedFeed", "-bool", "YES"],
    ["SURequireFeedBundleIdentifier", "-bool", "YES"],
    ["SUAllowsPackageUpdates", "-bool", "NO"],
    ["SUEnableSystemProfiling", "-bool", "NO"],
  ]) {
    run("plutil", ["-replace", key, kind, value, path.join(contents, "Info.plist")]);
  }
}

export function make(t) {
  const { here, next, run, say, settings } = t;
  const open = whatIsMissing(t).filter(({ isDone }) => isDone === false);
  if (open.length > 0) throw new Error(["Nothing was built.", ...sayMissing(open)].join("\n"));
  const { certificate } = findCertificate(t);
  fs.rmSync(next, { recursive: true, force: true });
  fs.mkdirSync(path.join(next, "home"), { recursive: true });

  say("Building the app");
  run(path.join(here, "scripts/build.sh"), ["--out", next], { show: true });
  const app = path.join(next, "Bluebox.app");
  const readPlist = plist(t);
  const info = path.join(app, "Contents/Info.plist");
  const [version, build] = [readPlist(info, "CFBundleShortVersionString"), Number(readPlist(info, "CFBundleVersion"))];
  const why = whyNotNext({ version, build }, shelfOf(t));
  if (why !== undefined) throw new Error(why);

  say(`Sealing Bluebox ${version} as ${certificate.name}`);
  dress(t, app);
  sealAll({ app, here, names: settings.names, identity: certificate.hash, run, readPlist });
  startSealed({ app, run, home: path.join(next, "home") });
  proveSeals({ app, here, names: settings.names, team: certificate.team, run, readPlist });

  const image = path.join(next, imageOf(version));
  fs.mkdirSync(path.join(next, "image"));
  run("ditto", [app, path.join(next, "image/Bluebox.app")]);
  fs.symlinkSync("/Applications", path.join(next, "image/Applications"));
  run("hdiutil", ["create", "-quiet", "-ov", "-volname", "Bluebox", "-srcfolder", path.join(next, "image"), "-format", "UDZO", image]);
  run("codesign", ["--force", "--sign", certificate.hash, "--timestamp", image]);
  writeJson(path.join(next, "made.json"), {
    version,
    build,
    commit: run("git", ["-C", here, "rev-parse", "HEAD"]).out.trim(),
    asksFor: askedAddresses(fs.readFileSync(path.join(here, "../../packages/cli/src/hosted.ts"), "utf8")),
    startedSealed: true,
  });
  say(`Made ${image}. Next: release.mjs send`);
}

const APPLES_WORDS = [
  [/get-task-allow/, "It lets other programs look inside. Take the right get-task-allow away."],
  [/not signed with a valid Developer ID/, 'It is not sealed with the "Developer ID Application" certificate.'],
  [/secure timestamp/, "The seal has no time. Seal it again with the internet on."],
  [/hardened runtime/, "It is not guarded while it runs."],
  [/signature of the binary is invalid/, "Something changed after the seal went on."],
];

export function sayApplesAnswer(log) {
  return (log.issues ?? []).map(({ severity, path: place, message }) => {
    const plain = APPLES_WORDS.find(([words]) => words.test(message ?? ""))?.[1];
    return `${severity === "error" ? "Refused" : "Note"}: ${place ?? "the copy"}: ${plain ?? message}`;
  });
}

export function send(t) {
  const { next, run, say, settings, shelf } = t;
  const madeFile = path.join(next, "made.json");
  if (!fs.existsSync(madeFile)) throw new Error("There is nothing to send. First: release.mjs make");
  const made = readJson(madeFile);
  const image = path.join(next, imageOf(made.version));
  const signIn = ["--keychain-profile", settings.keychainProfile];
  run("hdiutil", ["verify", "-quiet", image]);
  say("Apple is looking at it. Most copies take under 5 minutes.");
  const asked = run("xcrun", ["notarytool", "submit", image, ...signIn, "--wait", "--timeout", "45m", "--output-format", "json"], { mayFail: true });
  const answer = JSON.parse(asked.out.trim() || "{}");
  if (answer.id === undefined) throw new Error(`Apple took nothing: ${asked.err.trim() || answer.message || "no answer"}`);
  if (answer.status !== "Accepted" && answer.status !== "Invalid") {
    throw new Error(`Apple is not done yet. Its number for this copy is ${answer.id}. Look later: xcrun notarytool info ${answer.id} --keychain-profile ${settings.keychainProfile}`);
  }
  const words = sayApplesAnswer(JSON.parse(run("xcrun", ["notarytool", "log", answer.id, ...signIn]).out));
  words.forEach((line) => say(`  ${line}`));
  if (answer.status === "Accepted") {
    run("xcrun", ["stapler", "staple", image]);
    run("xcrun", ["stapler", "validate", image]);
    run("spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", "--verbose=2", image]);
  }
  if (!mayBeOffered(true, answer.status === "Accepted", false, made.startedSealed)) throw new Error("Apple said no to this copy. Nothing went on the shelf.");
  const why = whyNotNext(made, shelfOf(t));
  if (why !== undefined) throw new Error(why);

  fs.mkdirSync(shelf, { recursive: true });
  const bytes = fs.readFileSync(image);
  fs.writeFileSync(path.join(shelf, imageOf(made.version)), bytes);
  fs.copyFileSync(path.join(t.here, "release/notes", `${made.version}.txt`), path.join(shelf, `Bluebox-${made.version}.txt`));
  writeJson(path.join(shelf, `Bluebox-${made.version}.json`), { ...made, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), applesNumber: answer.id });
  fs.rmSync(next, { recursive: true, force: true });
  say(`Bluebox ${made.version} is on the shelf. Next: release.mjs feed --early`);
}

const sizeOnShelf = (t) => (name) => fs.statSync(path.join(t.shelf, name), { throwIfNoEntry: false })?.size;

function readShelfFeed(t) {
  const file = path.join(t.shelf, FEED);
  if (!fs.existsSync(file)) throw new Error("There is no list yet. First: release.mjs feed --early");
  return readFeed(fs.readFileSync(file, "utf8"));
}

function provenFeed(t) {
  const feed = readShelfFeed(t);
  const wrong = whatIsWrongWithTheFeed(feed, { app: t.settings.names.app, downloads: t.settings.downloads, sizeOf: sizeOnShelf(t) });
  if (wrong.length > 0) throw new Error(["The list is not good, so do not put it online:", ...wrong].join("\n  "));
  return feed;
}

function writeFeed(t) {
  const { settings, shelf } = t;
  t.run(path.join(t.sparkle, "bin/generate_appcast"), [
    ...["--download-url-prefix", settings.downloads],
    ...["--link", settings.website],
    "--embed-release-notes",
    ...["--channel", "early"],
    ...["-o", path.join(shelf, FEED)],
    shelf,
  ]);
  return provenFeed(t);
}

function changeFeed(t, change) {
  const file = path.join(t.shelf, FEED);
  const before = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, change(before));
}

export function feed(t, { everybody }) {
  if (everybody) {
    const [newest] = readShelfFeed(t).items;
    if (newest === undefined) throw new Error("The list is empty.");
    changeFeed(t, (xml) => forEverybody(xml, newest.build));
  }
  const { items } = writeFeed(t);
  const [newest] = items;
  t.say(`Bluebox ${newest.version} (${String(newest.build)}) is on the list for ${newest.isEarly ? "our own Macs" : "everybody"}. ${String(newest.changes.length)} small updates from older versions. Next: release.mjs put`);
}

export function takeBack(t, build) {
  const bad = shelfOf(t).find((one) => one.build === build);
  if (bad === undefined) throw new Error(`No version on the shelf has the number ${String(build)}.`);
  changeFeed(t, (xml) => without(xml, build));
  const away = path.join(t.shelf, "taken-back");
  fs.mkdirSync(away, { recursive: true });
  const isBad = (name) => name === imageOf(bad.version) || name === `Bluebox-${bad.version}.txt` || (name.endsWith(".delta") && name.includes(String(build)));
  for (const name of fs.readdirSync(t.shelf).filter(isBad)) fs.renameSync(path.join(t.shelf, name), path.join(away, name));
  writeJson(path.join(t.shelf, `Bluebox-${bad.version}.json`), { ...bad, isTakenBack: true });
  const rest = writeFeed(t);
  const good = rest.items.find(({ isEarly }) => !isEarly);
  t.say(`Bluebox ${bad.version} is off the list. Put the list online now: release.mjs put`);
  t.say(
    good === undefined
      ? "No version for everybody is left on the list."
      : `People who have ${bad.version} keep it until a higher one comes. Make the good program again: take commit ${shelfOf(t).find((one) => one.build === good.build)?.commit ?? "of " + good.version}, give it a version above ${bad.version}, then make, send, feed, put.`,
  );
}

export function whatGoesOnline(t) {
  const current = provenFeed(t);
  const { bucket, downloads } = t.settings;
  const nameOf = ({ url }) => decodeURIComponent(url.slice(downloads.length));
  const forAll = current.items.find(({ isEarly }) => !isEarly);
  const kept = "public, max-age=31536000, immutable";
  const short = "public, max-age=300";
  const type = (name) => (name.endsWith(".dmg") ? "application/x-apple-diskimage" : name.endsWith(".xml") ? "application/xml" : "application/octet-stream");
  const step = (name, as = name, cache = kept) => ({ file: path.join(t.shelf, name), name: as, place: `${bucket}/mac/${as}`, type: type(as), cache });
  return [
    ...current.items.flatMap(({ whole, changes }) => [whole, ...changes].map((one) => step(nameOf(one)))),
    ...(forAll === undefined ? [] : [step(nameOf(forAll.whole), ALIAS, short)]),
    step(FEED, FEED, short),
  ];
}

function accountOf(who, owner, wantedId) {
  if (who.loggedIn !== true) throw new Error("Nobody is signed in to Cloudflare here. Run: npx wrangler login");
  if (String(who.email ?? "").toLowerCase() !== owner) throw new Error(`Only ${owner || "the owner you name with --owner"} may publish this. Signed in now: ${who.email ?? "a token without an email"}.`);
  const fitting = (who.accounts ?? []).filter(({ id }) => wantedId === undefined || id === wantedId);
  if (fitting.length !== 1) throw new Error(["Set CLOUDFLARE_ACCOUNT_ID to one of these:", ...(who.accounts ?? []).map(({ id, name }) => `  ${id}  ${name}`)].join("\n"));
  return fitting[0];
}

export async function put(t, { publish = false, owner = "", accountId } = {}) {
  const steps = whatGoesOnline(t);
  for (const { name, file } of steps) t.say(`  ${name}  ${(fs.statSync(file).size / 1_000_000).toFixed(1)} MB`);
  if ((await t.look(`${t.settings.downloads}${FEED}`, "HEAD")) === undefined) {
    t.say(`Nothing answers at ${t.settings.downloads} yet. Once, about 5 minutes:`);
    CLICKS.bucket(t.settings).forEach((step, at) => t.say(`  ${String(at + 1)}. ${step}`));
  }
  if (!publish) {
    t.say("This only showed it. Nothing was sent. The list goes last, so that it never names a file that is not there.");
    return false;
  }
  const account = accountOf(JSON.parse(t.wrangler(["whoami", "--json"]) || "{}"), owner.trim().toLowerCase(), accountId);
  const fresh = [];
  for (const step of steps) {
    const there = await t.look(`${t.settings.downloads}${step.name}`, "HEAD");
    const isTheSame = there?.status === 200 && there.size === fs.statSync(step.file).size;
    if (step.cache.includes("immutable") && there?.status === 200) {
      if (!isTheSame) throw new Error(`${step.name} is online already with another content. A file that people have is never replaced. Make a new version.`);
    } else {
      fresh.push(step);
    }
  }
  if ((await t.ask('Type "publish" to put it online: ')) !== "publish") {
    t.say("Nothing was sent.");
    return false;
  }
  for (const { place, file, type, cache } of fresh) {
    t.wrangler(["r2", "object", "put", place, "--file", file, "--content-type", type, "--cache-control", cache, "--remote"], { CLOUDFLARE_ACCOUNT_ID: account.id });
  }
  const online = new Set(readShelfFeed(t).items.filter(({ isEarly }) => !isEarly).map(({ build }) => build));
  for (const one of shelfOf(t)) {
    if (online.has(one.build) && one.publishedAt === undefined) writeJson(path.join(t.shelf, `Bluebox-${one.version}.json`), { ...one, publishedAt: t.now });
  }
  t.say("It is online. Look at it from outside: release.mjs online");
  return true;
}

export function addressesToKeep(versions, now) {
  const out = versions.filter(({ publishedAt }) => publishedAt !== undefined).sort((a, b) => a.publishedAt - b.publishedAt);
  const newest = versions.at(-1);
  return [...new Set(versions.flatMap(({ asksFor }) => asksFor))].sort().map((address) => {
    const lastWithIt = out.findLastIndex(({ asksFor }) => asksFor.includes(address));
    const firstWithout = lastWithIt === -1 ? undefined : out[lastWithIt + 1];
    return {
      address,
      isNeededByTheNewest: newest.asksFor.includes(address),
      wasPublished: lastWithIt !== -1,
      daysSince: firstWithout === undefined ? 0 : Math.floor((now - firstWithout.publishedAt) / DAY),
    };
  });
}

async function serviceTroubles(t) {
  const troubles = [];
  for (const { address, isNeededByTheNewest, wasPublished, daysSince } of addressesToKeep(shelfOf(t), t.now)) {
    const [method, route] = address.split(" ");
    const answer = await t.look(new URL(route, t.settings.website).href, method);
    if (answer === undefined) return [`${t.settings.website} does not answer.`];
    if (together(answer.status !== 404 && answer.status !== 405, wasPublished && !isNeededByTheNewest, daysSince) === "ServiceComesFirst") {
      troubles.push(`The service does not know ${address}, but Bluebox apps ask for it. Publish the service first.`);
    }
  }
  return troubles;
}

export async function online(t) {
  const troubles = [];
  for (const { name, file, place } of whatGoesOnline(t)) {
    const there = await t.look(`${t.settings.downloads}${name}`, name === FEED ? "GET" : "HEAD");
    if (there?.status !== 200) troubles.push(`${name} is not online (${place}).`);
    else if (name === FEED ? there.text !== fs.readFileSync(file, "utf8") : there.size !== fs.statSync(file).size) troubles.push(`${name} is online, but it is not the one on the shelf.`);
  }
  troubles.push(...(await serviceTroubles(t)));
  troubles.forEach((line) => t.say(line));
  if (troubles.length === 0) {
    t.say("Everything is online as it is on the shelf, and the service knows every address the apps ask for.");
    t.say("One thing only a person can see: download it in Safari on a Mac that never had Bluebox, pull it over and open it.");
  }
  return troubles.length === 0;
}

function run(command, args, { env = {}, onlyThisEnv = false, show = false, mayFail = false } = {}) {
  const done = spawnSync(command, args, {
    encoding: "utf8",
    env: onlyThisEnv ? env : { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", show ? "inherit" : "pipe", show ? "inherit" : "pipe"],
  });
  const answer = { status: done.status ?? 1, out: done.stdout ?? "", err: done.stderr ?? done.error?.message ?? "" };
  if (answer.status !== 0 && !mayFail) throw new Error(`This did not work: ${path.basename(command)} ${args.map((arg) => path.basename(arg)).join(" ")}\n${answer.err.trim()}`);
  return answer;
}

function wrangler(args, env = {}) {
  const cloud = path.join(ROOT, "apps/cloud");
  return run(process.execPath, [path.join(cloud, "node_modules/wrangler/bin/wrangler.js"), ...args], {
    env: { WRANGLER_SEND_METRICS: "false", ...env },
    show: args[0] !== "whoami",
    mayFail: args[0] === "whoami",
  }).out;
}

export async function look(url, method) {
  try {
    const answer = await globalThis.fetch(url, { method, signal: globalThis.AbortSignal.timeout(20_000), cache: "no-store" });
    return { status: answer.status, size: Number(answer.headers.get("content-length") ?? Number.NaN), text: method === "HEAD" ? "" : await answer.text() };
  } catch {
    return undefined;
  }
}

async function ask(question) {
  if (!process.stdin.isTTY) throw new Error("Only a person at a terminal can publish.");
  const lines = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await lines.question(question)).trim();
  } finally {
    lines.close();
  }
}

async function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      sparkle: { type: "string" },
      shelf: { type: "string", default: path.join(HERE, "release/build/shelf") },
      "ask-apple": { type: "boolean", default: false },
      early: { type: "boolean", default: false },
      everybody: { type: "boolean", default: false },
      publish: { type: "boolean", default: false },
      owner: { type: "string", default: "" },
      help: { type: "boolean", default: false },
    },
  });
  const [step, number] = positionals;
  const say = (text) => process.stdout.write(`${text}\n`);
  const isMac = os.platform() === "darwin";
  const t = {
    here: HERE,
    next: path.join(HERE, "release/build/next"),
    shelf: path.resolve(values.shelf),
    sparkle: values.sparkle === undefined ? undefined : path.resolve(values.sparkle),
    settings: readJson(path.join(HERE, "release/settings.json")),
    asksApple: values["ask-apple"],
    now: Date.now(),
    isMac,
    run,
    wrangler,
    look,
    ask,
    say,
  };
  const needsSparkle = () => {
    if (t.sparkle === undefined) throw new Error("Name the unpacked folder of Sparkle with --sparkle FOLDER.");
  };
  if (values.help || step === undefined) return say(USAGE);
  if (step === "missing") {
    const points = whatIsMissing(t);
    sayMissing(points).forEach(say);
    process.exitCode = points.every(({ isDone }) => isDone === true) ? 0 : 1;
    return;
  }
  if (step === "make") return make(t);
  if (step === "send") return send(t);
  if (step === "feed") {
    if (values.early === values.everybody) throw new Error("Say for whom: --early for our own Macs, or --everybody.");
    needsSparkle();
    return feed(t, { everybody: values.everybody });
  }
  if (step === "take-back") {
    needsSparkle();
    return takeBack(t, Number(number));
  }
  if (step === "put") return void (await put(t, { publish: values.publish, owner: values.owner, accountId: process.env.CLOUDFLARE_ACCOUNT_ID }));
  if (step === "online") {
    process.exitCode = (await online(t)) ? 0 : 1;
    return;
  }
  throw new Error(USAGE);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (cause) {
    process.stderr.write(`${cause instanceof Error ? cause.message : String(cause)}\n`);
    process.exitCode = 1;
  }
}
