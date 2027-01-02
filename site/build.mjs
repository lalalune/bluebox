import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

const say = (line) => process.stdout.write(`${line}\n`);

const HERE = import.meta.dirname;
export const ADDRESS = "https://blueboxphone.com";
export const SIGN_UP = "/sign-in";
const DAY_MS = 86_400_000;
export const CALL_KINDS = ["cancel", "appointment", "stock", "hold", "quote", "table", "refund", "other"];
export const NEVER_CLOSED = /^::: (?:bluebox|log|tool|scripts)$/;
const LONG_DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

export const day = (iso) => LONG_DAY.format(new Date(`${iso}T00:00:00Z`));
export const readJson = (name) => JSON.parse(fs.readFileSync(path.join(HERE, "data", name), "utf8"));
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const attribute = (text) => escape(text).replaceAll('"', "&quot;");
export const curly = (text) => text.replace(/(^|[\s(>[*])"(?=\S)/g, "$1“").replaceAll('"', "”");
export const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const fileOf = (address) => (address === "/" ? "index.html" : `${address.slice(1)}.html`);
export const pictureOf = (address) => `share/${address === "/" ? "front" : address.slice(1).replaceAll("/", "-")}.png`;

export function truths() {
  const calls = readJson("calls.json");
  const worked = (kind) => calls.filter((call) => call.kind === kind && call.got === "yes").length;
  return { ...readJson("truth.json"), realCalls: calls.length, worked: Object.fromEntries(CALL_KINDS.map((kind) => [kind, worked(kind)])) };
}

export function holds(condition, truth) {
  const [, name, least] = /^([\w.]+)(?:>=(\d+))?$/.exec(condition.trim()) ?? [];
  if (name === undefined) throw new Error(`Condition not understood: ${condition}`);
  const value = name.split(".").reduce((from, key) => from?.[key], truth);
  if (value === undefined) throw new Error(`truth.json has no "${name}"`);
  return least === undefined ? Boolean(value) : value >= Number(least);
}

export function readPage(file) {
  const [, head, body] = /^---\n(.*?)\n---\n(.*)$/s.exec(fs.readFileSync(file, "utf8")) ?? [];
  if (head === undefined) throw new Error(`${file} has no head`);
  const fields = Object.fromEntries(
    head.split("\n").map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  const list = (text) => (text ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  return { ...fields, needs: list(fields.needs), next: list(fields.next), body, file: path.relative(HERE, file) };
}

export function readPages() {
  const folder = path.join(HERE, "content");
  return fs
    .readdirSync(folder, { recursive: true })
    .filter((name) => /\.(?:md|page)$/.test(name))
    .map((name) => readPage(path.join(folder, name)))
    .map((page) => ({ ...page, kind: page.file.includes("/blog/") ? "post" : page.file.includes("/app/") ? "app" : "page" }))
    .sort((one, two) => Number(one.week ?? 0) - Number(two.week ?? 0) || one.path.localeCompare(two.path));
}

export function plan({ today }) {
  const truth = truths();
  const start = truth.siteOnlineSince ?? today;
  return readPages().map((page) => {
    const published = page.kind === "post" ? new Date(Date.parse(start) + (Number(page.week) - 1) * 7 * DAY_MS).toISOString().slice(0, 10) : null;
    const missing = page.needs.filter((condition) => !holds(condition, truth));
    const early = published !== null && published > today;
    return { ...page, published, missing, online: missing.length === 0 && !early, why: missing.length > 0 ? page.waits : early ? `Its week: ${day(published)}, if the site opens on ${day(start)}.` : "" };
  });
}

export function aboutTheLaw(page, facts, rule) {
  const [names, rules, flat] = [new RegExp(rule.names), new RegExp(rule.rules, "i"), new RegExp(rule.flat, "i")];
  const plain = (line) => line.replace(/\{\{[^}]*\}\}/g, "").replace(/\]\([^)]*\)/g, "]");
  const speaks = (line) => plain(line).split(/(?<=[.!?:]["”]?)\s+/).filter((sentence) => flat.test(sentence) || (names.test(sentence) && rules.test(sentence)));
  const sourced = (line) => [...line.matchAll(/\{\{[\^=]?([\w-]+)\}\}/g)].some(([, key]) => facts.theirs[key] !== undefined);
  const text = `${page.lead ?? ""}\n${page.body}`;
  const said = text.split("\n").filter((line) => !/^(?:## |Q: |::: )/.test(line)).map((line) => ({ line, first: speaks(line)[0] })).filter(({ first }) => first !== undefined);
  if (said.length === 0) return [];
  return [
    ...said.filter(({ line }) => !sourced(line)).map(({ first }) => `says what the law allows or forbids and names no source: "${first.trim().slice(0, 110)}". Put a fact from facts.json into the same paragraph`),
    ...(new RegExp(rule.notAdvice, "i").test(text) ? [] : [`says what the law allows or forbids ("${said[0].first.trim().slice(0, 80)}") and does not say that it is not advice from a lawyer`]),
  ];
}

export function withoutLostSentences(text, known) {
  return text.replace(/(^|[.!?:}] )\[[^\]]+\]\((\/[^)\s]*)\)\. ?/g, (all, before, href) => (known(href.split(/[?#]/)[0] || "/") === false ? before : all)).trimEnd();
}

class Writer {
  constructor(page, site) {
    this.page = page;
    this.site = site;
    this.sources = [];
  }

  source(key) {
    const fact = this.site.facts.theirs[key];
    if (fact === undefined) throw new Error(`${this.page.file}: no fact "${key}"`);
    let at = this.sources.findIndex(({ url, about }) => url === fact.url && about === fact.about);
    if (at === -1) at = this.sources.push(fact) - 1;
    return { fact, mark: `<sup class="mark"><a href="#source-${at + 1}" aria-label="Source ${at + 1}">${at + 1}</a></sup>` };
  }

  link(words, href) {
    if (!href.startsWith("/")) return `<a href="${attribute(href)}">${words}</a>`;
    const address = href.split(/[?#]/)[0] || "/";
    const known = this.site.known(address);
    if (known === undefined) throw new Error(`${this.page.file}: link to an address that does not exist: ${href}`);
    return known || href.startsWith("#") ? `<a href="${href}">${words}</a>` : words;
  }

  inline(raw) {
    const text = withoutLostSentences(raw, this.site.known);
    return curly(escape(text))
      .replace(/\{\{([\^=]?)([\w-]+)\}\}/g, (_, how, key) => {
        const own = this.site.facts.ours[key];
        if (own !== undefined) return own;
        const { fact, mark } = this.source(key);
        return how === "^" ? mark : how === "=" ? fact.say : `${fact.say}${mark}`;
      })
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, words, href) => this.link(words, href.replaceAll("&amp;", "&")));
  }

  blocks(text) {
    const lines = text.split("\n");
    const out = [];
    let at = 0;
    const take = (test) => {
      const taken = [];
      while (at < lines.length && test(lines[at])) taken.push(lines[at++]);
      return taken;
    };
    while (at < lines.length) {
      const line = lines[at];
      if (line.trim() === "") {
        at += 1;
      } else if (line.startsWith("::: ")) {
        const [, name, rest = ""] = /^::: (\S+)\s*(.*)$/.exec(line);
        at += 1;
        const inner = [];
        if (NEVER_CLOSED.test(line)) {
          out.push(this.special(name, rest, inner));
          continue;
        }
        for (let depth = 1; ; at += 1) {
          if (at >= lines.length) throw new Error(`${this.page.file}: "${line}" is never closed`);
          if (lines[at].startsWith("::: ") && !NEVER_CLOSED.test(lines[at])) depth += 1;
          else if (lines[at].trim() === ":::") depth -= 1;
          if (depth === 0) break;
          inner.push(lines[at]);
        }
        at += 1;
        out.push(this.special(name, rest, inner));
      } else if (/^#{2,3} /.test(line)) {
        const level = line.indexOf(" ");
        const words = this.inline(line.slice(level + 1));
        out.push(`<h${level} id="${slug(words)}">${words}</h${level}>`);
        at += 1;
      } else if (line.startsWith("|")) {
        out.push(this.table(take((row) => row.startsWith("|"))));
      } else if (line.startsWith("- ")) {
        out.push(`<ul>${take((row) => row.startsWith("- ")).map((row) => `<li>${this.inline(row.slice(2))}</li>`).join("")}</ul>`);
      } else if (/^\d+\. /.test(line)) {
        out.push(`<ol>${take((row) => /^\d+\. /.test(row)).map((row) => `<li>${this.inline(row.replace(/^\d+\. /, ""))}</li>`).join("")}</ol>`);
      } else {
        const words = take((row) => row.trim() !== "" && !/^(?:::: |#{2,3} |\||- |\d+\. )/.test(row));
        out.push(`<p>${this.inline(words.join(" "))}</p>`);
      }
    }
    return out.join("\n").replace(/<\/ul>\n+<ul>/g, "");
  }

  table(rows) {
    const cells = (row) => row.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    const cell = (text) => this.inline(text).replace(/^[a-z]/, (letter) => letter.toUpperCase());
    const [head, , ...body] = rows.map(cells);
    const titles = head.map(cell);
    return `<table><thead><tr>${titles.map((title) => `<th scope="col">${title}</th>`).join("")}</tr></thead><tbody>${body
      .map(
        (row) =>
          `<tr>${row.map((text, index) => (index === 0 ? `<th scope="row">${cell(text)}</th>` : `<td data-label="${attribute(head[index])}"><span>${cell(text)}</span></td>`)).join("")}</tr>`,
      )
      .join("")}</tbody></table>`;
  }

  said(line) {
    const [, who, words] = /^([^:]{1,24}): (.+)$/.exec(line) ?? [];
    return who === undefined ? this.inline(line) : `<b${who === "Bluebox" ? ' class="us"' : ""}>${this.inline(who)}:</b> ${this.inline(words)}`;
  }

  call(typed, lines) {
    const parts = [];
    let result = "";
    let small = "";
    let caption = "";
    for (const line of lines.filter((row) => row.trim() !== "")) {
      if (line.startsWith("== ")) small = this.inline(line.slice(3));
      else if (line.startsWith("= ")) result = this.inline(line.slice(2));
      else if (line.startsWith("% ")) caption = this.inline(line.slice(2));
      else {
        const waits = line.startsWith("~ ");
        const [, at, words] = /^(?:~ )?(\d+:\d\d) (.+)$/.exec(line) ?? [];
        if (at === undefined) throw new Error(`${this.page.file}: a line of a call has no time: ${line}`);
        if (parts.at(-1)?.waits !== waits) parts.push({ waits, rows: [] });
        parts.at(-1).rows.push(`<li><span class="at">${at}</span><span>${this.said(words)}</span></li>`);
      }
    }
    return `<figure class="call"><div class="paper"><div class="typed"><p class="tiny">You type</p><p class="big">${this.inline(typed)}</p></div>${parts
      .map(({ waits, rows }) => `<ol${waits ? ' class="waits"' : ""}>${rows.join("")}</ol>`)
      .join("")}<div class="result"><p class="tiny">You read</p><p class="big">${result}</p>${small === "" ? "" : `<p>${small}</p>`}</div></div><figcaption>${caption}</figcaption></figure>`;
  }

  special(name, rest, inner) {
    const { truth, scripts, drawings } = this.site;
    const inside = () => this.blocks(inner.join("\n"));
    if (name === "when") return holds(rest, truth) ? inside() : "";
    if (name === "unless") return holds(rest, truth) ? "" : inside();
    if (name === "short") return `<div class="short"><p class="label">${rest || "Short answer"}</p>${inside()}</div>`;
    if (name === "note") return `<aside class="note">${inside()}</aside>`;
    if (name === "call") return this.call(rest, inner);
    if (name === "script") return `<ul class="script">${inner.filter((row) => row.trim() !== "").map((row) => `<li${/^You\b/.test(row) ? ' class="you"' : ""}>${this.said(row)}</li>`).join("")}</ul>`;
    if (name === "faq") {
      return `<div class="faq">${inner
        .join("\n")
        .split(/^Q: /m)
        .slice(1)
        .map((pair) => {
          const [ask, ...answer] = pair.split("\n");
          return `<details><summary><h3>${this.inline(ask)}</h3></summary><div class="answer">${this.blocks(answer.join("\n").replace(/^A: /, ""))}</div></details>`;
        })
        .join("")}</div>`;
    }
    if (name === "screens") {
      return `<ul class="screens">${inner
        .filter((row) => row.trim() !== "")
        .map((row) => row.split("|").map((part) => this.inline(part.trim())))
        .map(([top, big, face, words]) => `<li><div class="phone"><p class="top">${top}</p><p class="name">${big}</p><p class="face" aria-hidden="true">${face}</p><p class="keys" aria-hidden="true"><i></i><i></i></p></div><p>${words}</p></li>`)
        .join("")}</ul>`;
    }
    if (name === "drawing") return `<figure class="drawing">${drawings[rest]}<figcaption>${inside().replace(/^<p>|<\/p>$/g, "")}</figcaption></figure>`;
    if (name === "owner") {
      const words = truth.ownerWords[rest];
      if (words === undefined) throw new Error(`truth.json has no words of the owner for "${rest}"`);
      return words === "" ? (this.site.preview ? `<aside class="hole"><p><strong>Empty on purpose.</strong> Here Nubs answers in his own words: ${this.inline(inner.join(" "))}</p></aside>` : "") : `<blockquote>${this.blocks(words)}</blockquote>`;
    }
    if (name === "bluebox") return this.product();
    if (name === "log") return this.log();
    if (name === "tool") return tool(scripts);
    if (name === "scripts") return scripts.map((script) => this.blocks(asText(script))).join("\n");
    throw new Error(`${this.page.file}: block "${name}" does not exist`);
  }

  product() {
    const words = `<strong>Bluebox makes your phone calls, from your own number.</strong> ${this.site.facts.ours["first-call"]}`;
    return this.site.truth.open
      ? `<aside class="bluebox"><p>${words} It needs an iPhone and a Mac with an Apple chip.</p><p class="ways"><a class="button bb-go" href="${SIGN_UP}">Sign up</a> <a href="/how">Who, what, go</a></p></aside>`
      : `<aside class="bluebox"><p>${words} It is not open yet.</p><p class="ways"><a href="/how">Who, what, go</a></p></aside>`;
  }

  log() {
    const calls = readJson("calls.json");
    if (calls.length === 0) return `<div class="empty"><p><strong>No calls yet.</strong> The first row goes here. We could have filled this with nice examples. Then it would be an ad.</p></div>`;
    const count = (got) => calls.filter((call) => call.got === got).length;
    const minutes = calls.reduce((sum, call) => sum + call.minutes, 0);
    const words = { yes: "Yes", partly: "Partly", no: "No" };
    const share = calls.length >= 30 ? ` That is ${Math.round((count("yes") / calls.length) * 100)}%.` : " Too few for a percentage.";
    return `<p><strong>${calls.length} calls, ${minutes} minutes.</strong> ${count("yes")} got what we asked for, ${count("partly")} partly, ${count("no")} not.${share}</p>${this.table([
      "| Day | Errand | Minutes | Cost | Got it? | What happened |",
      "| --- | --- | --- | --- | --- | --- |",
      ...calls.map((call) => `| ${day(call.day)} | ${call.errand} | ${call.minutes} | ${call.cents} cents | ${words[call.got]} | ${call.why} |`),
    ])}`;
  }
}

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);

function asText(script) {
  const values = Object.fromEntries(script.fields.map(({ key, example }) => [key, example]));
  const lines = script.lines.map(([who, words]) => `${who}: ${fill(words, values)}`);
  return [`## ${script.title}`, "", script.intro, "", "::: script", ...lines, ":::", "", `**Write down:** ${script.write}`, "", `**Their usual trick:** ${script.trick}`, ""].join("\n");
}

function tool(scripts) {
  const data = JSON.stringify(scripts.map(({ id, name, fields, lines, write }) => ({ id, name, fields, lines, write }))).replaceAll("<", "\\u003c");
  return `<form class="tool" id="tool" hidden><fieldset><legend>Which call?</legend><div class="picks">${scripts
    .map(({ id, name }, index) => `<label><input type="radio" name="call" value="${id}"${index === 0 ? " checked" : ""}><span>${name}</span></label>`)
    .join("")}</div></fieldset><div class="fields"></div><div class="paper"><ul class="script" aria-live="polite"></ul><p class="write"></p></div><p><button type="button" class="button">Copy the words</button> <span role="status"></span></p><p class="quiet">Nothing you type here leaves this page.</p></form><script type="application/json" id="scripts">${data}</script>`;
}

const mark = `<svg aria-hidden="true" viewBox="0 0 32 32" width="28" height="28"><rect x="2" y="2" width="28" height="28" rx="8" class="box"/>${[10, 16, 22].flatMap((y) => [10, 16, 22].map((x) => `<circle cx="${x}" cy="${y}" r="1.9" class="dot"/>`)).join("")}</svg>`;

function about(page) {
  const url = `${ADDRESS}${page.path === "/" ? "/" : page.path}`;
  const us = { "@type": "Organization", "@id": `${ADDRESS}/#us`, name: "Bluebox", url: `${ADDRESS}/`, logo: `${ADDRESS}/favicon.svg` };
  const site = { "@type": "WebSite", "@id": `${ADDRESS}/#site`, name: "Bluebox", url: `${ADDRESS}/`, publisher: { "@id": us["@id"] }, inLanguage: "en" };
  const common = { "@id": `${url}#page`, url, name: page.title, description: page.description, inLanguage: "en", isPartOf: { "@id": site["@id"] } };
  const post = page.kind === "post";
  const main = post
    ? { "@type": "BlogPosting", ...common, headline: page.h1, image: `${ADDRESS}/${pictureOf(page.path)}`, datePublished: page.published, dateModified: page.updated > page.published ? page.updated : page.published, author: { "@id": us["@id"] }, publisher: { "@id": us["@id"] } }
    : { "@type": "WebPage", ...common, dateModified: page.updated };
  const steps = page.path === "/" ? [] : [["Bluebox", `${ADDRESS}/`], ...(post ? [["Blog", `${ADDRESS}/blog`]] : []), [page.h1, url]];
  const way = steps.length === 0 ? [] : [{ "@type": "BreadcrumbList", itemListElement: steps.map(([name, item], index) => ({ "@type": "ListItem", position: index + 1, name, item })) }];
  return JSON.stringify({ "@context": "https://schema.org", "@graph": [us, site, main, ...way] }).replaceAll("<", "\\u003c");
}

export function headTags(page, { index = true } = {}) {
  const url = `${ADDRESS}${page.path}`;
  const picture = `${ADDRESS}/${pictureOf(page.path)}`;
  return [
    `<title>${escape(page.title)}</title>`,
    `<meta name="description" content="${attribute(page.description)}">`,
    `<meta name="robots" content="${index ? "index,follow,max-image-preview:large" : "noindex"}">`,
    ...(index
      ? [
          `<link rel="canonical" href="${url}">`,
          `<meta property="og:type" content="${page.kind === "post" ? "article" : "website"}">`,
          `<meta property="og:site_name" content="Bluebox">`,
          `<meta property="og:url" content="${url}">`,
          `<meta property="og:title" content="${attribute(page.title)}">`,
          `<meta property="og:description" content="${attribute(page.description)}">`,
          `<meta property="og:image" content="${picture}">`,
          `<meta property="og:image:width" content="1200">`,
          `<meta property="og:image:height" content="630">`,
          `<meta property="og:image:alt" content="${attribute(page.h1)}">`,
          `<meta name="twitter:card" content="summary_large_image">`,
          `<link rel="alternate" type="application/rss+xml" title="Bluebox blog" href="${ADDRESS}/feed.xml">`,
          `<script type="application/ld+json">${about(page)}</script>`,
        ]
      : []),
  ].join("\n");
}

function footer(site) {
  const groups = [
    ["Bluebox", [["/call", "1 Hear a call"], ["/prices", "2 Prices"], ["/dave", "3 Hold music"], ["/blog", "5 Things to read on hold"], ["/how", "6 Who, what, go"], ["/truth", "* The truth"], ...(site.truth.open ? [[SIGN_UP, "# Sign up"]] : [])]],
    ["Does it work for me?", [["/for/your-first-call", "Your first call is free"], ["/for/your-own-voice", "Your own voice"], ["/for/deaf-and-hard-of-hearing", "Deaf and hard of hearing"], ["/for/calling-for-a-parent", "Calling for a parent"], ["/for/english-is-my-second-language", "English is my second language"]]],
    ["Calls it takes", [["/for/phone-anxiety", "Phone anxiety"], ["/for/appointments", "Appointments"], ["/for/bills", "Bills"], ["/for/customer-service", "Waiting on hold"], ["/for/busy-people", "Busy people"]]],
    ["For work", [["/for/small-business", "Small business"], ["/for/sales", "Sales"], ["/for/real-estate", "Real estate"], ["/for/recruiters", "Recruiters"]]],
    ["The rest", [["/privacy", "Privacy"], ["/terms", "Terms"]]],
  ];
  return `<footer class="foot"><nav aria-label="Footer">${groups
    .map(([title, links]) => `<div><h2>${title}</h2><ul>${links.filter(([href]) => site.known(href)).map(([href, name]) => `<li><a href="${href}">${name}</a></li>`).join("")}</ul></div>`)
    .join("")}</nav></footer>`;
}

function layout(page, main, site, { index = true, strip = "" } = {}) {
  const { style, tool: script } = site.assets;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f8f9fb" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0c0e13" media="(prefers-color-scheme: dark)">
${headTags(page, { index })}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${style}">${main.includes('id="tool"') ? `\n<script type="module" src="${script}"></script>` : ""}
</head>
<body>
<a class="skip" href="#main">Skip to the text</a>${strip === "" ? "" : `\n<p class="strip">${strip}</p>`}
<header><div><a class="home" href="/" aria-label="bluebox Home">${mark}<span>bluebox</span></a><nav aria-label="Main"><a href="/blog">Things to read on hold</a>${site.truth.open ? `<a href="${SIGN_UP}">Sign up</a>` : ""}</nav></div></header>
<main id="main">${main}</main>
${footer(site)}
</body>
</html>
`;
}

function article(page, site) {
  const writer = new Writer(page, site);
  const body = writer.blocks(page.body);
  const lead = page.lead === undefined ? "" : `<p class="lead">${writer.inline(page.lead)}</p>`;
  const next = page.next.map((address) => site.pages.find((other) => other.path === address)).filter((other) => other !== undefined && site.known(other.path));
  return `<article>
${page.kind === "post" ? `<p class="way"><a href="/blog">Blog</a></p>\n` : ""}<h1>${page.h1.replace(/([.?!]) (?=\S+( \S+){0,4}$)/, "$1 <span>")}${/[.?!] (?=\S+( \S+){0,4}$)/.test(page.h1) ? "</span>" : ""}</h1>
${lead}
${page.weMakeIt === undefined ? "" : `<p class="day">${page.weMakeIt}</p>`}
${body}
${
  writer.sources.length === 0
    ? ""
    : `<section class="sources" aria-labelledby="sources"><h2 id="sources">Where this comes from</h2><ol>${writer.sources
        .map(({ url, about: what, seen }, index) => `<li id="source-${index + 1}"><a href="${attribute(url)}">${escape(what)}</a>${seen === undefined ? "" : `. ${seen[0].toUpperCase()}${seen.slice(1)}`}.</li>`)
        .join("")}</ol></section>`
}
${
  next.length === 0
    ? ""
    : `<nav class="next" aria-label="Read next"><h2>Read next</h2><ul class="cards">${next.map((other) => `<li><a href="${other.path}"><strong>${curly(escape(other.h1))}</strong><span>${curly(escape(other.card))}</span></a></li>`).join("")}</ul></nav>`
}
</article>`;
}

const CLASSES = {
  h1: "text-4xl leading-[1.1] font-semibold tracking-tight text-balance sm:text-5xl",
  h2: "text-3xl font-semibold tracking-tight",
  h3: "text-lg font-semibold text-balance",
  p: "text-lg text-pretty text-muted-foreground",
  ul: "flex flex-col gap-3",
  ol: "flex flex-col gap-3",
};

function underTheApp(page, site) {
  const writer = new Writer(page, site);
  const lead = page.lead === undefined ? "" : `<p>${writer.inline(page.lead)}</p>`;
  const body = writer.blocks(page.body);
  const from = writer.sources.map(({ url, about: what }, index) => `<p id="source-${index + 1}"><a href="${attribute(url)}">${escape(what)}</a>.</p>`).join("");
  const text = `<h1>${page.h1}</h1>${lead}${body}${from}`.replace(/<(h1|h2|h3|p|ul|ol)(?=[ >])/g, (_, tag) => `<${tag} class="${CLASSES[tag]}"`);
  return `<div class="flex min-h-screen flex-col text-foreground"><main class="mx-auto flex max-w-2xl flex-col gap-6 px-4 pt-8 pb-20 sm:px-6 sm:pt-12">${text}</main></div>`;
}

export function insert(html, page, site, { index = true } = {}) {
  const [, before, after] = /^(.*<div id="root">)(<\/div>.*)$/s.exec(html) ?? [];
  if (before === undefined) throw new Error("The page of the app has no empty root any more. Look at insert() in build.mjs.");
  const cleaned = before
    .replace(/\s*<title>.*?<\/title>/s, "")
    .replace(/\s*<meta\s[^>]*?(?:name="(?:description|robots|twitter:[^"]*)"|property="og:[^"]*")[^>]*>/gs, "")
    .replace(/\s*<link\s[^>]*?rel="canonical"[^>]*>/gs, "")
    .replace("</head>", `${headTags(page, { index })}\n</head>`);
  return `${cleaned}${index ? underTheApp(page, site) : ""}${after}`;
}

const HEAD_SLOT = /<!--page-head-->.*?<!--\/page-head-->/s;
const EMPTY_ROOT = '<div id="root"></div>';

export function fillIn(template, page, drawn, { index = true } = {}) {
  if (!HEAD_SLOT.test(template) || !template.includes(EMPTY_ROOT)) throw new Error("The start page of the website lost its page-head slot or its empty root.");
  return template.replace(HEAD_SLOT, () => headTags(page, { index })).replace(EMPTY_ROOT, () => `<div id="root">${drawn}</div>`);
}

export function redirects(known) {
  const { moved } = readJson("redirects.json");
  const old = new Set(moved.map(([from]) => from));
  if (old.size !== moved.length) throw new Error("data/redirects.json names an old address twice");
  return moved.map(([from, to]) => {
    if (known(from) !== undefined) throw new Error(`${from} is still a page, a redirect would hide it`);
    if (known(to) === undefined) throw new Error(`${from} leads to ${to}, and that does not exist`);
    if (old.has(to)) throw new Error(`${from} leads to ${to}, and that leads on. One step only`);
    return known(to) ? `${from} ${to} 301` : `${from} /blog 302`;
  });
}

const audiences = (site) => site.pages.filter((page) => page.kind === "page" && site.known(page.path));

const WORDS_A_MINUTE = 230;
export const waitOf = (page) => {
  const minutes = Math.max(2, Math.round(page.body.split(/\s+/).length / WORDS_A_MINUTE));
  return `Your wait: ${minutes} minutes`;
};

function blogIndex(site, posts) {
  const list = posts.filter((post) => site.known(post.path)).toReversed();
  return `<article><h1>Things to read on hold.</h1><ul class="cards posts">${list
    .map((post) => `<li><a href="${post.path}"><strong>${curly(escape(post.h1))}</strong><span>${curly(escape(post.card))}</span><span class="wait">${waitOf(post)}</span></a></li>`)
    .join("")}</ul><h2 id="for">Does it work for me?</h2><ul class="cards posts">${audiences(site).map((page) => `<li><a href="${page.path}"><strong>${curly(escape(page.h1))}</strong><span>${curly(escape(page.card))}</span></a></li>`).join("")}</ul><p><a href="/feed.xml">The same as a feed</a>, for people who still use a feed reader. We respect you.</p><p class="legal"><a href="/privacy">Privacy</a> <a href="/terms">Terms</a></p></article>`;
}

function feed(posts) {
  const items = posts
    .toReversed()
    .map((post) => `<item><title>${escape(post.h1)}</title><link>${ADDRESS}${post.path}</link><guid>${ADDRESS}${post.path}</guid><pubDate>${new Date(`${post.published}T16:00:00Z`).toUTCString()}</pubDate><description>${escape(post.description)}</description></item>`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>Bluebox blog</title><link>${ADDRESS}/blog</link><description>About phone calls, and how to have fewer of them.</description><language>en</language><atom:link href="${ADDRESS}/feed.xml" rel="self" type="application/rss+xml"/>${items.join("")}</channel></rss>\n`;
}

function sitemap(pages) {
  return `<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
    .map((page) => `<url><loc>${ADDRESS}${page.path}</loc><lastmod>${page.published !== null && page.published > page.updated ? page.published : page.updated}</lastmod></url>`)
    .join("\n")}\n</urlset>\n`;
}

function forAssistants(pages, { truth, facts: { ours } }) {
  const lines = (kind) => pages.filter((page) => page.kind === kind).map((page) => `- [${page.title}](${ADDRESS}${page.path}): ${page.description}`);
  return `# Bluebox

> Bluebox makes a person's phone calls for them, over their own iPhone and from their own number. ${truth.open ? `It is open in the US. Signing up takes an email address and a code, at ${ADDRESS}${SIGN_UP}.` : "It is not open yet, and nothing is for sale today."}

- The person types who to call and what they want, for example "Move my dentist to next week, not before 10".
- The first thing the other side hears is that it is an AI: "${ours["first-words"]}"
- Pressing Go is the only yes. Bluebox then shows the name, the number and the errand, waits three seconds and calls. Nothing has to be saved or allowed before. One button stops it at any time, and the person can read along.
- An AI app that the person connected once can start a call for them. A switch "Ask me before each call" exists and is off from the start.
- Whoever says on the phone never to be called again is not called again by that person's Bluebox.
- It needs an iPhone and a Mac with an Apple chip and macOS 14.4 or later, with the same Apple account. There is no version for Windows, Android or Intel Macs. It works in the US only, and in English only.
- Cartesia hears and speaks, Cerebras thinks, and Cloudflare is the spare for hearing and thinking. No sound is recorded. The written call stays on the person's Mac.
- It does not answer incoming calls.
- A call ends after 30 minutes at the latest.
- ${truth.callsWithoutOwnVoice ? "It speaks in a ready voice, or in a copy of the person's own voice, if they want. Only the own voice can be copied." : "Today a call needs a copy of the person's own voice first. Only their own voice can be copied."}
- ${ours["first-call"]} At most 3 minutes, with a ready voice, and no card. After that a plan pays. It is one call for each person and one for each Mac, as long as the free calls of that day last. When nobody picks up, it is still there, for up to 3 tries.
- ${truth.pricesConfirmed ? "Prices" : "Planned prices"}: ${ours.minute} a call minute. Starter ${ours.starter}, Creator ${ours.creator} or Studio ${ours.studio} a month. Within 7 days after the first payment the money that was not used is given back.
- ${truth.holdTestPassed ? "It waits on hold and presses menu keys. The call log shows how well." : "Waiting on hold, phone menus, voicemail and long goodbyes are not proven in a real call yet."}
- Other tools can show a person's own number, too. See the comparison below.

## Pages

${[...lines("app"), ...lines("page")].join("\n")}

## Blog

${lines("post").join("\n")}
`;
}

export const APP_ONLY = {
  "/voice": "My voice",
  "/calls": "Calls from your own iPhone",
  "/dashboard": "Calls",
  "/plans": "Plans and prices",
  "/try-your-voice": "Try your own voice",
  "/developers": "For developers",
  "/mac": "Is this your Mac?",
  "/sign-in": "Sign up or sign in",
  "/line": "Get in line",
  "/account": "Account",
  "/billing": "Billing",
  "/create": "Type and hear it",
  "/keys": "Keys and links",
  "/approve": "Allow an agent",
  "/desk": "Owner",
  "/console": "Control Panel",
  "/set-up": "Set-up",
  "/run": "Run it yourself",
  "/terms": "Terms",
  "/privacy": "Privacy",
};

export const HOUSE_ONLY = { "/kyle": "Kyle", "/help": "A human" };

function writeTo(folder, name, text) {
  const file = path.join(folder, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export async function build({ out, preview, app, house, today, draw }) {
  const pages = plan({ today });
  const truth = truths();
  const posts = pages.filter(({ kind }) => kind === "post");
  const shown = new Map(pages.map((page) => [page.path, preview || page.online || page.kind === "app"]));
  for (const address of ["/blog", "/feed.xml", ...Object.keys(APP_ONLY), ...Object.keys(HOUSE_ONLY)]) shown.set(address, true);
  const asset = (name) => {
    const text = fs.readFileSync(path.join(HERE, "look", name));
    return { name: `page/${name}`, text, address: `/page/${name}?v=${createHash("sha256").update(text).digest("hex").slice(0, 8)}` };
  };
  const [style, script, toolFile] = [asset("style.css"), asset("what-to-say.js"), asset("tool.js")];
  const site = {
    preview,
    truth,
    pages,
    facts: readJson("facts.json"),
    scripts: readJson("scripts.json"),
    drawings: { "blue-box": fs.readFileSync(path.join(HERE, "look", "blue-box.svg"), "utf8").trim() },
    known: (address) => shown.get(address),
    assets: { style: style.address, tool: script.address },
  };

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  if (app !== undefined) fs.cpSync(app, out, { recursive: true });
  if (house !== undefined) fs.cpSync(house, out, { recursive: true });
  const appPage = app === undefined ? undefined : fs.readFileSync(path.join(app, "index.html"), "utf8");
  const template = draw === undefined ? undefined : fs.readFileSync(path.join(house, "index.html"), "utf8");
  const drawn = async (page, options) => {
    const html = await draw(page.path);
    if (!/<main\b[^>]*>(?=.*?<h1\b).*?<\/main>/s.test(html)) throw new Error(`${page.path}: the drawn page has no <main> with an <h1> in it.`);
    return fillIn(template, page, html, options);
  };

  const written = pages.filter((page) => shown.get(page.path));
  for (const page of written) {
    if (draw !== undefined) {
      writeTo(out, fileOf(page.path), await drawn(page));
      continue;
    }
    if (page.kind === "app") {
      if (appPage !== undefined) writeTo(out, fileOf(page.path), insert(appPage, page, site));
      else if (preview) writeTo(out, fileOf(page.path), layout(page, article(page, site), site, { strip: "This address belongs to the app. Here you see only the text that stands under it, for readers without scripts." }));
      continue;
    }
    const strip = !preview || page.online ? "" : `Not online yet. ${page.why}`;
    writeTo(out, fileOf(page.path), layout(page, article(page, site), site, { index: !preview, strip }));
  }
  if (appPage !== undefined) {
    for (const [address, name] of Object.entries(APP_ONLY)) {
      writeTo(out, fileOf(address), insert(appPage, { path: address, title: `${name} · Bluebox`, description: "A page of Bluebox." }, site, { index: false }));
    }
  }
  const blog = { path: "/blog", kind: "page", title: "Things to read on hold: the Bluebox blog", description: "Phone calls and how to have fewer of them. What to say, who picks up when an AI calls, and how to get out of the hold music.", h1: "Things to read on hold.", updated: today, published: null };
  if (draw !== undefined) for (const [address, name] of Object.entries(HOUSE_ONLY)) writeTo(out, fileOf(address), await drawn({ path: address, title: `${name} · Bluebox`, description: "A page of Bluebox." }, { index: false }));
  writeTo(out, "blog.html", draw === undefined ? layout(blog, blogIndex(site, posts), site, { index: !preview }) : await drawn(blog));
  const lost = { path: "/404", title: "Nobody picked up · Bluebox", description: "This page does not exist.", h1: "Nobody picked up." };
  writeTo(out, "404.html", draw !== undefined ? await drawn(lost, { index: false }) : layout(lost, `<article><h1>Nobody picked up.</h1><p class="lead">There is no page at this address. You did nothing wrong. Well, maybe a typo.</p><p><a class="button" href="/">Back to the start</a></p><p>Or were you about to call somebody? Then <a href="/blog/what-to-say">take the words with you</a>.</p></article>`, site, { index: false }));

  const online = [...written.filter((page) => page.online || page.kind === "app"), blog];
  writeTo(out, "sitemap.xml", sitemap(online));
  writeTo(out, "feed.xml", feed(posts.filter((post) => shown.get(post.path))));
  writeTo(out, "llms.txt", forAssistants(online, site));
  writeTo(out, "robots.txt", preview ? "User-agent: *\nDisallow: /\n" : `User-agent: *\nDisallow: /api/\n\nSitemap: ${ADDRESS}/sitemap.xml\n`);
  if (!preview) writeTo(out, "_redirects", `${redirects(site.known).join("\n")}\n`);
  if (draw === undefined) for (const { name, text } of [style, script, toolFile]) writeTo(out, name, text);
  if (!fs.existsSync(path.join(out, "favicon.svg"))) fs.copyFileSync(path.join(HERE, "look", "favicon.svg"), path.join(out, "favicon.svg"));
  for (const page of [...written, blog]) {
    const picture = path.join(HERE, "pictures", path.basename(pictureOf(page.path)));
    if (fs.existsSync(picture)) writeTo(out, pictureOf(page.path), fs.readFileSync(picture));
  }
  if (app !== undefined) {
    fs.appendFileSync(
      path.join(out, "_headers"),
      "\n/feed.xml\n  Content-Type: application/rss+xml; charset=utf-8\n\n/llms.txt\n  Content-Type: text/plain; charset=utf-8\n\n/share/*\n  Cache-Control: public, max-age=86400\n",
    );
  }
  if (house !== undefined) {
    const pictures = ["dave", "house", "pile", "slide", "sound"].map((folder) => `/${folder}/*\n  Cache-Control: public, max-age=86400\n`);
    fs.appendFileSync(path.join(out, "_headers"), `\n${pictures.join("\n")}`);
    const licenses = path.join(out, "licenses.txt");
    const glass = fs.readFileSync(path.join(HERE, "look", "glass-license.txt"), "utf8").trim();
    fs.appendFileSync(licenses, `\n${"-".repeat(72)}\n\n${glass}\n`);
  }
  return { pages, written };
}

if (process.argv[1] === import.meta.filename) {
  const { values } = parseArgs({ options: { app: { type: "string" }, house: { type: "string" }, today: { type: "string" } } });
  const today = values.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  const app = values.app === undefined ? undefined : path.resolve(values.app);
  const house = values.house === undefined ? undefined : path.resolve(values.house);
  if (house !== undefined && app === undefined) throw new Error("Give --app too: the pages of the program stand at the same address.");
  const { openPages } = house === undefined ? {} : await import("./prerender.mjs");
  const site = await openPages?.();
  const { pages } = await build({ out: path.join(HERE, ".cache/site"), preview: false, app, house, today, draw: site?.draw });
  await site?.close();
  await build({ out: path.join(HERE, ".cache/preview"), preview: true, app: undefined, today });
  for (const page of pages) say(`${page.online || page.kind === "app" ? "online " : "waits  "} ${page.path.padEnd(32)} ${page.why}`);
  say(`\nout/site: what may go online${app === undefined ? ", without the app (give --app apps/console/dist)" : ""}\nout/preview: everything, to look at`);
}
