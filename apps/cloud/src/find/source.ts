import type { FindView } from "@bluebox/core";
import { ownerIsWarned, pickedSourceIsReady } from "../../gen/cloud__find.ts";
import type { Env } from "../env.vibe";
import type { Help } from "./emergency.ts";
import { dateOfList, lookInList, type Asks } from "./place-list.ts";

const DAY_SECONDS = 86_400;

interface List {
  readonly date: string;
  readonly days: number;
}

async function listOf(env: Env, now: number): Promise<List | undefined> {
  const date = await dateOfList(env.PLACES).catch(() => undefined);
  const days = Math.floor((now - Date.parse(date ?? "") / 1_000) / DAY_SECONDS);
  return date === undefined || Number.isNaN(days) ? undefined : { date, days };
}

// spec/cloud/find.md, "Story: Find a business's number / The owner picks the source, and it stays closed until that source is ready"
export async function dateOfReadySource(env: Env, now: number): Promise<string | undefined> {
  const { CLOUD_FIND_KIND: picked = "" } = env;
  const list = picked === "overture" ? await listOf(env, now) : undefined;
  return pickedSourceIsReady(picked, list !== undefined, list?.days ?? 0) ? list?.date : undefined;
}

export async function daysOfAnOldList(env: Env, now: number): Promise<number | undefined> {
  const list = env.CLOUD_FIND_KIND === "overture" ? await listOf(env, now) : undefined;
  return ownerIsWarned(list !== undefined, list?.days ?? 0) ? list?.days : undefined;
}

export async function look(env: Env, asks: Asks, listedOn: string): Promise<FindView | Help> {
  const view = await lookInList(env, asks);
  return typeof view !== "string" && view.places.length > 0 ? { ...view, listedOn } : view;
}
