// spec/console/calls.md, "Story: Call somebody from my own phone"
import { cn, focusRing } from "@repo/ui";
import type { ReactNode } from "react";
import { LinkButton } from "../cloud/parts.tsx";
import { BlueboxMark, NavLink } from "../components/shared.tsx";
import type { HomeNow } from "./home.ts";
import { runningCall } from "./home.ts";
import { NotRunning, OpenFromTheApp } from "./OtherTimes.tsx";
import { nameOf } from "./words.ts";

const TAB_NAME = "Call · Bluebox";

function BackToTheCall({ now }: { readonly now: HomeNow }) {
  const running = runningCall(now.home);
  return running === undefined || now.home === null ? null : (
    <div data-story='spec/console/calls.md, "Story: Call somebody from my own phone"' role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
      <p className="flex items-center gap-2.5 font-medium">
        <span aria-hidden="true" data-bbx="pulse" className="size-2.5 rounded-full bg-ok" />
        Bluebox is in a call with {nameOf(now.home.people, running.number)}
      </p>
      <LinkButton href="/" strong>
        Go to the call
      </LinkButton>
    </div>
  );
}

export function HomeFrame({ at, fills = false, tab = TAB_NAME, children }: { readonly at: string; readonly fills?: boolean; readonly tab?: string | undefined; readonly children: ReactNode }) {
  const nameTheTab = (page: HTMLElement | null) => {
    if (page !== null) page.ownerDocument.title = tab;
  };
  return (
    <div ref={nameTheTab} className={cn("flex flex-col text-foreground", fills ? "h-dvh min-h-[24rem]" : "min-h-dvh")}>
      <header className={cn("mx-auto flex h-16 w-full max-w-5xl shrink-0 items-center justify-between px-5 sm:px-6", fills ? "[@media(height<34rem)]:h-12" : null)}>
        <a
          href="/"
          aria-label="bluebox Home"
          className={cn("flex min-h-11 items-center gap-2 rounded-md text-lg font-semibold tracking-tight text-foreground no-underline", focusRing)}
        >
          <BlueboxMark className="size-7 shrink-0" />
          <span>bluebox</span>
        </a>
        <nav aria-label="Main" className="-mr-2.5 sm:-mr-3.5">
          <NavLink href="/call/more" here={at === "/call/more"}>
            More
          </NavLink>
        </nav>
      </header>
      <main className={cn("mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-5 pt-6 sm:px-6 sm:pt-12", fills ? "min-h-0 pb-5 [@media(height<34rem)]:pt-1" : "pb-20 max-[22.5rem]:pt-3")}>{children}</main>
    </div>
  );
}

export function HomePlace({ at, now, ready = false, name, children }: { readonly at: string; readonly now: HomeNow; readonly ready?: boolean; readonly name: string; readonly children: ReactNode }) {
  const inside = now.at === "locked" ? <OpenFromTheApp /> : now.at === "gone" ? <NotRunning /> : children;
  const [back, where] = at === "/call/more" ? ["/", "Back to the call page"] : ["/call/more", "Back"];
  return (
    <HomeFrame at={at}>
      <BackToTheCall now={now} />
      <p className="text-lg">
        <a href={back}>{where}</a>
      </p>
      {ready ? (
        <section aria-label={name} data-story='spec/console/calls.md, "Story: Get Bluebox ready to call"' className="flex flex-col gap-6">
          {inside}
        </section>
      ) : (
        <section aria-label={name} data-story='spec/console/calls.md, "Story: Call somebody from my own phone"' className="flex flex-col gap-6">
          {inside}
        </section>
      )}
    </HomeFrame>
  );
}
