import { useEffect, useRef, useState } from "react";

import { Go } from "../../Go.tsx";
import { FEET } from "../../Handset.tsx";
import { placeNow } from "../../place.ts";
import type { House } from "../../room.ts";
import { Machine, plain, READ, type Resting, type Scene } from "./machine.ts";
import { ERRANDS } from "./script.ts";
import { Sound } from "./sound.ts";
import "./call.css";

const LEAD: Readonly<Record<Resting, readonly [string, string]>> = {
  "": ["Slide to call.", "Your voice talks. You hide."],
  tap: ["Slide it.", "Like you mean it."],
  bored: ["Fine. I'll do it.", "That's sort of the point."],
  next: ["Next:", ""],
};

const BEFORE: Scene = { mode: "rest", at: 0, heard: [], say: "" };

export default function Call({ house }: { readonly house: House }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLCanvasElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const glassRef = useRef<HTMLCanvasElement>(null);
  const machineRef = useRef<Machine | null>(null);
  const [sound] = useState(() => new Sound(house.natural));
  const [scene, setScene] = useState<Scene>(BEFORE);
  const { mode, at, heard, name, say } = scene;
  const errand = ERRANDS[at];

  useEffect(() => {
    if (!trackRef.current || !stageRef.current || !pillRef.current || !glassRef.current) return;
    const one = new Machine({ track: trackRef.current, stage: stageRef.current, pill: pillRef.current, glass: glassRef.current }, sound, setScene, placeNow().how);
    machineRef.current = one;
    const key = (e: KeyboardEvent) => e.key === "Escape" && one.hangUp();
    window.addEventListener("keydown", key);
    const soon = window.setTimeout(() => sound.load(), 300);
    const later = window.setTimeout(() => sound.ready(), 2300);
    return () => {
      window.removeEventListener("keydown", key);
      window.clearTimeout(soon);
      window.clearTimeout(later);
      one.destroy();
      sound.close();
      machineRef.current = null;
    };
  }, [sound]);

  useEffect(() => {
    house.stand(() => {
      const box = trackRef.current?.getBoundingClientRect();
      if (!box?.width) return null;
      const narrow = innerWidth < 720;
      const w = narrow ? innerWidth < 351 ? 52 : Math.min(84, innerWidth - 282) : innerHeight < 520 ? 84 : 104;
      return { x: narrow ? 56 + w / 2 : box.left + box.width / 2, y: box.top - w * FEET + 1, w, a: 0 };
    });
  }, [house]);

  useEffect(() => {
    if (house.sound) sound.wake();
    sound.mute(!house.sound);
  }, [house.sound, sound]);

  useEffect(() => {
    const look = () => machineRef.current?.freeze(house.resting || document.hidden);
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [house.resting]);

  const ringing = mode === "call" && !name && /ringing/.test(say);
  useEffect(() => {
    house.ring(ringing);
    house.lamp(mode !== "call" ? 0 : name === "Bluebox" ? 1 : 0.35);
  }, [house, mode, name, ringing]);

  const last = mode === "end";
  const [lead, rest] = LEAD[mode === "rest" ? (say as Resting) : ""];
  return (
    <main className="sl" data-in-house="" data-mode={mode}>
      <div className={scene === BEFORE ? "bb-early" : "bb-only"}>
        <h1>Slide to call.</h1>
        <p>Hear Dave call the gym, the plumber and Jess, in his own voice. All made up, nobody was called.</p>
      </div>
      <div ref={trackRef} className="sl-track">
        <canvas ref={stageRef} className="sl-stage" aria-hidden="true" />
        <div ref={pillRef} className="sl-pill" role="slider" tabIndex={0} aria-label={mode === "answer" ? `Go on: ${ERRANDS[at + 1]?.next ?? ""}` : last ? "Start over" : `Slide to call: ${plain(errand.errand).toLowerCase()}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
          <canvas ref={glassRef} aria-hidden="true" />
          <svg className="sl-arrow" viewBox="0 0 100 84" aria-hidden="true">
            <path d="M0 29h50V0l50 42-50 42V55H0z" />
          </svg>
        </div>
      </div>
      <div className="sl-under">
        {mode === "rest" ? (
          <p>
            <span className="sl-shine">{lead}</span> <span>{say === "next" ? `${errand.next}.` : rest}</span>
          </p>
        ) : (
          <p key={say} className="sl-come" role="status">
            {name ? (
              <span className="sl-name" data-who={name}>
                {name}
              </span>
            ) : null}
            {say}
            {last ? <small>All made up. Nobody was called. Kyle is fine.</small> : mode === "answer" && errand.fine ? <small>{errand.fine}</small> : null}
          </p>
        )}
        <div className="sl-side">
          <div className="sl-list" role="group" aria-label="The three calls">
            {ERRANDS.map(({ short }, i) => (
              <button key={short} type="button" aria-current={i === at ? "true" : undefined} data-heard={heard[i] || undefined} aria-label={`${heard[i] ? "Again: " : "Hear: "}${short}`} onClick={() => machineRef.current?.pick(i)}>
                {short}
              </button>
            ))}
          </div>
          {mode === "call" ? (
            <button type="button" className="bb-go sl-hang" data-ends="" onClick={() => machineRef.current?.hangUp()}>
              Hang up
            </button>
          ) : mode === "answer" ? (
            <button type="button" className="bb-go sl-next" style={{ "--read": `${READ}ms` } as React.CSSProperties} data-rests={house.resting || undefined} onClick={() => machineRef.current?.go()}>
              Next<span className="sl-what">: {ERRANDS[at + 1].next}</span>
            </button>
          ) : last ? (
            <Go />
          ) : null}
        </div>
      </div>
    </main>
  );
}
