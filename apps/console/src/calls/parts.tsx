// spec/console/calls.md, "Story: Call somebody from my own phone"
import { aiSentence } from "@bluebox/core";
import { Button, cn, focusRing, type ButtonProps } from "@repo/ui";
import type { PointerEvent, ReactNode, SyntheticEvent } from "react";
import { pressOnANewScreen } from "../../gen/console__calls.ts";
import { CopyButton } from "../components/CopyButton.tsx";
import type { Turn } from "./home-api.ts";

export const SAID_FIRST = `“${aiSentence("Ann")}”`;

function beginAtTheTop(screen: HTMLElement | null): void {
  if (screen === null) return;
  screen.dataset.since = String(performance.now());
  window.scrollTo({ top: 0 });
  if (screen.contains(document.activeElement)) return;
  screen.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

const ENDS_A_CALL = { "data-ends-a-call": "" } as const;

// spec/console/calls.md, "Story: Call somebody from my own phone / Go is the yes: the page shows whom it calls, waits a few seconds with a button to stop, and calls"
function letNoSecondTapThrough(event: SyntheticEvent<HTMLElement>): void {
  const since = event.timeStamp - Number(event.currentTarget.dataset.since ?? 0);
  const endsACall = event.target instanceof Element && event.target.closest("[data-ends-a-call]") !== null;
  if (pressOnANewScreen(since, endsACall) === "CountsAsAPress") return;
  event.preventDefault();
  event.stopPropagation();
}

function noticeTheMouse(event: PointerEvent<HTMLElement>): void {
  if (event.movementX !== 0 || event.movementY !== 0) event.currentTarget.dataset.moved = "";
}

export function Screen({ fills = false, children }: { readonly fills?: boolean; readonly children: ReactNode }) {
  return (
    <div
      ref={beginAtTheTop}
      onClickCapture={letNoSecondTapThrough}
      onPointerMove={noticeTheMouse}
      className={cn("flex flex-col gap-6 sm:gap-8", fills ? "min-h-0 flex-1 gap-4 sm:gap-4 [@media(height<34rem)]:gap-2" : "max-[22.5rem]:gap-4")}
    >
      {children}
    </div>
  );
}

export function Title({ fills = false, children }: { readonly fills?: boolean; readonly children: ReactNode }) {
  return (
    <h1
      tabIndex={-1}
      className={cn(
        "text-3xl leading-[1.08] font-semibold tracking-tight text-balance break-words outline-none min-[22.5rem]:text-4xl sm:text-5xl",
        fills ? "[@media(height<34rem)]:truncate [@media(height<34rem)]:text-2xl" : null,
      )}
    >
      {children}
    </h1>
  );
}

export function WhereWeAre({ words, on = false, children }: { readonly words: string; readonly on?: boolean; readonly children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 text-lg text-muted-foreground">
      <span aria-hidden="true" data-bbx={on ? "pulse" : undefined} className={cn("size-2.5 shrink-0 rounded-full", on ? "bg-ok" : "bg-input")} />
      <p role="status">{words}</p>
      {children}
    </div>
  );
}

const PRESSES = {
  blue: "",
  green: "bg-ok text-background hover:bg-ok/90",
  red: "",
  plain: "border-border shadow-sm",
} as const;

export function BigPress({ kind, className, ...props }: Omit<ButtonProps, "variant" | "size"> & { readonly kind: keyof typeof PRESSES }) {
  return (
    <Button
      size="lg"
      variant={kind === "red" ? "destructive" : kind === "plain" ? "outline" : "primary"}
      className={cn("min-h-16 w-full rounded-xl text-xl", PRESSES[kind], className)}
      {...props}
    />
  );
}

export function QuietPress({ className, ...props }: Omit<ButtonProps, "variant" | "size">) {
  return <Button variant="ghost" className={cn("px-3 text-lg font-medium text-info", className)} {...props} />;
}

export function Tick({ className }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cn("size-4 shrink-0 stroke-current", className)}>
      <path d="m3 8.5 3.5 3.5 6.5-8" />
    </svg>
  );
}

export function StepMark({ number, done }: { readonly number: number; readonly done: boolean }) {
  return (
    <span
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full font-semibold",
        done ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground",
      )}
    >
      {done ? <Tick /> : <span aria-hidden="true">{number}</span>}
      {done ? <span className="sr-only">Done</span> : null}
    </span>
  );
}

export function Promises({ lines }: { readonly lines: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {lines.map((line) => (
        <li key={line} className="flex gap-3">
          <Tick className="mt-1.5 text-info" />
          <span>{line}</span>
        </li>
      ))}
    </ul>
  );
}

export function Numbered({ lines }: { readonly lines: readonly string[] }) {
  return (
    <ol className="flex list-decimal flex-col gap-2 pl-5">
      {lines.map((line) => (
        <li key={line} className="pl-1">
          {line}
        </li>
      ))}
    </ol>
  );
}

export function NewTab({ href, strong = false, children }: { readonly href: string; readonly strong?: boolean; readonly children: ReactNode }) {
  return (
    <Button asChild size="lg" variant={strong ? "primary" : "outline"} className="min-h-16 rounded-xl text-xl">
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </Button>
  );
}

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / The time at the other end stands beside stop, and at night there is more time to stop"
export function StopBar({ endsACall = false, beside = "", busy, problem, onPress, children }: { readonly endsACall?: boolean; readonly beside?: string; readonly busy: boolean; readonly problem: ReactNode; readonly onPress: () => void; readonly children: ReactNode }) {
  return (
    <div data-story='spec/console/calls.md, "Story: Call somebody from my own phone"' {...(endsACall ? ENDS_A_CALL : {})} className="sticky bottom-0 z-10 -mb-5 flex shrink-0 flex-col gap-3 bg-background pt-1 pb-5 [@media(height<34rem)]:pb-3">
      {problem}
      {beside === "" ? null : <p className="text-center text-lg text-pretty">{beside}</p>}
      <RedPress busy={busy} onPress={onPress}>
        {children}
      </RedPress>
    </div>
  );
}

function RedPress({ busy, onPress, children }: { readonly busy: boolean; readonly onPress: () => void; readonly children: ReactNode }) {
  return (
    // eslint-disable-next-line better-tailwindcss/no-unknown-classes -- "light" comes with the design tokens, and the button to hang up is strong red in the dark, too
    <span className="light contents">
      <BigPress kind="red" loading={busy} onClick={onPress}>
        {children}
      </BigPress>
    </span>
  );
}

function CopyLine({ name, text }: { readonly name: string; readonly text: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p>{name}</p>
      <div className="flex items-start gap-3 rounded-md border border-border bg-muted p-2 pl-3.5">
        <code className="min-w-0 flex-1 py-1.5 font-mono text-sm break-all">{text}</code>
        <CopyButton text={text} variant="subtle" ariaLabel={`Copy: ${name}`} />
      </div>
    </div>
  );
}

export function Fold({ title, open = false, children }: { readonly title: string; readonly open?: boolean; readonly children: ReactNode }) {
  return (
    <details open={open || undefined} className="group border-t border-border first:border-t-0">
      <summary className={cn("flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-md py-3 text-lg font-medium [&::-webkit-details-marker]:hidden", focusRing)}>
        {title}
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-4 shrink-0 stroke-muted-foreground group-open:rotate-180"
        >
          <path d="m3 6 5 5 5-5" />
        </svg>
      </summary>
      <div className="flex flex-col gap-4 pb-5">{children}</div>
    </details>
  );
}

export function ForDevelopers({ lines, children }: { readonly lines: readonly (readonly [name: string, text: string])[]; readonly children?: ReactNode }) {
  return (
    <div className="border-t border-border text-muted-foreground">
      <Fold title="For developers">
        {children}
        {lines.map(([name, text]) => (
          <CopyLine key={name} name={name} text={text} />
        ))}
      </Fold>
    </div>
  );
}

export function Talk({ turns, them, fills = false }: { readonly turns: readonly Turn[]; readonly them: string; readonly fills?: boolean }) {
  return (
    <div className={cn("flex flex-col-reverse", fills ? "min-h-24 flex-1 overflow-y-auto overscroll-contain" : null)}>
      <ol role="log" aria-label={`What was said with ${them}`} className="mb-auto flex flex-col gap-4">
        {turns.map(({ id, who, text }, index) =>
          who === "note" ? (
            <li key={id} className="px-4 text-center text-muted-foreground">
              {text}
            </li>
          ) : (
            <li key={id} className={cn("flex max-w-[85%] flex-col gap-1", who === "bluebox" ? "items-end self-end" : "items-start self-start")}>
              <span className={turns.findIndex((turn) => turn.who === who) === index ? "text-muted-foreground" : "sr-only"}>{who === "bluebox" ? "Bluebox" : them}</span>
              <span className={cn("rounded-xl px-4 py-2.5 text-lg break-words", who === "bluebox" ? "bg-accent text-accent-foreground" : "bg-muted text-foreground")}>{text}</span>
            </li>
          ),
        )}
      </ol>
    </div>
  );
}
