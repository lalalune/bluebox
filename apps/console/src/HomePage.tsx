// spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"; spec/console/index.md, "Story: Make my own voice in the browser"
import { Plans, isLoopbackUrl } from "@bluebox/core";
import { lazy, Suspense } from "react";
import { linksToHosted } from "../gen/console.ts";
import { CallsNeed, CallsSection } from "./calls/CallsSection.tsx";
import { GetInLine } from "./cloud/GetInLine.tsx";
import { HostedLink, Lead, LinkButton, Page, PageTitle } from "./cloud/parts.tsx";
import { PlayButton } from "./cloud/PlayButton.tsx";
import { account } from "./cloud/state.ts";
import { aboutMinutes, firstCallWords, priceOf } from "./cloud/words.ts";
import { BlueboxMark, Panel } from "./components/shared.tsx";
import { hostedAddress, surroundings, takesNewPeople } from "./place.ts";
import { useResource } from "./resource.ts";
import { playSound } from "./voice/speaker.ts";

const CallHome = lazy(() => import("./calls/CallPage.tsx").then((module) => ({ default: module.CallHome })));

const EXAMPLES = [
  { name: "original", title: "The voice we copied", words: "An example voice, made by a computer.", file: "/example-original.wav" },
  { name: "copy", title: "The copy", words: "Nobody said this. It was typed.", file: "/example-copy.wav" },
] as const;

const STEPS: readonly { readonly title: string; readonly words: string }[] = [
  { title: "Read a few lines out loud", words: "About 40 seconds, on your phone or computer." },
  { title: "Hear yourself", words: "We make your voice while you wait. Hearing it once is free." },
  { title: "Type anything", words: "Listen to it, or save it as a sound file and send it." },
];

function OwnHome() {
  return (
    <Page>
      <PageTitle>This is your own Bluebox</PageTitle>
      <Lead>It sells nothing, and it calls us only when you link it or give it your key for calls.</Lead>
      <Panel ariaLabel="Open your Bluebox">
        <p>Your voices, your calls and your safety settings are in the Control Panel.</p>
        <div className="flex flex-wrap gap-3">
          <LinkButton href="/console" strong size="lg">
            Open the Control Panel
          </LinkButton>
          <LinkButton href="/developers" size="lg">
            Connect an AI app
          </LinkButton>
        </div>
      </Panel>
    </Page>
  );
}

function Examples() {
  return (
    <Panel ariaLabel="Hear an example" className="gap-5 shadow-md">
      <h2 className="text-xl font-semibold tracking-tight">Can you hear the difference?</h2>
      {EXAMPLES.map(({ name, title, words, file }) => (
        <div key={name} className="flex flex-col gap-3 rounded-lg bg-muted p-4">
          <div>
            <p className="font-semibold">{title}</p>
            <p className="text-muted-foreground">{words}</p>
          </div>
          <PlayButton what={name} play={name === "original" ? "Play the first voice" : "Play the typed voice"} onPress={() => void playSound(name, file)} />
        </div>
      ))}
      <p className="text-muted-foreground">Same voice. The second one was only typed.</p>
    </Panel>
  );
}

function Begin({ open }: { readonly open: boolean }) {
  const person = useResource(account);
  if (person?.ok === true) {
    return (
      <div className="flex flex-wrap gap-3">
        <LinkButton href="/dashboard" strong size="lg">
          Make a call
        </LinkButton>
        <LinkButton href="/voice" size="lg">
          Make my voice
        </LinkButton>
      </div>
    );
  }
  if (open) {
    return (
      <div className="flex flex-wrap gap-3">
        <MakeMyVoice />
        <LinkButton href="/sign-in" size="lg">
          Sign up and call
        </LinkButton>
      </div>
    );
  }
  return (
    <>
      <p className="text-lg font-medium">We are not open for new people right now.</p>
      <GetInLine />
      <p>
        Do you have an account already? <a href="/sign-in">Sign in</a>
      </p>
    </>
  );
}

function MakeMyVoice() {
  return (
    <LinkButton href="/voice" strong size="lg">
      Make my voice
    </LinkButton>
  );
}

function BrandOnly() {
  return (
    <header className="w-full border-b border-border bg-background">
      <div className="mx-auto flex min-h-16 max-w-5xl items-center px-[min(1rem,5vw)] sm:px-6">
        <a href="/" aria-label="bluebox Home" className="flex h-11 items-center gap-x-2 rounded-md text-lg font-semibold tracking-tight text-foreground no-underline">
          <BlueboxMark className="h-11 w-7 shrink-0" />
          <span>bluebox</span>
        </a>
      </div>
    </header>
  );
}

export function HomePage() {
  const here = useResource(surroundings);
  if (here.live) {
    return (
      <Suspense fallback={<BrandOnly />}>
        <CallHome />
      </Suspense>
    );
  }
  if (!here.settled && isLoopbackUrl(window.location.href)) return <BrandOnly />;
  if (here.settled && here.place === "OwnComputer") return <OwnHome />;
  const closed = here.place === "PublicSite";
  return (
    <Page at="/" wide>
      <div className="grid items-center gap-10 md:grid-cols-[1.15fr_1fr] md:gap-14">
        <div className="flex flex-col gap-6">
          <h1 className="text-[min(3rem,18vw)] leading-[1.08] font-semibold tracking-tight text-balance sm:text-[min(3.75rem,18vw)]">Your voice, saying anything you type.</h1>
          <Lead>Read a few lines out loud. Then type, and hear it in your own voice.</Lead>
          <div className="flex flex-col gap-3 sm:items-start">
            {linksToHosted(here.place, hostedAddress() !== undefined) ? (
              <HostedLink />
            ) : closed ? (
              <p className="font-medium">We are getting ready. This is not open yet.</p>
            ) : here.place === "HostedService" ? (
              <Begin open={takesNewPeople(here)} />
            ) : (
              <MakeMyVoice />
            )}
            <p className="text-muted-foreground">
              {firstCallWords(here.offer)} You hear your voice before you pay.
            </p>
            <CallsNeed />
          </div>
        </div>
        <Examples />
      </div>

      <section aria-label="How it works" className="flex flex-col gap-6">
        <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
        <ol className="grid gap-6 sm:grid-cols-3 sm:gap-8">
          {STEPS.map(({ title, words }, index) => (
            <li key={title} className="flex gap-4 sm:flex-col">
              <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground">
                {index + 1}
              </span>
              <div>
                <h3 className="text-lg font-semibold">{title}</h3>
                <p className="text-muted-foreground">{words}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <CallsSection />

      <section aria-label="Your voice stays yours" className="grid gap-8 border-t border-border pt-10 sm:grid-cols-2 sm:gap-14 sm:pt-14">
        <div className="flex flex-col gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">Your voice stays yours</h2>
          <p className="text-muted-foreground">
            Only you can use it. Delete it whenever you like, and it is gone for good. A video of you is not enough to copy you: we ask for a new sentence, read out
            loud, every time.
          </p>
        </div>
        <div className="flex flex-col items-start gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">{priceOf("Starter")}</h2>
          <p className="text-muted-foreground">
            That is {aboutMinutes(Plans.creditMicros("Starter"))} of speech. Minutes you don&apos;t use move to the next month. Cancel any time.
          </p>
          <LinkButton href="/plans">See all prices</LinkButton>
        </div>
      </section>
    </Page>
  );
}
