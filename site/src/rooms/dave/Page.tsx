import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { GlassCard, type GlassOptics } from "../../glass/index.ts";

import { Go } from "../../Go.tsx";
import { FEET } from "../../Handset.tsx";
import { href } from "../../place.ts";
import type { House } from "../../room.ts";
import { Director } from "./director.ts";
import { BEATS, DIAL, NOTES, SAID, held, type Line, type Note } from "./film.ts";
import { sound } from "./sound.ts";
import "./dave.css";

const NAMES = { lady: "The gym, since 1997", kyle: "Kyle, at the gym" } as const;
const slab = (color: string, cover: number, bend: number): GlassOptics => ({
  bendMode: "bezel", bendDepth: bend, refraction: 3.2, dispersion: 1.1, zoom: 1.08, saturation: 1.25, rimShine: 1, light: 0.8, frostEdge: 0.15, tintColor: color, borderColor: "#ffffff", borderAlpha: 0.16, borderWidth: 1, outlineColor: "#000000", outlineAlpha: 0.3, dark: { tint: cover, tintColor: color },
});
const NIGHT = slab("#070a10", 0.2, 0.5), SMALL = slab("#070a10", 0.46, 1), QUIET = slab("#070a10", 0.42, 0.4);
function Glass({ children, className = "", look = NIGHT, blur = 3, ...rest }: { readonly children: ReactNode; readonly className?: string; readonly look?: GlassOptics; readonly blur?: number } & { readonly role?: string; readonly "aria-label"?: string }) {
  return <GlassCard live surface="liquid" optics={look} tint={look.dark?.tint ?? 0.4} blur={blur} className={className} {...rest}>{children}</GlassCard>;
}

function Icon({ d }: { readonly d: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

const QUARTER_MS = 250;
const everyQuarter = (tell: () => void) => {
  const clock = setInterval(tell, QUARTER_MS);
  return () => clearInterval(clock);
};
const quarter = () => Math.floor(Date.now() / QUARTER_MS) * QUARTER_MS;
const nobodyKnows = () => 0;

function Pill({ says }: { readonly says: string }) {
  const now = useSyncExternalStore(everyQuarter, quarter, nobodyKnows);
  const [since, setSince] = useState({ says, at: 0 });
  if (since.says !== says) setSince({ says, at: now });
  const waits = says === "hold" || says === "again";
  return (
    <Glass className="dv-pill" look={SMALL} blur={1}>
      <i className={waits ? "dv-dot dv-dot-red" : says === "member" ? "dv-dot" : "dv-dot dv-dot-blue"} />
      {waits ? (
        <>
          <span>On hold</span>
          <b>{now ? (says === "hold" ? held(now) : held(now, since.at)) : null}</b>
        </>
      ) : (
        <span>{says === "member" ? "Member since 1997" : says}</span>
      )}
    </Glass>
  );
}

function Said({ line, calm }: { readonly line: Line; readonly calm: boolean }) {
  const words = line.says.replace(/\n/g, "\n ").split(" ").map((word, at) => ({ word, at, id: `${String(at)} ${word}` }));
  const [from, to] = line.part ?? [0, words.length];
  return (
    <div className={`dv-say dv-${line.who}`}>
      <Glass className={`dv-line${line.big ? " dv-big" : ""}${line.tight ? " dv-long" : ""}`} look={NIGHT}>
        <small>{NAMES[line.who]}</small>
        <p>
          {words.map(({ word, at, id }) => (
            <Fragment key={id}>
              <span className={at >= to ? "dv-off" : calm || at < from ? "" : "dv-word"} style={{ "--d": `${String(((at - from) / (to - from)) * line.long * 0.92)}s` } as CSSProperties}>
                {word.trim()}
              </span>
              {at < words.length - 1 ? " " : ""}
              {word.endsWith("\n") ? <br /> : null}
            </Fragment>
          ))}
        </p>
      </Glass>
    </div>
  );
}

function Told({ note, className = "" }: { readonly note: Note; readonly className?: string }) {
  return <div className={`dv-say dv-note ${className}`}><Glass className="dv-line dv-big"><small>{NOTES[note].small}</small><p>{NOTES[note].says}</p></Glass></div>;
}

const READ: Readonly<Record<number, readonly Line[]>> = { 1: [SAID.one, SAID.hello] };
const MISSION = "Cancel Dave.";
const STROKE_MS = 95;
function Typed({ calm, sent }: { readonly calm: boolean; readonly sent: boolean }) {
  const [typed, setTyped] = useState(calm ? MISSION.length : 0);
  const isDone = typed >= MISSION.length;
  useEffect(() => {
    if (isDone) return;
    const next = setTimeout(() => {
      sound.fx("click", 0.25);
      setTyped((so) => so + 1);
    }, STROKE_MS);
    return () => clearTimeout(next);
  }, [isDone, typed]);
  return (
    <span aria-hidden="true">
      {MISSION.slice(0, typed)}
      <i className={sent ? "dv-caret dv-off" : "dv-caret"} />
    </span>
  );
}
function Mission({ typing, sent, dialed, calm }: { readonly typing: boolean; readonly sent: boolean; readonly dialed: string; readonly calm: boolean }) {
  const number = calm ? DIAL : dialed;
  return (
    <div className="dv-mission">
      <Glass className="dv-form">
        <dl>
          <dt>Call</dt>
          <dd className="dv-who">
            <span>Dave’s gym.</span> {number ? <b>{number.length > 3 ? `${number.slice(0, 3)}-${number.slice(3)}` : number}</b> : <span>The one with Kyle.</span>}
          </dd>
          <dt>Mission</dt>
          <dd className="dv-typed">
            <span className="dv-sr">{MISSION}</span>
            {typing ? <Typed calm={calm} sent={sent} /> : null}
          </dd>
        </dl>
        <p className={sent ? "dv-all dv-in" : "dv-all"}>That’s all you do.</p>
      </Glass>
    </div>
  );
}

export default function Dave({ house }: { readonly house: House }) {
  const roomRef = useRef<HTMLElement>(null);
  const [listeners] = useState(() => new Set<() => void>());
  const [boss, setBoss] = useState<Director | null>(null);
  const [subscribe] = useState(() => (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  });
  const scene = useSyncExternalStore(subscribe, () => boss?.scene ?? null, () => null);
  const show = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      history.scrollRestoration = "manual";
      scrollTo(0, 0);
      const director = new Director(canvas, () => listeners.forEach((listener) => listener()));
      setBoss(director);
      document.fonts.load('900 100px "Bluebox Poster"', "Dave").then(() => director.retitle(), () => undefined);
      return () => {
        director.stop();
        sound.turn(false);
      };
    },
    [listeners],
  );
  useEffect(() => boss?.sleep(house.resting), [boss, house.resting]);
  useEffect(() => sound.turn(house.sound), [house.sound]);
  useEffect(() => {
    house.stand(() => {
      const card = roomRef.current?.querySelector(".dv-slab:not(.dv-wait) .dv-offer")?.getBoundingClientRect();
      if (!card?.width) return null;
      const small = innerWidth < 720 || innerHeight < 520, w = small ? 112 : 196;
      return { x: card.right - w / 2 - (small ? 10 : 18), y: card.top - w * FEET + 1, w, a: 0 };
    });
  }, [house]);

  const calm = boss?.calm ?? false, seen = boss !== null && (!boss.works || (scene?.drawn ?? false)), beat = scene?.beat ?? 0, has = (f: string) => scene?.flags.includes(f) ?? false, end = beat === BEATS.length - 1;
  const said = seen && scene?.line ? <Said key={scene.line.part?.[0] ? scene.lineNo - 1 : scene.lineNo} line={scene.line} calm={calm} /> : null;
  const light = (much: number) => () => boss?.light(much);

  return (
    <main ref={roomRef} className={`dv${boss && !boss.works ? " dv-flat" : ""}`} data-in-house="" data-early={boss ? undefined : ""} data-beat={beat} data-shot={BEATS[beat].shot}>
      <canvas ref={show} className={scene?.dim ? "dv-stage dv-dim" : "dv-stage"} aria-hidden="true" />
      <div className="dv-top" role="group" aria-label="Film">
        <Pill says={scene?.pill ?? "hold"} />
        {calm ? null : (
          <Glass className="dv-keys" look={SMALL} blur={1}>
            <button type="button" onClick={() => boss?.play(end || !scene?.playing)} aria-label={end ? "Watch again" : scene?.playing ? "Pause" : "Play"} onPointerUp={(e) => e.currentTarget.blur()}><svg className="dv-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" pathLength="1" /></svg><Icon d={end ? "M4 4v6h6M4.6 10a8 8 0 1 1-.4 5" : scene?.playing ? "M8 5v14M16 5v14" : "M7 4.5v15l12-7.5z"} /></button>
          </Glass>
        )}
      </div>

      {beat === 0 && seen ? (
        <div className="dv-front">
          {said}
          <div className="dv-slab dv-first">
            <Glass className="dv-offer">
              <h2>Bluebox makes yours.</h2>
              <p>It is an AI. It has the time. You go be alive.</p>
              <div className="dv-ways"><Go /></div>
            </Glass>
          </div>
        </div>
      ) : said}
      {beat === 2 && seen ? <Mission typing={has("type")} sent={has("sent")} dialed={scene?.dialed ?? ""} calm={calm} /> : null}
      {calm && READ[beat] && seen ? (
        <div className="dv-say dv-kyle"><Glass className="dv-line dv-talk">
          {READ[beat].map((l) => <p key={l.file}><small>{NAMES[l.who]}</small>{l.says}</p>)}
          {scene?.note ? <p><small>{NOTES[scene.note].small}</small>{NOTES[scene.note].says.replace("\n", " ")}</p> : null}
        </Glass></div>
      ) : seen && scene?.note ? <Told note={scene.note} /> : null}
      {end && seen ? (
        <>
          <div className={`dv-slab dv-last${has("title") ? "" : " dv-wait"}`} inert={!has("title")} onPointerEnter={light(0.5)} onPointerLeave={light(0)} onFocus={light(0.5)} onBlur={light(0)}>
            <Glass className="dv-offer" look={QUIET} blur={11}>
              <h2>The blue phone called back.</h2>
              <p>It went better.</p>
              <div className="dv-ways">
                <a className="dv-key" href={href("/call")} data-how="ring"><span>Hear that call</span></a>
                <Go />
              </div>
            </Glass>
          </div>
          <p className={`dv-legal${has("legal") ? "" : " dv-wait"}`}>Bluebox cannot bring back Dave.</p>
        </>
      ) : null}

      {BEATS.map((b, i) => (
        <section key={b.name} className="dv-beat" aria-label={b.name}>
          {i === 0 ? <h1 className="dv-sr dv-shout">Dave made his own phone calls.</h1> : null}
          {i === 1 ? <p className="dv-sr">Dave is a skeleton. He has been on hold since January 1997. Kyle from the gym says hello, and Dave’s jaw falls off. Kyle hangs up.</p> : null}
          {i === 2 ? <p className="dv-sr">A blue phone wakes up. Its mission: cancel Dave. It dials the gym, and it rings.</p> : null}
          {i === 3 ? <h2 className="dv-sr dv-shout">Don’t be Dave.</h2> : null}
        </section>
      ))}
    </main>
  );
}
