// spec/console/calls.md, "Story: Call somebody from my own phone / Go is the yes: the page shows whom it calls, waits a few seconds with a button to stop, and calls"
import { Input, cn, focusRing } from "@repo/ui";
import { useId, useState, type ReactNode } from "react";
import { fieldText } from "../cloud/forms.ts";
import { Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import { counted } from "../cloud/words.ts";
import type { Account, FoundPlace, Home, Wish, WishPlace } from "./home-api.ts";
import { answerTheQuestion, changeMyName, changeSomething, go, pickFound, stopBeforeTheCall, waitWithTheCall, type HomeNow } from "./home.ts";
import { CALL_MINUTE_PRICE, fewMinutesLeft } from "./minutes.ts";
import { BigPress, QuietPress, StopBar, Title } from "./parts.tsx";
import { SaveThis } from "./Saved.tsx";
import { LOOK_AT_THE_MAC, goDoes, isNoWholeNumber, linesFor, numberUnder, placeName, type ReadyWish } from "./words.ts";

const CALL_STORY = 'spec/console/calls.md, "Story: Call somebody from my own phone"';
const MOST_NAME_LETTERS = 40;
const MOST_ANSWER_LETTERS = 200;

function WhereItIs({ place }: { readonly place: WishPlace & { readonly town?: string } }) {
  const lines = [[place.street, place.town ?? ""].filter((each) => each !== "").join(", "), numberUnder(place)].filter((each) => each !== "");
  return (
    <>
      <span className="text-xl leading-snug font-semibold tracking-tight break-words sm:text-2xl">{placeName(place)}</span>
      {lines.map((line) => (
        <span key={line} className="text-lg text-muted-foreground">
          {line}
        </span>
      ))}
    </>
  );
}

function Which({ wishId, found, busy }: { readonly wishId: string; readonly found: readonly FoundPlace[]; readonly busy: boolean }) {
  const isOne = found.length === 1;
  return (
    <>
      <Title>{isOne ? "Is this the one?" : "Which one?"}</Title>
      <ul aria-label="What Bluebox found" className="flex flex-col rounded-xl border border-border bg-card shadow-md">
        {found.map((place, index) => (
          <li key={place.number} className="border-t border-border first:border-t-0">
            <button
              type="button"
              disabled={busy}
              className={cn("flex w-full cursor-pointer items-center gap-4 rounded-xl px-6 py-4 text-left disabled:cursor-default in-data-moved:hover:bg-accent sm:px-8", focusRing)}
              onClick={() => pickFound(wishId, [index])}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <WhereItIs place={place} />
              </span>
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0 stroke-info">
                <path d="m6 3 5 5-5 5" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-col items-center gap-3">
        {isOne ? null : (
          <BigPress
            kind="plain"
            loading={busy}
            onClick={() =>
              pickFound(
                wishId,
                found.map((_, index) => index),
              )
            }
          >
            Ask all {String(found.length)}, one after the other
          </BigPress>
        )}
        <QuietPress onClick={changeSomething}>{isOne ? "No, somebody else" : "None of these"}</QuietPress>
      </div>
    </>
  );
}

const NOT_A_WHOLE_NUMBER = "That is not a whole phone number. Write all digits, with the area code.";

function OneQuestion({ wish: { wishId, question, kind, lookUp }, busy }: { readonly wish: Extract<Wish, { readonly state: "ask" }>; readonly busy: boolean }) {
  const id = useId();
  const [problem, setProblem] = useState("");
  const isNumber = kind === "number";
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const answer = fieldText(new FormData(event.currentTarget), "answer");
        if (isNumber && isNoWholeNumber(answer)) setProblem(NOT_A_WHOLE_NUMBER);
        else if (answer === "") setProblem("Write something here first.");
        else answerTheQuestion(wishId, answer);
      }}
      className="flex flex-col gap-6"
    >
      <Title>
        <label htmlFor={id}>{question}</label>
      </Title>
      <div className="flex flex-col gap-3">
        <Input
          id={id}
          name="answer"
          required
          autoFocus
          maxLength={MOST_ANSWER_LETTERS}
          inputMode={isNumber ? "tel" : "text"}
          autoComplete={kind === "name" ? "given-name" : "off"}
          className="h-18 rounded-xl border-border px-6 text-2xl shadow-md"
        />
        {!isNumber ? null : lookUp === "" ? (
          <p className="text-lg text-muted-foreground">You find it on your iPhone under Contacts.</p>
        ) : (
          <p className="text-lg">
            <a href={`https://www.google.com/search?q=${encodeURIComponent(lookUp)}`} target="_blank" rel="noopener noreferrer">
              Look it up
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
        )}
        <Problem message={problem} />
      </div>
      <BigPress kind="blue" type="submit" loading={busy}>
        Next
      </BigPress>
      <QuietPress className="self-center" onClick={changeSomething}>
        Back
      </QuietPress>
    </form>
  );
}

function CannotDoThis({ wish: { reason, instead } }: { readonly wish: Extract<Wish, { readonly state: "no" }> }) {
  return (
    <>
      <Title>Bluebox can&apos;t do this one</Title>
      <div className="flex flex-col gap-4 text-xl text-pretty">
        <p>{reason}</p>
        {instead === "" ? null : <p>{instead}</p>}
      </div>
      <BigPress kind="blue" onClick={changeSomething}>
        Write it another way
      </BigPress>
    </>
  );
}

function Part({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t border-border px-6 py-4 first:border-t-0 sm:px-8 sm:py-5">
      <h2 className="text-base font-medium text-muted-foreground">{name}</h2>
      {children}
    </div>
  );
}

function ThisCall({ wish: { places, task, says, mayTell }, withOne = false, children }: { readonly wish: ReadyWish; readonly withOne?: boolean; readonly children?: ReactNode }) {
  return (
    <section aria-label="This call" className="rounded-xl border border-border bg-card shadow-md">
      {places.length === 1 && !withOne ? null : (
        <ul aria-label="Who is called" className="flex flex-col">
          {places.map((place) => (
            <li key={place.number} className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-border px-6 py-3 text-lg first:border-t-0 sm:px-8">
              <span className="font-semibold break-words">{placeName(place)}</span>
              <span className="text-muted-foreground">{withOne ? [numberUnder(place), place.street].filter((each) => each !== "").join(" · ") : numberUnder(place)}</span>
            </li>
          ))}
        </ul>
      )}
      <Part name="What it asks">
        <p className="text-xl text-pretty break-words">{task}</p>
      </Part>
      <Part name="How it begins">
        <p className="text-xl text-pretty">“{says}”</p>
        {children}
      </Part>
      {mayTell.length === 0 ? null : (
        <Part name="What it may tell them">
          <ul className="flex flex-col text-xl">
            {mayTell.map((detail) => (
              <li key={detail} className="break-words">
                {detail}
              </li>
            ))}
          </ul>
        </Part>
      )}
    </section>
  );
}

function WhoIsItFor({ callsFor }: { readonly callsFor: string }) {
  const id = useId();
  const work = useWork();
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const name = fieldText(new FormData(event.currentTarget), "name");
        work.attempt(async () => {
          const problem = await changeMyName(name);
          if (problem === "") changeSomething();
          return problem;
        });
      }}
      className="flex flex-col gap-6"
    >
      <Title>
        <label htmlFor={id}>Who is it for?</label>
      </Title>
      <Input id={id} name="name" required autoFocus maxLength={MOST_NAME_LETTERS} defaultValue={callsFor} autoComplete="given-name" className="h-18 rounded-xl border-border px-6 text-2xl shadow-md" />
      <Problem message={work.problem} />
      <BigPress kind="blue" type="submit" loading={work.busy}>
        Save
      </BigPress>
      <QuietPress className="self-center" onClick={changeSomething}>
        Back
      </QuietPress>
    </form>
  );
}

function howManyAreAsked({ places, asksAll }: ReadyWish): string {
  if (places.length === 1) return "";
  return asksAll ? `It asks all ${String(places.length)}, then tells you the best one.` : "One after the other. It stops at the first yes.";
}

function GoingOut({ wish, now }: { readonly wish: ReadyWish; readonly now: HomeNow }) {
  const work = useWork();
  const [isAboutTheName, setIsAboutTheName] = useState(false);
  const { places, calledFor } = wish;
  const [first] = places;
  if (isAboutTheName) return <WhoIsItFor callsFor={calledFor} />;
  if (first === undefined) return null;
  const isOne = places.length === 1;
  const under = [isOne ? numberUnder(first) : howManyAreAsked(wish), isOne ? first.street : ""].filter((each) => each !== "").join(" · ");
  return (
    <>
      <div className="flex shrink-0 flex-col gap-1">
        <Title fills>{isOne ? placeName(first) : `${String(places.length)} places`}</Title>
        {under === "" ? null : <p className="text-lg text-muted-foreground">{under}</p>}
        <p role="status" className="pt-1 text-2xl font-semibold">
          {now.isStarting ? "Calling…" : `Calling in ${counted(now.dialsIn === 0 ? wish.secondsToStop : now.dialsIn, "second")}`}
        </p>
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        <ThisCall wish={wish}>
          {calledFor === "" || now.isStarting ? null : (
            <div className="-ml-3">
              <QuietPress
                onClick={() => {
                  waitWithTheCall();
                  setIsAboutTheName(true);
                }}
              >
                Not {calledFor}?
              </QuietPress>
            </div>
          )}
        </ThisCall>
      </div>
      <StopBar story={CALL_STORY} beside={wish.there} busy={work.busy} problem={<Problem message={work.problem} />} onPress={() => work.attempt(stopBeforeTheCall)}>
        {work.busy ? "Stopping…" : "Stop"}
      </StopBar>
    </>
  );
}

function AskFirst({ wish, home, account, now }: { readonly wish: ReadyWish; readonly home: Home; readonly account: Account | null; readonly now: HomeNow }) {
  const { places, wishId } = wish;
  const [first] = places;
  const { lines, wishFor, isStarting, problem } = now;
  if (first === undefined) return null;
  const isOne = places.length === 1;
  return (
    <>
      <Title>Is this right?</Title>
      <ThisCall wish={wish} withOne />
      <div className="flex flex-col gap-3">
        <Problem message={problem} />
        <BigPress kind="green" loading={isStarting} disabled={goDoes(wish, wishFor, lines, isStarting, home.asksFirst) !== "AsksThePerson"} onClick={() => void go(wishId)}>
          <span className="min-w-0 text-balance break-words">{isOne ? `Yes, call ${placeName(first)}` : `Yes, call these ${String(places.length)}`}</span>
        </BigPress>
        <p role="status" className={cn("text-center text-lg text-pretty", isStarting ? "font-medium" : "text-muted-foreground")}>
          {isStarting ? LOOK_AT_THE_MAC : [howManyAreAsked(wish), wish.there, "Your Mac asks for your fingerprint, then it calls."].filter((each) => each !== "").join(" ")}
        </p>
        {isStarting ? null : (
          <>
            <p className="-mt-3 text-center text-lg text-muted-foreground">
              About {CALL_MINUTE_PRICE} a minute.{fewMinutesLeft(account?.left ?? null)}
            </p>
            <div className="flex flex-wrap items-start justify-center gap-x-4 gap-y-2">
              <QuietPress onClick={changeSomething}>Change something</QuietPress>
              <SaveThis quiet lines={linesFor(places, lines, home.people)} />
            </div>
          </>
        )}
      </div>
    </>
  );
}

export function WishScreen({ wish, home, now }: { readonly wish: Wish; readonly home: Home; readonly now: HomeNow }) {
  switch (wish.state) {
    case "choose":
      return <Which wishId={wish.wishId} found={wish.found} busy={now.isAsking} />;
    case "ask":
      return <OneQuestion wish={wish} busy={now.isAsking} />;
    case "no":
      return <CannotDoThis wish={wish} />;
    case "ready":
      return home.asksFirst ? <AskFirst wish={wish} home={home} account={now.account} now={now} /> : <GoingOut wish={wish} now={now} />;
  }
}
