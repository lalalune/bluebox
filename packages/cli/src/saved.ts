// spec/call/errand.md, "Story: Say who, what and go, and read one answer / A wish can be saved under a name, and using it again is a new wish"
import path from "node:path";
import { WishRules, isRecord, tryParseJson, type SavedErrand } from "@bluebox/core";
import { randomOpaqueToken } from "@bluebox/mcp";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import type { HomeAnswer } from "./home-calls.ts";

const SAVED_FILE = "saved-errands.json";
export const MOST_WHO_LETTERS = 200;
export const MOST_WHAT_LETTERS = 1_000;

export function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim() : "";
}

function readOne(value: unknown): readonly SavedErrand[] {
  if (!isRecord(value)) return [];
  const [savedId, name, who, what] = [cleanText(value.savedId), cleanText(value.name), cleanText(value.who), cleanText(value.what)];
  return savedId === "" || name === "" ? [] : [{ savedId, name, who, what }];
}

export function readSaved(dataDir: string): readonly SavedErrand[] {
  const kept = tryParseJson(readTextIfExists(path.join(dataDir, SAVED_FILE)) ?? "");
  return Array.isArray(kept) ? kept.flatMap(readOne) : [];
}

function write(dataDir: string, saved: readonly SavedErrand[]): HomeAnswer<{ readonly saved: readonly SavedErrand[] }> {
  writePrivateFile(path.join(dataDir, SAVED_FILE), `${JSON.stringify(saved)}\n`);
  return { ok: true, gives: { saved } };
}

export function answerSaved(dataDir: string, method: string, asked: Readonly<Record<string, unknown>> | undefined): HomeAnswer<{ readonly saved: readonly SavedErrand[] }> {
  const saved = readSaved(dataDir);
  const savedId = cleanText(asked?.savedId);
  if (method === "GET") return { ok: true, gives: { saved } };
  if (method === "DELETE") {
    if (!saved.some((one) => one.savedId === savedId)) return { ok: false, error: "not_found", message: "This one is gone already." };
    return write(dataDir, saved.filter((one) => one.savedId !== savedId));
  }
  const [name, who, what] = [cleanText(asked?.name), cleanText(asked?.who), cleanText(asked?.what)];
  const others = saved.filter((one) => one.savedId !== savedId);
  if (!WishRules.maySave(others.length, [...name].length)) {
    return others.length >= WishRules.mostSaved
      ? { ok: false, error: "too_many", message: `${String(WishRules.mostSaved)} are saved already. Delete one first.` }
      : { ok: false, error: "invalid_name", message: `Give it a name with 1 to ${String(WishRules.longestSavedName)} letters.` };
  }
  if (who === "" && what === "") return { ok: false, error: "invalid_payload", message: "Write who to call or what for." };
  if (who.length > MOST_WHO_LETTERS || what.length > MOST_WHAT_LETTERS) return { ok: false, error: "invalid_payload", message: "That is too long to save." };
  return write(dataDir, [{ savedId: savedId !== "" && others.length < saved.length ? savedId : `saved-${randomOpaqueToken(9)}`, name, who, what }, ...others]);
}
