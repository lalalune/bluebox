// spec/console/calls.md, "Story: Call somebody from my own phone / Earlier calls stay on the first page until the person deletes them"
import { cn, focusRing } from "@repo/ui";
import { useState } from "react";
import type { Errand, Home } from "./home-api.ts";
import { momentOf, openAnswer } from "./home.ts";
import { QuietPress } from "./parts.tsx";
import { lastAnswers } from "./steps.ts";
import { answerWords, lastCallOf, whenWords, whoWords } from "./words.ts";

const SHOWN_AT_FIRST = 3;

function inShort(home: Home, errand: Errand): string {
  return momentOf(errand) === "WritingMoment" ? "Bluebox is writing the answer down…" : answerWords(errand, lastCallOf(home, errand)).title;
}

export function LastAnswers({ home }: { readonly home: Home }) {
  const [all, setAll] = useState(false);
  const answers = lastAnswers(home);
  if (answers.length === 0) return null;
  return (
    <section aria-label="Your answers" className="flex flex-col gap-3 pt-4">
      <h2 className="text-2xl font-semibold tracking-tight">Your answers</h2>
      <ul className="flex flex-col rounded-xl border border-border bg-card shadow-sm">
        {answers.slice(0, all ? answers.length : SHOWN_AT_FIRST).map((errand) => (
          <li key={errand.id} className="border-t border-border first:border-t-0">
            <button
              type="button"
              className={cn("flex w-full cursor-pointer flex-col gap-1 rounded-xl px-6 py-5 text-left hover:bg-accent", focusRing)}
              onClick={() => openAnswer(errand.id)}
            >
              <span className="text-xl font-medium text-pretty break-words">{inShort(home, errand)}</span>
              <span className="text-muted-foreground">{[whoWords(errand.places), whenWords(errand.startedAt, home.seenAt)].filter((each) => each !== "").join(" · ")}</span>
            </button>
          </li>
        ))}
      </ul>
      {all || answers.length <= SHOWN_AT_FIRST ? null : (
        <div className="-ml-3">
          <QuietPress onClick={() => setAll(true)}>Show all {String(answers.length)}</QuietPress>
        </div>
      )}
    </section>
  );
}
