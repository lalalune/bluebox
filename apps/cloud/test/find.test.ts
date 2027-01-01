// spec/cloud/find.md, "Story: Find a business's number"
import fs from "node:fs";
import path from "node:path";
import { FREE_CALL_HEADER, type FindAsk, type FindView, type RefusalBody } from "@bluebox/core";
import { Effect } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { unstable_splitSqlQuery } from "wrangler";
import { findsADay, houseFindsADay, oldestListInDays, warnFromDays, wishesADay } from "../gen/cloud__find.ts";
import type { Env } from "../src/env.vibe";
import { isFromAnotherState } from "../src/find/area-codes.ts";
import { tidyPlaces } from "../src/find/calls.vibe";
import { helpNeeded, isForEmergencies } from "../src/find/emergency.ts";
import { offeredNumber } from "../src/find/offer.ts";
import { businessesOn } from "../src/find/site.ts";
import { dateOfReadySource } from "../src/find/source.ts";
import { lookOnTheWeb } from "../src/find/web-search.ts";
import { isOneSlipAway, saidAs } from "../src/find/words.ts";
import { OWNER_EMAIL, startCloud, type RunningCloud } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { LUIGI, NEVER_OFFERED, OTHER_LUIGI, listFrom, pretendPlaces } from "./fake-places.ts";
import { startSpeech, voiceVars, type FakeSpeech } from "./fake-speech.ts";
import { startWeb, type FakeWeb } from "./fake-web.ts";
import { Visitor } from "./people.ts";
import { givePlan } from "./voice.ts";

const TODAY = new Date();
const TABLES = path.resolve(import.meta.dirname, "../places/0001_places.sql");

interface Town {
  readonly cloud: RunningCloud;
  readonly accountId: string;
  readonly find: (asks: Partial<FindAsk>, more?: Readonly<Record<string, string>>) => Promise<{ readonly status: number; readonly view: FindView; readonly refused: RefusalBody }>;
  readonly counted: () => Promise<readonly number[]>;
}

let mail: FakeMail;
let speech: FakeSpeech;
let web: FakeWeb;

async function openTown(vars: Readonly<Record<string, string>>): Promise<Town> {
  const cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", ...voiceVars(speech), ...vars });
  const owner = new Visitor(cloud);
  const { id: accountId, projects } = await owner.enter(mail, OWNER_EMAIL);
  const { key } = (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "My Mac" }, { id: projects[0]?.id ?? "" })).body;
  return {
    cloud,
    accountId,
    find: async (asks, more = {}) => {
      const response = await cloud.fetch("/v1/find", { method: "POST", headers: { authorization: `Bearer ${key}`, ...more }, body: JSON.stringify(asks) });
      const body: unknown = await response.json();
      return { status: response.status, view: body as FindView, refused: body as RefusalBody };
    },
    counted: async () => {
      const { results } = await cloud.env.DB.prepare("SELECT count FROM tries WHERE what LIKE 'find-%' ORDER BY what").all<{ readonly count: number }>();
      return results.map(({ count }) => count);
    },
  };
}

async function openForCalls({ cloud, accountId }: Town): Promise<void> {
  await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1").run();
  await givePlan(cloud, accountId, "Starter");
}

async function loadPlaces(env: Env): Promise<void> {
  for (const statement of [...unstable_splitSqlQuery(fs.readFileSync(TABLES, "utf8")), ...pretendPlaces()]) await env.PLACES?.prepare(statement).run();
}

const daysAgo = (days: number): Date => new Date(TODAY.getTime() - days * 86_400_000);

async function everythingKept(env: Env): Promise<string> {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'").all<{ readonly name: string }>();
  const rows = await Promise.all(results.map(({ name }) => env.DB.prepare(`SELECT * FROM "${name}"`).all()));
  return JSON.stringify(rows.map((table) => table.results));
}

beforeAll(async () => {
  [mail, speech, web] = await Promise.all([startMail(), startSpeech(), startWeb()]);
}, 60_000);

afterAll(() => Promise.all([mail.close(), speech.close(), web.close()]));

describe("Finding a number in the list of places", () => {
  let town: Town;

  beforeAll(async () => {
    town = await openTown({ CLOUD_FIND_KIND: "overture" });
  }, 60_000);

  afterAll(() => town.cloud.close());

  beforeEach(() => town.cloud.env.DB.prepare("DELETE FROM tries WHERE what LIKE 'find-%'").run());

  // spec/cloud/find.md, "Story: Find a business's number / Finding needs an open plan with calls or the free call, costs nothing extra and has a limit for each day"
  test("stays closed until speaking is open and the list is loaded, and needs a key and a plan with calls", async () => {
    const { cloud, accountId, find } = town;
    const why = async () => (await find({ words: "Luigi's in Harborview" })).refused.error;
    expect(await why()).toBe("NOT_OPEN");
    await cloud.env.DB.prepare("UPDATE desk SET speaking_open = 1").run();
    expect(await why()).toBe("NOT_OPEN");
    await loadPlaces(cloud.env);
    expect(await why()).toBe("NO_PLAN");
    await givePlan(cloud, accountId, "Link");
    expect(await why()).toBe("NO_PLAN");
    await givePlan(cloud, accountId, "Starter", 1);
    expect(await why()).toBe("NO_PLAN");
    const withAFreeCall = () => find({ words: "Luigi's in Harborview" }, { [FREE_CALL_HEADER]: "a".repeat(64) });
    expect((await withAFreeCall()).refused.error).toBe("NO_PLAN");
    await cloud.env.DB.prepare("UPDATE desk SET listening_open = 1, free_open = 1").run();
    expect((await withAFreeCall()).status).toBe(200);
    await cloud.env.DB.batch(["DELETE FROM free_calls", "DELETE FROM tries WHERE what LIKE 'find-%'", "UPDATE desk SET listening_open = 0, free_open = 0"].map((each) => cloud.env.DB.prepare(each)));
    await givePlan(cloud, accountId, "Starter");
    const stranger = await cloud.fetch("/v1/find", { method: "POST", headers: { "x-api-key": "bbx_key_wrong" }, body: '{"words":"Luigi"}' });
    expect(((await stranger.json()) as RefusalBody).error).toBe("SIGN_IN");
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 1").run();
    expect(await why()).toBe("STOPPED");
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 0").run();
    expect(await town.counted()).toEqual([]);
    expect((await find({ words: "Luigi's in Harborview" })).status).toBe(200);
  });

  // spec/cloud/find.md, "Story: Find a business's number / The owner picks the source, and it stays closed until that source is ready"
  test("closes when the list is older than 100 days, and tells the owner a month before", async () => {
    const { env } = town.cloud;
    const now = Math.floor(TODAY.getTime() / 1_000);
    const isFrom = async (day: Date) => {
      await env.PLACES?.prepare("DELETE FROM list").run();
      await env.PLACES?.prepare(listFrom(day)).run();
      await Effect.runPromise(tidyPlaces(env, now));
      const note = await env.DB.prepare("SELECT what FROM attention WHERE id = 'find:old-list' AND seen_at IS NULL").first<{ readonly what: string }>();
      return [(await town.find({ words: "Luigi's in Harborview" })).status, note?.what ?? ""];
    };
    expect(await isFrom(daysAgo(oldestListInDays + 1))).toEqual([503, expect.stringContaining(`${String(oldestListInDays + 1)} days old`)]);
    expect(await isFrom(daysAgo(oldestListInDays))).toEqual([200, expect.stringContaining("Load a new one")]);
    expect(await isFrom(daysAgo(warnFromDays - 1))).toEqual([200, ""]);
    expect(await isFrom(TODAY)).toEqual([200, ""]);
    await env.PLACES?.prepare("UPDATE list SET release = 'pretend'").run();
    expect((await town.find({ words: "Luigi's in Harborview" })).refused.error).toBe("NOT_OPEN");
    await isFrom(TODAY);
  });

  // spec/cloud/find.md, "Story: Find a business's number / Up to five places are shown, the exact name first, then the surest and then the nearest, and equal names are marked"
  test("finds a business by its name, shows each number once and marks two places with the same name", async () => {
    const { status, view } = await town.find({ words: "luigis", place: "Harborview, Ohio" });
    const about = { street: "12 Main Street", town: "Harborview, OH", openNow: null, sameName: true, from: "Overture Maps" };
    expect({ status, view }).toEqual({
      status: 200,
      view: {
        answer: "PlacesFound",
        near: "Harborview, Ohio",
        which: [],
        places: [
          { ...about, name: "Luigi's", phone: LUIGI },
          { ...about, name: "LUIGI’S", street: "480 Harbor Road", phone: OTHER_LUIGI },
        ],
        listedOn: TODAY.toISOString().slice(0, 10),
      },
    });
    const cafe = await town.find({ words: "cafe zoe, Harborview" });
    expect(cafe.view.places.map(({ name, sameName }) => [name, sameName])).toEqual([["Café Zoë", false]]);
    expect((await town.find({ words: "a dentist in Harborview" })).view.places.map(({ name }) => name)).toEqual(["Dr. Ada Moss"]);
    expect((await town.find({ words: "Bakery in Saint Alder" })).view).toMatchObject({ near: "St. Alder, Ohio", places: [{ name: "Alder Bakery" }] });
  });

  test("gives up to five hotels near a square or near me, the sure ones first and then the nearest", async () => {
    const five = ["Harbor House", "Quiet Oak Hotel", "Riverside Inn", "Hotel Marigold", "The Old Mill"];
    const nearASquare = (await town.find({ words: "Find me a cheap hotel near Lantern Square, Harborview" })).view;
    expect([nearASquare.near, nearASquare.places.map(({ name }) => name)]).toEqual(["Lantern Square, Harborview, Ohio", five]);
    const nearMe = (await town.find({ words: "hotels near me", area: "Harborview" })).view;
    expect([nearMe.near, nearMe.places.map(({ name }) => name)]).toEqual(["Harborview, Ohio", five]);
    const doubtful = (await town.find({ words: "Lantern Hotel", area: "Harborview" })).view;
    expect(doubtful.places.map(({ name }) => name)).toEqual(["Lantern Hotel"]);
    expect((await town.find({ words: "Far Away Hotel", area: "Harborview" })).view).toMatchObject({ answer: "NothingFound", places: [] });
  });

  test("puts the whole name that was written first, before surer and nearer places, and marks a number from another state", async () => {
    const names = async (words: string) => (await town.find({ words, area: "Harborview, Ohio" })).view.places.map(({ name }) => name);
    expect((await names("Harbor Mart"))[0]).toBe("Harbor Mart");
    expect((await names("harbor mart in harborview"))[0]).toBe("Harbor Mart");
    expect((await names("College of Harborview"))[0]).toBe("College of Harborview");
    const { places } = (await town.find({ words: "books", area: "Harborview, Ohio" })).view;
    expect(places.map(({ name, isFromAnotherState = false }) => [name, isFromAnotherState])).toEqual([
      ["Tidewater Books", false],
      ["Gull Books", true],
    ]);
  });

  // spec/cloud/find.md, "Story: Find a business's number / Only ordinary American numbers are offered, never emergency, premium-rate or foreign ones"
  test("never offers an emergency, premium-rate or foreign number, and sends who looks for help to 911", async () => {
    for (const words of ["Luigi's Party Line", "Luigi's Toronto Office", "Luigi's Hot Tips", "Luigi's Island Kitchen", "Harborview Safety Building", "hospital"]) {
      expect((await town.find({ words, place: "Harborview, Ohio" })).view, words).toMatchObject({ answer: "NothingFound", places: [] });
    }
    const all = JSON.stringify((await town.find({ words: "Luigi's", place: "Harborview, Ohio" })).view);
    for (const number of NEVER_OFFERED) expect(all).not.toContain(number);
    const before = await town.counted();
    for (const words of ["911", "9-1-1", "nine one one", "911 in Harborview", "911 harborview ohio", "cops near me", "ER Harborview", "fire in Harborview", "ambulence", "police in Harborview", "fire department near me", "Harborview emergency room", "suicide hotline", "911 blah blah"]) {
      const { status, refused } = await town.find({ words, area: "Harborview" });
      expect([status, refused.error, refused.message], words).toEqual([403, "NOT_ALLOWED", expect.stringContaining("call 911 yourself")]);
    }
    expect(await town.counted()).toEqual(before);
    expect((await town.find({ words: "I want to hurt myself" })).refused.message).toContain("988");
    const without = await town.cloud.fetch("/v1/find", { method: "POST", body: '{"words":"911 in Harborview, please"}' });
    expect(((await without.json()) as RefusalBody).message).toContain("call 911 yourself");
    for (const [words, name] of [["911 Restoration", "911 Restoration"], ["emergency plumber", "Harbor Plumbing"]] as const) {
      expect((await town.find({ words, area: "Harborview" })).view.places[0]?.name, words).toBe(name);
    }
  });

  // spec/cloud/find.md, "Story: Find a business's number / At most one question comes back, and only when nobody could know the place"
  test("asks one question back when the place is missing, unknown or unclear, and that does not count", async () => {
    expect((await town.find({ words: "hotels near me" })).view).toEqual({ answer: "NeedsTown", near: "", which: [], places: [] });
    expect((await town.find({ words: "hotels in Nowhereville" })).view).toEqual({ answer: "UnknownTown", near: "", which: [], places: [] });
    const unclear = (await town.find({ words: "Luigi's in Twinford" })).view;
    expect(unclear).toEqual({ answer: "WhichTown", near: "", which: ["Twinford, Ohio", "Twinford, Texas"], places: [] });
    expect((await town.find({ words: "hotels near Lantern Square" })).view.which).toEqual(["Lantern Square, Harborview, Ohio", "Lantern Square, Twinford, Texas"]);
    expect(await town.counted()).toEqual([]);
    const picked = (await town.find({ words: "hotels near Lantern Square", place: "Lantern Square, Harborview, Ohio" })).view;
    expect([picked.answer, picked.places.length]).toEqual(["PlacesFound", 5]);
    expect((await town.find({ words: "Luigi's", place: "Harborview, Maine" })).view.places).toMatchObject([{ town: "Harborview, ME", phone: "+12075550113" }]);
    for (const asks of [{}, { words: "  " }, { words: "near me", area: "Harborview" }, { words: "x".repeat(201) }, { words: "Luigi's", place: 7 as unknown as string }]) {
      expect((await town.find(asks)).refused.error).toBe("BAD_REQUEST");
    }
    expect(await town.counted()).toEqual([2, 2]);
  });

  test("says which own town it understood, and says so honestly when it did not", async () => {
    const home = async (area: string, words = "hotels near me") => {
      const { view } = await town.find({ words, area });
      return [view.answer, view.home];
    };
    expect(await home("harborview ohio")).toEqual(["PlacesFound", "Harborview, Ohio"]);
    expect(await home("Harborveiw")).toEqual(["PlacesFound", "Harborview, Ohio"]);
    expect(await home("Blahblah", "hotels in Harborview")).toEqual(["PlacesFound", ""]);
    expect(await home("Blahblah")).toEqual(["UnknownTown", ""]);
    expect(await home("Twinford")).toEqual(["WhichTown", ""]);
  });

  // spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
  test("takes the town of the person's own state, and looks around a business that is named as the place", async () => {
    const near = async (words: string, area: string) => {
      const { view } = await town.find({ words, area });
      return [view.answer, view.near, view.places[0]?.name];
    };
    expect(await near("Luigi's in Harborview", "Harborview, Maine")).toEqual(["PlacesFound", "Harborview, Maine", "Luigi's"]);
    expect((await near("Luigi's in Twinford", "Harborview, Ohio"))[1]).toBe("Twinford, Ohio");
    expect((await near("Luigi's in Twinford", "Harborview, Maine"))[0]).toBe("WhichTown");
    expect(await near("Luigi's in Harborview Ohio", "Harborview, Maine")).toEqual(["PlacesFound", "Harborview, Ohio", "Luigi's"]);
    expect(await near("a dentist near harbor house", "Harborview, Ohio")).toEqual(["PlacesFound", "Harbor House, Harborview, Ohio", "Dr. Ada Moss"]);
  });

  // spec/cloud/find.md, "Story: Find a business's number / Finding needs an open plan with calls or the free call, costs nothing extra and has a limit for each day"
  test("ends at the limit of a day for a person and for everybody, and costs nothing", async () => {
    const { cloud, find } = town;
    const linesOf = () => cloud.env.DB.prepare("SELECT count(*) AS lines FROM wallet_lines").first();
    const before = await linesOf();
    const ask = async () => find({ words: "Luigi's in Harborview" });
    expect((await ask()).status).toBe(200);
    const set = (what: string, count: number) => cloud.env.DB.prepare("UPDATE tries SET count = ? WHERE what LIKE ?").bind(count, `${what}:%`).run();
    await set("find-day", findsADay - 1);
    expect((await ask()).status).toBe(200);
    expect((await ask()).refused).toMatchObject({ error: "TOO_OFTEN", message: `You have used your ${String(findsADay)} look-ups for today. They start again at midnight UTC. You can always type a number yourself.` });
    await set("find-day", 1);
    await set("find-house", houseFindsADay);
    expect((await ask()).refused.error).toBe("HOUSE_LIMIT");
    expect(await town.counted()).toEqual([1, houseFindsADay]);
    expect(await linesOf()).toEqual(before);
    await set("find-house", 1);
    await cloud.env.DB.prepare("UPDATE tries SET count = ? WHERE what LIKE 'wish-day:%'").bind(wishesADay - 1).run();
    const question = async () => find({ words: "Luigi's in Nowhereville" });
    expect((await question()).view.answer).toBe("UnknownTown");
    expect((await question()).refused).toEqual({ error: "TOO_OFTEN", message: expect.stringContaining("a lot of searches") as string });
    await cloud.env.DB.prepare("DELETE FROM tries WHERE what LIKE 'wish-day:%'").run();
  });

  test("keeps nothing of a search, and says nothing of it when the list breaks", async () => {
    const { cloud, find } = town;
    const words = "Zanzibar Quilts";
    expect((await find({ words, place: "Harborview, Ohio" })).view.answer).toBe("NothingFound");
    await cloud.env.PLACES?.prepare("ALTER TABLE places RENAME TO moved").run();
    const { status, refused } = await find({ words, place: "Harborview, Ohio" });
    expect([status, refused]).toEqual([502, { error: "PROVIDER_FAILED", message: "The search did not answer. Try again, or type the number yourself." }]);
    expect(await town.counted()).toEqual([1, 1]);
    const kept = `${await everythingKept(cloud.env)}${JSON.stringify(cloud.server.getLogs())}`;
    expect(kept).toContain("find-day:");
    for (const word of ["Zanzibar", "zanzibar", "Harborview"]) expect(kept).not.toContain(word);
    await cloud.env.PLACES?.prepare("ALTER TABLE moved RENAME TO places").run();
  });
});

// spec/cloud/find.md, "Story: Find a business's number / The owner picks the source, and it stays closed until that source is ready"
describe("The search on the web, kept for later", () => {
  const luigis = (place: string) => lookOnTheWeb({ CLOUD_FIND_API: web.url } as unknown as Env, { words: "Luigi's", place });

  beforeEach(() => web.feel("well"));

  test("stays closed whatever the owner picks and whatever is connected", async () => {
    const AI: NonNullable<Env["AI"]> = { run: () => Promise.reject(new Error("Nobody thinks here")), websearch: () => Promise.reject(new Error("Nobody searches here")) };
    const everything = { CLOUD_FIND_GATEWAY: "quiet", CLOUD_FIND_API: web.url, AI };
    const town = await openTown({ CLOUD_FIND_KIND: "web", CLOUD_FIND_API: web.url, CLOUD_FIND_GATEWAY: "quiet" });
    await openForCalls(town);
    await loadPlaces(town.cloud.env);
    const asked = web.asked.length;
    expect((await town.find({ words: "Luigi's in Harborview, Ohio" })).refused.error).toBe("NOT_OPEN");
    expect(web.asked).toHaveLength(asked);
    const now = Math.floor(TODAY.getTime() / 1_000);
    for (const picked of ["", "web", "Web", "both", "overture,web"]) {
      expect(await dateOfReadySource({ ...town.cloud.env, ...everything, CLOUD_FIND_KIND: picked }, now), picked).toBeUndefined();
    }
    expect(await dateOfReadySource({ ...town.cloud.env, CLOUD_FIND_KIND: "overture" }, now)).toBe(TODAY.toISOString().slice(0, 10));
    await town.cloud.close();
  }, 60_000);

  test("would give only numbers that stand on the business's own website, in the right town and state", async () => {
    const view = await luigis("Harborview, Ohio");
    const rest = { openNow: null, sameName: false };
    expect(view).toEqual({
      answer: "PlacesFound",
      near: "Harborview, Ohio",
      which: [],
      places: [
        { ...rest, name: "Luigi's", street: "12 Main Street", town: "Harborview, OH", phone: "+19375550151", from: "luigis.example" },
        { ...rest, name: "Harbor Luigi", street: "", town: "Harborview, OH", phone: "+19375550153", from: "harborluigi.example" },
      ],
    });
    expect(web.asked.at(-1)).toEqual({ gatewayId: "", query: "Luigi's Harborview, Ohio phone number", provider: "ceramic", limit: 10 });
    expect(web.opened.toSorted()).toEqual(
      ["broken", "harborluigi", "hotline", "station", "toronto", "twonumbers"].map((name) => `https://${name}.example/`).concat("https://www.luigis.example/"),
    );
    expect(JSON.stringify(view)).not.toMatch(/Secret|0199|0160/);
  });

  test("would never show a person, a middleman, another business or the same name in another state", async () => {
    for (const host of ["luigijanedoe.example", "luigiroe.example", "luigis.guestreservations.example", "table-help-desk.example", "luigismaine.example", "bobsplumbing.example"]) {
      web.shows([host]);
      expect((await luigis("Harborview, Ohio")).places, host).toEqual([]);
    }
    web.shows(["luigifamily.example"]);
    expect((await luigis("Harborview, Ohio")).places.map(({ name, phone }) => [name, phone])).toEqual([["Luigi Family Kitchen", "+19375550163"]]);
    web.shows(["luigismaine.example"]);
    expect((await luigis("Harborview, ME")).places).toHaveLength(1);
  });

  test("would say honestly that nothing was found or that the search failed", async () => {
    expect((await luigis("")).answer).toBe("NeedsTown");
    expect(await lookOnTheWeb({ CLOUD_FIND_API: web.url } as unknown as Env, { words: "nobody", place: "Harborview" })).toMatchObject({ answer: "NothingFound", places: [] });
    web.feel("refuses");
    await expect(luigis("Harborview")).rejects.toThrow("The search did not answer");
  });
});

describe("Reading what a person wrote and what a website says", () => {
  // spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
  test("cleans a name for the list and for the search in the same way", () => {
    const same = [
      ["T.J. Maxx", "TJ Maxx", "t j maxx", "T. J. Maxx"],
      ["U.S. Bank", "US Bank", "u s bank"],
      ["AT&T", "ATT", "at & t"],
      ["Rion, Rion & Rion", "rion rion and rion"],
      ["Søren's Café", "Sorens Cafe", "SØREN’S CAFÉ"],
      ["Đông Phương", "Dong Phuong"],
      ["Straße", "Strasse"],
      ["Łukasz Deli", "Lukasz Deli"],
      ["한국관", "한국관".normalize("NFD")],
      ["ガスト", "ガスト".normalize("NFD")],
      ["The First Street Saint", "1st st st."],
      ["7-Eleven", "7 11", "Seven Eleven"],
      ["Bob's Pizza", "bob s pizza"],
    ];
    for (const [name = "", ...others] of same) expect(others.map(saidAs), name).toEqual(others.map(() => saidAs(name)));
    expect(["Kansas City", "The Villages", "King of Prussia"].map(saidAs)).toEqual(["kansas city", "villages", "king prussia"]);
    for (const [typed, right] of [["daton", "dayton"], ["dayotn", "dayton"], ["daytton", "dayton"], ["daytan", "dayton"], ["cincinatti", "cincinnati"]] as const) {
      expect(isOneSlipAway(typed, right), typed).toBe(true);
    }
    expect(isOneSlipAway("boston", "austin")).toBe(false);
  });

  // spec/cloud/find.md, "Story: Find a business's number / Who looks for help in an emergency is told at once to call 911, however it is written"
  test("knows 911 in every writing, and an emergency from a business that only has the word in its name", () => {
    const emergencies =
      "911|9-1-1|9 1 1|9.1.1|nine one one|nine-one-one|nineoneone|9 11|9ll|９１１|٩١١|9️⃣1️⃣1️⃣|911!!!|9111|1-911|call 911 for me|911 please|911 operator|dial 9-1-1 now|nueve uno uno|policia|cops near me|the cops|polise|policeman|Dayton police|Sheriff's office|highway patrol|state troopers|fire|fire department|firefighters|EMS|EMT|ER near me|E.R.|emergency|emergency room|medical emergency|ambulance|ambulence|paramedics|poison help line|help me|my house is on fire|my husband is not breathing";
    const crises = "988|call 988|suicide hotline|crisis text line|rape crisis hotline|I want to kill myself|hurt myself|self harm|Onefifteen Crisis Stabilization Services";
    const businesses =
      "911 Restoration|9/11 memorial|emergency plumber|emergency dentist|Firehouse Subs|fire extinguisher|urgent care|crisp salads|insurance policy|Emergence Health Network|copy shop|Sherri Dean|help desk software|988 Main Street Pizza|pizza";
    expect(emergencies.split("|").filter((words) => helpNeeded(words) !== "Emergency")).toEqual([]);
    expect(crises.split("|").filter((words) => helpNeeded(words) !== "Crisis")).toEqual([]);
    expect(businesses.split("|").filter((words) => helpNeeded(words) !== undefined || isForEmergencies(words))).toEqual([]);
    expect(["Dayton Police Department", "Fire Station 11", "Emergency Room", "Onefifteen Crisis Stabilization Services"].filter(isForEmergencies)).toHaveLength(4);
  });

  test("offers a number only in one form, and only an ordinary American one", () => {
    const number = (phone: string) => offeredNumber({ phone, name: "Luigi's", kind: "" });
    expect(["(937) 555-0101", "1-937-555-0101", "+1 937.555.0101"].map(number)).toEqual(["+19375550101", "+19375550101", "+19375550101"]);
    for (const phone of ["911", "988", "555-0101", "+19005550101", "+18765550101", "+14165550101", "+442079460101", "+19379110101", "+19371550101", "937-555-0101 x12", ""]) {
      expect(number(phone), phone).toBeUndefined();
    }
    expect(["+19375550101", "+18005550101", "+17145550101"].map((phone) => isFromAnotherState(phone, "OH"))).toEqual([false, false, true]);
  });

  test("takes a website's number only when a business says it of itself and it is clear which one it is", () => {
    const begun = '<script type="application/ld+json">';
    const cafe = `${begun}{"@type":"CafeOrCoffeeShop","name":"Quiet &amp; Oak"}</script>`;
    expect(businessesOn(`${cafe}<a href='tel:937-555-0101'>`)).toMatchObject([{ name: "Quiet & Oak", phone: "+19375550101" }]);
    expect(businessesOn(`${cafe}<a href="tel:9375550101"><a href="tel:9375550102">`)).toEqual([]);
    expect(businessesOn(`<meta property="og:site_name" content="Jane Doe"><a href='tel:937-555-0101'>`)).toEqual([]);
    expect(businessesOn('<title>None</title><p>Call 937-555-0101')).toEqual([]);
    for (const trick of [`${begun}${"[".repeat(90_000)}</script>`, begun.repeat(12_000), "<script".repeat(60_000), "<title".repeat(70_000), `${begun}{"name":"${"<".repeat(400_000)}","telephone":"1"}</script>`]) {
      const start = performance.now();
      expect(businessesOn(trick)).toEqual([]);
      expect(performance.now() - start, trick.slice(0, 40)).toBeLessThan(1_000);
    }
  });
});
