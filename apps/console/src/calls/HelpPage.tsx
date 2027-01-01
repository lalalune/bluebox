// spec/console/calls.md, "Story: Get Bluebox ready to call"
import { LinkButton, Lead, PressButton } from "../cloud/parts.tsx";
import { Panel } from "../components/shared.tsx";
import { problemOf, useFreshPhone, useHome } from "./home.ts";
import { HomePlace } from "./HomeFrame.tsx";
import { IPhoneSteps, PhoneTips } from "./IPhone.tsx";
import { Loading } from "./OtherTimes.tsx";
import { Fold, Tick, Title } from "./parts.tsx";
import { factsOf, hasKey, mayHearAndSpeak, type SetUpFacts } from "./steps.ts";
import { TestCall, WriteToUs } from "./TestCall.tsx";
import { accountTrouble } from "./words.ts";

const STORY = 'spec/console/calls.md, "Story: Get Bluebox ready to call"';

function checksOf({ home, account, phone }: SetUpFacts): readonly (readonly [fine: boolean, words: string])[] {
  const problem = problemOf(account);
  return [
    [hasKey(account), hasKey(account) ? "Your account is connected." : "Your account is not connected."],
    ...(hasKey(account) && problem !== "" ? ([[false, `${accountTrouble(problem).title}.`]] as const) : []),
    ...(home.iPhoneIsSet ? [] : ([[false, "Nobody has set up the iPhone for this yet."]] as const)),
    [phone.mayHangUp, phone.mayHangUp ? "Bluebox may hang up." : "Bluebox may not hang up yet."],
    [mayHearAndSpeak(phone), mayHearAndSpeak(phone) ? "Bluebox can hear and speak in a call." : "Bluebox can't hear and speak in a call yet."],
  ];
}

function Checks({ facts }: { readonly facts: SetUpFacts }) {
  useFreshPhone();
  const checks = checksOf(facts);
  const allFine = checks.every(([fine]) => fine);
  return (
    <Panel title={allFine ? "On this Mac everything looks fine" : "Something on this Mac is missing"}>
      <ul className="flex flex-col gap-3">
        {checks.map(([fine, words]) => (
          <li key={words} className="flex gap-3">
            {fine ? (
              <Tick className="mt-1.5 text-ok" />
            ) : (
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" strokeWidth="2" strokeLinecap="round" className="mt-1.5 size-4 shrink-0 stroke-destructive">
                <path d="m4 4 8 8m0-8-8 8" />
              </svg>
            )}
            <span className={fine ? undefined : "font-medium"}>{words}</span>
          </li>
        ))}
      </ul>
      {allFine ? (
        <p className="text-muted-foreground">Your iPhone is the one thing Bluebox can&apos;t check from here. Look at it below.</p>
      ) : (
        <LinkButton href={hasKey(facts.account) && facts.home.iPhoneIsSet && facts.phone.mayHangUp && mayHearAndSpeak(facts.phone) ? "/" : "/set-up"} strong size="lg">
          Fix it
        </LinkButton>
      )}
    </Panel>
  );
}

export function HelpPage() {
  const now = useHome();
  const facts = factsOf(now);
  return (
    <HomePlace at="/call/help" now={now} story={STORY} name="Help">
      <Title>What to try</Title>
      <Lead>Start at the top. Most of the time it is the first thing.</Lead>
      {facts === undefined ? <Loading /> : <Checks facts={facts} />}
      <Panel ariaLabel="Things to try" className="gap-0 py-2 sm:py-3">
        <Fold title="The call does not start" open>
          <PhoneTips />
        </Fold>
        <Fold title="Show me the iPhone settings again">
          <IPhoneSteps />
        </Fold>
        <Fold title="Let me hear how a call begins">
          <p>Nobody is called.</p>
          <TestCall>{(heardNothing) => <PressButton onPress={heardNothing}>I heard nothing</PressButton>}</TestCall>
        </Fold>
        <Fold title="My microphone does not work in another app">
          <p>During a call this Mac&apos;s microphone belongs to Bluebox, so that nobody hears you by accident. It comes back by itself when the call is over.</p>
          <p>Is it still gone after that? Open System Settings, then Sound, then Input, and choose your microphone there.</p>
        </Fold>
        <Fold title="Use another account, or go through the steps again">
          <p>All steps are on one page. What is done stays done.</p>
          <div>
            <LinkButton href="/set-up">Open the steps</LinkButton>
          </div>
        </Fold>
        <Fold title="For experts">
          <p>Everything technical is in the Control Panel.</p>
          <div>
            <LinkButton href="/console">Open the Control Panel</LinkButton>
          </div>
        </Fold>
      </Panel>
      <WriteToUs />
    </HomePlace>
  );
}
