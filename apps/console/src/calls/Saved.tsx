// spec/console/calls.md, "Story: Call somebody from my own phone / A saved wish is one press away, and what changes each time is asked first"
import { Button, Input } from "@repo/ui";
import { useId, useState } from "react";
import { fieldText } from "../cloud/forms.ts";
import { PressButton, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import type { SavedWish } from "./home-api.ts";
import { closeAnswer, keepSaved, pressSaved, takeSavedAway } from "./home.ts";
import { BigPress, QuietPress, Tick } from "./parts.tsx";
import { MOST_SAVED_NAME_LETTERS, nameToSave, type Lines } from "./words.ts";

function OneSaved({ saved, tidying }: { readonly saved: SavedWish; readonly tidying: boolean }) {
  const work = useWork();
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <Button
        size="lg"
        variant="outline"
        disabled={tidying}
        className="min-h-24 flex-col items-start justify-center gap-0.5 rounded-xl border-border px-6 text-left shadow-sm"
        onClick={() => pressSaved(saved)}
      >
        <span className="w-full truncate text-xl">{saved.name}</span>
        <span className="line-clamp-1 w-full text-base font-normal break-all text-muted-foreground">{saved.what}</span>
      </Button>
      {tidying ? (
        <PressButton label={`Take ${saved.name} away`} busy={work.busy} onPress={() => work.attempt(() => takeSavedAway(saved.savedId))}>
          Take away
        </PressButton>
      ) : null}
      <Problem message={work.problem} />
    </li>
  );
}

export function SavedWishes({ saved }: { readonly saved: readonly SavedWish[] }) {
  const [tidying, setTidying] = useState(false);
  if (saved.length === 0) return null;
  return (
    <section aria-label="Saved" className="flex flex-col gap-3 pt-4">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold tracking-tight">Saved</h2>
        <span className="-mr-3">
          <QuietPress onClick={() => setTidying(!tidying)}>{tidying ? "Done" : "Tidy up"}</QuietPress>
        </span>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {saved.map((each) => (
          <OneSaved key={each.savedId} saved={each} tidying={tidying} />
        ))}
      </ul>
    </section>
  );
}

export function SaveThis({ lines, quiet = false, onDone }: { readonly lines: Lines; readonly quiet?: boolean; readonly onDone?: () => void }) {
  const id = useId();
  const work = useWork();
  const [step, setStep] = useState<"" | "naming" | "saved">(quiet ? "" : "naming");
  if (step === "") return <QuietPress onClick={() => setStep("naming")}>Save this</QuietPress>;
  if (step === "saved") {
    return (
      <div className="flex w-full basis-full flex-col gap-3">
        <p role="status" className="flex min-h-11 items-center justify-center gap-2 text-lg font-medium">
          <Tick className="text-ok" />
          Saved. It is a button on the first page now.
        </p>
        {onDone === undefined ? null : (
          <BigPress kind="blue" onClick={closeAnswer}>
            Done
          </BigPress>
        )}
      </div>
    );
  }
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const name = fieldText(new FormData(event.currentTarget), "name");
        work.attempt(async () => {
          const problem = name === "" ? "Write a name first." : await keepSaved(name, lines);
          if (problem === "") setStep("saved");
          return problem;
        });
      }}
      className="flex w-full basis-full flex-col gap-3 rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <label htmlFor={id} className="text-lg font-semibold">
        Give it a name
      </label>
      <p className="text-muted-foreground">Next time you call again with one press.</p>
      <Input id={id} name="name" required autoFocus maxLength={MOST_SAVED_NAME_LETTERS} defaultValue={nameToSave(lines)} autoComplete="off" className="h-14 text-xl" />
      <Problem message={work.problem} />
      <div className="flex flex-wrap gap-3">
        <PressButton submit strong size="lg" busy={work.busy}>
          Save
        </PressButton>
        <PressButton size="lg" onPress={onDone ?? (() => setStep(""))}>
          Don&apos;t save
        </PressButton>
      </div>
    </form>
  );
}
