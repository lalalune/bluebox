import { isRecord, type FindView } from "@bluebox/core";
import { findAnswer } from "../../gen/cloud__find.ts";
import { standInAddress, type Env } from "../env.vibe";
import { postJson } from "../reply.ts";
import { offer, type Candidate } from "./offer.ts";
import { businessesOn } from "./site.ts";
import { stateCalled } from "./towns.ts";
import { wantedIn } from "./wanted.ts";
import { keysOf, saidAs, wordsOf } from "./words.ts";

const PROVIDER = "ceramic";
const MOST_RESULTS = 10;
const MOST_SITES = 8;
const LONGEST_QUERY = 300;
const SITE_MS = 3_000;
const MOST_PAGE_BYTES = 500_000;
const OPENS_AS = "Mozilla/5.0 (compatible; Bluebox; +https://blueboxphone.com)";
const SHORTEST_OWN_WORD = 3;
const NOT_THEIR_OWN =
  /(?:^|\.)(?:yelp|tripadvisor|facebook|instagram|linkedin|twitter|x|tiktok|youtube|pinterest|reddit|google|apple|bing|yahoo|mapquest|yellowpages|whitepages|superpages|manta|bbb|foursquare|nextdoor|angi|thumbtack|healthgrades|zocdoc|vitals|booking|expedia|hotels|kayak|priceline|trivago|agoda|airbnb|vrbo|opentable|resy|doordash|grubhub|ubereats|seamless|postmates|groupon|wikipedia|wikidata|guestreservations|reservations|reservationcounter|hotelplanner|gethuman|chamberofcommerce|loc8nearme|birdeye|findlaw|avvo)\.[a-z.]{2,6}$/;

async function searchFor(env: Env, query: string): Promise<readonly string[]> {
  const asks = { gatewayId: env.CLOUD_FIND_GATEWAY ?? "", query, provider: PROVIDER, limit: MOST_RESULTS };
  const standIn = standInAddress(env.CLOUD_FIND_API ?? "");
  const answer = standIn === undefined ? await env.AI?.websearch?.(asks) : await postJson(`${standIn}/websearch`, asks);
  if (answer?.ok !== true) throw new Error("The search did not answer");
  const said: unknown = await answer.json();
  if (!isRecord(said) || !Array.isArray(said.items)) throw new Error("The search gave no list");
  return said.items.filter(isRecord).flatMap(({ url }) => (typeof url === "string" ? [url] : []));
}

/** @throws {never} */
function ownHost(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const { protocol, hostname, port, username } = new URL(address);
  const isPublicName = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z]$/.test(hostname) && !/\.(?:local|localhost|internal)$/.test(hostname);
  return protocol === "https:" && port === "" && username === "" && isPublicName && !NOT_THEIR_OWN.test(hostname)
    ? hostname.replace(/^www\./, "")
    : undefined;
}

/** @throws {never} */
function oneForEachHost(results: readonly string[]): readonly (readonly [string, string])[] {
  const byHost = new Map<string, string>();
  for (const address of results) {
    const host = ownHost(address);
    if (host !== undefined && !byHost.has(host)) byHost.set(host, address);
  }
  return [...byHost].slice(0, MOST_SITES);
}

async function readPage(env: Env, address: string): Promise<string> {
  const standIn = standInAddress(env.CLOUD_FIND_API ?? "");
  const answer = await fetch(standIn === undefined ? address : `${standIn}/open/${encodeURIComponent(address)}`, {
    headers: { accept: "text/html", "user-agent": OPENS_AS },
    signal: AbortSignal.timeout(SITE_MS),
  });
  const isPage = answer.ok && (answer.headers.get("content-type") ?? "").startsWith("text/html");
  const hasMoved = standIn === undefined && ownHost(answer.url) === undefined;
  if (!isPage || hasMoved || answer.body === null) {
    await answer.body?.cancel();
    return "";
  }
  const reader = answer.body.getReader();
  const letters = new TextDecoder();
  let page = "";
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    page += letters.decode(part.value as Uint8Array, { stream: true });
    if (page.length > MOST_PAGE_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return page;
}

/** @throws {never} */
function isTheirOwn(host: string, name: string): boolean {
  const main = host.split(".").at(-2) ?? "";
  return keysOf(wordsOf(name)).some((word) => word.length >= SHORTEST_OWN_WORD && main.includes(word));
}

// spec/cloud/find.md, "Story: Find a business's number / The owner picks the source, and it stays closed until that source is ready"
export async function lookOnTheWeb(env: Env, { words, place }: { readonly words: string; readonly place: string }): Promise<FindView> {
  if (place === "") return { answer: findAnswer(false, 0, 0, 0, 0), near: "", which: [], places: [] };
  const results = await searchFor(env, `${words} ${place} phone number`.slice(0, LONGEST_QUERY));
  const { keys } = wantedIn(wordsOf(words));
  const said = saidAs(place);
  const state = stateCalled(wordsOf(place));
  const isMeant = ({ name, kind, town, state: its }: Candidate) =>
    town !== "" &&
    ` ${said} `.includes(` ${saidAs(town)} `) &&
    (state === undefined || state === its) &&
    keys.some((key) => ` ${saidAs(`${name} ${kind}`)} `.includes(` ${key.replace(/s$/, "")}`));
  const sites = await Promise.all(
    oneForEachHost(results).map(async ([from, address]) => {
      const found = businessesOn(await readPage(env, address).catch(() => "")).map((business) => ({ ...business, state: stateCalled(wordsOf(business.state)) ?? business.state, from }));
      return found.find((business) => isTheirOwn(from, business.name) && isMeant(business));
    }),
  );
  const places = offer(sites.filter((site) => site !== undefined));
  return { answer: findAnswer(true, 1, 0, 0, places.length), near: place, which: [], places };
}
