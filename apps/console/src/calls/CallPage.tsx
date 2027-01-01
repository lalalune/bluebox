// spec/console/calls.md, "Story: Call somebody from my own phone / One thing is on the screen, and a call that may be on the line always comes first"
import type { ReactNode } from "react";
import { Lead, Page, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import type { PageProps } from "../pages.ts";
import { surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import { AnswerPage } from "./AnswerPage.tsx";
import { AskCall } from "./AskCall.tsx";
import { HelpPage } from "./HelpPage.tsx";
import type { Account } from "./home-api.ts";
import { lookAtAccountAgain, problemOf, runningCall, runningErrand, screenOf, goOn, useHome, type HomeNow } from "./home.ts";
import { HomeFrame } from "./HomeFrame.tsx";
import { LiveCall, MaybeOnTheLine } from "./LiveCall.tsx";
import { MorePage } from "./MorePage.tsx";
import { Loading, NotRunning, OnYourOwnMac, OpenFromTheApp, TooOld } from "./OtherTimes.tsx";
import { BigPress, NewTab, Screen, Title, WhereWeAre } from "./parts.tsx";
import { PeoplePage } from "./PeoplePage.tsx";
import { SetUp, WaitingWish } from "./SetUp.tsx";
import { factsOf } from "./steps.ts";
import { NOBODY_NOW, NOBODY_YET, accountTrouble, clock, placeName } from "./words.ts";
import { WishScreen } from "./WishScreens.tsx";

const CALL_STORY = 'spec/console/calls.md, "Story: Call somebody from my own phone"';

function EverythingIsReady({ now }: { readonly now: HomeNow }) {
  const busy = now.isAsking || now.pressed;
  return (
    <>
      <Title>Everything is ready</Title>
      <WaitingWish lines={now.lines} />
      <BigPress kind="blue" loading={busy} onClick={goOn}>
        {busy ? "One moment…" : "Go"}
      </BigPress>
    </>
  );
}

function AccountMissing({ account }: { readonly account: Account }) {
  const work = useWork();
  const problem = problemOf(account);
  const { title, words, go } = accountTrouble(problem, account.freeCall);
  return (
    <>
      <div className="flex flex-col gap-3">
        <Title>{title}</Title>
        <Lead>{words}</Lead>
      </div>
      <div className="flex flex-col gap-3">
        <Problem message={work.problem} />
        {go === null ? null : (
          <NewTab href={go.href} strong>
            {go.name}
          </NewTab>
        )}
        <BigPress kind={go === null ? "blue" : "plain"} loading={work.busy} onClick={() => work.attempt(() => lookAtAccountAgain(problem))}>
          {go === null ? "Look again" : "I did that"}
        </BigPress>
      </div>
    </>
  );
}

interface Shown {
  readonly name: string;
  readonly top: ReactNode;
  readonly fills?: boolean;
  readonly tab?: string;
  readonly body: ReactNode;
}

function live(now: HomeNow): Shown | undefined {
  const { home, at: reached, misses } = now;
  const errand = runningErrand(home);
  if (home === null) return undefined;
  const callId = errand?.places.find(({ state }) => state === "calling")?.callId;
  const call = runningCall(home) ?? home.calls.find(({ id }) => id === callId);
  const lost = reached !== "here" || misses > 0;
  if (screenOf(now) === "LineScreen" && call !== undefined) {
    return { name: "line", top: <WhereWeAre words="Please look at your iPhone." on />, body: <MaybeOnTheLine home={home} call={call} lost={lost} /> };
  }
  if (errand === undefined) return undefined;
  const { places } = errand;
  const isCalling = call?.step !== "ended" && places.some(({ state }) => state === "calling");
  const begun = places.filter(({ state }) => state !== "waiting").length;
  const count = places.length > 1 ? ` ${String(begun)} of ${String(places.length)}` : "";
  const [first] = isCalling ? (call?.turns ?? []) : [];
  const words = isCalling ? `On the phone now.${count}` : `Still on it.${count === "" ? "" : `${count} done`}`;
  const top = (
    <WhereWeAre words={words} on>
      {first === undefined ? null : <span className="ml-auto text-foreground">{clock(home.seenAt - first.at)}</span>}
    </WhereWeAre>
  );
  const at = places.find(({ state }) => state === "calling") ?? places[0];
  const tab = at === undefined ? "Calling…" : `Calling ${placeName(at)}…`;
  return { name: `live ${errand.id}`, top, fills: true, tab, body: <LiveCall errand={errand} call={call} lost={lost} /> };
}

function whatIsNext(now: HomeNow): Shown {
  const { home, account, wish, lines } = now;
  const facts = factsOf(now);
  const isOnTheWay = now.waits || wish !== null;
  const top = <WhereWeAre words={isOnTheWay || home?.errands.length === 0 ? NOBODY_YET : NOBODY_NOW} />;
  const screen = screenOf(now);
  const loading = { name: "loading", top: null, body: <Loading /> };
  if (screen === undefined || home === null) return loading;
  const waiting = <WaitingWish key="waiting" lines={lines} />;
  const ask = { name: "ask", top, body: <AskCall home={home} now={now} /> };
  const thisWish = wish && { name: `wish ${wish.state} ${wish.state === "no" ? "" : wish.wishId}`, top, fills: wish.state === "ready" && !home.asksFirst, body: <WishScreen wish={wish} home={home} now={now} /> };
  switch (screen) {
    case "TooOldScreen":
      return { name: "too old", top, body: <TooOld /> };
    case "SetUpScreen":
      if (facts === undefined) return loading;
      return { name: "set-up", top, body: [waiting, <SetUp key="steps" facts={facts} />] };
    case "AccountScreen":
      if (account === null) return loading;
      return { name: "account", top, body: [waiting, <AccountMissing key="account" account={account} />] };
    case "ReadyScreen":
    case "GoingOutScreen":
      return thisWish ?? { name: "ready", top, body: <EverythingIsReady now={now} /> };
    case "AskScreen":
      return wish?.state === "no" && thisWish !== null ? thisWish : ask;
    case "LineScreen":
    case "LiveScreen":
      return ask;
  }
}

function shownNow(now: HomeNow): Shown {
  const running = live(now);
  if (running !== undefined) return running;
  if (now.at === "locked") return { name: "locked", top: null, body: <OpenFromTheApp /> };
  if (now.at === "gone") return { name: "gone", top: null, body: <NotRunning /> };
  const { home, watching } = now;
  const errand = home?.errands.find(({ id }) => id === watching);
  if (home === null || errand === undefined) return whatIsNext(now);
  const words = errand.places.length > 1 ? "The calls are over." : "The call is over.";
  const tab = now.fromList ? undefined : "Your answer is here";
  return { name: `answer ${errand.id}`, top: <WhereWeAre words={words} />, ...(tab === undefined ? {} : { tab }), body: <AnswerPage home={home} errand={errand} now={now} /> };
}

export function CallHome() {
  const { name, top, fills = false, tab, body } = shownNow(useHome());
  return (
    <HomeFrame at="/" fills={fills} tab={tab}>
      <section aria-label="Call" data-story={CALL_STORY} className={fills ? "flex min-h-0 flex-1 flex-col gap-4 [@media(height<34rem)]:gap-1" : "flex flex-col gap-5"}>
        {top}
        <Screen key={name} fills={fills}>
          {body}
        </Screen>
      </section>
    </HomeFrame>
  );
}

const PLACES: Readonly<Record<string, () => ReactNode>> = { people: PeoplePage, help: HelpPage, more: MorePage };

export default function CallPage({ address }: PageProps) {
  const here = useResource(surroundings);
  const [, , place = ""] = address.pathname.split("/");
  const Place = Object.hasOwn(PLACES, place) ? PLACES[place] : undefined;
  if (here.live) return Place === undefined ? <CallHome /> : <Place />;
  return <Page at="/call">{!here.settled ? <Loading /> : here.place === "OwnComputer" ? <NotRunning /> : <OnYourOwnMac />}</Page>;
}
