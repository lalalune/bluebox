import { useEffect, type RefObject } from "react";
import { lay } from "./Handset.tsx";
import type { Stand } from "./room.ts";
import type { Walk } from "./walk.ts";

const HOP_MS = 420;
const FAR = 160;

export function useHandset(handsetRef: RefObject<HTMLElement | null>, walk: Walk, lifted: boolean, room: string | null) {
  useEffect(() => {
    const el = handsetRef.current;
    if (!el) return;
    if (lifted) {
      el.dataset.away = "";
      return;
    }
    let raf = 0;
    let before = "";
    let calm = 0;
    let was: Stand | null = null;
    let hop: { readonly from: Stand; readonly since: number } | null = null;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (calm > 60 && calm++ % 6) return;
      let at = walk.place;
      if (at && was && !at.drawn && !still.matches && Math.hypot(at.x - was.x, at.y - was.y) > FAR) hop = { from: was, since: performance.now() };
      was = at;
      if (!at) hop = null;
      else if (hop) {
        const t = Math.min(1, (performance.now() - hop.since) / HOP_MS);
        const { from } = hop;
        const mix = (a: number, b: number) => a + (b - a) * t * t * (3 - 2 * t);
        at = { x: mix(from.x, at.x), y: mix(from.y, at.y) - Math.sin(t * Math.PI) * 90, w: mix(from.w, at.w), a: Math.sin(t * Math.PI) * 0.16 * Math.sign(at.x - from.x) };
        if (t === 1) hop = null;
      }
      const look = at ? `${lay(at)}${at.drawn ? "d" : ""}` : "";
      if (look === before) {
        calm++;
        return;
      }
      before = look;
      calm = 0;
      el.toggleAttribute("data-away", !at);
      el.toggleAttribute("data-drawn", at?.drawn === true);
      if (at) el.style.transform = lay(at);
    };
    const moves = () => {
      calm = 0;
    };
    addEventListener("scroll", moves, { passive: true });
    tick();
    return () => {
      removeEventListener("scroll", moves);
      cancelAnimationFrame(raf);
    };
  }, [handsetRef, lifted, room, walk]);
}
