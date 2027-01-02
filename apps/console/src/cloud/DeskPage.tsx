// spec/cloud/desk.md, "Story: Stop everything with one switch"
import type { DeskSwitch, DeskView } from "@bluebox/core";
import { Alert, Input } from "@repo/ui";
import { useState } from "react";
import { Panel } from "../components/shared.tsx";
import { callCloud } from "./client.ts";
import { fieldText } from "./forms.ts";
import { AmountForm, AskTwice, Loaded, Page, PageTitle, PressButton, Problem, SignedIn } from "./parts.tsx";
import { desk, showDesk, useWork } from "./state.ts";
import { counted, dollars, momentWords } from "./words.ts";

const NEXT_IN = 10;

const DOORS: readonly { readonly name: Exclude<DeskSwitch, "stopped">; readonly what: string; readonly means: string }[] = [
  { name: "signupsOpen", what: "Sign-ups", means: "New people can open an account" },
  { name: "linksOpen", what: "Links", means: "Links carry requests, and Link plans can be sold" },
  { name: "speakingOpen", what: "Speaking", means: "People can copy their voice, type and buy plans" },
  { name: "listeningOpen", what: "Listening", means: "Keys can turn sound into text" },
  { name: "freeOpen", what: "Free calls", means: "Everybody can try one call before paying" },
  { name: "callsOpen", what: "Hosted calls", means: "Bluebox places calls itself, from its own number" },
];

function SwitchesWindow({ view }: { readonly view: DeskView }) {
  const work = useWork();
  const flip = (name: DeskSwitch, on: boolean) =>
    work.run("POST /api/cloud/desk/switch", { asks: { name, on } }, showDesk);
  return (
    <Panel title="Switches">
      {view.stopped ? <Alert variant="warn">Everything is stopped. No customer can start new work.</Alert> : null}
      {view.testPayments ? (
        <Alert variant="info">Payments are tests. Only you can buy, and sign-ups stay closed until Stripe&apos;s live key is in.</Alert>
      ) : null}
      {view.supportEmail === null ? (
        <Alert variant="info">Customers see no address to write to. Set CLOUD_SUPPORT_EMAIL before you open sign-ups.</Alert>
      ) : null}
      <div>
        <PressButton strong busy={work.busy} onPress={() => flip("stopped", !view.stopped)}>
          {view.stopped ? "Let work go on" : "Stop everything"}
        </PressButton>
      </div>
      <ul>
        {DOORS.map(({ name, what, means }) => (
          <li key={name} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3">
            <span>
              <span className="font-semibold">{what}</span>: {view[name] ? "open" : "closed"}
              <span className="block text-muted-foreground">{means}</span>
            </span>
            <PressButton busy={work.busy} onPress={() => flip(name, !view[name])}>
              {view[name] ? "Close" : "Open"} {what.toLowerCase()}
            </PressButton>
          </li>
        ))}
      </ul>
      <Problem message={work.problem} />
    </Panel>
  );
}

// spec/cloud/watch.md, "Story: Know when something is wrong without looking"
function HealthWindow({ health }: { readonly health: DeskView["health"] }) {
  const facts: readonly (readonly [string, string])[] = [
    ["Last look at itself", health.lookedAt === 0 ? "not yet" : momentWords(health.lookedAt)],
    ["Last backup", health.backupAt === 0 ? "none yet" : momentWords(health.backupAt)],
    ...health.parts.map(({ name, worked, failed }): readonly [string, string] => [
      `${name}, last 24 hours`,
      `${worked.toLocaleString("en-US")} worked, ${failed.toLocaleString("en-US")} failed`,
    ]),
  ];
  return (
    <div data-story='spec/cloud/watch.md, "Story: Know when something is wrong without looking"'>
      <Panel title="How it runs">
        {health.awake ? null : (
          <Alert variant="warn">
            The service has not looked at itself for a while. In the first five minutes after publishing that is normal. Later it means that its timer
            stands still.
          </Alert>
        )}
        <dl className="flex flex-col gap-1">
          {facts.map(([what, words]) => (
            <div key={what} className="flex flex-wrap justify-between gap-x-4">
              <dt>{what}</dt>
              <dd>{words}</dd>
            </div>
          ))}
        </dl>
        {health.missing.length === 0 ? null : (
          <div>
            <p>Not set up yet:</p>
            <ul aria-label="Still missing">
              {health.missing.map(({ door, names }) => (
                <li key={door} className="break-words border-t border-border py-2">
                  <span className="font-semibold">{door}</span>: {names.join(", ")}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
    </div>
  );
}

function MoneyWindow({ view }: { readonly view: DeskView }) {
  const facts: readonly (readonly [string, string])[] = [
    ["Used today by everybody, with what failed work cost us", `${dollars(view.dayTotal)} of ${dollars(view.dayLimit)}`],
    ["Accounts", String(view.accounts)],
    ["Paid in", dollars(view.paidIn)],
    ["Taken back out", dollars(view.takenOut)],
    ["Used", dollars(view.used)],
  ];
  return (
    <Panel title="All customers">
      <dl className="flex flex-col gap-1">
        {facts.map(([what, amount]) => (
          <div key={what} className="flex flex-wrap justify-between gap-x-4">
            <dt>{what}</dt>
            <dd>{amount}</dd>
          </div>
        ))}
      </dl>
      <AmountForm
        label="New daily limit for everybody, in dollars"
        set={(micros) => callCloud("POST /api/cloud/desk/day-limit", { asks: { micros } })}
        show={showDesk}
      />
    </Panel>
  );
}

// spec/cloud/desk.md, "Story: Stop everything with one switch / Free calls have a switch and a limit of their own, and need speaking and listening"
function FreeWindow({ view: { free } }: { readonly view: DeskView }) {
  const facts: readonly (readonly [string, string])[] = [
    ["Free calls today", String(free.calls)],
    ["What they cost us today", `${dollars(free.spent)} of ${dollars(free.limit)}`],
    ["Running right now", String(free.running)],
  ];
  return (
    <Panel title="Free calls">
      <dl className="flex flex-col gap-1">
        {facts.map(([what, amount]) => (
          <div key={what} className="flex flex-wrap justify-between gap-x-4">
            <dt>{what}</dt>
            <dd>{amount}</dd>
          </div>
        ))}
      </dl>
      <AmountForm
        label="New daily limit for free calls, in dollars"
        set={(micros) => callCloud("POST /api/cloud/desk/free-limit", { asks: { micros } })}
        show={showDesk}
      />
    </Panel>
  );
}

function HoldWindow({ view }: { readonly view: DeskView }) {
  const [done, setDone] = useState("");
  const work = useWork();
  const hold = (email: string, frozen: boolean) => {
    setDone("");
    work.run("POST /api/cloud/desk/freeze", { asks: { email, frozen } }, (gives) => {
      setDone(frozen ? `${email} is on hold now.` : `${email} is not on hold now.`);
      showDesk(gives);
    });
  };
  return (
    <Panel title="Accounts on hold">
      <p>
        Putting an account on hold refuses its next job. It keeps its money. If somebody writes that it speaks with a voice that is not its own, put it on hold and
        then delete its voices here.
      </p>
      <form aria-label="Hold one account" action={(fields) => hold(fieldText(fields, "email"), true)} className="flex flex-col gap-1.5">
        <label htmlFor="hold-email">Email of the account</label>
        <div className="flex flex-wrap items-center gap-2">
          <Input id="hold-email" name="email" type="email" required autoComplete="off" className="min-w-0 flex-1 basis-44" />
          <PressButton submit busy={work.busy}>
            Put on hold
          </PressButton>
        </div>
      </form>
      {done === "" ? null : (
        <p role="status" className="break-words">
          {done}
        </p>
      )}
      <Problem message={work.problem} />
      {view.held.length === 0 ? <p>No account is on hold.</p> : null}
      <ul aria-label="On hold">
        {view.held.map(({ email, voices }) => (
          <li key={email} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3">
            <span className="min-w-0 break-words">
              {email}
              <span className="block text-muted-foreground">{voices === 0 ? "No voice" : counted(voices, "voice")}</span>
            </span>
            <span className="flex flex-wrap gap-2">
              {voices === 0 ? null : (
                <span
                  data-story='spec/cloud/voices.md, "Story: Speak with my own copied voice"'
                  data-quint="deleteForOwner"
                >
                  <AskTwice
                    action={voices === 1 ? "Delete its voice" : "Delete its voices"}
                    question={`Delete ${voices === 1 ? "the voice" : `all ${String(voices)} voices`} of ${email}? This cannot be undone.`}
                    yes="Yes, delete"
                    busy={work.busy}
                    onYes={() =>
                      work.run("POST /api/cloud/desk/voices", { asks: { email } }, (gives) => {
                        setDone(`${email} has no voice any more.`);
                        showDesk(gives);
                      })
                    }
                  />
                </span>
              )}
              <PressButton label={`Take ${email} off hold`} busy={work.busy} onPress={() => hold(email, false)}>
                Take off hold
              </PressButton>
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An address stands in line once, and only the owner lets somebody in while sign-ups are closed"
function LineWindow({ line }: { readonly line: DeskView["line"] }) {
  const [done, setDone] = useState("");
  const work = useWork();
  const next = Math.min(line.waiting, NEXT_IN);
  return (
    <div data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"' data-quint="letIn">
      <Panel title="People in line">
        <p className="text-lg">{line.waiting === 0 ? "Nobody is in line." : line.waiting === 1 ? "One person is in line." : `${line.waiting.toLocaleString("en-US")} people are in line.`}</p>
        {line.invited === 0 ? null : (
          <p className="text-muted-foreground">
            {String(line.invited)} let in and not here yet.{line.notMailedYet === 0 ? "" : ` ${String(line.notMailedYet)} of them wait for their mail.`}
          </p>
        )}
        {next === 0 ? null : (
          <div>
            <PressButton
              strong
              busy={work.busy}
              onPress={() =>
                work.run("POST /api/cloud/desk/let-in", {}, (gives) => {
                  setDone("Done. Everybody who was let in gets one mail.");
                  showDesk(gives);
                })
              }
            >
              {next === 1 ? "Let the next one in" : `Let the next ${String(next)} in`}
            </PressButton>
          </div>
        )}
        <form
          aria-label="Invite one person"
          action={(fields) => {
            const email = fieldText(fields, "email");
            setDone("");
            work.run("POST /api/cloud/desk/invite", { asks: { email } }, (gives) => {
              setDone(`${email} can open an account now and gets one mail.`);
              showDesk(gives);
            });
          }}
          className="flex flex-col gap-1.5"
        >
          <label htmlFor="invite-email">Invite somebody, also while sign-ups are closed</label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="invite-email" name="email" type="email" required autoComplete="off" className="min-w-0 flex-1 basis-44" />
            <PressButton submit busy={work.busy}>
              Invite
            </PressButton>
          </div>
        </form>
        {done === "" ? null : (
          <p role="status" className="break-words">
            {done}
          </p>
        )}
        <Problem message={work.problem} />
      </Panel>
    </div>
  );
}

// spec/cloud/never.md, "Story: Be left alone by every Bluebox"
function NeverWindow({ never }: { readonly never: DeskView["neverCalled"] }) {
  const [done, setDone] = useState("");
  const work = useWork();
  const set = (number: string, on: boolean) => {
    setDone("");
    work.run("POST /api/cloud/desk/never", { asks: { number, on } }, (gives) => {
      setDone(on ? "Nobody's Bluebox calls this number any more." : "This number is off the list.");
      showDesk(gives);
    });
  };
  return (
    <div data-story='spec/cloud/never.md, "Story: Be left alone by every Bluebox"'>
      <Panel title="Never call again">
        <p>
          Somebody wrote that they want no more calls? Put the number in here. {never.numbers === 0 ? "The list is empty." : `${counted(never.numbers, "number")} on the list.`} We
          keep no number, only a fingerprint of it, so the list cannot be shown.
        </p>
        {never.works ? null : <Alert variant="info">This list is not switched on yet. Put in the secret CLOUD_NEVER_KEY first.</Alert>}
        <form
          aria-label="A number that is never called again"
          action={(fields) => set(fieldText(fields, "number"), true)}
          className="flex flex-col gap-1.5"
        >
          <label htmlFor="never-number">Phone number</label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="never-number" name="number" type="tel" required autoComplete="off" placeholder="+1 415 555 0101" className="min-w-0 flex-1 basis-44" />
            <PressButton submit busy={work.busy}>
              Never call it again
            </PressButton>
          </div>
        </form>
        <NameNumberOff busy={work.busy} onOff={(number) => set(number, false)} />
        {done === "" ? null : <p role="status">{done}</p>}
        <Problem message={work.problem} />
      </Panel>
    </div>
  );
}

function NameNumberOff({ busy, onOff }: { readonly busy: boolean; readonly onOff: (number: string) => void }) {
  return (
    <details>
      <summary className="cursor-pointer">A number was put on the list by mistake</summary>
      <form aria-label="Take a number off the list" action={(fields) => onOff(fieldText(fields, "number"))} className="flex flex-wrap items-center gap-2 pt-3">
        <Input name="number" type="tel" required aria-label="Number to take off the list" autoComplete="off" className="min-w-0 flex-1 basis-44" />
        <PressButton submit busy={busy}>
          Take it off
        </PressButton>
      </form>
    </details>
  );
}

function AttentionWindow({ view }: { readonly view: DeskView }) {
  const work = useWork();
  return (
    <Panel title="Needs you">
      {view.attention.length === 0 ? <p>Nothing needs you.</p> : null}
      <ul>
        {view.attention.map(({ id, at, what, doneByHand }) => (
          <li
            key={id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3 first:border-t-0"
          >
            <span className="min-w-0 flex-1 basis-60 break-words">
              {what}
              <span className="block text-muted-foreground">
                {momentWords(at)}
                {doneByHand ? "" : ". This note goes away by itself when it is solved."}
              </span>
            </span>
            {doneByHand ? (
              <PressButton
                label={`I took care of it: ${what}`}
                busy={work.busy}
                onPress={() => work.run("POST /api/cloud/desk/done", { asks: { id } }, showDesk)}
              >
                I took care of it
              </PressButton>
            ) : null}
          </li>
        ))}
      </ul>
      <Problem message={work.problem} />
    </Panel>
  );
}

export default function DeskPage() {
  return (
    <Page>
      <SignedIn next="/desk">
        {() => (
          <Loaded from={desk} next="/desk">
            {(view) => (
              <section
                aria-label="Owner page"
                data-story='spec/cloud/desk.md, "Story: Stop everything with one switch"'
                className="flex flex-col gap-6"
              >
                <PageTitle>Owner page</PageTitle>
                <SwitchesWindow view={view} />
                <AttentionWindow view={view} />
                <LineWindow line={view.line} />
                <HealthWindow health={view.health} />
                <MoneyWindow view={view} />
                <FreeWindow view={view} />
                <HoldWindow view={view} />
                <NeverWindow never={view.neverCalled} />
              </section>
            )}
          </Loaded>
        )}
      </SignedIn>
    </Page>
  );
}
