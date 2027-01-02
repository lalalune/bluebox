// spec/core/plans.md, "Story: Call as myself with three minutes free"
import { CLOUD_LIMITS, Plans, type AccountView, type CallView, type CallVoiceView, type CallsView } from "@bluebox/core";
import { Alert, Field, Input, Select, Textarea, cn, focusRing } from "@repo/ui";
import { Panel } from "../components/shared.tsx";
import { fieldText } from "./forms.ts";
import { Lead, LinkButton, Loaded, Page, PageTitle, PressButton, Problem, SignedIn } from "./parts.tsx";
import { useResource } from "../resource.ts";
import { calls, showCalls, useWork, wallet } from "./state.ts";
import { counted, dollars, momentWords } from "./words.ts";

const STATUS: Readonly<Record<CallView["status"], string>> = {
  starting: "Ringing",
  ringing: "Ringing",
  talking: "On the call now",
  done: "Done",
  failed: "Did not go through",
};

function lookAgain(): void {
  calls.reload();
  wallet.reload();
}

function minutes(seconds: number): string {
  return counted(Math.floor(seconds / 60), "minute");
}

function voiceWords({ name, own, needsPlan }: CallVoiceView): string {
  return `${name}${own ? ", your own voice" : ""}${needsPlan ? " (needs a plan)" : ""}`;
}

function AccountWindow({ person }: { readonly person: AccountView }) {
  const money = useResource(wallet);
  return (
    <Panel title="Your account" ariaLabel="Your account">
      <p className="text-xl font-bold break-all">{person.email}</p>
      {money?.ok === true ? <p>{dollars(money.gives.left)} left to spend.</p> : null}
      <div className="flex flex-wrap gap-3">
        <LinkButton href="/billing">Billing</LinkButton>
        <LinkButton href="/account">Account</LinkButton>
      </div>
    </Panel>
  );
}

function TimeWindow({ view }: { readonly view: CallsView }) {
  const money = useResource(wallet);
  const hasPlan = money?.ok === true && money.gives.plan.open;
  return (
    <Panel title="Your time" ariaLabel="Your time">
      <p className="text-xl font-bold">
        {view.freeSeconds >= Plans.shortestCallSeconds ? `${minutes(view.freeSeconds)} free` : "Your free minutes are used"}
      </p>
      <p>
        {view.paidSeconds >= Plans.shortestCallSeconds
          ? `Your money covers ${minutes(view.paidSeconds)} more, at ${dollars(Plans.callChargeMicros(60, 0))} a minute.`
          : `After the free minutes a plan pays, and a call costs ${dollars(Plans.callChargeMicros(60, 0))} a minute.`}
      </p>
      {hasPlan ? <LinkButton href="/plans#more">Get more minutes</LinkButton> : <LinkButton href="/plans">See the plans</LinkButton>}
    </Panel>
  );
}

function CallForm({ view }: { readonly view: CallsView }) {
  const work = useWork();
  const speaks = view.voices.find(({ needsPlan }) => !needsPlan)?.id;
  const own = view.voices.filter((voice) => voice.own);
  return (
    <Panel title="New call" ariaLabel="New call">
      <form
        data-story='spec/core/plans.md, "Story: Call as myself with three minutes free"'
        data-quint="mayStartCall"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          work.run(
            "POST /api/cloud/calls",
            { asks: { to: fieldText(fields, "to"), task: fieldText(fields, "task"), voice: fieldText(fields, "voice") } },
            (gives) => {
              showCalls(gives);
              form.reset();
            },
          );
        }}
        className="flex flex-col gap-4"
      >
        {view.open ? null : <Alert variant="info">Calls are not open yet. Nobody can be called from here right now. Look again later.</Alert>}
        <Field label="Number to call">
          {(control) => (
            <Input {...control} name="to" type="tel" required disabled={!view.open} maxLength={40} autoComplete="off" placeholder="(415) 555-0134" className="max-w-xs" />
          )}
        </Field>
        <Field label="What should Bluebox do?">
          {(control) => (
            <Textarea
              {...control}
              name="task"
              required
              disabled={!view.open}
              className="min-h-24"
              maxLength={CLOUD_LIMITS.callTaskLetters}
              placeholder="Ask whether they have my prescription in stock, and until when they are open."
            />
          )}
        </Field>
        <Field label="Voice">
          {(control) => (
            <Select key={speaks} {...control} name="voice" defaultValue={speaks} disabled={!view.open} className="max-w-xs">
              {view.voices.map((voice) => (
                <option key={voice.id} value={voice.id} disabled={voice.needsPlan}>
                  {voiceWords(voice)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {own.length === 0 ? (
          <p>
            <a href="/voice" className={cn("font-semibold underline underline-offset-4", focusRing)}>
              Make a copy of your own voice
            </a>
          </p>
        ) : own.some(({ needsPlan }) => needsPlan) ? (
          <p className="text-muted-foreground">
            Your own voice speaks in calls once you have{" "}
            <a href="/plans" className={cn("font-semibold underline underline-offset-4", focusRing)}>
              a plan
            </a>
            . Your free minutes speak with a ready voice.
          </p>
        ) : null}
        <div>
          <PressButton submit strong busy={work.busy} off={!view.open}>
            Call
          </PressButton>
        </div>
        <p className="text-muted-foreground">
          Bluebox calls ordinary numbers in the United States and Canada. It says first that it is an AI assistant. A call lasts
          at most {minutes(Plans.longestCallSeconds)}.
        </p>
        <Problem message={work.problem} />
      </form>
    </Panel>
  );
}

function CallRow({ call }: { readonly call: CallView }) {
  const work = useWork();
  const running = call.status !== "done" && call.status !== "failed";
  return (
    <li className="flex flex-col items-start gap-2 border-t-2 border-border pt-4 first:border-t-0 first:pt-0">
      <div className="flex w-full flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="text-lg font-bold">{call.number}</h3>
        <span>{STATUS[call.status]}</span>
      </div>
      <p className="text-muted-foreground">{call.task}</p>
      {call.result === "" ? null : <p>{call.result}</p>}
      {running ? (
        <>
          <p role="status">This page does not change by itself. Press Look again to see how the call is going.</p>
          <div className="flex flex-wrap gap-2">
            <PressButton strong onPress={lookAgain}>
              Look again
            </PressButton>
            <PressButton busy={work.busy} onPress={() => work.run("POST /api/cloud/calls/:id/end", { params: { id: call.id } }, showCalls)}>
              Hang up
            </PressButton>
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">
          {momentWords(call.createdAt)}. {counted(call.seconds, "second")}, {call.charged === 0 ? "free" : dollars(call.charged)}.
          {call.voiceName === "" ? null : ` Voice: ${call.voiceName}.`}
        </p>
      )}
      {call.recorded ? (
        <audio
          controls
          preload="none"
          aria-label={`Recording of the call to ${call.number}`}
          data-story='spec/core/plans.md, "Story: Call as myself with three minutes free"'
          data-quint="mayHearCall"
          src={`/api/cloud/calls/${encodeURIComponent(call.id)}/recording`}
          className="h-10 w-full"
        />
      ) : null}
      {call.turns.length === 0 ? null : (
        <details className="w-full">
          <summary className={cn("cursor-pointer", focusRing)}>What was said</summary>
          <ol className="flex flex-col gap-1 pt-2">
            {call.turns.map(({ who, words }, at) => (
              <li key={`${String(at)}-${who}`}>
                <span className="font-bold">{who === "bluebox" ? "Bluebox" : "They"}:</span> {words}
              </li>
            ))}
          </ol>
        </details>
      )}
      <Problem message={work.problem} />
    </li>
  );
}

function CallsWindow({ view }: { readonly view: CallsView }) {
  return (
    <Panel title="Your calls" ariaLabel="Your calls">
      {view.calls.length === 0 ? <p>No calls yet.</p> : null}
      <ul className="flex w-full flex-col gap-4">
        {view.calls.map((call) => (
          <CallRow key={call.id} call={call} />
        ))}
      </ul>
      {view.calls.some(({ status }) => status !== "done" && status !== "failed") ? null : <PressButton onPress={lookAgain}>Look again</PressButton>}
    </Panel>
  );
}

export default function DashboardPage() {
  return (
    <Page at="/dashboard">
      <SignedIn next="/dashboard">
        {(person) => (
          <section aria-label="Calls" data-story='spec/core/plans.md, "Story: Call as myself with three minutes free"' className="flex flex-col gap-6">
            <PageTitle>Calls</PageTitle>
            <Lead>Write who to call and what for. Bluebox calls from its own number and tells you the answer.</Lead>
            <Loaded from={calls} next="/dashboard">
              {(view) => (
                <>
                  <CallForm view={view} />
                  <CallsWindow view={view} />
                  <TimeWindow view={view} />
                </>
              )}
            </Loaded>
            <AccountWindow person={person} />
            <p className="text-muted-foreground">
              <a href="/calls" className={cn("underline underline-offset-4", focusRing)}>
                Call from your own iPhone instead (needs a Mac)
              </a>
            </p>
          </section>
        )}
      </SignedIn>
    </Page>
  );
}
