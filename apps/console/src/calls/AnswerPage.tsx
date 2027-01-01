// spec/console/calls.md, "Story: Call somebody from my own phone / The answer is the headline, and a good one needs a sentence of the other side"
import { CLOUD_ADDRESS } from "@bluebox/core";
import { cn } from "@repo/ui";
import { useState } from "react";
import { AskTwice, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import { Panel } from "../components/shared.tsx";
import type { Errand, Home, HomeCall } from "./home-api.ts";
import { closeAnswer, deleteAnswer, goWith, momentOf, writeLines, type HomeNow } from "./home.ts";
import { PhoneTips } from "./IPhone.tsx";
import { BigPress, Fold, NewTab, QuietPress, Talk, Tick, Title } from "./parts.tsx";
import { SaveThis } from "./Saved.tsx";
import {
  ANSWER_WORDS,
  accountTrouble,
  answerWords,
  callsOf,
  isAnAgreement,
  lastCallOf,
  lengthWords,
  linesOf,
  linesToCancel,
  linesWithTheOffer,
  nameOf,
  offerIn,
  placeName,
  placeWords,
  quietWords,
  taskWithoutName,
  whenWords,
  whoWords,
  type Lines,
} from "./words.ts";

function EachPlace({ places }: { readonly places: Errand["places"] }) {
  return (
    <ul aria-label="All places" className="flex flex-col rounded-xl border border-border bg-card shadow-sm">
      {places.map((place) => (
        <li key={place.number} className="flex flex-col border-t border-border px-6 py-4 first:border-t-0 sm:px-8">
          <span className="text-lg font-medium break-words">{placeName(place)}</span>
          <span className="text-muted-foreground">{placeWords(place)}</span>
        </li>
      ))}
    </ul>
  );
}

function DeleteIt({ errand }: { readonly errand: Errand }) {
  const work = useWork();
  const stays = isAnAgreement(errand) ? ` What was agreed with ${whoWords(errand.places)} stays as it is.` : "";
  return (
    <div className="flex flex-col items-start gap-3 *:border-border">
      <AskTwice
        action="Delete this text"
        question={`Delete this text and every word of the call? It can't be brought back.${stays}`}
        yes="Yes, delete it"
        busy={work.busy}
        onYes={() => work.attempt(() => deleteAnswer(errand))}
      />
      <Problem message={work.problem} />
    </div>
  );
}

function EveryWord({ home, calls, open }: { readonly home: Home; readonly calls: readonly HomeCall[]; readonly open: boolean }) {
  const talks = calls.filter(({ turns }) => turns.some(({ who }) => who !== "note"));
  if (talks.length === 0) return null;
  return (
    <section aria-label="Every word" className="rounded-xl border border-border bg-card px-6 shadow-sm sm:px-8">
      <Fold title="Every word" open={open}>
        {talks.map((call) => (
          <Talk key={call.id} turns={call.turns} them={nameOf(home.people, call.number)} />
        ))}
        <p className="text-muted-foreground">This text is on your Mac until you delete it.</p>
      </Fold>
    </section>
  );
}

function WhatNow({ errand, lines, again, end }: { readonly errand: Errand; readonly lines: Lines | null; readonly again: "big" | "small" | "no"; readonly end: HomeCall["end"] }) {
  const [isSaving, setIsSaving] = useState(false);
  const { go: toTheMoney } = accountTrouble("NO_MONEY");
  const offer = errand.ending === "TheySaidNo" ? offerIn(errand.answer) : "";
  const isNo = errand.ending === "TheySaidNo";
  if (isSaving && lines !== null) return <SaveThis lines={lines} onDone={() => setIsSaving(false)} />;
  const somethingElse = lines === null || !isNo ? null : () => writeLines(lines);
  const onceMore = lines === null ? null : (somethingElse ?? (() => goWith(lines)));
  const isBig = again === "big" && onceMore !== null;
  const onceMoreWords = isNo ? "Ask for something else" : "Try again";
  return (
    <div className="flex flex-col gap-3">
      {end === "NoMoney" && toTheMoney !== null ? (
        <NewTab href={toTheMoney.href} strong>
          {toTheMoney.name}
        </NewTab>
      ) : null}
      {offer !== "" && lines !== null ? (
        <BigPress kind="blue" onClick={() => goWith(linesWithTheOffer(lines, offer))}>
          Take {offer}
        </BigPress>
      ) : isBig ? (
        <BigPress kind="blue" onClick={onceMore}>
          {onceMoreWords}
        </BigPress>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <BigPress kind={isBig ? "plain" : "blue"} className="sm:flex-1" onClick={closeAnswer}>
          Done
        </BigPress>
        {lines === null ? null : (
          <BigPress kind="plain" className="sm:flex-1" onClick={() => setIsSaving(true)}>
            Save this
          </BigPress>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-x-4 empty:hidden">
        {(offer !== "" || again === "small") && onceMore !== null ? <QuietPress onClick={onceMore}>{onceMoreWords}</QuietPress> : null}
        {isAnAgreement(errand) && lines !== null ? <QuietPress onClick={() => writeLines(linesToCancel(errand, lines), false)}>Change or cancel it</QuietPress> : null}
      </div>
    </div>
  );
}

// spec/console/calls.md, "Story: Call somebody from my own phone / The first call is free, and its price stands only below the answer"
function FreeCallLine({ errand }: { readonly errand: Errand }) {
  const words = quietWords(errand.free);
  if (words === "") return null;
  const mayTryAgain = errand.free?.wasUsed === false && errand.free.triesLeft > 0;
  return (
    <p className="text-center text-lg text-pretty text-muted-foreground">
      {words}{" "}
      {mayTryAgain ? null : (
        <a href={`${CLOUD_ADDRESS}/plans`} target="_blank" rel="noopener noreferrer">
          See the plans
        </a>
      )}
    </p>
  );
}

export function AnswerPage({ home, errand, now }: { readonly home: Home; readonly errand: Errand; readonly now: HomeNow }) {
  const calls = callsOf(home, errand);
  const last = lastCallOf(home, errand);
  const { word, title, more, again, showsTheTalk } = answerWords(errand, last);
  const task = taskWithoutName(errand.task);
  const startedBy = errand.startedBy === "" ? "" : `Asked for by ${errand.startedBy}`;
  const facts = [whoWords(errand.places), whenWords(errand.startedAt, home.seenAt), lengthWords(calls), startedBy].filter((each) => each !== "");
  if (momentOf(errand) === "WritingMoment") {
    return (
      <>
        <Title>One moment…</Title>
        <p role="status" className="flex items-center gap-2.5 text-xl text-muted-foreground">
          <span aria-hidden="true" data-bbx="pulse" className="size-2.5 rounded-full bg-info" />
          Bluebox is writing the answer down.
        </p>
      </>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-4">
        {word === null ? null : (
          <p className={cn("flex items-center gap-2 text-xl font-semibold", word === "GotIt" ? "text-ok" : "text-muted-foreground")}>
            {word === "GotIt" ? <Tick className="size-5" /> : null}
            {ANSWER_WORDS[word]}
          </p>
        )}
        <Title>{title}</Title>
        {more === "" ? null : <p className="text-xl text-pretty text-muted-foreground">{more}</p>}
        {errand.proof === "" ? null : (
          <figure className="flex flex-col gap-1 border-l-4 border-border pl-5">
            <blockquote className="text-xl text-pretty">“{errand.proof}”</blockquote>
            <figcaption className="text-muted-foreground">That is what they said.</figcaption>
          </figure>
        )}
        <div className="flex flex-col text-lg text-muted-foreground">
          {task === "" ? null : <p className="text-pretty">You asked: {task}</p>}
          <p>{facts.join(" · ")}</p>
        </div>
      </div>
      {last?.end === "NoPhone" ? (
        <Panel title="Look at these things first">
          <PhoneTips />
        </Panel>
      ) : null}
      <WhatNow errand={errand} lines={linesOf(errand, now.called, home.people)} again={again} end={last?.end ?? null} />
      <FreeCallLine errand={errand} />
      {errand.places.length > 1 ? <EachPlace places={errand.places} /> : null}
      <EveryWord home={home} calls={calls} open={showsTheTalk} />
      {calls.length === 0 ? null : <DeleteIt errand={errand} />}
    </>
  );
}
