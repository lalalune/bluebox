// spec/cloud/find.md, "Story: Find a business's number"
import fs from "node:fs";
import path from "node:path";
import { isRecord, kindOfNumber, toErrorMessage, type FindView, type FoundPlace } from "@bluebox/core";
import { FORBIDDEN_NUMBER_WORDS } from "@bluebox/phone";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import type { HomeAnswer } from "./home-calls.ts";
import { HostedTrouble, connectHosted, needHostedAccess } from "./hosted.ts";

const AREA_FILE = "home-area";
const MOST_LETTERS = 200;
const MOST_PLACES = 5;
const AMERICAN = /^\+1[2-9]\d{9}$/;
const ANSWERS: ReadonlySet<unknown> = new Set<FindView["answer"]>(["NeedsTown", "UnknownTown", "WhichTown", "NothingFound", "PlacesFound"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOT_UNDERSTOOD = "The search gave an answer Bluebox does not understand. You can always type the number yourself.";

export interface HomeFind extends FindView {
  readonly area: string;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MOST_LETTERS) : "";
}

function rowsOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value.slice(0, MOST_PLACES) : [];
}

function readPlace(value: unknown): readonly FoundPlace[] {
  if (!isRecord(value)) return [];
  const [name, phone] = [clean(value.name), clean(value.phone)];
  if (name === "" || !AMERICAN.test(phone)) return [];
  return [
    {
      name,
      phone,
      street: clean(value.street),
      town: clean(value.town),
      openNow: typeof value.openNow === "boolean" ? value.openNow : null,
      sameName: value.sameName === true,
      ...(value.isFromAnotherState === true ? { isFromAnotherState: true } : {}),
      from: clean(value.from),
    },
  ];
}

function readView(value: Readonly<Record<string, unknown>>): FindView {
  const places = rowsOf(value.places).flatMap(readPlace);
  if (!ANSWERS.has(value.answer) || (value.answer === "PlacesFound" && places.length === 0)) {
    throw new HostedTrouble("NO_ANSWER", NOT_UNDERSTOOD);
  }
  return {
    answer: value.answer as FindView["answer"],
    near: clean(value.near),
    which: rowsOf(value.which).map(clean).filter((place) => place !== ""),
    places: value.answer === "PlacesFound" ? places : [],
    ...(typeof value.home === "string" ? { home: clean(value.home) } : {}),
    ...(DAY.test(clean(value.listedOn)) ? { listedOn: clean(value.listedOn) } : {}),
  };
}

// spec/cloud/find.md, "Story: Find a business's number / At most one question comes back, and only when nobody could know the place"
export async function findPlaces(dataDir: string, asked: Readonly<Record<string, unknown>> | undefined): Promise<HomeAnswer<HomeFind>> {
  const file = path.join(dataDir, AREA_FILE);
  const words = clean(asked?.words);
  if (kindOfNumber(words) === "EmergencyNumber") return { ok: false, error: "NOT_ALLOWED", message: FORBIDDEN_NUMBER_WORDS.EmergencyNumber };
  const [given, kept] = [clean(asked?.area), clean(readTextIfExists(file))];
  try {
    const service = connectHosted(needHostedAccess(dataDir));
    try {
      const { home, ...view } = readView(await service.find({ words, place: clean(asked?.place), area: given === "" ? kept : given }));
      if (home !== undefined && home !== "" && home !== kept) writePrivateFile(file, `${home}\n`);
      const isForgotten = home === "" && given === "" && kept !== "";
      if (isForgotten) fs.rmSync(file, { force: true });
      const asksAgain = isForgotten && clean(asked?.place) === "" && (view.answer === "UnknownTown" || view.answer === "WhichTown");
      return { ok: true, gives: { ...view, ...(asksAgain ? { answer: "NeedsTown", which: [] } : {}), area: isForgotten ? "" : home || kept } };
    } finally {
      service.close();
    }
  } catch (cause: unknown) {
    return { ok: false, error: cause instanceof HostedTrouble ? cause.code : "failed", message: toErrorMessage(cause) };
  }
}
