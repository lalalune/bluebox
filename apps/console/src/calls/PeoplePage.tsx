// spec/console/calls.md, "Story: Call somebody from my own phone / Go is the yes: the page shows whom it calls, waits a few seconds with a button to stop, and calls"
import { formatPhoneDisplay, normalizePhoneNumber } from "@bluebox/core";
import { Input } from "@repo/ui";
import { useId, useState } from "react";
import { fieldText } from "../cloud/forms.ts";
import { AskTwice, Lead, PressButton, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import { Panel } from "../components/shared.tsx";
import type { Person } from "./home-api.ts";
import { tell, useHome } from "./home.ts";
import { HomePlace } from "./HomeFrame.tsx";
import { Loading } from "./OtherTimes.tsx";
import { Title } from "./parts.tsx";
import { nameOf, whyNotSaved } from "./words.ts";

const STORY = 'spec/console/calls.md, "Story: Call somebody from my own phone"';
const MOST_NAME_LETTERS = 40;

function NewName({ person, onDone }: { readonly person: Person; readonly onDone: () => void }) {
  const id = useId();
  const work = useWork();
  return (
    <form
      action={(fields) => {
        const name = fieldText(fields, "name");
        work.attempt(async () => {
          const problem = await tell({ action: "saveNumber", payload: { destination: person.number, name } }, whyNotSaved);
          if (problem === "") onDone();
          return problem;
        });
      }}
      className="flex flex-col gap-2"
    >
      <label htmlFor={id} className="font-medium">
        New name
      </label>
      <Input id={id} name="name" required maxLength={MOST_NAME_LETTERS} defaultValue={person.name} autoComplete="off" />
      <div className="flex flex-wrap gap-2">
        <PressButton submit strong busy={work.busy}>
          Save the name
        </PressButton>
        <PressButton onPress={onDone}>Leave it</PressButton>
      </div>
      <Problem message={work.problem} />
    </form>
  );
}

function OnePerson({ person, name }: { readonly person: Person; readonly name: string }) {
  const [renaming, setRenaming] = useState(false);
  const work = useWork();
  return (
    <li className="flex flex-col gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <div>
        <h2 className="text-lg font-semibold break-words">{name}</h2>
        {person.name === "" ? null : <p className="text-muted-foreground">{formatPhoneDisplay(person.number)}</p>}
      </div>
      {renaming ? (
        <NewName person={person} onDone={() => setRenaming(false)} />
      ) : (
        <div role="group" aria-label={name} className="flex flex-wrap gap-2">
          <PressButton onPress={() => setRenaming(true)}>{person.name === "" ? "Give a name" : "Change the name"}</PressButton>
          <AskTwice
            action="Take away"
            question={`Take ${name} off the list? You can still call this number at any time.`}
            yes="Yes, take it away"
            busy={work.busy}
            onYes={() => work.attempt(() => tell({ action: "forgetNumber", payload: { destination: person.number } }, whyNotSaved))}
          />
        </div>
      )}
      <Problem message={work.problem} />
    </li>
  );
}

function OneWhoSaidNever({ person }: { readonly person: Person }) {
  const work = useWork();
  const name = nameOf([person], person.number);
  return (
    <li className="flex flex-col items-start gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <h3 className="text-lg font-semibold break-words">{name}</h3>
      <AskTwice
        action="That was a mistake"
        question={`Let Bluebox call ${name} again? Do that only when they are fine with it.`}
        yes="Yes, they are fine with it"
        busy={work.busy}
        onYes={() => work.attempt(() => tell({ action: "allowCallsAgain", payload: { destination: person.number } }, whyNotSaved))}
      />
      <Problem message={work.problem} />
    </li>
  );
}

function AddSomebody() {
  const nameId = useId();
  const numberId = useId();
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const work = useWork();
  const save = async () => {
    const destination = normalizePhoneNumber(number);
    if (destination === undefined) return "Write the whole number, with the area code. For another country, start with + and the country code.";
    const problem = await tell({ action: "saveNumber", payload: { destination, name: name.trim() } }, whyNotSaved);
    if (problem === "") {
      setName("");
      setNumber("");
    }
    return problem;
  };
  return (
    <Panel title="Add somebody">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          work.attempt(save);
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="font-medium">
            Name
          </label>
          <Input
            id={nameId}
            required
            value={name}
            maxLength={MOST_NAME_LETTERS}
            placeholder="For example: Dentist"
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={numberId} className="font-medium">
            Phone number
          </label>
          <Input id={numberId} required value={number} inputMode="tel" autoComplete="off" onChange={(event) => setNumber(event.target.value)} />
        </div>
        <PressButton submit strong size="lg" busy={work.busy}>
          Save
        </PressButton>
        <Problem message={work.problem} />
      </form>
    </Panel>
  );
}

export function PeoplePage() {
  const now = useHome();
  return (
    <HomePlace at="/call/people" now={now} story={STORY} name="People and places">
      {now.home === null ? (
        <Loading />
      ) : (
        <>
          <Title>People and places</Title>
          <Lead>{now.home.people.length === 0 ? "Nobody yet. Whoever Bluebox calls for you stands here afterwards." : "Your address book. Change a name or take somebody off."}</Lead>
          {now.home.people.length === 0 ? null : (
            <Panel ariaLabel="Saved numbers">
              <ul className="flex flex-col gap-5">
                {now.home.people.map((person) => (
                  <OnePerson key={person.number} person={person} name={nameOf(now.home?.people ?? [], person.number)} />
                ))}
              </ul>
            </Panel>
          )}
          <AddSomebody />
          {now.home.neverAgain.length === 0 ? null : (
            <Panel title="They asked not to be called again">
              <p className="text-muted-foreground">Bluebox does not call them any more. You can still call them yourself.</p>
              <ul className="flex flex-col gap-5">
                {now.home.neverAgain.map((person) => (
                  <OneWhoSaidNever key={person.number} person={person} />
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </HomePlace>
  );
}
