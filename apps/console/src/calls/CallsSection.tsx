// spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"
import { Plans, aiSentence } from "@bluebox/core";
import { LinkButton } from "../cloud/parts.tsx";
import { aboutMinutes, dollars } from "../cloud/words.ts";
import { Panel } from "../components/shared.tsx";
import { surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import type { Turn } from "./home-api.ts";
import { CALL_MINUTE_PRICE, aboutCallMinutes } from "./minutes.ts";
import { Talk } from "./parts.tsx";


const EXAMPLE: readonly Turn[] = [
  { id: "1", who: "them", text: "Hello?", at: 0 },
  { id: "2", who: "bluebox", text: `${aiSentence("Ann")} Do you have a table for 4 on Friday at 7?`, at: 0 },
  { id: "3", who: "them", text: "7 is full. I have 7:30.", at: 0 },
  { id: "4", who: "bluebox", text: "7:30 is good. So Friday at 7:30, for Ann. Right?", at: 0 },
  { id: "5", who: "them", text: "Okay, see you Friday.", at: 0 },
];

export function ExampleCall({ short = false }: { readonly short?: boolean }) {
  return (
    <Panel ariaLabel="An example" className="shadow-md">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">You see every word</h2>
        <p className="text-muted-foreground">This is an example, not a real call.</p>
      </div>
      <Talk turns={short ? EXAMPLE.slice(0, 3) : EXAMPLE} them="Restaurant" />
    </Panel>
  );
}

export function CallsSection() {
  const { place } = useResource(surroundings);
  return (
    <section aria-label="Calls" data-story='spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"' className="grid items-center gap-8 border-t border-border pt-10 md:grid-cols-2 md:gap-14 md:pt-14">
      <div className="flex flex-col items-start gap-4">
        <h2 className="text-3xl font-semibold tracking-tight text-balance">It can call for you, too</h2>
        <p className="text-lg text-pretty text-muted-foreground">
          Write who to call and what for. Bluebox calls from its own number, says first that it is an AI, and tells you the answer. With an iPhone and a Mac with an
          Apple chip it calls from your own number.
        </p>
        <div className="flex flex-wrap gap-2">
          {place === "HostedService" ? (
            <LinkButton href="/dashboard" strong>
              Make a call
            </LinkButton>
          ) : null}
          <LinkButton href="/calls">Call from your own iPhone</LinkButton>
        </div>
      </div>
      <ExampleCall short />
    </section>
  );
}

// spec/console/calls.md, "Story: Learn what a call from my own phone is and costs / What a call needs is said before anybody pays"
export function CallsNeed() {
  return (
    <p data-story='spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"' className="text-lg font-medium text-pretty">
      A call from Bluebox&apos;s own number needs only a browser, and so do typed words. To call from your own number you need an iPhone and a Mac with an Apple
      chip.
    </p>
  );
}

export function CallsPlanLine() {
  const money = Plans.creditMicros("Starter");
  return (
    <p data-story='spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"' className="text-lg text-pretty text-muted-foreground">
      The same minutes pay for calls and for typed speech. {dollars(money)} is {aboutCallMinutes(money)}, or {aboutMinutes(money)} of typed speech. A call costs about{" "}
      {CALL_MINUTE_PRICE} a minute. <a href="/calls">How calls from your own iPhone work</a>
    </p>
  );
}
