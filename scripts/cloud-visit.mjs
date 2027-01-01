import fs from "node:fs";
import { URL } from "node:url";

const ANSWER_MS = 15_000;
const PAGES = ["/plans", "/calls", "/voice", "/sign-in", "/terms", "/privacy"];
const NO_KEY = ["SIGN_IN", "NOT_OPEN", "STOPPED"];
const NOT_FOR_SALE = ["NOT_OPEN", "FROZEN", "TEST_PAYMENTS"];
const NO_WORK = ["NOT_OPEN", "NO_PLAN", "NO_MONEY", "STOPPED"];
const HEADERS = { "x-content-type-options": "nosniff", "x-frame-options": "DENY" };
const NAVIGATES = { "sec-fetch-mode": "navigate", accept: "text/html" };

export function readRedirects(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => line.split(/\s+/))
    .map(([from, to, status = "302"]) => ({ from, to, status: Number(status) }))
    .filter(({ from }) => !/[*:]/.test(from));
}

class Wrong extends Error {}

function must(isSo, why) {
  if (!isSo) throw new Wrong(why);
}

function open(at) {
  return async (path, init = {}) => {
    const response = await globalThis.fetch(new URL(path, at), {
      redirect: "manual",
      signal: globalThis.AbortSignal.timeout(ANSWER_MS),
      ...init,
    });
    const text = await response.text();
    return { status: response.status, type: response.headers.get("content-type") ?? "", headers: response.headers, text };
  };
}

function errorIn(text) {
  try {
    return JSON.parse(text).error;
  } catch {
    return undefined;
  }
}

function pageChecks(ask) {
  const isPage = ({ status, type, text }, where) => {
    must(status === 200, `${where} answered ${status}`);
    must(type.startsWith("text/html") && text.includes("Bluebox"), `${where} is not one of our pages`);
  };
  return [
    [
      "The first page is there, with everything it needs",
      async () => {
        const first = await ask("/", { headers: NAVIGATES });
        isPage(first, "/");
        for (const [name, value] of Object.entries(HEADERS)) must(first.headers.get(name) === value, `The header ${name} is missing`);
        must((first.headers.get("content-security-policy") ?? "").includes("default-src"), "The rules for scripts (content-security-policy) are missing");
        const files = [...first.text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(([, file]) => file);
        must(files.length > 0, "The first page names no files");
        for (const file of files) {
          const { status, type } = await ask(file);
          must(status === 200 && !type.startsWith("text/html"), `${file} is missing`);
        }
      },
    ],
    [
      "Each page opens, for people and for search engines",
      async () => {
        for (const page of PAGES) {
          isPage(await ask(page, { headers: NAVIGATES }), page);
          isPage(await ask(page), `${page}, for a search engine,`);
        }
      },
    ],
    [
      "A file that is not there is not hidden behind a page",
      async () => {
        const { status, headers } = await ask("/assets/not-there.js", { headers: NAVIGATES });
        must(status === 404, `It answered ${status}`);
        must(!(headers.get("cache-control") ?? "").includes("immutable"), "Browsers would remember the wrong answer for a year");
      },
    ],
  ];
}

function doorChecks(ask) {
  const refuses = async (path, init, ...codes) => {
    const { status, text } = await ask(path, init);
    must(status >= 400 && codes.includes(errorIn(text)), `${path} answered ${status} ${errorIn(text) ?? ""}, not ${codes.join(" or ")}`);
  };
  const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return [
    [
      "Nobody gets in without a key, a sign-in or our own pages",
      async () => {
        await refuses("/v1/voices", {}, ...NO_KEY);
        await refuses("/v1/audio/speech", post({ input: "Hello" }), ...NO_KEY);
        await refuses("/v1/chat/completions", post({ model: "bluebox-brain", messages: [{ role: "user", content: "Hello" }] }), ...NO_KEY);
        await refuses("/v1/find", post({ words: "Luigi's in Dayton" }), ...NO_KEY);
        await refuses("/api/cloud/account", {}, "SIGN_IN");
        await refuses("/api/cloud/desk", {}, "SIGN_IN");
        await refuses("/api/cloud/codes", post({ email: "nobody@example.com" }), "NOT_ALLOWED");
      },
    ],
    [
      "A message that only pretends to come from Stripe is refused",
      async () => {
        const { status } = await ask("/stripe/webhook", { ...post({}), headers: { "stripe-signature": "t=1,v1=00" } });
        must(status >= 400, `It answered ${status}`);
      },
    ],
    [
      "An address for programs that does not exist says so",
      () => refuses("/api/cloud/not-there", {}, "NOT_FOUND"),
    ],
  ];
}

function nameChecks(at) {
  const { protocol, hostname } = new URL(at);
  if (protocol !== "https:") return [];
  const leadsTo = async (from, to) => {
    const { status, headers } = await open(from)("/plans?from=old");
    must([301, 308].includes(status) && headers.get("location") === `${to}/plans?from=old`, `${from} answered ${status} ${headers.get("location") ?? ""}`);
  };
  return [
    [`www.${hostname} leads to ${hostname}`, () => leadsTo(`https://www.${hostname}`, at)],
    [
      `http leads to https. If not, switch on "Always Use HTTPS" at Cloudflare`,
      () => leadsTo(`http://${hostname}`, at),
    ],
  ];
}

function oldAddressChecks(ask, redirects) {
  if (redirects.length === 0) return [];
  return [
    [
      `All ${redirects.length} old addresses lead to a page in one step`,
      async () => {
        for (const { from, to, status } of redirects) {
          const old = await ask(from, { headers: NAVIGATES });
          must(old.status === status && old.headers.get("location") === to, `${from} answered ${old.status} ${old.headers.get("location") ?? ""}, not ${status} ${to}`);
          const page = await ask(to, { headers: NAVIGATES });
          must(page.status === 200, `${from} leads to ${to}, and that answered ${page.status}`);
        }
      },
    ],
  ];
}

function strangerChecks(ask, { at, email, readCode }) {
  const ours = { origin: new URL(at).origin, "x-bluebox": "1", "content-type": "application/json" };
  let cookie = "";
  const call = async (method, path, body, headers = ours) => {
    const answer = await ask(path, { method, headers: { ...headers, ...(cookie === "" ? {} : { cookie }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { ...answer, body: answer.text === "" ? null : JSON.parse(answer.text) };
  };
  const done = ({ status, body }, what) => must(status === 200, `${what} was refused: ${status} ${body?.error ?? ""} ${body?.message ?? ""}`);
  let key;
  return [
    [
      "A stranger gets a code by mail and signs in",
      async () => {
        const asked = await call("POST", "/api/cloud/codes", { email });
        done(asked, "Asking for a code");
        const entered = await call("POST", "/api/cloud/sessions", { codeId: asked.body.codeId, code: await readCode() });
        must(entered.body?.error !== "MUST_AGREE", `${email} has no account yet, and only a person can say yes to the terms. Sign in with it once on the page, then run this again`);
        done(entered, "The code");
        cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0];
        must(cookie !== "", "No sign-in was kept");
        const account = await call("GET", "/api/cloud/account");
        done(account, "The account page");
        must(account.body.email === email, "The account belongs to somebody else");
      },
    ],
    [
      "The wallet opens, and the shop leads to Stripe or says that nothing is for sale. Nothing is paid",
      async () => {
        done(await call("GET", "/api/cloud/wallet"), "The wallet");
        const bought = await call("POST", "/api/cloud/checkout", { item: "Starter" });
        if (bought.status === 200) must(new URL(bought.body.url).protocol === "https:" || new URL(at).protocol === "http:", "The way to pay is not safe");
        else must(NOT_FOR_SALE.includes(bought.body?.error), `Buying was refused with ${bought.body?.error}`);
      },
    ],
    [
      "A new key works, does nothing without money, and is dead once it is removed",
      async () => {
        const account = await call("GET", "/api/cloud/account");
        const project = account.body.projects[0].id;
        const made = await call("POST", `/api/cloud/projects/${project}/keys`, { name: "Test after publishing" });
        done(made, "Making a key");
        key = { authorization: `Bearer ${made.body.key}`, "content-type": "application/json" };
        const id = made.body.account.projects.flatMap(({ keys }) => keys).find(({ name }) => name === "Test after publishing")?.id;
        const left = await call("GET", "/v1/left", undefined, key);
        const spoken = left.status === 200 && left.body.left_micros > 0 ? undefined : await call("POST", "/v1/audio/speech", { input: "Hello" }, key);
        done(await call("DELETE", `/api/cloud/keys/${id}`), "Removing the key");
        done(left, "Reading what is left");
        if (spoken !== undefined) must(NO_WORK.includes(spoken.body?.error), `Speaking without money answered ${spoken.status} ${spoken.body?.error ?? ""}`);
        const dead = await call("GET", "/v1/left", undefined, key);
        must(dead.status === 401, "A removed key still works");
      },
    ],
    [
      "Signing out works",
      async () => {
        await call("DELETE", "/api/cloud/sessions");
        const { status } = await call("GET", "/api/cloud/account");
        must(status === 401, `The account page still answered ${status}`);
      },
    ],
  ];
}

export async function visit({ at, say, redirects = [], email, readCode }) {
  const ask = open(at);
  const checks = [
    ...pageChecks(ask),
    ...doorChecks(ask),
    ...nameChecks(at),
    ...oldAddressChecks(ask, redirects),
    ...(email === undefined ? [] : strangerChecks(ask, { at, email, readCode })),
  ];
  let wrong = 0;
  for (const [what, check] of checks) {
    try {
      await check();
      say(`  good   ${what}`);
    } catch (cause) {
      wrong += 1;
      say(`  WRONG  ${what}\n         ${cause instanceof Wrong ? cause.message : `No answer: ${String(cause?.message ?? cause)}`}`);
    }
  }
  const { status } = await ask("/api/cloud/health").catch(() => ({ status: 0 }));
  say(status === 200 ? "  good   The service looks after itself every five minutes" : "  wait   The timer has not run yet. In the first five minutes after publishing that is normal. Look again later");
  const offer = await ask("/api/cloud/offer").then(({ text }) => JSON.parse(text)).catch(() => undefined);
  const doors = offer === undefined ? [] : [...(offer.signupsOpen ? ["sign-ups"] : []), ...offer.prices.filter(({ open: isOpen }) => isOpen).map(({ meter }) => meter), ...offer.items.filter(({ offered }) => offered).map(({ item }) => `buying ${item}`)];
  say(`\nOpen for people now: ${offer?.stopped ? "nothing, everything is stopped" : doors.join(", ") || "nothing"}.`);
  say(wrong === 0 ? "A stranger's way works. Nothing was paid." : `${wrong} things are wrong.`);
  return wrong === 0;
}
