import "./phone.css";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { GlassLayer, GlassStyles, type GlassOptics } from "../glass/index.ts";
import { COHESION } from "../glass/engine.ts";
import { Blue } from "../Handset.tsx";
import { InLine } from "../InLine.tsx";
import { useMyPlace } from "../line.ts";
import { FIRST_CALL, KEYS, pageOf, pageOfKey } from "../pages.ts";
import { href, placeNow } from "../place.ts";
import type { Stand } from "../room.ts";
import { useSound } from "../sound.ts";
import { Player, type Shown } from "./player.ts";
import { makePool } from "./pool.ts";
import { POSTER } from "./poster.ts";
import { IN_LINE, LOST, MENU, SHORT, WORLDS, type Note, type Scene, type World } from "./scenes.ts";

const TOP = "/house/top.webp";
const STROKE = 14;

const CLEAR: GlassOptics = {
  bendMode: "bezel",
  bendDepth: 0.62,
  refraction: 1.5,
  dispersion: 1.1,
  zoom: 1.06,
  saturation: 1.15,
  tintColor: "#ffffff",
  rim: 1.35,
  fresnel: 1.2,
  mirror: 0,
  shadow: 2.2,
  shadowSoftness: 1.3,
  rimShine: 0.75,
  dark: { tintColor: "#ffffff" },
};
const SMOKED: GlassOptics = { ...CLEAR, tintColor: "#0a0d1c", dark: { tintColor: "#0a0d1c" } };
const LIT: Readonly<Record<string, GlassOptics>> = Object.fromEntries(
  Object.values(WORLDS).map((world) => {
    const { ink } = world;
    const tintColor = world.dark && world !== WORLDS.night ? "#ffffff" : ink;
    return [ink, { ...CLEAR, tintColor, dark: { tintColor }, inner: 0.3, reflection: 0.4, rimShine: 0.4 }];
  }),
);

COHESION.on = false;

export interface PhoneHandle {
  show(scene: Scene, key: string, atOnce?: boolean): void;
  again(): void;
  hit(key: string): void;
  open(stand: (() => Stand) | null, keys: boolean): Promise<void>;
  close(stand: () => Stand, keys: boolean, landed: () => void): Promise<void>;
  keys(): void;
  focus(key: string): void;
}

function firstShown(): Shown {
  const { path } = placeNow();
  const { kind, key } = pageOf(path);
  const scene = kind === "phone" ? (SHORT[path] ?? LOST) : MENU;
  return { scene, beat: scene.beats.at(-1) ?? scene.beats[0], key: kind === "phone" ? key : "" };
}

function useWarmUp(player: Player, awake: boolean) {
  const [warms, setWarms] = useState(false);
  const [isWarm, setIsWarm] = useState(false);
  if (awake && !isWarm) setIsWarm(true);
  useEffect(() => {
    if (isWarm) return;
    let ends = 0;
    const begins = setTimeout(() => {
      setWarms(true);
      player.pool?.gate(-999, -999, 0.01);
      ends = window.setTimeout(() => {
        setIsWarm(true);
        player.pool?.gate(0, 0, 0);
      }, 500);
    }, 2400);
    return () => {
      clearTimeout(begins);
      clearTimeout(ends);
    };
  }, [isWarm, player]);
  return warms && !isWarm;
}

function useWaves(player: Player, awake: boolean) {
  useEffect(() => {
    if (!awake) return;
    let frame = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      player.waves(now);
    };
    frame = requestAnimationFrame(tick);
    const timer = setTimeout(() => player.pool?.warm([...new Set(Object.values(SHORT).flatMap(({ beats }) => beats.flatMap(({ picture }) => picture?.src ?? [])))]), 1200);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [awake, player]);
}

function Print({ note: [first, second, ...doors], ref }: { readonly note: Note; readonly ref: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className="bb-note">
      <p className="bb-loud">{first}</p>
      <p>{second}</p>
      {doors.length > 0 ? (
        <p>
          {doors.map(([name, to]) => (
            <a key={to} href={href(to)}>
              {name}
            </a>
          ))}
        </p>
      ) : null}
    </div>
  );
}

function Key({ name, digit, shown: { scene, beat, key: active }, live, pulse, onPress }: { readonly name: string; readonly digit: string; readonly shown: Shown; readonly live: boolean; readonly pulse: number; readonly onPress: (key: string) => void }) {
  const mine = useMyPlace();
  const world = beat.world ?? scene.world;
  const get = digit === "#";
  const on = active === digit;
  const lit = get || on;
  const smoked = !!beat.picture && !beat.bare;
  const to = pageOfKey(digit);
  const same = {
    "data-glass-host": "",
    "data-key": digit,
    "data-on": on || undefined,
    className: get ? "bb-key bb-get" : "bb-key",
    "aria-label": `${digit}: ${name}`,
    onClick: (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onPress(digit);
    },
  };
  const inside = (
    <>
      <GlassLayer live={live} surface="liquid" backdrop=".bb-stage" except=".bb-line, .bb-flies" tint={lit ? 0.97 : smoked ? 0.36 : world.dark ? 0.04 : 0.12} optics={lit ? LIT[world.ink] : smoked ? SMOKED : CLEAR} pulse={pulse} pulseHold={0.22} />
      <i className="bb-veil" aria-hidden />
      <i className="bb-plate" aria-hidden />
      <span className="bb-digit">{digit === "*" ? <Star /> : get ? <Hash /> : digit}</span>
      <span className="bb-name-of">
        {get && mine !== "" ? "In line" : name}
        {get && !on ? (scene.get ? [scene.get] : FIRST_CALL).map((words) => <small key={words}>{words}</small>) : null}
      </span>
    </>
  );
  return to ? (
    <a {...same} href={href(to.path)} aria-current={on ? "page" : undefined}>
      {inside}
    </a>
  ) : (
    <button {...same} type="button">
      {inside}
    </button>
  );
}

export default function Phone({ ref, menu, onPress, onInk }: { readonly ref: Ref<PhoneHandle>;  readonly menu: boolean; readonly onPress: (key: string) => void; readonly onInk: (world: World) => void }) {
  const [shown, setShown] = useState(firstShown);
  const [pulses, setPulses] = useState<Readonly<Record<string, number>>>({});
  const [awake, setAwake] = useState(false);
  const [keyless, setKeyless] = useState(false);
  const [player] = useState(() => new Player(shown, { shown: setShown, pulse: (key) => setPulses((all) => ({ ...all, [key]: (all[key] ?? 0) + 1 })), awake: setAwake, keyless: setKeyless, ink: onInk }));
  const plain = useSyncExternalStore(player.subscribe, player.plain, () => false);
  const warms = useWarmUp(player, awake);
  useWaves(player, awake);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLImageElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useLayoutEffect(() => {
    const [stage, surface, side, top, left, right, pad, note] = [stageRef.current, canvasRef.current, sideRef.current, topRef.current, leftRef.current, rightRef.current, padRef.current, noteRef.current];
    if (!stage || !surface || !side || !top || !left || !right || !pad || !note) return;
    player.hold({ stage, side, top, left, right, pad, note });
    const pool = makePool(surface, matchMedia("(prefers-reduced-motion: reduce)").matches, Math.min(2, devicePixelRatio), player.look);
    player.fill(pool);
    if (!pool) return;
    pool.resize(stage.clientWidth, stage.clientHeight);
    const lost = () => {
      pool.destroy();
      player.fill(null);
    };
    surface.addEventListener("webglcontextlost", lost);
    const watch = new ResizeObserver(player.reprint);
    watch.observe(stage);
    document.fonts.load(`900 100px ${POSTER}`, "AZ$9").then(player.reprint, () => undefined);
    return () => {
      surface.removeEventListener("webglcontextlost", lost);
      watch.disconnect();
      pool.destroy();
      player.empty();
    };
  }, [player]);

  useImperativeHandle(
    ref,
    (): PhoneHandle => ({
      show: (scene, key, atOnce) => player.show(scene, key, atOnce),
      again() {
        const field = formRef.current?.elements.namedItem("email");
        if (field instanceof HTMLInputElement) {
          field.focus({ preventScroll: true });
          if (field.value.trim() !== "") return void formRef.current?.requestSubmit();
        }
        player.again();
      },
      hit: player.hit,
      open: (stand, keys) => player.open(stand, keys),
      close: (stand, keys, landed) => player.close(stand, keys, landed),
      keys: () => player.keys(),
      focus(key) {
        if (formRef.current && matchMedia("(pointer: fine)").matches) formRef.current.querySelector("input")?.focus({ preventScroll: true });
        else padRef.current?.querySelector<HTMLElement>(`[data-key="${key || "1"}"]`)?.focus({ preventScroll: true });
      },
    }),
    [player],
  );

  const joined = useCallback(() => {
    player.show(IN_LINE, "#");
    padRef.current?.querySelector<HTMLElement>('[data-key="1"]')?.focus({ preventScroll: true });
  }, [player]);

  const wish = useSound();
  useEffect(() => {
    if (wish === false) player.hush();
  }, [player, wish]);
  useEffect(() => () => player.leave(), [player]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!awake || !stage) return;
    const stop = (event: Event) => event.cancelable && event.preventDefault();
    stage.addEventListener("wheel", stop, { passive: false });
    stage.addEventListener("touchmove", stop, { passive: false });
    return () => {
      stage.removeEventListener("wheel", stop);
      stage.removeEventListener("touchmove", stop);
    };
  }, [awake]);

  const trailRef = useRef<readonly [number, number]>([0, 0]);
  const onMove = (event: ReactPointerEvent) => {
    const [x, y] = [event.clientX, event.clientY];
    player.pool?.gaze(x, y);
    const far = Math.hypot(x - trailRef.current[0], y - trailRef.current[1]);
    if (far < STROKE) return;
    trailRef.current = [x, y];
    player.pool?.drop(x, y, 15, Math.min(0.12, far * 0.003));
  };

  const { scene, beat } = shown;
  const world = beat.world ?? scene.world;
  return (
    <div ref={stageRef} role={menu ? "dialog" : "group"} aria-modal={menu || undefined} aria-label={menu ? "Menu" : "The phone"} className="bb-stage" style={{ "--ink": world.ink, "--under": world.under } as CSSProperties} data-awake={awake || undefined} data-warms={warms || undefined} data-keyless={keyless || undefined} data-dark={world.dark} data-bare={beat.bare || undefined} data-picture={!!beat.picture || undefined} data-plain={plain || undefined} data-form={scene.form || undefined} inert={!awake} onPointerMove={onMove}>
      <GlassStyles />
      <canvas ref={canvasRef} className="bb-pool" aria-hidden />
      <div ref={sideRef} className="bb-flies" aria-hidden>
        <Blue />
      </div>
      <img ref={topRef} className="bb-flies bb-top" src={TOP} alt="" width={1100} height={835} draggable={false} aria-hidden />
      <div className="bb-line">
        <div className="bb-side bb-left">
          <p className="bb-who">{beat.who?.[0]}</p>
          <div ref={leftRef} className="bb-words">
            {plain ? beat.l : null}
          </div>
        </div>
        <div className="bb-side bb-right">
          <p className="bb-who">{beat.r ? beat.who?.[1] : null}</p>
          <div ref={rightRef} className="bb-words">
            {plain ? beat.r : null}
          </div>
        </div>

        <p className="bb-only" aria-live="polite">
          {beat.aloud ?? [beat.l, beat.r].filter(Boolean).join(" ").replaceAll("\n", " ")}
        </p>

        <div ref={padRef} className="bb-pad" role="group" aria-label="Menu: the keys of the phone">
          {KEYS.map(({ key, name }) => (
            <Key key={key} digit={key} name={name} shown={shown} live={awake || warms} pulse={pulses[key] ?? 0} onPress={onPress} />
          ))}
        </div>

        <Print ref={noteRef} note={beat.note ?? scene.note} />
        {scene.form ? <InLine ref={formRef} done={joined} /> : null}
      </div>
    </div>
  );
}

const Star = () => (
  <svg viewBox="0 0 24 24" aria-hidden stroke="currentColor" strokeWidth="5" strokeLinecap="butt">
    <path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17" />
  </svg>
);
const Hash = () => (
  <svg viewBox="0 0 24 24" aria-hidden stroke="currentColor" strokeWidth="4" strokeLinecap="butt">
    <path d="M9.5 2L7 22M17 2l-2.5 20M2.5 8.5h20M1.5 15.500h20" />
  </svg>
);
