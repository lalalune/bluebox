#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { TARGET } from "./deploy-cloud.mjs";

const ITEMS = [
  { id: "link_monthly", name: "Bluebox Link", about: "One address that lets your online agents use the Bluebox on your own computer.", cents: 500, monthly: true },
  { id: "starter_monthly", name: "Bluebox Starter", about: "Your own voice. $9 to spend each month, about 90 minutes of speech.", cents: 900, monthly: true },
  { id: "creator_monthly", name: "Bluebox Creator", about: "Three voices. $19 to spend each month, about 190 minutes of speech.", cents: 1900, monthly: true },
  { id: "studio_monthly", name: "Bluebox Studio", about: "Ten voices. $39 to spend each month, about 390 minutes of speech.", cents: 3900, monthly: true },
  { id: "topup_10", name: "Bluebox top-up, $10", about: "$10 to spend. It does not expire.", cents: 1000, monthly: false },
  { id: "topup_25", name: "Bluebox top-up, $25", about: "$25 to spend. It does not expire.", cents: 2500, monthly: false },
];
const MESSAGES = [
  "checkout.session.completed", "checkout.session.async_payment_succeeded", "payment_intent.succeeded", "invoice.paid",
  "customer.subscription.updated", "customer.subscription.deleted", "charge.refunded", "refund.updated", "refund.failed",
  "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed", "charge.dispute.funds_withdrawn", "charge.dispute.funds_reinstated",
];
const { values: ask } = parseArgs({ options: { live: { type: "boolean" }, webhook: { type: "string" }, put: { type: "boolean" }, local: { type: "boolean" }, folder: { type: "string", default: "apps/cloud" } } });
const say = (text) => process.stdout.write(`${text}\n`);
const stop = (why) => { process.stderr.write(`${why}\n`); process.exit(1); };

if (ask.live && ask.local) stop("A live key never goes into a local file.");
if (ask.webhook && !ask.put && !ask.local) stop("--webhook needs --put or --local, because Stripe shows its secret only once.");
if (ask.webhook && !/^https:\/\/[^/]+$/.test(ask.webhook)) stop("--webhook needs an https address without a path, for example https://blueboxphone.com");
const folder = resolve(ask.folder), settings = join(folder, ".dev.vars");
if ((ask.put || ask.local) && !existsSync(join(folder, "wrangler.jsonc"))) stop(`${folder} is not the cloud folder of Bluebox.`);
const api = process.env.CLOUD_STRIPE_API || "https://api.stripe.com";
if (api !== "https://api.stripe.com" && !/^http:\/\/127\.0\.0\.1:\d+$/.test(api)) stop("CLOUD_STRIPE_API is for tests and accepts only 127.0.0.1.");

function hidden(question) {
  if (!process.stdin.isTTY) stop("Run this in a terminal, so that the key stays hidden.");
  return new Promise((done) => {
    let typed = "";
    process.stdin.setRawMode(true).setEncoding("utf8").resume();
    process.stdout.write(question);
    process.stdin.on("data", function read(text) {
      for (const letter of text) {
        if (letter === "\u0003") { process.stdin.setRawMode(false); process.exit(130); }
        if (letter === "\r" || letter === "\n") { process.stdin.setRawMode(false).pause().off("data", read); process.stdout.write("\n"); return done(typed.trim()); }
        typed = letter === "\u007f" ? typed.slice(0, -1) : typed + letter;
      }
    });
  });
}

const key = await hidden(`Paste your Stripe ${ask.live ? "LIVE" : "test"} key and press Return (nothing is shown): `);
if (!new RegExp(`^(sk|rk)_${ask.live ? "live" : "test"}_[A-Za-z0-9]+$`).test(key)) stop(ask.live ? "That is not a live key." : "That is not a test key. It starts with sk_test_ or rk_test_.");

async function stripe(method, path, form) {
  const answer = await globalThis.fetch(`${api}${path}`, { method, headers: { authorization: `Bearer ${key}`, "stripe-version": "2026-12-16.endive" }, ...(form && { body: new globalThis.URLSearchParams(form) }) });
  const body = await answer.json().catch(() => ({}));
  if (!answer.ok) stop(`Stripe said no (${answer.status}): ${String(body.error?.message ?? "no reason").replaceAll(key, "your key")}`);
  return body;
}
async function all(path) {
  const found = [];
  for (let after = ""; ;) {
    const page = await stripe("GET", `${path}${path.includes("?") ? "&" : "?"}limit=100${after && `&starting_after=${after}`}`);
    found.push(...page.data);
    if (!page.has_more) return found;
    after = page.data.at(-1).id;
  }
}

const products = await all("/v1/products?active=true"), prices = {};
for (const item of ITEMS) {
  const product = products.find((p) => p.metadata?.bluebox === item.id) ?? await stripe("POST", "/v1/products", { name: item.name, description: item.about, "metadata[bluebox]": item.id });
  const fits = (p) => p.currency === "usd" && p.unit_amount === item.cents && (item.monthly ? p.recurring?.interval === "month" && p.recurring.interval_count === 1 : !p.recurring);
  const old = (await all(`/v1/prices?active=true&product=${product.id}`)).find(fits);
  const price = old ?? await stripe("POST", "/v1/prices", { product: product.id, currency: "usd", unit_amount: String(item.cents), ...(item.monthly && { "recurring[interval]": "month" }) });
  prices[`STRIPE_PRICE_${item.id.toUpperCase()}`] = price.id;
  say(`${old ? "already there" : "made        "}  ${item.name}  $${item.cents / 100}${item.monthly ? " a month" : ""}  ${price.id}`);
}

const secrets = { STRIPE_SECRET_KEY: key };
if (ask.webhook) {
  const url = `${ask.webhook}/stripe/webhook`, old = (await all("/v1/webhook_endpoints")).find((w) => w.url === url && w.status === "enabled");
  if (old) say(`already there  messages to ${url}. Stripe shows its secret only on its own page.`);
  else {
    const made = await stripe("POST", "/v1/webhook_endpoints", { url, description: "Bluebox", api_version: "2026-12-16.endive", ...Object.fromEntries(MESSAGES.map((m, i) => [`enabled_events[${i}]`, m])) });
    secrets.STRIPE_WEBHOOK_SECRET = made.secret;
    say(`made          messages to ${url}`);
  }
}
if (ask.local) {
  const mine = { ...secrets, ...prices }, kept = existsSync(settings) ? readFileSync(settings, "utf8").split("\n").filter((line) => line && !(line.split("=")[0] in mine)) : [];
  writeFileSync(settings, `${[...kept, ...Object.entries(mine).map(([name, value]) => `${name}=${value}`)].join("\n")}\n`, { mode: 0o600 });
  chmodSync(settings, 0o600);
  say(`saved the test key and the prices in ${settings}`);
}
if (ask.put) for (const [name, value] of Object.entries(secrets)) {
  const wrangler = join(folder, "node_modules/wrangler/bin/wrangler.js");
  const sent = spawnSync(process.execPath, [wrangler, "secret", "put", name, "--name", TARGET.worker], { cwd: folder, input: value, stdio: ["pipe", "ignore", "pipe"], encoding: "utf8" });
  if (sent.status !== 0) stop(`Cloudflare did not take ${name}: ${sent.stderr.replaceAll(value, "the secret").slice(0, 400)}`);
  say(`${name} is with Cloudflare now`);
}
say(`\nPrices, for the settings of the service:\n${Object.entries(prices).map(([name, id]) => `${name}=${id}`).join("\n")}`);
