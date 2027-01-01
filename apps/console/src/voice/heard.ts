// spec/console/index.md, "Story: Make my own voice in the browser / One thing is asked at a time, and payment is asked only after the voice was heard"
import { keepHere, keptHere } from "../keep.ts";
import { createStore } from "./store.ts";

const MOST = 20;

export const heard = createStore<readonly string[]>((keptHere("signed out", "heard") ?? "").split(" ").filter(Boolean), () => undefined);

export function noteHeard(voiceId: string): void {
  if (heard.get().includes(voiceId)) return;
  const next = [voiceId, ...heard.get()].slice(0, MOST);
  heard.show(next);
  keepHere("signed out", "heard", next.join(" "));
}
