import { useSyncExternalStore } from "react";

const SERVICE = "/api/cloud/line";
const PATIENCE_MS = 15_000;
const NO_ANSWER = "Nobody picked up. Try again in a minute.";
const AN_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

let mine = "";
const listeners = new Set<() => void>();
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

export const myPlace = () => mine;
export const useMyPlace = () => useSyncExternalStore(subscribe, myPlace, () => "");

const saidBy = async (response: Response) => {
  const body = (await response.json()) as unknown;
  if (response.ok) return body === null ? "" : NO_ANSWER;
  return typeof body === "object" && body !== null && "message" in body && typeof body.message === "string" ? body.message : NO_ANSWER;
};

export async function getInLine(raw: string): Promise<string> {
  const email = raw.trim();
  if (!AN_ADDRESS.test(email)) return email === "" ? "Your email goes first." : "That's not an email, Dave.";
  const problem = await fetch(SERVICE, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "x-bluebox": "1" },
    body: JSON.stringify({ email }),
    signal: AbortSignal.timeout(PATIENCE_MS),
  })
    .then(saidBy)
    .catch(() => NO_ANSWER);
  if (problem !== "") return problem;
  mine = email;
  for (const tell of listeners) tell();
  return "";
}
