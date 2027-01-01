import { useSyncExternalStore } from "react";

export interface Place {
  readonly path: string;
  readonly menu: boolean;
  readonly how?: string;
}
interface Step {
  readonly menu: boolean;
  readonly deep: number;
}

const online = typeof window !== "undefined";
export const BASE: string = "";

const read = (menu: boolean): Place => ({ path: (online && location.pathname.slice(BASE.length).replace(/\/+$/, "")) || "/", menu });
const stepOf = (state: unknown): Step => {
  const { menu, deep } = (typeof state === "object" && state !== null ? state : {}) as Partial<Record<keyof Step, unknown>>;
  return { menu: menu === true, deep: typeof deep === "number" ? deep : 0 };
};

let here = read(false);
let deep = 0;
const listeners = new Set<() => void>();
const move = (next: Place) => {
  if (next.path === here.path && next.menu === here.menu) return;
  here = next;
  for (const tell of listeners) tell();
};
const write = (way: "push" | "replace", step: Step, address?: string) => {
  ({ deep } = step);
  history[way === "push" ? "pushState" : "replaceState"](step, "", address);
};
if (online) {
  write("replace", { menu: false, deep: stepOf(history.state).deep });
  addEventListener("popstate", (event) => {
    const step = stepOf(event.state);
    ({ deep } = step);
    move(read(step.menu));
  });
}

export const href = (path: string) => BASE + (path === "/" && BASE ? "" : path);
export const pathOf = (address: string) => {
  const url = new URL(address, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE)) return null;
  const rest = url.pathname.slice(BASE.length);
  return rest === "" || rest.startsWith("/") ? rest.replace(/\/+$/, "") || "/" : null;
};

export const go = (path: string, how = "") => {
  if (here.menu || path === here.path) write("replace", { menu: false, deep }, href(path));
  else write("push", { menu: false, deep: deep + 1 }, href(path));
  move({ path, menu: false, how });
};
export const openMenu = () => {
  if (here.menu) return;
  write("push", { menu: true, deep: deep + 1 });
  move({ path: here.path, menu: true });
};
export const closeMenu = () => {
  if (here.menu) history.back();
};
export const goBack = () => {
  if (deep > 0) return history.back();
  const up = /^\/(blog|for)\//.test(here.path) ? "/blog" : "/";
  write("replace", { menu: false, deep: 0 }, href(up));
  move({ path: up, menu: false });
};

export const standAt = (path: string) => {
  here = { path, menu: false };
};

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
export const placeNow = () => here;
export const usePlace = () => useSyncExternalStore(subscribe, placeNow, placeNow);
