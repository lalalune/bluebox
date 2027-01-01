import { Effect } from "effect";
import { standIn, type StandIn } from "./stand-in.ts";

export type WebMood = "well" | "refuses" | "is slow";

interface Asks {
  readonly gatewayId?: string;
  readonly query?: string;
  readonly provider?: string;
  readonly limit?: number;
}

export interface FakeWeb extends StandIn {
  readonly asked: readonly Asks[];
  readonly opened: readonly string[];
  readonly feel: (mood: WebMood) => void;
  readonly shows: (hosts: readonly string[]) => void;
}

const noted = (note: unknown, more = "") =>
  `<!doctype html><html><head><title>Welcome</title><script type="application/ld+json">${JSON.stringify(note)}</script></head><body>${more}</body></html>`;
const address = (streetAddress: string, addressLocality: string, addressRegion: string, addressCountry = "US") => ({
  "@type": "PostalAddress",
  streetAddress,
  addressLocality,
  addressRegion,
  addressCountry,
});

const PAGES: Readonly<Record<string, string>> = {
  "https://www.luigis.example/": noted({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "Luigi&#39;s website" },
      { "@type": "Restaurant", name: "Luigi&#39;s", telephone: "(937) 555-0151", address: address("12 Main Street", "Harborview", "OH") },
      { "@type": "Restaurant", name: "Luigi's", telephone: "+1 740 555 0152", address: address("1 Alder Street", "St. Alder", "OH") },
    ],
  }),
  "https://luigis.example/menu": noted({ "@type": "Restaurant", name: "The same place again", telephone: "937-555-0159" }),
  "https://harborluigi.example/": noted(
    { "@type": "Restaurant", name: "Harbor Luigi", address: address("", "Harborview", "Ohio") },
    `<a href="tel:+1%20937-555-0153">Call us</a><a href="tel:9375550153">Call</a>`,
  ),
  "https://twonumbers.example/": `<title>Two Numbers</title><a href="tel:9375550154">Shop</a><a href="tel:9375550155">Office</a>`,
  "https://toronto.example/": noted({ "@type": "Restaurant", name: "Luigi's Toronto", telephone: "+1 416 555 0156", address: address("9 King Street", "Toronto", "ON", "CA") }),
  "https://hotline.example/": noted({ "@type": "LocalBusiness", name: "Luigi Hotline", telephone: "900-555-0157", address: address("1 Main Street", "Harborview", "OH") }),
  "https://station.example/": noted({ "@type": "PoliceStation", name: "Harborview Station", telephone: "937-555-0158", address: address("4 Civic Way", "Harborview", "OH") }),
  "https://www.yelp.com/biz/luigis": noted({ "@type": "Restaurant", name: "Luigi's on a list", telephone: "937-555-0160" }),
  "https://luigijanedoe.example/": noted({ "@type": "Person", name: "Jane Luigi", telephone: "937-555-0161", address: address("77 Quiet Street, Apt 4", "Harborview", "OH") }),
  "https://luigiroe.example/": `<title>Luigi Roe | My resume</title><a href="tel:9375550162">Call me</a>`,
  "https://luigifamily.example/": noted({
    "@type": "Restaurant",
    name: "Luigi Family Kitchen",
    telephone: "937-555-0163",
    address: address("9 Harbor Road", "Harborview", "OH"),
    founder: { "@type": "Restaurant", name: "Luigi Senior", telephone: "937-555-0164", address: address("5 Private Lane", "Harborview", "OH") },
  }),
  "https://luigis.guestreservations.example/": noted({ "@type": "Restaurant", name: "Luigi's", telephone: "855-555-0165", address: address("12 Main Street", "Harborview", "OH") }),
  "https://table-help-desk.example/": noted({ "@type": "Organization", name: "Luigi's Customer Service", telephone: "888-555-0166", address: address("12 Main Street", "Harborview", "OH") }),
  "https://luigismaine.example/": noted({ "@type": "Restaurant", name: "Luigi's", telephone: "207-555-0167", address: address("3 Pier Lane", "Harborview", "ME") }),
  "https://bobsplumbing.example/": noted({ "@type": "Plumber", name: "Bob's Plumbing", telephone: "937-555-0168", address: address("1 Elm Street", "Harborview", "OH") }),
  "https://broken.example/": `<script type="application/ld+json">{"name": "Broken</script><a href="tel:937">no</a>`,
};

const USUAL_RESULTS = [
  "https://www.luigis.example/",
  "https://luigis.example/menu",
  "https://harborluigi.example/",
  "https://twonumbers.example/",
  "https://toronto.example/",
  "https://hotline.example/",
  "https://station.example/",
  "https://www.yelp.com/biz/luigis",
  "https://broken.example/",
];

export async function startWeb(port = 0): Promise<FakeWeb> {
  const asked: Asks[] = [];
  const opened: string[] = [];
  let mood: WebMood = "well";
  let shown: readonly string[] = USUAL_RESULTS;
  const server = await standIn(async ({ method, path, body }) => {
    if (method === "POST" && path === "/websearch") {
      const asks = JSON.parse(body.toString("utf8")) as Asks;
      asked.push(asks);
      if (mood === "refuses") return { status: 502 };
      if (mood === "is slow") await Effect.runPromise(Effect.sleep("9 seconds"));
      const { query = "", limit = 0 } = asks;
      if (query === "" || query.length > 1_024 || limit < 1 || limit > 10) return { status: 400 };
      const others = ["http://plain.example/", "https://127.0.0.1/", "https://user@inside.example/", "https://nas.local/", "not an address"];
      const urls = query.startsWith("nobody") ? [] : [...others, ...shown];
      return { body: JSON.stringify({ items: urls.map((url) => ({ url, title: "Secret result text", description: "Call 937-555-0199" })), metadata: { query } }) };
    }
    const site = decodeURIComponent(path.replace(/^\/open\//, ""));
    opened.push(site);
    const page = PAGES[site];
    return page === undefined ? { status: 404 } : { type: "text/html; charset=utf-8", body: page };
  }, port);
  return {
    ...server,
    asked,
    opened,
    feel: (next) => {
      mood = next;
      shown = USUAL_RESULTS;
    },
    shows: (hosts) => {
      shown = hosts.map((host) => `https://${host}/`);
    },
  };
}
