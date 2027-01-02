// spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"
import { CLOUD_ADDRESS, Call, Plans, type AccountView } from "@bluebox/core";
import { useState, type ReactNode } from "react";
import { firstVoice, linksToHosted } from "../../gen/console.ts";
import { HostedLink, Lead, LinkButton, Page, PageTitle, PressButton, Problem, ShownOnce, SignInAgain } from "../cloud/parts.tsx";
import { account, showAccount, useWork, wallet } from "../cloud/state.ts";
import { dollars, firstCallWords, priceOf } from "../cloud/words.ts";
import { CONSOLE_LINE, INSTALL_LINE, START_LINE } from "../commands.ts";
import { Panel } from "../components/shared.tsx";
import type { PageProps } from "../pages.ts";
import { hostedAddress, surroundings, type Surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import { voices } from "../voice/calls.ts";
import { ExampleCall } from "./CallsSection.tsx";
import { macAppAddress } from "./mac-app.ts";
import { CALL_MINUTE_PRICE, aboutCallMinutes } from "./minutes.ts";
import { ForDevelopers, Promises, SAID_FIRST, StepMark } from "./parts.tsx";
import { SITE, START_PAGE } from "./words.ts";

const KEY_NAME = "My Mac";
const KEY_ADDRESS = "/calls?to=key";

const NEEDS = [
  "An iPhone, and a Mac with an Apple chip and macOS 14.4 or newer. Both use the same Apple account and the same Wi-Fi.",
  "An account here. The first call is free and needs no card. After it a plan pays. A ready voice speaks, or with a plan a copy of your own.",
  "Some quiet time, once. You change a setting on your iPhone and a few on your Mac, and put two programs on it: Bluebox, and one for the sound, which costs $10 the easy way.",
] as const;

const RULES = [
  `It says that it is an AI before anything else. The first words are: ${SAID_FIRST}`,
  "It calls when you press Go, and only then. You see who it calls and what it asks, and one button stops it at any moment.",
  "You see every word on your screen, and you can hang up at any time.",
  `After ${String(Call.longestCallMinutes)} minutes it says goodbye and hangs up.`,
  "When your minutes run out, it says goodbye and hangs up. You never get a surprise bill.",
] as const;

function showIt(place: HTMLElement | null): void {
  place?.scrollIntoView();
}

interface Progress {
  readonly person: AccountView | null;
  readonly hasVoice: boolean;
  readonly hasPlan: boolean;
  readonly hasFreeCall: boolean;
}

const NOBODY: Progress = { person: null, hasVoice: false, hasPlan: false, hasFreeCall: true };

function Hosted({ children }: { readonly children: (progress: Progress) => ReactNode }) {
  const person = useResource(account);
  const theirs = useResource(voices);
  const money = useResource(wallet);
  const plan = money?.ok === true && money.gives.plan.open ? money.gives.plan.item : null;
  return person === null || theirs === null || money === null
    ? null
    : children({
        person: person.ok ? person.gives : null,
        hasVoice: theirs.ok && firstVoice(theirs.gives.voices.length, theirs.gives.ready.length) !== "MakesOneFirst",
        hasPlan: plan !== null && Plans.voicesIncluded(plan) > 0,
        hasFreeCall: money.ok && money.gives.freeCall.answer !== "ItIsUsedUp" && money.gives.freeCall.answer !== "NoFreeCalls",
      });
}

function OnlyOnTheMac() {
  return (
    <div className="hidden flex-col gap-4 rounded-lg bg-muted p-4 pointer-coarse:flex">
      <p className="text-lg">
        <span className="font-semibold">Do this part on your Mac.</span> Open this address there:
      </p>
      <p className="text-xl font-semibold break-words">{SITE}/calls</p>
      <LinkButton href={`mailto:?subject=Bluebox&body=${encodeURIComponent(`${CLOUD_ADDRESS}/calls?to=start`)}`} strong size="lg">
        Mail it to myself
      </LinkButton>
    </div>
  );
}

function MakeMyKey({ person }: { readonly person: AccountView }) {
  const [key, setKey] = useState<string>();
  const work = useWork();
  const [project] = person.projects;
  if (key !== undefined) {
    return (
      <>
        <ShownOnce title="Your key" text={key} copyLabel="Copy my key">
          Press Copy. Then go back to Bluebox and open “I have a key”. Click into the box that says “Paste it here” and press Command and V together.
        </ShownOnce>
        <p className="text-muted-foreground">
          Lost it? No problem, just make a new one. Give it to nobody: whoever has it can use your minutes and your voice.
        </p>
      </>
    );
  }
  if (!person.mayAddKeys) return <SignInAgain what="A new key" next={KEY_ADDRESS} />;
  return (
    <>
      <PressButton
        strong
        size="lg"
        busy={work.busy}
        off={project === undefined}
        onPress={() => {
          if (project === undefined) return;
          work.run("POST /api/cloud/projects/:id/keys", { params: { id: project.id }, asks: { name: KEY_NAME } }, (gives) => {
            setKey(gives.key);
            showAccount(gives.account);
          });
        }}
      >
        Make my key
      </PressButton>
      <Problem message={work.problem} />
    </>
  );
}

function StillMissing({ progress: { hasVoice, hasPlan, hasFreeCall } }: { readonly progress: Progress }) {
  const mayCall = hasPlan || hasFreeCall;
  if (hasVoice && mayCall) return null;
  return (
    <Panel title="Before you can call, you still need">
      <ul className="flex flex-col gap-4">
        {hasVoice ? null : (
          <li className="flex flex-wrap items-center justify-between gap-3">
            Your voice, so that Bluebox can speak
            <LinkButton href="/voice">Make my voice</LinkButton>
          </li>
        )}
        {mayCall ? null : (
          <li className="flex flex-wrap items-center justify-between gap-3">
            A plan, so that you have minutes
            <LinkButton href="/plans">See the plans</LinkButton>
          </li>
        )}
      </ul>
    </Panel>
  );
}

function YourKey({ here }: { readonly here: Surroundings }) {
  return (
    <>
      <PageTitle>Your key for your Mac</PageTitle>
      <Lead>The key connects Bluebox on your Mac with your account. You copy it once.</Lead>
      {here.place === "HostedService" ? (
        <Hosted>
          {(progress) =>
            progress.person === null ? (
              <Panel>
                <p>Sign in first. The key belongs to your account.</p>
                <LinkButton href={`/sign-in?next=${KEY_ADDRESS}`} strong size="lg">
                  Sign in
                </LinkButton>
              </Panel>
            ) : (
              <>
                <Panel ariaLabel="Your key">
                  <OnlyOnTheMac />
                  <div className="flex flex-col gap-4 pointer-coarse:hidden">
                    <MakeMyKey person={progress.person} />
                  </div>
                </Panel>
                <StillMissing progress={progress} />
              </>
            )
          }
        </Hosted>
      ) : (
        <Begin here={here} />
      )}
      <p className="text-muted-foreground">
        <a href="/calls?to=start">Show all steps</a>
      </p>
    </>
  );
}

function StartStep({ number, title, done = false, children }: { readonly number: number; readonly title: string; readonly done?: boolean; readonly children: ReactNode }) {
  return (
    <li className="flex gap-4 border-t border-border pt-6 first:border-t-0 first:pt-0">
      <StepMark number={number} done={done} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 pt-1">
        <h3 className="text-xl font-semibold tracking-tight">{title}</h3>
        {children}
      </div>
    </li>
  );
}

function Download({ strong }: { readonly strong: boolean }) {
  const address = macAppAddress();
  return address === undefined ? (
    <p className="font-medium">The download is not ready yet. We are working on it.</p>
  ) : (
    <LinkButton href={address} strong={strong} size="lg">
      Download Bluebox
    </LinkButton>
  );
}

function HowToStart({ here, progress: { person, hasPlan, hasFreeCall } }: { readonly here: Surroundings; readonly progress: Progress }) {
  const mayPress = here.place === "HostedService";
  const isIn = person !== null;
  const needsAPlan = isIn && !hasPlan && !hasFreeCall;
  const onTheMac = needsAPlan || hasPlan ? 3 : 2;
  return (
    <div id="start" className="mx-auto flex w-full max-w-2xl scroll-mt-20 flex-col gap-6">
      <h2 className="text-3xl font-semibold tracking-tight">How to start</h2>
      <Panel title="First, on this website" ariaLabel="On this website" className="gap-6">
        <ol className="flex flex-col gap-6">
          <StartStep number={1} title="Open your account" done={isIn}>
            <p>Your email address is enough. {firstCallWords(here.offer)}</p>
            {!mayPress || isIn ? null : (
              <LinkButton href={`/sign-in?next=${encodeURIComponent("/calls?to=start")}`} strong size="lg">
                Sign in
              </LinkButton>
            )}
          </StartStep>
          {needsAPlan || hasPlan ? (
            <StartStep number={2} title="Pick a plan" done={hasPlan}>
              <p>
                Plans start at {priceOf("Starter")}. That is {aboutCallMinutes(Plans.creditMicros("Starter"))}.
              </p>
              {!mayPress || hasPlan ? null : (
                <LinkButton href="/plans" strong size="lg">
                  See the plans
                </LinkButton>
              )}
            </StartStep>
          ) : null}
        </ol>
      </Panel>
      <Panel title="Then, on your Mac" ariaLabel="On your Mac" className="gap-6">
        <OnlyOnTheMac />
        <ol className="flex flex-col gap-6">
          <StartStep number={onTheMac} title="Get Bluebox">
            <p>Open the file you get, pull Bluebox into your Applications folder, and open it there.</p>
            <div className="pointer-coarse:hidden">
              <Download strong={isIn && !needsAPlan} />
            </div>
          </StartStep>
          <StartStep number={onTheMac + 1} title="Follow Bluebox">
            <p>You write who to call and what for. Then it shows you the few settings that are missing, one thing at a time, while your call waits. Have your iPhone next to you.</p>
          </StartStep>
        </ol>
      </Panel>
      <ForDevelopers
        lines={[
          ["Apple's command line tools, if you don't have them:", "xcode-select --install"],
          ["Put Bluebox on this Mac:", INSTALL_LINE],
          ["Start it, and leave that window open:", START_LINE],
          ["Open its page, in a second window:", CONSOLE_LINE],
        ]}
      >
        <p>Bluebox also runs from Terminal, without the app. The code is open.</p>
      </ForDevelopers>
    </div>
  );
}

function OnThisMacAlready() {
  return (
    <Panel id="start" title="Bluebox is on this Mac already" className="mx-auto w-full max-w-2xl">
      <p>To change something, or to go through the steps again, open the steps.</p>
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/set-up">Open the steps</LinkButton>
        <LinkButton href="/">Make a call</LinkButton>
      </div>
    </Panel>
  );
}

function Begin({ here }: { readonly here: Surroundings }) {
  if (here.place === "PublicSite") {
    return linksToHosted(here.place, hostedAddress() !== undefined) ? <HostedLink /> : <p className="text-lg font-medium">We are getting ready. This is not open yet.</p>;
  }
  if (here.live) {
    return (
      <LinkButton href="/" strong size="lg">
        Make a call
      </LinkButton>
    );
  }
  return (
    <LinkButton href={here.place === "HostedService" ? "#start" : START_PAGE} strong size="lg">
      How to start
    </LinkButton>
  );
}

function AllAboutCalls({ here, toStart }: { readonly here: Surroundings; readonly toStart: boolean }) {
  const starter = Plans.creditMicros("Starter");
  return (
    <>
      <div className="grid items-center gap-10 md:grid-cols-[1.15fr_1fr] md:gap-14">
        <div className="flex flex-col gap-6">
          <h1 className="text-4xl leading-[1.1] font-semibold tracking-tight text-balance sm:text-5xl">Calls from your own phone</h1>
          <Lead>Write who to call and what for. Bluebox calls from your own number, talks, and tells you the answer.</Lead>
          <div className="flex flex-col gap-3 sm:items-start">
            <p className="font-medium">For now it works only with an iPhone and a Mac with an Apple chip.</p>
            <Begin here={here} />
            {here.place === "HostedService" ? (
              <p className="text-muted-foreground">
                No iPhone or no Mac? Bluebox can call for you from its own number. <a href="/dashboard">Make a call here</a>
              </p>
            ) : null}
          </div>
        </div>
        <ExampleCall />
      </div>

      <section aria-label="What it always does" className="grid gap-10 border-t border-border pt-10 md:grid-cols-2 md:gap-14 md:pt-14">
        <div className="flex flex-col gap-5">
          <h2 className="text-3xl font-semibold tracking-tight">You stay in charge</h2>
          <Promises lines={RULES} />
          <p className="text-muted-foreground">Please be kind: do not use it for people who don&apos;t want to talk to an AI.</p>
        </div>
        <div className="flex flex-col gap-10">
          <div className="flex flex-col gap-3">
            <h2 className="text-3xl font-semibold tracking-tight">{firstCallWords(here.offer)}</h2>
            <p className="text-muted-foreground">
              After the free one a call costs about {CALL_MINUTE_PRICE} a minute. That is all you pay us. For your phone company it is a normal call from your iPhone, so your phone plan counts it like any other call.
            </p>
            <p className="text-muted-foreground">
              {dollars(starter)} is {aboutCallMinutes(starter)}. <a href="/plans">See the plans</a>
            </p>
          </div>
          <div className="flex flex-col gap-5">
            <h2 className="text-3xl font-semibold tracking-tight">What you need</h2>
            <Promises lines={NEEDS} />
          </div>
        </div>
      </section>

      <div ref={toStart ? showIt : undefined} className="w-full scroll-mt-20">
        {here.live ? (
          <OnThisMacAlready />
        ) : here.place === "HostedService" ? (
          <Hosted>{(progress) => <HowToStart here={here} progress={progress} />}</Hosted>
        ) : (
          <HowToStart here={here} progress={NOBODY} />
        )}
      </div>
    </>
  );
}

export default function CallsPage({ address }: PageProps) {
  const to = address.searchParams.get("to");
  const here = useResource(surroundings);
  const isKey = to === "key" && !here.live;
  return (
    <Page at="/calls" wide={!isKey}>
      <div data-story='spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"' className="contents">
        {isKey ? <YourKey here={here} /> : <AllAboutCalls here={here} toStart={to === "start"} />}
      </div>
    </Page>
  );
}
