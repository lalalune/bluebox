import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { APP_ONLY, HOUSE_ONLY, NEVER_CLOSED, build, curly, holds, pictureOf, plan, readJson, redirects, slug, truths, withoutLostSentences } from "./build.mjs";

const HERE = import.meta.dirname;
const say = (line) => process.stdout.write(`${line}\n`);
const { values } = parseArgs({ options: { today: { type: "string" }, all: { type: "boolean" }, to: { type: "string" } } });
const today = values.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const truth = truths();
const facts = readJson("facts.json");
const pages = plan({ today });
const OUT = values.to === undefined ? path.join(HERE, values.all ? "site-all" : "site") : path.resolve(values.to);
const shown = new Map(pages.map((page) => [page.path, values.all === true || page.online]));
for (const address of ["/blog", "/feed.xml", ...Object.keys(APP_ONLY), ...Object.keys(HOUSE_ONLY)]) shown.set(address, true);

class Reader {
  constructor(page) {
    this.page = page;
    this.sources = [];
  }

  fail(words) {
    throw new Error(`${this.page.file}: ${words}`);
  }

  source(key) {
    const fact = facts.theirs[key] ?? this.fail(`no fact "${key}"`);
    let at = this.sources.findIndex(({ url, name }) => url === fact.url && name === fact.about);
    if (at === -1) at = this.sources.push({ name: fact.about, url: fact.url, checked: fact.checked }) - 1;
    return { say: fact.say, mark: `\uE001${at + 1}\uE002` };
  }

  words(raw) {
    const text = curly(withoutLostSentences(raw, (address) => shown.get(address))).replace(/\{\{([\^=]?)([\w-]+)\}\}/g, (_, how, key) => {
      if (facts.ours[key] !== undefined) return facts.ours[key];
      const { say: spoken, mark } = this.source(key);
      return how === "^" ? mark : how === "=" ? spoken : `${spoken}${mark}`;
    });
    return this.parts(text);
  }

  parts(text) {
    const found = [];
    let rest = 0;
    const plain = (piece) => piece !== "" && found.push(piece);
    for (const hit of text.matchAll(/\uE001(\d+)\uE002|\*\*(.+?)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      plain(text.slice(rest, hit.index));
      rest = hit.index + hit[0].length;
      const [, source, strong, em, link, to] = hit;
      if (source !== undefined) found.push({ source: Number(source) });
      else if (strong !== undefined) found.push({ strong: this.parts(strong) });
      else if (em !== undefined) found.push({ em: this.parts(em) });
      else if (to.startsWith("/")) {
        const target = shown.get(to.split(/[?#]/)[0]) ?? this.fail(`link to an address that does not exist: ${to}`);
        if (target) found.push({ link: this.parts(link), to });
        else found.push(...this.parts(link));
      } else found.push({ link: this.parts(link), to });
    }
    plain(text.slice(rest));
    return found.reduce((all, part) => (typeof part === "string" && typeof all.at(-1) === "string" ? [...all.slice(0, -1), all.at(-1) + part] : [...all, part]), []);
  }

  plain(raw) {
    const found = this.words(raw);
    return found.every((part) => typeof part === "string") ? found.join("") : this.fail(`only plain words can stand here: ${raw}`);
  }

  said(line) {
    const [, who = "", says = line] = /^([^:]{1,24}): (.+)$/.exec(line) ?? [];
    return { who, says: this.words(says) };
  }

  special(name, rest, inner) {
    const full = inner.filter((row) => row.trim() !== "");
    if (name === "when") return holds(rest, truth) ? this.blocks(inner) : [];
    if (name === "unless") return holds(rest, truth) ? [] : this.blocks(inner);
    if (name === "short") return [{ kind: "short", blocks: this.blocks(inner) }];
    if (name === "script") return [{ kind: "talk", lines: full.map((row) => this.said(row)) }];
    if (name === "drawing") return [{ kind: "drawing", name: rest, words: this.words(full.join(" ")) }];
    if (name === "tool") return [];
    if (name === "scripts") return [{ kind: "tool" }];
    if (name === "bluebox") {
      return [
        truth.open
          ? { kind: "bluebox", words: this.words("**Bluebox makes your phone calls, from your own number.** It needs an iPhone and a Mac with an Apple chip."), button: { words: "Get Bluebox", to: "/get" } }
          : { kind: "bluebox", words: this.words(`**Bluebox makes your phone calls, from your own number.** ${facts.ours["first-call"]} It is not open yet. Leave your email, and you get one mail when it is your turn.`), button: { words: "Get in line", to: "/get" } },
      ];
    }
    if (name === "screens") {
      const items = full.map((row) => row.split("|").map((part) => part.trim())).map(([over, big, face, words]) => ({ over: this.plain(over), big, face, words: this.words(words) }));
      return [{ kind: "screens", items }];
    }
    if (name === "faq") {
      const items = inner
        .join("\n")
        .split(/^Q: /m)
        .slice(1)
        .map((pair) => pair.split("\n"))
        .map(([ask, ...answer]) => ({ ask: this.plain(ask), answer: this.blocks(answer.join("\n").replace(/^A: /, "").split("\n")) }));
      return [{ kind: "faq", items }];
    }
    if (name === "call") {
      const end = (sign) => this.words(full.find((row) => row.startsWith(`${sign} `))?.slice(sign.length + 1) ?? "");
      const lines = full
        .filter((row) => !/^(?:==?|%) /.test(row))
        .map((row) => /^(\d+:\d\d) (.+)$/.exec(row) ?? this.fail(`a line of a call has no time: ${row}`))
        .map(([, at, row]) => ({ at, ...this.said(row) }));
      return [{ kind: "call", typed: this.plain(rest), lines, result: end("="), small: end("=="), caption: end("%") }];
    }
    return this.fail(`block "${name}" does not exist`);
  }

  blocks(lines) {
    const out = [];
    let at = 0;
    const take = (test) => {
      const from = at;
      while (at < lines.length && test(lines[at])) at += 1;
      return lines.slice(from, at);
    };
    while (at < lines.length) {
      const line = lines[at];
      if (line.trim() === "") at += 1;
      else if (line.startsWith("::: ")) {
        const [, name, rest = ""] = /^::: (\S+)\s*(.*)$/.exec(line);
        at += 1;
        const inner = [];
        if (!NEVER_CLOSED.test(line)) {
          for (let depth = 1; ; at += 1) {
            if (at >= lines.length) this.fail(`"${line}" is never closed`);
            if (lines[at].startsWith("::: ") && !NEVER_CLOSED.test(lines[at])) depth += 1;
            else if (lines[at].trim() === ":::") depth -= 1;
            if (depth === 0) break;
            inner.push(lines[at]);
          }
          at += 1;
        }
        out.push(...this.special(name, rest, inner));
      } else if (line.startsWith("## ")) {
        out.push({ kind: "h2", id: slug(line.slice(3)), words: this.words(line.slice(3)) });
        at += 1;
      } else if (line.startsWith("|")) {
        const row = (text) => text.replace(/^\||\|$/g, "").split("|").map((cell) => this.words(cell.trim()));
        const big = (words) => (typeof words[0] === "string" ? [words[0].replace(/^[a-z]/, (letter) => letter.toUpperCase()), ...words.slice(1)] : words);
        const [head, , ...rows] = take((text) => text.startsWith("|"));
        out.push({ kind: "table", head: row(head).map(big), rows: rows.map((text) => row(text).map(big)) });
      } else if (line.startsWith("- ")) out.push({ kind: "ul", items: take((row) => row.startsWith("- ")).map((row) => this.words(row.slice(2))) });
      else if (/^\d+\. /.test(line)) out.push({ kind: "ol", start: Number(/^\d+/.exec(line)[0]), items: take((row) => /^\d+\. /.test(row)).map((row) => this.words(row.replace(/^\d+\. /, ""))) });
      else if (line.startsWith("#")) this.fail(`only headlines with ##: ${line}`);
      else out.push({ kind: "p", words: this.words(take((row) => row.trim() !== "" && !/^(?:::: |#|\||- |\d+\. )/.test(row)).join(" ")) });
    }
    return out.filter((block) => block.kind !== "p" || block.words.length > 0);
  }
}

const cardOf = (page) => ({
  address: page.path,
  kind: page.kind === "post" ? "post" : "audience",
  title: curly(page.h1),
  card: curly(page.card),
  searchTitle: page.title,
  description: page.description,
  searchFor: page.search ?? "",
  picture: `/${pictureOf(page.path)}`,
  published: page.published,
  updated: page.updated,
});

function articleOf(page) {
  const reader = new Reader(page);
  const lead = reader.words(page.lead ?? "");
  const body = reader.blocks(page.body.split("\n"));
  return { ...cardOf(page), lead, weMakeIt: page.weMakeIt === undefined ? null : curly(page.weMakeIt), body, sources: reader.sources, next: page.next.filter((address) => shown.get(address)).slice(0, 3) };
}

function write(name, data) {
  const file = path.join(OUT, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === "string" ? data : `${JSON.stringify(data, null, 1)}\n`);
}

const texts = pages.filter(({ kind }) => kind !== "app");
const online = texts.filter((page) => shown.get(page.path));
for (const folder of ["articles", "ready", "share"]) fs.rmSync(path.join(OUT, folder), { recursive: true, force: true });
const trial = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-texts-"));
await build({ out: trial, preview: values.all === true, app: undefined, today });
for (const address of ["/blog", ...online.map((page) => page.path)]) {
  const html = fs.readFileSync(path.join(trial, `${address.slice(1)}.html`), "utf8");
  const one = (pattern) => pattern.exec(html)[1].replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  write(`ready${address}.json`, { title: one(/<title>(.*?)<\/title>/s), about: one(/<meta name="description" content="(.*?)">/s), html: /<main[^>]*>(.*?)<\/main>/s.exec(html)[1] });
}
fs.rmSync(trial, { recursive: true, force: true });
for (const page of values.to === undefined ? online : []) write(`articles${page.path}.json`, articleOf(page));
const newest = (one, two) => two.published.localeCompare(one.published);
if (values.to === undefined) write("list.json", {
  made: today,
  open: truth.open,
  house: pages.filter(({ kind }) => kind === "app").map(({ path: address, title, description }) => ({ address, searchTitle: title, description })),
  posts: online.filter(({ kind }) => kind === "post").toSorted(newest).map(cardOf),
  audiences: online.filter(({ kind }) => kind === "page").map(cardOf),
  waiting: texts.filter((page) => !page.online).map((page) => ({ address: page.path, title: curly(page.h1), why: page.why })),
});
if (values.to === undefined) write("scripts.json", JSON.parse(curlyDeep(readJson("scripts.json"))));
const moved = redirects((address) => shown.get(address));
if (values.to === undefined) write("_redirects", `${moved.join("\n")}\n`);
if (values.to === undefined) fs.mkdirSync(path.join(OUT, "share"), { recursive: true });
for (const page of values.to !== undefined ? [] : [...online, { path: "/blog" }, ...pages.filter(({ kind }) => kind === "app")]) fs.copyFileSync(path.join(HERE, "pictures", path.basename(pictureOf(page.path))), path.join(OUT, pictureOf(page.path)));
fs.copyFileSync(path.join(HERE, "look/tool.js"), path.join(OUT, "tool.js"));
if (values.to === undefined) fs.copyFileSync(path.join(HERE, "look/blue-box.svg"), path.join(OUT, "blue-box.svg"));
say(`${online.length} of ${texts.length} texts, ${moved.length} redirects, into ${path.relative(HERE, OUT)}/`);

function curlyDeep(data) {
  return JSON.stringify(data, (_, value) => (typeof value === "string" ? curly(value) : value));
}
