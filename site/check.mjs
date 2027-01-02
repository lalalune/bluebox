import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { ADDRESS, CALL_KINDS, aboutTheLaw, day, fileOf, holds, plan, readJson, truths } from "./build.mjs";

const say = (line) => process.stdout.write(`${line}\n`);

const HERE = import.meta.dirname;
const { values } = parseArgs({
  options: { repo: { type: "string" }, links: { type: "boolean" }, claims: { type: "boolean" }, today: { type: "string" } },
});
const today = values.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const truth = truths();
const facts = readJson("facts.json");
const rules = readJson("claims.json");
const proofs = readJson("proofs.json").map((proof) => ({ ...proof, says: new RegExp(proof.says, "i"), on: new Set() }));
const pages = plan({ today });
const APP_ADDRESSES = new Set(["/", "/call", "/dave", "/prices", "/truth", "/how", "/kyle", "/help", "/blog", "/mac", "/calls", "/voice", "/developers", "/sign-in", "/line", "/account", "/billing", "/create", "/keys", "/approve", "/desk", "/console", "/set-up", "/run", "/terms", "/privacy"]);
const OLD_DAYS = 45;

const errors = [];
const notes = [];
const said = [];
const wrong = (where, what) => errors.push(`${where}: ${what}`);
const note = (where, what) => notes.push(`${where}: ${what}`);
const age = (iso) => Math.round((Date.parse(today) - Date.parse(iso)) / 86_400_000);
const decode = (text) => text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

function textOf(html) {
  return decode(
    html
      .replace(/<(script|style|svg)\b.*?<\/\1>/gs, "")
      .replace(/<sup class="mark">.*?<\/sup>/gs, "")
      .replace(/<\/?(?:p|li|h\d|td|th|tr|div|figcaption|summary|details|section|aside|article|ul|ol|table|nav|br|legend|title|a class="button")\b[^>]*>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

function lengthOf(page) {
  const file = path.join(HERE, ".cache/preview", fileOf(page.path));
  const article = fs.existsSync(file) ? (/<h1\b.*?(?=<section class="sources"|<nav class="next"|<\/article>)/s.exec(fs.readFileSync(file, "utf8"))?.[0] ?? "") : "";
  return textOf(article).split(/\s+/).filter(Boolean).length;
}

const sentencesOf = (text) => text.split("\n").flatMap((line) => line.split(/(?<=[.!?:]["”]?)\s+/)).map((line) => line.trim()).filter(Boolean);
const patterns = rules.claims.map((claim) => ({ ...claim, says: new RegExp(claim.says, "i"), about: claim.about && new RegExp(claim.about), unless: claim.unless && new RegExp(claim.unless) }));
const old = rules.old.map((rule) => ({ ...rule, says: new RegExp(rule.says, "i") }));
const SAME = rules.everywhere.map((rule) => ({ ...rule, sentence: facts.ours[rule.fact] }));
const words = [...rules.words, ...rules.never.map(({ says, why }) => ({ never: says, why }))].map((rule) => ({ ...rule, never: new RegExp(rule.never, "iu") }));

function readWords(where, text, { strict = true, claimsOnly = false } = {}) {
  const lines = sentencesOf(text);
  lines.forEach((line, index) => {
    for (const { never, why } of claimsOnly ? [] : words) {
      const hit = never.exec(line);
      if (hit !== null) (strict ? wrong : note)(where, `"${hit[0]}" in "${line.slice(0, 110)}". ${why}`);
    }
    for (const { when, says, why } of claimsOnly ? [] : old) {
      if (holds(when, truth) && says.test(line)) (strict ? wrong : note)(where, `is out of date: "${line.slice(0, 110)}". ${why}`);
    }
    const near = `${lines[index - 1] ?? ""} ${line}`;
    for (const claim of patterns) {
      if (!claim.says.test(line) || (claim.unless !== undefined && claim.unless.test(line))) continue;
      if (!claimsOnly && claim.about !== undefined && !claim.about.test(near)) continue;
      const isTrue = claim.true !== "never" && holds(claim.true, truth);
      said.push({ where, id: claim.id, line, isTrue });
      if (!isTrue) (strict ? wrong : note)(where, `says "${claim.id}": "${line.slice(0, 130)}". ${claim.why}`);
    }
  });
}

function pngSize(file) {
  const bytes = fs.readFileSync(file);
  return bytes.toString("latin1", 1, 4) === "PNG" ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] : undefined;
}

function readFolder(name, { strict }) {
  const root = path.join(HERE, ".cache", name);
  if (!fs.existsSync(root)) {
    wrong(`.cache/${name}`, "is not there. Run node build.mjs first.");
    return;
  }
  const files = fs.readdirSync(root, { recursive: true }).filter((file) => file.endsWith(".html"));
  const titles = new Map();
  const descriptions = new Map();
  const linked = new Map();
  const htmlOf = new Map(files.map((file) => [file, fs.readFileSync(path.join(root, file), "utf8")]));
  const exists = (address) => htmlOf.has(fileOf(address)) || fs.existsSync(path.join(root, address)) || (APP_ADDRESSES.has(address) && !(strict && htmlOf.has("index.html")));
  for (const [file, html] of htmlOf) {
    const where = `.cache/${name}/${file}`;
    const address = file === "index.html" ? "/" : `/${file.replace(/\.html$/, "")}`;
    const one = (pattern) => decode(pattern.exec(html)?.[1] ?? "");
    const hidden = html.includes('<meta name="robots" content="noindex">');
    const byTheApp = html.includes('<div id="root">');
    const title = one(/<title>(.*?)<\/title>/s);
    const description = one(/<meta name="description" content="(.*?)">/s);
    if ((html.match(/<title>/g) ?? []).length !== 1) wrong(where, "needs exactly one title");
    if (titles.has(title)) wrong(where, `has the same title as ${titles.get(title)}`);
    titles.set(title, file);
    if (!hidden || !strict) {
      if (address !== "/404" && (title.length < 25 || title.length > 60)) wrong(where, `the title has ${title.length} letters (25 to 60): ${title}`);
      if (address !== "/404" && (description.length < 90 || description.length > 160)) wrong(where, `the description has ${description.length} letters (90 to 160)`);
      if (descriptions.has(description)) wrong(where, `has the same description as ${descriptions.get(description)}`);
      descriptions.set(description, file);
      if ((html.match(/<h1\b/g) ?? []).length !== 1) wrong(where, "needs exactly one h1");
    }
    if (strict && !hidden) {
      if (one(/<link rel="canonical" href="(.*?)">/) !== `${ADDRESS}${address}`) wrong(where, "does not name itself as the real address");
      const picture = one(/<meta property="og:image" content="(.*?)">/).replace(`${ADDRESS}/`, "");
      const pictureFile = path.join(root, picture);
      if (picture === "" || !fs.existsSync(pictureFile)) wrong(where, `the share picture is missing: ${picture}. Run node pictures.mjs`);
      else if (pngSize(pictureFile)?.join("x") !== "1200x630") wrong(where, "the share picture is not 1200x630");
      for (const [, data] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) {
        const graph = JSON.stringify(JSON.parse(data));
        for (const bad of ["aggregateRating", "\"Review\"", "FAQPage", "ratingValue"]) if (graph.includes(bad)) wrong(where, `the data for search engines says ${bad}`);
        if (!truth.open && /"Offer"|"SoftwareApplication"|"Product"/.test(graph)) wrong(where, "the data for search engines sells something that is not open");
      }
    }
    if (!byTheApp && /<script(?![^>]*\b(?:src|type="application\/(?:ld\+)?json"))[^>]*>/.test(html)) wrong(where, "has a script inside the page. The site's rules (CSP) block it.");
    if (/\son\w+=|javascript:/.test(html.replace(/<script.*?<\/script>/gs, ""))) wrong(where, "has a script in an attribute");
    if (/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i.test(html)) wrong(where, "has an email address. The publish check refuses that.");
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) wrong(where, `the id "${id}" is there twice`);
    for (const [, tag] of html.matchAll(/<img\b([^>]*)>/g)) {
      const source = /src="([^"]+)"/.exec(tag)?.[1] ?? "";
      if (!/\balt="/.test(tag)) wrong(where, `a picture has no text for people who can't see it: ${source}`);
      if (source.startsWith("/") && !fs.existsSync(path.join(root, source))) wrong(where, `a picture is missing: ${source}`);
    }
    for (const [, source] of html.matchAll(/(?:src|href)="(\/page\/[^"?]+)/g)) if (!fs.existsSync(path.join(root, source))) wrong(where, `a file is missing: ${source}`);
    const main = /<main\b.*?<\/main>/s.exec(html)?.[0] ?? "";
    for (const [, href] of html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) {
      if (/^https?:|^mailto:/.test(href)) continue;
      const [to = "", anchor] = decode(href).split("#");
      const target = to.split("?")[0] || address;
      if (!exists(target)) wrong(where, `leads nowhere: ${href}`);
      const there = htmlOf.get(fileOf(target));
      if (anchor !== undefined && there !== undefined && !there.includes('<div id="root">') && !there.includes(`id="${anchor}"`)) wrong(where, `no such place on the page: ${href}`);
      if (main.includes(`href="${href}"`) && target !== address) linked.set(target, (linked.get(target) ?? new Set()).add(address));
    }
    const page = pages.find((entry) => entry.path === address);
    if (hidden && strict) continue;
    for (const { sentence, why } of SAME.filter((rule) => rule.on.includes(address))) {
      if (!description.includes(sentence)) wrong(where, `the description does not say "${sentence}" ${why}`);
      if (!textOf(main).replace(/\s+/g, " ").includes(sentence)) wrong(where, `the page does not say "${sentence}" ${why}`);
    }
    if (textOf(main).includes(":::")) wrong(where, "shows a mark of the page file (:::)");
    if (!truth.pricesConfirmed && /\bfirst call(?:, which)? is (?:planned to be )?free\b/i.test(textOf(main)) && !/\bplanned\b/i.test(textOf(main))) wrong(where, "says that the first call is free and not that this is planned");
    for (const proof of proofs) if (proof.says.test(textOf(main))) proof.on.add(address);
    readWords(where, `${title}\n${description}\n${textOf(main)}`, { strict: strict || page?.online === true || page?.kind === "app" });
    if (page !== undefined) {
      const inside = new Set([...main.matchAll(/href="(\/[^"#?]*)/g)].map(([, to]) => to).filter((to) => to !== address));
      if (page.kind !== "app" && inside.size < 2) wrong(where, "links to fewer than two of our pages");
    }
  }
  for (const page of pages) {
    const file = fileOf(page.path);
    if (strict && page.kind !== "app" && page.online !== htmlOf.has(file)) wrong(`.cache/${name}/${file}`, page.online ? "should be there" : "is there, but it is locked");
    if (page.kind !== "app" && htmlOf.has("index.html") && htmlOf.has(file) && !linked.has(page.path)) wrong(`.cache/${name}/${file}`, "no other page links to it in its text");
  }
  const map = [...fs.readFileSync(path.join(root, "sitemap.xml"), "utf8").matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url.replace(ADDRESS, ""));
  if (new Set(map).size !== map.length) wrong(`.cache/${name}/sitemap.xml`, "has an address twice");
  for (const address of map) if (!exists(address)) wrong(`.cache/${name}/sitemap.xml`, `names a page that is not there: ${address}`);
  if (strict) {
    for (const [file, html] of htmlOf) {
      const address = file === "index.html" ? "/" : `/${file.replace(/\.html$/, "")}`;
      if (!html.includes('content="noindex"') && !map.includes(address)) wrong(`.cache/${name}/sitemap.xml`, `does not name ${address}`);
    }
    if (!fs.readFileSync(path.join(root, "robots.txt"), "utf8").includes(`Sitemap: ${ADDRESS}/sitemap.xml`)) wrong(`.cache/${name}/robots.txt`, "does not name the sitemap");
    const forAssistants = fs.readFileSync(path.join(root, "llms.txt"), "utf8");
    for (const { on, sentence, why } of SAME) if (on.includes("/llms.txt") && !forAssistants.includes(sentence)) wrong(`.cache/${name}/llms.txt`, `does not say "${sentence}" ${why}`);
    readWords(`.cache/${name}/llms.txt`, forAssistants);
  }
}

function readPictures() {
  const file = path.join(HERE, "pictures/words.json");
  const painted = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  for (const { path: address, h1, card } of pages) if (painted[address] !== `${h1} | ${card}`) wrong(`pictures, ${address}`, `the share picture says something else than the page now. Run node pictures.mjs --only ${address}`);
}

function readSources() {
  const used = new Set();
  for (const page of pages) {
    const keys = [...`${page.lead ?? ""}\n${page.body}`.matchAll(/\{\{[\^=]?([\w-]+)\}\}/g)].map(([, key]) => key);
    keys.forEach((key) => used.add(key));
    const plain = page.body.replace(/^::: (?:call|script)\b.*?^:::$/gms, "").replace(/\{\{[^}]*\}\}/g, "");
    for (const [hit] of plain.matchAll(/[^\n]{0,40}(?:\$\d|\d ?%|\bpercent\b)[^\n]{0,30}/g)) if (!/lucky week|no percentage/.test(hit)) wrong(page.file, `a price or a share without a source: "${hit.trim()}". Put it in facts.json`);
    for (const key of keys) {
      const fact = facts.theirs[key];
      if (fact === undefined) continue;
      const most = Number(page.freshDays ?? OLD_DAYS);
      if (age(fact.checked) > most) (page.online ? wrong : note)(page.file, `"${key}" was checked ${age(fact.checked)} days ago (at most ${most}): ${fact.url}`);
      if (fact.seen !== undefined && page.online) wrong(page.file, `"${key}" was never really read (${fact.seen}), so the page may not go online`);
    }
    for (const problem of aboutTheLaw(page, facts, rules.law)) wrong(page.file, problem);
    if (page.kind !== "app" && page.updated > today) wrong(page.file, "was updated in the future");
    for (const address of page.next) if (!pages.some((other) => other.path === address)) wrong(page.file, `"next" names a page that does not exist: ${address}`);
    const prices = keys.filter((key) => /^(?:minute|one-minute-call|ten-minute-call|starter|creator|studio)/.test(key));
    const built = path.join(HERE, ".cache/preview", fileOf(page.path));
    if (prices.length > 0 && !truth.pricesConfirmed && fs.existsSync(built) && !new RegExp(rules.planned, "i").test(textOf(fs.readFileSync(built, "utf8")))) wrong(page.file, "names our price and does not say that it is planned");
    if (page.kind !== "app" && lengthOf(page) < 350) wrong(page.file, `only ${lengthOf(page)} words`);
  }
  for (const key of Object.keys(facts.theirs)) if (!used.has(key)) note("data/facts.json", `"${key}" is not used on any page`);
  readJson("calls.json").forEach((call, index) => {
    const where = `data/calls.json, call ${index + 1}`;
    if (!/^\d{4}-\d\d-\d\d$/.test(call.day ?? "") || call.day > today) wrong(where, "has no real day");
    if (!CALL_KINDS.includes(call.kind)) wrong(where, `kind must be one of ${CALL_KINDS.join(", ")}`);
    if (!["yes", "partly", "no"].includes(call.got)) wrong(where, "got must be yes, partly or no");
    if (!(call.minutes >= 0) || !(call.cents >= 0)) wrong(where, "needs minutes and cents");
    if (!call.errand || !call.why) wrong(where, "needs errand and why, also when it worked");
    if (/\d{3}[\s.-]?\d{4}/.test(`${call.errand} ${call.why}`)) wrong(where, "looks like it names a phone number");
  });
}

function readApp(folder) {
  const files = fs.readdirSync(folder, { recursive: true }).filter((file) => /\.(?:tsx|ts)$/.test(file) && !file.includes("test"));
  for (const file of files) {
    const text = fs.readFileSync(path.join(folder, file), "utf8");
    text.split("\n").forEach((line, index) => {
      const spoken = [...line.matchAll(/"([^"]{12,})"|`([^`]{12,})`|[>}]([^<>{}]{12,})(?:<|$)/g)].map(([, one, two, three]) => one ?? two ?? three);
      if (spoken.length === 0 && /^\s+[A-Z][^{}<>=;]{25,}$/.test(line)) spoken.push(line.trim());
      for (const words of spoken.filter((part) => part.includes(" "))) readWords(`the app, ${file}:${index + 1}`, words, { strict: false, claimsOnly: true });
    });
  }
  const front = pages.find(({ path: address }) => address === "/");
  const page = path.join(folder, "FrontPage.tsx");
  if (fs.existsSync(page) && !textOf(fs.readFileSync(page, "utf8")).replace(/\s+/g, " ").includes(front.h1.split(". ")[0])) note("content/app/front.md", "the headline is not the one in FrontPage.tsx any more");
  const tokens = path.join(folder, "../../../packages/design-system/generated/tokens.css");
  if (!fs.existsSync(tokens)) return;
  const colors = (css) => Object.fromEntries([...css.matchAll(/(--[\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value.replaceAll("deg", "").replace(/([\d.]+)%/g, (_, share) => String(Number((share / 100).toFixed(4))))]));
  const theirs = fs.readFileSync(tokens, "utf8");
  const ours = fs.readFileSync(path.join(HERE, "look/style.css"), "utf8");
  const split = (css) => [css.split(/\.light \{|@media/)[0], css.split("prefers-color-scheme: dark")[1]?.split("\n}")[0] ?? ""];
  split(theirs).forEach((css, dark) => {
    const [theirColors, ourColors] = [colors(css), colors(split(ours)[dark] ?? "")];
    for (const [name, value] of Object.entries(ourColors)) if (theirColors[name] !== undefined && !name.startsWith("--shadow") && theirColors[name] !== value) wrong("look/style.css", `${name} is ${value}, the app says ${theirColors[name]}`);
  });
}

function readProofs(repo) {
  for (const { claim, file, has } of proofs) {
    const from = path.join(repo, file);
    if (!fs.existsSync(from) || !fs.readFileSync(from, "utf8").includes(has)) wrong(`data/proofs.json, "${claim}"`, `the program does not say this any more: "${has}" in ${file}`);
  }
}

async function readLinks() {
  const urls = new Map();
  for (const page of pages) for (const [, url] of page.body.matchAll(/\]\((https?:[^)]+)\)/g)) urls.set(url, page.file);
  for (const [key, { url }] of Object.entries(facts.theirs)) urls.set(url, `facts.json, ${key}`);
  for (const [url, where] of urls) {
    try {
      const { status } = await globalThis.fetch(url, { signal: globalThis.AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (Macintosh) Safari/605.1.15", accept: "text/html" } });
      if (status === 404 || status === 410) note(where, `${status} for a program, open it by hand: ${url}`);
      else if (status >= 400) note(where, `${status}, this site keeps programs out, open it by hand: ${url}`);
    } catch (error) {
      note(where, `did not answer (${error.name}): ${url}`);
    }
  }
  say(`${urls.size} links to other websites tried.`);
}

readSources();
readPictures();
readFolder("site", { strict: true });
readFolder("preview", { strict: false });
if (values.repo !== undefined) {
  readProofs(path.resolve(values.repo));
  readApp(path.join(path.resolve(values.repo), "apps/console/src"));
}
if (values.links) await readLinks();

if (values.claims) {
  say("What the pages say about Bluebox, and the line in the program that proves it:\n");
  for (const { claim, file, on } of proofs) say(`${claim}\n  proof: ${file}\n  pages: ${[...on].toSorted().join(" ") || "none"}\n`);
  say("What they may only say once it is true (data/truth.json):\n");
  for (const { id, true: needs, why } of patterns) say(`${id}\n  allowed: ${needs === "never" ? "never" : `when ${needs} (now ${holds(needs, truth) ? "yes" : "no"})`}. ${why}`);
  for (const { where, id, line, isTrue } of said) say(`\n${isTrue ? "said and true" : "SAID AND FALSE"}: ${id}, ${where}\n  ${line.slice(0, 160)}`);
  say("");
}
const count = pages.filter((page) => page.kind !== "app").map((page) => [lengthOf(page), page.path]);
say(`${pages.length} texts, ${count.reduce((sum, [number]) => sum + number, 0)} words without the app's pages. Longest ${Math.max(...count.map(([number]) => number))}, shortest ${Math.min(...count.map(([number]) => number))}.`);
say(`Oldest fact: ${day(Object.values(facts.theirs).map(({ checked }) => checked).toSorted()[0])}. Today is ${day(today)}.`);
for (const line of notes) say(`note   ${line}`);
for (const line of errors) say(`WRONG  ${line}`);
say(errors.length === 0 ? `\nAll good, ${notes.length} notes.` : `\n${errors.length} things are wrong, ${notes.length} notes.`);
process.exitCode = errors.length === 0 ? 0 : 1;
