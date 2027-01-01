// spec/console/calls.md, "Story: Call somebody from my own phone / The page never says that a call is over before the line is closed"
import { Alert } from "@repo/ui";
import { callMoment } from "../../gen/console__calls.ts";
import { Lead, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import type { CalledPlace, Errand, Home, HomeCall } from "./home-api.ts";
import { hangUp } from "./home.ts";
import { BigPress, StopBar, Talk, Title } from "./parts.tsx";
import { nameOf, nextOnes, numberUnder, placeName, placeWords, taskWithoutName } from "./words.ts";

const STORY = 'spec/console/calls.md, "Story: Call somebody from my own phone"';

function NoAnswerFromBluebox() {
  return <Alert variant="destructive">Bluebox on this Mac does not answer right now. If the call is still on, end it on your iPhone.</Alert>;
}

function HangUp({ callId, several }: { readonly callId: string; readonly several: boolean }) {
  const work = useWork();
  const words = several ? "Hang up and stop" : "Hang up";
  return (
    <StopBar story={STORY} endsACall busy={work.busy} problem={<Problem message={work.problem} />} onPress={() => work.attempt(() => hangUp(callId))}>
      {work.busy ? "Hanging up…" : words}
    </StopBar>
  );
}

function SoFar({ places }: { readonly places: readonly CalledPlace[] }) {
  const done = places.filter(({ state }) => state === "done");
  const next = nextOnes(places);
  if (done.length === 0 && next === "") return null;
  return (
    <div className="flex shrink-0 flex-col gap-1 border-y border-border py-3 text-muted-foreground [@media(height<34rem)]:hidden">
      {done.length === 0 ? null : (
        <ul aria-label="So far" className="flex flex-col gap-1">
          {done.map((place) => (
            <li key={place.number} className="truncate">
              {placeName(place)}: {placeWords(place, true)}
            </li>
          ))}
        </ul>
      )}
      {next === "" ? null : <p className="truncate">{next}</p>}
    </div>
  );
}

function howItGoes(call: HomeCall | undefined, { places, isWriting }: Errand): string {
  if (isWriting || call?.step === "ended") return "Bluebox is writing down what they said.";
  if (call === undefined) return places.some(({ state }) => state === "calling") ? "Calling…" : "Calling the next one…";
  if (call.line !== "") return call.line;
  return callMoment(false, false, call.turns.length) === "RingingMoment" ? "Ringing…" : "Talking";
}

export function LiveCall({ errand, call, lost }: { readonly errand: Errand; readonly call: HomeCall | undefined; readonly lost: boolean }) {
  const { places } = errand;
  const at = places.find(({ state }) => state === "calling");
  const several = places.length > 1;
  const them = at === undefined ? "One moment…" : placeName(at);
  const task = taskWithoutName(errand.task);
  const number = at === undefined ? "" : numberUnder(at);
  const callId = call?.id ?? at?.callId ?? places.findLast((place) => place.callId !== "")?.callId ?? "";
  return (
    <>
      <div className="flex shrink-0 flex-col gap-1 [@media(height<34rem)]:gap-0">
        <Title fills>{them}</Title>
        {number === "" ? null : <p className="text-lg text-muted-foreground">{number}</p>}
        {task === "" ? null : <p className="line-clamp-2 text-lg text-pretty text-muted-foreground [@media(height<34rem)]:hidden">{task}</p>}
        <p role="status" className="text-xl font-medium">
          {howItGoes(call, errand)}
        </p>
      </div>
      {lost ? <NoAnswerFromBluebox /> : null}
      {several ? <SoFar places={places} /> : null}
      {call === undefined || call.turns.length === 0 ? (
        <div className="flex min-h-24 flex-1 flex-col justify-center gap-2 text-center text-pretty">
          <p className="text-2xl font-semibold tracking-tight">You can walk away.</p>
          <p className="text-lg text-muted-foreground">Bluebox does the talking. You hear a sound when the answer is here.</p>
        </div>
      ) : (
        <Talk turns={call.turns} them={them} fills />
      )}
      <HangUp callId={callId} several={several} />
    </>
  );
}

export function MaybeOnTheLine({ home, call, lost }: { readonly home: Home; readonly call: HomeCall; readonly lost: boolean }) {
  const byHand = useWork();
  const again = useWork();
  const them = nameOf(home.people, call.number);
  return (
    <>
      <div className="flex flex-col gap-3">
        <Title>Do you still see a call there?</Title>
        <Lead>Bluebox stopped talking, but it can&apos;t tell if the call with {them} has ended. If you see it, press the red button on the iPhone.</Lead>
      </div>
      {lost ? <NoAnswerFromBluebox /> : null}
      <div data-story={STORY} className="flex flex-col gap-3">
        <Problem message={byHand.problem} />
        <BigPress kind="blue" loading={byHand.busy} onClick={() => byHand.attempt(() => hangUp(call.id, true))}>
          No call there any more
        </BigPress>
        <p className="text-center text-lg text-muted-foreground">Your Mac asks for your fingerprint.</p>
        <Problem message={again.problem} />
        <BigPress kind="plain" loading={again.busy} onClick={() => again.attempt(() => hangUp(call.id))}>
          {again.busy ? "Trying…" : "Let Bluebox hang up again"}
        </BigPress>
      </div>
      <p className="text-pretty text-muted-foreground">Until then this Mac&apos;s microphone stays off, so {them} can&apos;t hear you. It comes back by itself.</p>
    </>
  );
}
