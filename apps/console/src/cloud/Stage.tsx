import type { ReactNode } from "react";
import { cordOf } from "./cord.ts";

export type PhoneDoes = "rest" | "ring" | "hear" | "talk";

const FILMS = [
  ["idle", "6s", "indefinite;big-front.end;small-front.end;free-front.end", "indefinite"],
  ["big", "2.4s", "indefinite", "1"],
  ["small", "1.2s", "indefinite", "1"],
  ["free", "2.6s", "indefinite", "1"],
] as const;

function Films({ what, named = false }: { readonly what: "front" | "back" | "move" | "turn"; readonly named?: boolean }) {
  return FILMS.map(([name, dur, begin, repeatCount]) =>
    what === "front" || what === "back" ? (
      <animate key={name} id={named ? `${name}-front` : undefined} data-film={`${name}-${what}`} attributeName="d" dur={dur} begin={begin} repeatCount={repeatCount} />
    ) : (
      <animateTransform
        key={name}
        data-film={`${name}-${what}`}
        attributeName="transform"
        type={what === "move" ? "translate" : "rotate"}
        additive={what === "turn" ? "sum" : "replace"}
        dur={dur}
        begin={begin}
        repeatCount={repeatCount}
      />
    ),
  );
}

export function Stage({ phone = "rest", children }: { readonly phone?: PhoneDoes; readonly children: ReactNode }) {
  return (
    <div data-look="stage" data-corded="" data-does={phone} ref={cordOf}>
      <header className="flex h-16 items-center px-[min(1.5rem,5vw)] text-lg font-bold">
        <a href="/" aria-label="bluebox Home" className="rounded-md no-underline">
          bluebox
        </a>
      </header>
      <svg data-part="cord" aria-hidden="true">
        <path data-cord="back">
          <Films what="back" />
        </path>
        <path data-cord="front">
          <Films what="front" named />
        </path>
        <path data-cord="shine">
          <Films what="front" />
        </path>
        <circle data-part="plug" r="9" />
        <g>
          <Films what="move" />
          <Films what="turn" />
          <svg data-part="handset" viewBox="0 0 680 220">
            <image href="/house/handset.svg" width="680" height="220" />
          </svg>
        </g>
      </svg>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center gap-6 px-[min(1.5rem,5vw)] pb-16 text-center">
        {children}
        <div data-part="base" aria-hidden="true">
          <img src="/house/body.webp" alt="" width={1000} height={466} draggable={false} />
          <i data-part="lamp" />
        </div>
      </main>
    </div>
  );
}

export function Loud({ children }: { readonly children: ReactNode }) {
  return <h1 data-loud="">{children}</h1>;
}

export function Note({ children }: { readonly children: ReactNode }) {
  return <p className="max-w-xl text-xl leading-snug font-semibold text-pretty">{children}</p>;
}
