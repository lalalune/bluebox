// spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"
import { isRecord, type OfferView } from "@bluebox/core";
import { placeOf, type Place } from "../gen/console.ts";
import { callCloud } from "./cloud/client.ts";
import { consoleHeaders } from "./consoleKey.ts";
import { createResource } from "./resource.ts";
import { withTimeout } from "./timeout.ts";

export interface Surroundings {
  readonly place: Place;
  readonly settled: boolean;
  readonly live: boolean;
  readonly linked: boolean;
  readonly offer: OfferView | null;
}

const PROBE_TIMEOUT_MS = 5_000;
const NOT_KNOWN_YET: Surroundings = { place: "OwnComputer", settled: false, live: false, linked: false, offer: null };

function isKnownPublicAddress(host: string): boolean {
  return (
    host === "blueboxphone.com" ||
    host.endsWith(".blueboxphone.com") ||
    host.endsWith(".pages.dev") ||
    host.endsWith(".workers.dev") ||
    host.endsWith(".github.io")
  );
}

async function ask(path: string, signal: AbortSignal, headers: Readonly<Record<string, string>> = {}): Promise<Readonly<Record<string, unknown>>> {
  try {
    const response = await fetch(path, {
      headers: { accept: "application/json", ...headers },
      signal: withTimeout(signal, PROBE_TIMEOUT_MS) ?? null,
    });
    const body = response.ok ? ((await response.json()) as unknown) : null;
    return isRecord(body) ? body : {};
  } catch {
    return {};
  }
}

async function askBluebox(signal: AbortSignal): Promise<Pick<Surroundings, "live" | "linked">> {
  const live = (await ask("/health", signal)).service === "bluebox";
  const { link } = live ? await ask("/api/console/snapshot", signal, consoleHeaders()) : {};
  return { live, linked: isRecord(link) };
}

async function lookAround(signal: AbortSignal): Promise<Surroundings> {
  const { protocol, hostname } = window.location;
  if (protocol !== "http:" && protocol !== "https:") {
    return { ...NOT_KNOWN_YET, settled: true };
  }
  const knownPublic = isKnownPublicAddress(hostname.toLowerCase());
  const { live, linked } = knownPublic ? NOT_KNOWN_YET : await askBluebox(signal);
  const asked = live ? undefined : await callCloud("GET /api/cloud/offer", { signal });
  const offer = asked?.ok === true ? asked.gives : null;
  return { place: placeOf(live, offer !== null, knownPublic), settled: true, live, linked, offer };
}

export function takesNewPeople({ offer }: Pick<Surroundings, "offer">): boolean {
  return offer !== null && offer.signupsOpen && !offer.stopped && offer.prices.some(({ meter, open }) => meter === "SpokenLetters" && open);
}

export const surroundings = createResource(NOT_KNOWN_YET, lookAround);

export function placeForNow(): Place {
  return placeOf(false, false, isKnownPublicAddress(window.location.hostname.toLowerCase()));
}

export function hostedAddress(): string | undefined {
  const raw: unknown = import.meta.env.VITE_BLUEBOX_HOSTED_URL;
  return typeof raw === "string" && URL.canParse(raw) && new URL(raw).protocol === "https:" ? new URL(raw).origin : undefined;
}
