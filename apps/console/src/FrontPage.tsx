// spec/console/calls.md, "Story: See at once what Bluebox does for me"
import { AI_DISCLOSURE_LINE, Call, Plans } from "@bluebox/core";
import { cn } from "@repo/ui";
import type { CSSProperties, ReactNode } from "react";
import { mayBegin } from "../gen/console__calls.ts";
import { linksToHosted } from "../gen/console.ts";
import "./calls/example.css";
import { CALL_MINUTE_PRICE, aboutCallMinutes } from "./calls/minutes.ts";
import { Tick } from "./calls/parts.tsx";
import { LinkButton, Page } from "./cloud/parts.tsx";
import { account } from "./cloud/state.ts";
import { firstCallWords, priceOf } from "./cloud/words.ts";
import { hostedAddress, surroundings, type Surroundings } from "./place.ts";
import { useResource } from "./resource.ts";

const STORY = 'spec/console/calls.md, "Story: See at once what Bluebox does for me"';

export const HOLD_MINUTES = 19;

interface Line {
  readonly at: string;
  readonly who?: "A recording" | "Bluebox" | "Kyle";
  readonly does?: true;
  readonly words: string;
}

const GYM_BEFORE: readonly Line[] = [
  { at: "0:00", who: "A recording", words: "To join, press 1. For anything else, press 9." },
  { at: "0:08", who: "Bluebox", does: true, words: "presses 9." },
];

const GYM_HOLD: readonly Line[] = [
  { at: "0:12", words: "Hold music." },
  { at: "8:40", words: "“Your call is important to us.”" },
  { at: "14:55", words: "The same song again." },
];

const GYM_AFTER: readonly Line[] = [
  { at: "19:20", who: "Kyle", words: "Hi, this is Kyle." },
  { at: "19:22", who: "Bluebox", words: `${AI_DISCLOSURE_LINE} I'm calling for Ann. She wants to cancel her membership.` },
  { at: "19:36", who: "Kyle", words: "Can I ask why?" },
  { at: "19:39", who: "Bluebox", words: "She would like to stop paying for it." },
  { at: "19:51", who: "Kyle", words: "Okay, it's cancelled. It ends on January\u00A031." },
];

const ERRANDS: readonly (readonly [typed: string, answer: string])[] = [
  ["Move my dentist to next week. Not before 10.", "Done. Tuesday at 10:30."],
  ["Do they have the brown boots in size 9?", "One pair. They keep it for you until six."],
  ["A table for four on Friday at 7. 8 is fine too.", "Friday at 8. It's under Ann."],
  ["What does it cost to look at a washing machine that leaks?", "$95. Somebody could come on Thursday."],
  ["Where is my refund?", "They found it. It takes five more days."],
  ["Wait on hold with the internet company. Then ask why the bill went up.", "A discount ran out in November."],
];

const STEPS: readonly (readonly [title: string, words: string])[] = [
  ["Type who to call and what you want", "One or two sentences, like a note to a friend."],
  ["Say yes on your Mac", "With your fingerprint. Then your iPhone calls, and they see your number."],
  ["Go and do something else", "Bluebox does the waiting and the talking. You find the answer on your screen, with every word that was said."],
];

const RULES = [
  "It says that it is an AI before it says anything else.",
  "It calls only numbers you saved. Your Mac asks you before a call.",
  "You can read along and hang up at any moment.",
  `After ${String(Call.longestCallMinutes)} minutes it says goodbye. When your minutes run out, too. No surprise bill.`,
] as const;

function NotYet({ children }: { readonly children: ReactNode }) {
  return <p className="text-lg font-medium">{children}</p>;
}

function GetIt({ href }: { readonly href: string }) {
  return (
    <LinkButton href={href} strong size="lg">
      Get Bluebox
    </LinkButton>
  );
}

function ForMembers() {
  const person = useResource(account);
  return person?.ok === true ? (
    <GetIt href="/calls?to=start" />
  ) : (
    <>
      <NotYet>We are not open for new people right now.</NotYet>
      <p>
        Do you have an account already? <a href="/sign-in?next=/calls">Sign in</a>
      </p>
    </>
  );
}

function Begin({ here }: { readonly here: Surroundings }) {
  const { place, offer } = here;
  const hosted = hostedAddress();
  if (linksToHosted(place, hosted !== undefined) && hosted !== undefined) return <GetIt href={`${hosted}/calls?to=start`} />;
  if (place !== "HostedService" || offer === null) return here.settled ? <NotYet>We are getting ready. This is not open yet.</NotYet> : null;
  const isOpen = (wanted: string) => offer.prices.some(({ meter, open }) => meter === wanted && open);
  return mayBegin(offer.signupsOpen, offer.stopped, isOpen("SpokenLetters"), isOpen("HeardSeconds"), isOpen("ThoughtTokens")) ? <GetIt href="/calls?to=start" /> : <ForMembers />;
}

function Lines({ lines, turn, waiting = false }: { readonly lines: readonly Line[]; readonly turn: number; readonly waiting?: boolean }) {
  return (
    <ol className={cn("flex flex-col px-5 sm:px-6", waiting ? "gap-5 border-y border-dashed border-border bg-muted py-5 text-muted-foreground" : "gap-2.5 py-4")}>
      {lines.map(({ at, who, does = false, words }, index) => (
        <li key={at} data-calls="said" style={{ "--calls-turn": turn + index } as CSSProperties} className="grid grid-cols-[2.75rem_1fr] items-baseline gap-x-3">
          <span className="text-right text-sm text-muted-foreground">{at}</span>
          <span>
            {who === undefined ? null : <span className={cn("font-semibold", who === "Bluebox" ? "text-info" : null)}>{does ? who : `${who}:`}</span>} {words}
          </span>
        </li>
      ))}
    </ol>
  );
}

function GymCall() {
  const holdAt = GYM_BEFORE.length;
  const afterAt = holdAt + GYM_HOLD.length;
  return (
    <figure className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-lg">
        <div className="border-b border-border px-5 py-4 sm:px-6">
          <p className="text-sm text-muted-foreground">You type</p>
          <p className="text-xl font-semibold tracking-tight">Cancel my gym membership.</p>
        </div>
        <Lines lines={GYM_BEFORE} turn={0} />
        <Lines lines={GYM_HOLD} turn={holdAt} waiting />
        <Lines lines={GYM_AFTER} turn={afterAt} />
        <div data-calls="said" style={{ "--calls-turn": afterAt + GYM_AFTER.length + 1 } as CSSProperties} className="border-t border-border bg-accent px-5 py-4 text-accent-foreground sm:px-6">
          <p className="text-sm">You read</p>
          <p className="text-xl font-semibold tracking-tight">Cancelled. It ends on January&nbsp;31.</p>
          <p className="mt-1">
            {HOLD_MINUTES} minutes on hold. <span className="inline-block">You were there for none of them.</span>
          </p>
        </div>
      </div>
      <figcaption className="text-center text-sm text-balance text-muted-foreground">An example. Ann and the gym are made up. The hold music is not.</figcaption>
    </figure>
  );
}

function Errands() {
  return (
    <section aria-label="What it can do" className="flex flex-col gap-6 sm:gap-8">
      <div className="flex max-w-2xl flex-col gap-2">
        <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Six more calls you don&apos;t have to make</h2>
        <p className="text-lg text-muted-foreground">You type one thing. You read one thing. The part in between is not your problem.</p>
      </div>
      <dl>
        {ERRANDS.map(([typed, answer]) => (
          <div key={typed} className="grid gap-1.5 border-t border-border py-4 sm:grid-cols-2 sm:items-baseline sm:gap-10 sm:py-5">
            <dt className="text-lg font-semibold text-pretty">{typed}</dt>
            <dd className="flex gap-2.5 text-lg">
              <Tick className="mt-1.5 text-ok" />
              {answer}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function HowItWorks() {
  return (
    <section aria-label="How it works" className="flex flex-col gap-6 sm:gap-8">
      <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">How it works</h2>
      <ol className="grid gap-7 md:grid-cols-3 md:gap-10">
        {STEPS.map(([title, words], index) => (
          <li key={title} className="flex gap-4 md:flex-col md:gap-3">
            <span aria-hidden="true" className="w-6 shrink-0 text-4xl leading-none font-semibold text-info md:w-auto">
              {index + 1}
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="text-lg font-semibold text-balance">{title}</h3>
              <p className="text-pretty text-muted-foreground">{words}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function OwnVoice({ here }: { readonly here: Surroundings }) {
  return (
    <section aria-label="Your own voice" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6 shadow-sm sm:p-10 md:flex-row md:items-end md:justify-between md:gap-14">
      <div className="flex max-w-2xl flex-col gap-3">
        <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          It can sound like you. <span className="block">It never pretends to be you.</span>
        </h2>
        <p className="text-lg text-pretty text-muted-foreground">
          Read a few lines out loud, once, and Bluebox calls with your voice. It still says first that it is an AI. Nobody gets fooled, not even your mother.
        </p>
      </div>
      {here.place === "HostedService" ? (
        <div className="shrink-0">
          <LinkButton href="/voice" size="lg">
            Make my voice
          </LinkButton>
        </div>
      ) : null}
    </section>
  );
}

function RulesAndPrice({ here }: { readonly here: Surroundings }) {
  const starter = Plans.creditMicros("Starter");
  return (
    <section aria-label="Rules and price" className="grid gap-12 md:grid-cols-2 md:gap-14">
      <div className="flex flex-col gap-5">
        <h2 className="text-3xl font-semibold tracking-tight">House rules</h2>
        <ul className="flex flex-col gap-3 text-lg">
          {RULES.map((rule) => (
            <li key={rule} className="flex gap-3">
              <Tick className="mt-1.5 text-info" />
              <span className="text-pretty">{rule}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col items-start gap-3">
        <h2 className="text-3xl font-semibold tracking-tight">{firstCallWords(here.offer)}</h2>
        <p className="text-lg text-pretty">
          {priceOf("Starter")} is {aboutCallMinutes(starter)}, at about {CALL_MINUTE_PRICE} a minute. Hold music is free. Minutes you don&apos;t use stay yours.
        </p>
        <p className="text-lg text-pretty">Cancel any time, on this website. You don&apos;t have to call anybody.</p>
        <LinkButton href="/plans">See all prices</LinkButton>
      </div>
    </section>
  );
}

function NotToday() {
  return (
    <section aria-label="What it can't do yet" className="grid gap-4 border-t border-border pt-10 md:grid-cols-2 md:gap-14 md:pt-14">
      <h2 className="text-3xl font-semibold tracking-tight">What it can&apos;t do yet</h2>
      <div className="flex flex-col gap-3 text-lg">
        <p className="text-pretty">It needs an iPhone and a Mac with an Apple chip. No Windows and no Android for now. It does not pick up when somebody calls you.</p>
        <p className="text-pretty text-muted-foreground">And some places, like your bank, will still want to hear from you.</p>
        <p>
          <a href="/calls">How it works, in detail</a>
        </p>
      </div>
    </section>
  );
}

export function FrontPage() {
  const here = useResource(surroundings);
  return (
    <Page at="/" wide>
      <div data-story={STORY} className="flex flex-col gap-16 sm:gap-24">
        <div className="grid gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
          <div className="flex flex-col gap-6 lg:pt-20">
            <h1 className="text-5xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl">
              Somebody has to call the gym. <span className="block">Not you.</span>
            </h1>
            <p className="text-xl text-pretty text-muted-foreground">
              <span className="text-foreground">Bluebox makes your phone calls, from your own number.</span> You type what you want. It calls, waits on hold, talks, and tells you how it went.
            </p>
            <div className="flex flex-col gap-3 sm:items-start">
              <Begin here={here} />
              <p className="text-lg font-medium">{firstCallWords(here.offer)}</p>
              <p className="text-muted-foreground">For now it needs an iPhone and a Mac with an Apple chip.</p>
            </div>
          </div>
          <GymCall />
        </div>
        <Errands />
        <HowItWorks />
        <OwnVoice here={here} />
        <RulesAndPrice here={here} />
        <NotToday />
      </div>
    </Page>
  );
}
