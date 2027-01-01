import { normalizePhoneNumber, type FoundPlace } from "@bluebox/core";
import { mayBeOffered, mostShown } from "../../gen/cloud__find.ts";
import { isFromAnotherState } from "./area-codes.ts";
import { isForEmergencies } from "./emergency.ts";
import { saidAs } from "./words.ts";

const AMERICAN = /^\+1(\d{3})(\d{3})\d{4}$/;

export interface Candidate {
  readonly name: string;
  readonly kind: string;
  readonly street: string;
  readonly town: string;
  readonly state: string;
  readonly phone: string;
  readonly from: string;
}

// spec/cloud/find.md, "Story: Find a business's number / Only ordinary American numbers are offered, never emergency, premium-rate or foreign ones"
/** @throws {never} */
export function offeredNumber({ phone, name, kind }: Pick<Candidate, "phone" | "name" | "kind">): string | undefined {
  const number = normalizePhoneNumber(phone) ?? "";
  const [, area = "0", exchange = "0"] = AMERICAN.exec(number) ?? [];
  return mayBeOffered(Number(area), Number(exchange), isForEmergencies(name) || isForEmergencies(kind)) ? number : undefined;
}

// spec/cloud/find.md, "Story: Find a business's number / Up to five places are shown, the exact name first, then the surest and then the nearest, and equal names are marked"
/** @throws {never} */
export function offer(candidates: readonly Candidate[]): readonly FoundPlace[] {
  const byNumber = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const phone = offeredNumber(candidate);
    if (phone !== undefined && !byNumber.has(phone)) byNumber.set(phone, candidate);
  }
  const shown = [...byNumber].slice(0, mostShown);
  const names = shown.map(([, { name }]) => saidAs(name));
  return shown.map(([phone, { name, street, town, state, from }]) => ({
    name,
    street,
    town: [town, state].filter((part) => part !== "").join(", "),
    phone,
    openNow: null,
    sameName: names.filter((other) => other === saidAs(name)).length > 1,
    ...(isFromAnotherState(phone, state) ? { isFromAnotherState: true } : {}),
    from,
  }));
}
