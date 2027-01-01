// spec/cloud/find.md, "Story: Find a business's number / A place is understood however it is written, and the person's own state comes first"
import fs from "node:fs";
import path from "node:path";
import type { FindView } from "@bluebox/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { unstable_splitSqlQuery } from "wrangler";
import { helpNeeded, type Help } from "../src/find/emergency.ts";
import { lookInList } from "../src/find/place-list.ts";
import { saidAs } from "../src/find/words.ts";
import { startCloud, type RunningCloud } from "./cloud.ts";
import { sloppyPlaces } from "./sloppy-places.ts";
import { SLOPPY, type Sloppy } from "./sloppy-searches.ts";

const FEWEST_SEARCHES = 200;
const FIRST_SHARE = 0.97;
const AMONG_FIVE_SHARE = 0.99;
const ANSWERS: Readonly<Record<FindView["answer"], string>> = { NeedsTown: "town?", WhichTown: "which", UnknownTown: "unknown", NothingFound: "nothing", PlacesFound: "places" };

let cloud: RunningCloud;

beforeAll(async () => {
  cloud = await startCloud();
  const { PLACES } = cloud.env;
  const tables = unstable_splitSqlQuery(fs.readFileSync(path.resolve(import.meta.dirname, "../places/0001_places.sql"), "utf8"));
  await PLACES?.batch([...tables, ...sloppyPlaces()].map((line) => PLACES.prepare(line)));
}, 60_000);

afterAll(() => cloud.close());

async function rightPlaces({ said, home, near, wants }: Sloppy): Promise<{ readonly isRight: readonly boolean[]; readonly got: string }> {
  const answer: FindView | Help = helpNeeded(said) ?? (await lookInList(cloud.env, { words: said, place: "", area: home }));
  const short = typeof answer === "string" ? { Emergency: "911", Crisis: "988" }[answer] : ANSWERS[answer.answer];
  if (typeof answer === "string" || !/^[=~]/.test(wants)) {
    const isRight = short === wants && (near === "" || (typeof answer !== "string" && answer.near === near));
    return { isRight: [isRight], got: short };
  }
  const [wanted, town = ""] = [wants.slice(1), near.split(", ").at(-2)];
  const isRight = await Promise.all(
    answer.places.map(async (place) => {
      if (!place.town.startsWith(`${town}, `)) return false;
      if (wants.startsWith("=")) return saidAs(place.name) === saidAs(wanted);
      const row = await cloud.env.PLACES?.prepare("SELECT kind || ' ' || name AS about FROM places WHERE phone = ?").bind(place.phone).first<{ readonly about: string }>();
      return answer.near.endsWith(near) && (row?.about.toLowerCase().includes(wanted) ?? false);
    }),
  );
  return { isRight, got: `${short} near ${answer.near}: ${answer.places.map(({ name }) => name).join("; ")}` };
}

test("finds the right place for the way people really type", async () => {
  expect(SLOPPY.length).toBeGreaterThanOrEqual(FEWEST_SEARCHES);
  const results: (Awaited<ReturnType<typeof rightPlaces>> & { readonly search: Sloppy })[] = [];
  for (const search of SLOPPY) results.push({ search, ...(await rightPlaces(search)) });
  const not = (isGood: (isRight: readonly boolean[]) => boolean) =>
    results.filter(({ isRight }) => !isGood(isRight)).map(({ search, got }) => `${search.said} [${search.home}] wants ${search.wants}, got ${got}`);
  const [notFirst, notAmongFive] = [not(([first]) => first === true), not((all) => all.includes(true))];
  expect(1 - notFirst.length / SLOPPY.length, notFirst.join("\n")).toBeGreaterThanOrEqual(FIRST_SHARE);
  expect(1 - notAmongFive.length / SLOPPY.length, notAmongFive.join("\n")).toBeGreaterThanOrEqual(AMONG_FIVE_SHARE);
}, 120_000);
