// spec/console/calls.md, "Story: Call somebody from my own phone / Go is the yes: the page shows whom it calls, waits a few seconds with a button to stop, and calls"
import { Checkbox, Input, cn, focusRing } from "@repo/ui";
import { useId, useState, type ReactNode } from "react";
import { fieldText } from "../cloud/forms.ts";
import { PressButton, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import { changeMyName, tell, useHome } from "./home.ts";
import { HomePlace } from "./HomeFrame.tsx";
import { aboutCallMinutes } from "./minutes.ts";
import { Loading } from "./OtherTimes.tsx";
import { Title } from "./parts.tsx";
import { hasKey } from "./steps.ts";
import { LOOK_AT_THE_MAC, MORE_MINUTES, whyNotSaved } from "./words.ts";

const STORY = 'spec/console/calls.md, "Story: Call somebody from my own phone"';
const MOST_NAME_LETTERS = 40;
const ROW = "flex items-center justify-between gap-4 border-t border-border px-6 py-5 first:border-t-0 sm:px-8";

function Row({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <li className={ROW}>
      <span className="min-w-0">
        <span className="block text-xl font-medium">{name}</span>
        {children}
      </span>
    </li>
  );
}

function Way({ href, name, children }: { readonly href: string; readonly name: string; readonly children: ReactNode }) {
  return (
    <li className="border-t border-border first:border-t-0">
      <a href={href} className={cn("flex items-center justify-between gap-4 rounded-xl px-6 py-5 text-foreground no-underline hover:bg-accent sm:px-8", focusRing)}>
        <span className="min-w-0">
          <span className="block text-xl font-medium">{name}</span>
          <span className="block text-muted-foreground">{children}</span>
        </span>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0 stroke-muted-foreground">
          <path d="m6 3 5 5-5 5" />
        </svg>
      </a>
    </li>
  );
}

function MyName({ callsFor }: { readonly callsFor: string }) {
  const id = useId();
  const work = useWork();
  const [writing, setWriting] = useState(false);
  if (!writing) {
    return (
      <li className={ROW}>
        <span className="min-w-0">
          <span className="block text-xl font-medium">Your name</span>
          <span className="block text-muted-foreground">{callsFor === "" ? "Bluebox asks for it before your first call." : `They hear: “calling for ${callsFor}”.`}</span>
        </span>
        <PressButton label="Change your name" onPress={() => setWriting(true)}>
          Change
        </PressButton>
      </li>
    );
  }
  return (
    <li className="border-t border-border px-6 py-5 first:border-t-0 sm:px-8">
      <form
        action={(fields) => {
          const name = fieldText(fields, "name");
          work.attempt(async () => {
            const problem = await changeMyName(name);
            if (problem === "") setWriting(false);
            return problem;
          });
        }}
        className="flex flex-col gap-3"
      >
        <label htmlFor={id} className="text-xl font-medium">
          Your name
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input id={id} name="name" required autoFocus maxLength={MOST_NAME_LETTERS} defaultValue={callsFor} autoComplete="given-name" className="h-14 text-xl" />
          <PressButton submit strong size="lg" busy={work.busy}>
            Save
          </PressButton>
        </div>
        <Problem message={work.problem} />
      </form>
    </li>
  );
}

function AskMeFirst({ asksFirst }: { readonly asksFirst: boolean }) {
  const id = useId();
  const work = useWork();
  return (
    <li className="flex flex-col gap-3 border-t border-border px-6 py-5 sm:px-8">
      <div className="flex items-center justify-between gap-4">
        <span className="min-w-0">
          <label htmlFor={id} className="block text-xl font-medium">
            Ask me before each call
          </label>
          <span role="status" className="block text-muted-foreground">
            {work.busy && asksFirst ? LOOK_AT_THE_MAC : asksFirst ? "On. Your Mac asks for your fingerprint each time." : "Off. Bluebox calls when you press Go."}
          </span>
        </span>
        <Checkbox id={id} checked={asksFirst} disabled={work.busy} className="size-8" onCheckedChange={(checked) => work.attempt(() => tell({ action: "setAsksFirst", payload: { asks: checked === true } }, whyNotSaved))} />
      </div>
      <Problem message={work.problem} />
    </li>
  );
}

export function MorePage() {
  const now = useHome();
  const { home, account } = now;
  return (
    <HomePlace at="/call/more" now={now} story={STORY} name="More">
      <Title>More</Title>
      {home === null ? (
        <Loading />
      ) : (
        <ul className="flex flex-col rounded-xl border border-border bg-card shadow-md">
          <MyName callsFor={home.callsFor} />
          <Way href="/call/people" name="People and places">
            Your address book. Everybody Bluebox called for you.
          </Way>
          {account === null || !hasKey(account) || account.left === null ? null : (
            <Row name="Minutes">
              <span className="block text-muted-foreground">
                You have enough for {aboutCallMinutes(account.left)}.{" "}
                <a href={MORE_MINUTES} target="_blank" rel="noopener noreferrer" className="text-info underline underline-offset-4">
                  Add minutes
                </a>
              </span>
            </Row>
          )}
          <AskMeFirst asksFirst={home.asksFirst} />
          <Way href="/call/help" name="Help">
            Something isn&apos;t working? Start here.
          </Way>
          <Way href="/set-up" name="Your Mac and your account">
            What is ready, and how to use another account.
          </Way>
        </ul>
      )}
    </HomePlace>
  );
}
