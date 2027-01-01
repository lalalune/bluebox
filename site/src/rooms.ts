import type { ComponentType } from "react";

import type { House } from "./room.ts";

type Room = ComponentType<{ readonly house: House }>;
const ROOMS: Readonly<Record<string, () => Promise<{ default: Room }>>> = {
  "/": () => import("./rooms/pile/Page.tsx"),
  "/call": () => import("./rooms/call/Page.tsx"),
  "/dave": () => import("./rooms/dave/Page.tsx"),
  "/blog": () => import("./Paper.tsx"),
};

export const ROOM_IDS = Object.keys(ROOMS);

const loads = new Map<string, Promise<{ default: Room }>>();
export const loadRoom = (id: string) => {
  let known = loads.get(id);
  if (!known) {
    known = ROOMS[id]();
    loads.set(id, known);
    known.catch(() => loads.delete(id));
  }
  return known;
};
