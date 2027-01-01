// spec/console/calls.md, "Story: Get Bluebox ready to call"
import { Alert, Input, cn } from "@repo/ui";
import { useId, useState, type ReactNode } from "react";
import { fieldText } from "../cloud/forms.ts";
import { AskTwice, Lead, PressButton, Problem } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import { INSTALL_LINE } from "../commands.ts";
import { BlueboxMark } from "../components/shared.tsx";
import { forgetKey, openMacSetting, saveKey, startSignIn, type Account, type SignIn } from "./home-api.ts";
import { changeSomething, problemOf, showAccount, showPhone, tell, useFreshPhone } from "./home.ts";
import { IPhoneSteps } from "./IPhone.tsx";
import { BigPress, Fold, ForDevelopers, NewTab, Numbered, QuietPress, StepMark, Title } from "./parts.tsx";
import { isInTheMacApp } from "./mac-app.ts";
import { hasKey, mayHearAndSpeak, stepOf, type SetUpFacts } from "./steps.ts";
import { KEY_PAGE, SITE, START_PAGE, accountTrouble, whyNotSaved, type Lines } from "./words.ts";

const SOUND_PROGRAM = "https://existential.audio/blackhole/";
interface Step {
  readonly title: string;
  readonly done: boolean;
  readonly how: ReactNode;
  readonly after?: ReactNode;
}

function Steps({ steps }: { readonly steps: readonly Step[] }) {
  const at = steps.findIndex(({ done }) => !done);
  return (
    <ol className="flex flex-col rounded-xl border border-border bg-card shadow-md">
      {steps.map(({ title, done, how, after }, index) => (
        <li key={title} aria-current={index === at ? "step" : undefined} className="flex flex-col gap-5 border-t border-border px-5 py-5 first:border-t-0 sm:px-7">
          <div className="flex items-center gap-4">
            <StepMark number={index + 1} done={done} />
            <h2 className={cn("text-xl font-semibold tracking-tight", index === at ? null : "text-muted-foreground")}>{title}</h2>
          </div>
          {index === at ? <div className="flex flex-col gap-5 pb-2 text-lg">{how}</div> : done ? after : null}
        </li>
      ))}
    </ol>
  );
}

function keyTrouble(error: string): string {
  if (error === "SIGN_IN") return "This key does not work. Copy it again, from the first letter to the last.";
  return error === "NO_ANSWER" || error === "no_answer" ? "We could not check the key. Is this Mac online? Then try again." : "That did not work. Your key was not saved. Try again.";
}

function PasteAKey() {
  const id = useId();
  const work = useWork();
  return (
    <form
      action={(fields) => {
        const key = fieldText(fields, "key");
        work.attempt(async () => {
          const answer = await saveKey(key);
          if (!answer.ok) return keyTrouble(answer.error);
          showAccount(answer);
          return answer.gives.problem === "SIGN_IN" ? keyTrouble("SIGN_IN") : "";
        });
      }}
      className="flex flex-col gap-3"
    >
      <p>
        You get one at{" "}
        <a href={KEY_PAGE} target="_blank" rel="noopener noreferrer">
          {SITE}
        </a>
        . Copy it there, click into this box and press Command and V together.
      </p>
      <label htmlFor={id} className="sr-only">
        Your key
      </label>
      <Input id={id} name="key" type="password" required autoComplete="off" placeholder="Paste it here" className="h-14 text-xl" />
      <PressButton submit size="lg" busy={work.busy}>
        Use this key
      </PressButton>
      <Problem message={work.problem} />
    </form>
  );
}

function ConnectAccount({ account }: { readonly account: Account }) {
  const [signIn, setSignIn] = useState<SignIn>();
  const work = useWork();
  const start = () =>
    work.attempt(async () => {
      const answer = await startSignIn();
      if (!answer.ok) return "That did not work. Try again, or use a key.";
      setSignIn(answer.gives);
      window.open(answer.gives.address, "_blank", "noopener");
      return "";
    });
  return (
    <>
      {account.problem === "SIGN_IN" ? <Alert variant="warn">This Mac is not connected any more. Connect it again.</Alert> : null}
      {signIn === undefined ? (
        <>
          <p>Your minutes and your voice are in your account at {SITE}. Press the button, then say yes in your browser.</p>
          <BigPress kind="blue" loading={work.busy} onClick={start}>
            Connect this Mac
          </BigPress>
        </>
      ) : (
        <div role="status" className="flex flex-col gap-4">
          <p>Your browser asks if this is your Mac. Say yes only if it shows this word, too:</p>
          <p className="rounded-xl bg-accent py-5 text-center text-4xl font-semibold tracking-widest text-accent-foreground">{signIn.word}</p>
          <NewTab href={signIn.address}>Open it again</NewTab>
        </div>
      )}
      <Problem message={work.problem} />
      <Fold title="I have a key">
        <PasteAKey />
      </Fold>
    </>
  );
}

function Connected({ account }: { readonly account: Account }) {
  const problem = problemOf(account);
  const trouble = problem === "" ? undefined : accountTrouble(problem);
  return (
    <>
      <p className="text-muted-foreground">
        This Mac is connected to your account.
        {account.voice === null ? "" : ` Bluebox speaks with your voice “${account.voice}”.`}
      </p>
      {trouble === undefined ? null : (
        <Alert variant="warn" className="flex flex-col items-start gap-3">
          <p>
            <span className="font-semibold">{trouble.title}.</span> {trouble.words}
          </p>
          {trouble.go === null ? null : <NewTab href={trouble.go.href}>{trouble.go.name}</NewTab>}
        </Alert>
      )}
    </>
  );
}

function OtherAccount() {
  const work = useWork();
  return (
    <div className="flex flex-col items-start gap-3">
      <AskTwice
        action="Use another account"
        question="Take this Mac off your account? Bluebox can't call until you connect an account again. Your people and your earlier calls stay."
        yes="Yes, take it off"
        busy={work.busy}
        onYes={() =>
          work.attempt(async () => {
            const answer = await forgetKey();
            if (!answer.ok) return "That did not work. This Mac is still connected.";
            showAccount(answer);
            return "";
          })
        }
      />
      <Problem message={work.problem} />
    </div>
  );
}

function CallsFromTheIPhone() {
  const work = useWork();
  const inTheApp = isInTheMacApp();
  return (
    <>
      {inTheApp ? (
        <p>Your iPhone and your Mac are set. Bluebox calls when you press Go, and only then.</p>
      ) : (
        <>
          <p>It has to allow your Mac to use it, and your Mac has to want that.</p>
          <IPhoneSteps />
        </>
      )}
      <div className="flex flex-col gap-3">
        <BigPress kind="blue" loading={work.busy} onClick={() => work.attempt(() => tell({ action: "iphoneIsReady" }, whyNotSaved))}>
          {inTheApp ? "Go on" : "I did that"}
        </BigPress>
        <Problem message={work.problem} />
      </div>
    </>
  );
}

function AfterTheIPhone() {
  return (
    <div className="flex flex-col text-muted-foreground">
      <p>You said that it is set. Your first call will show it.</p>
      <Fold title="Show me again">
        <IPhoneSteps />
      </Fold>
    </div>
  );
}

function SwitchPicture({ helper }: { readonly helper: string }) {
  return (
    <div aria-hidden="true" className="flex w-full items-center gap-3 rounded-md border border-border bg-card px-3 py-2.5">
      <BlueboxMark className="size-7 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium sm:text-base">{helper}</span>
      <span className="flex h-6 w-10 shrink-0 items-center justify-end rounded-full bg-primary p-0.5">
        <span className="size-5 rounded-full bg-card" />
      </span>
    </div>
  );
}

function LetItHangUp({ helper }: { readonly helper: string }) {
  const [opened, setOpened] = useState<"" | "list" | "folder">("");
  const work = useWork();
  const open = (pane: "accessibility" | "reveal-helper") =>
    work.attempt(async () => {
      const answer = await openMacSetting(pane);
      setOpened(pane === "accessibility" ? "list" : "folder");
      if (!answer.ok) return "We could not open it. Open System Settings yourself: Privacy & Security, then Accessibility.";
      showPhone(answer);
      return "";
    });
  return (
    <>
      <p>When a call is over, Bluebox has to end it for you. Your Mac must allow that. Without it, Bluebox calls nobody.</p>
      <p>
        Your Mac will say that “{helper}” wants to control this computer. {helper} is a part of Bluebox, so that is fine.
      </p>
      <BigPress kind={opened === "" ? "blue" : "plain"} loading={work.busy} onClick={() => open("accessibility")}>
        Open the setting
      </BigPress>
      {opened === "" ? null : (
        <div role="status" className="flex flex-col items-start gap-3 rounded-lg bg-muted p-4">
          {opened === "list" ? (
            <p>In the list called Accessibility, switch on “{helper}”. It then looks like this:</p>
          ) : (
            <p>
              A window opened with “{helper}” in it. Pull it with the mouse into the list called Accessibility. Then switch it on there, so that it looks like this:
            </p>
          )}
          <SwitchPicture helper={helper} />
          <p>Your Mac may ask for the password you use to unlock it. Then come back here. This page notices it by itself.</p>
          {opened === "list" ? <PressButton onPress={() => open("reveal-helper")}>It is not in the list</PressButton> : null}
        </div>
      )}
      <Problem message={work.problem} />
    </>
  );
}

function GetTheSoundProgram() {
  return (
    <>
      <p>To speak in a call, your Mac needs one more program. It is called BlackHole, and somebody else makes it.</p>
      <Numbered
        lines={[
          "Press the button below. The BlackHole page opens in a new tab.",
          "The easy way costs $10 there: press “Donate $10 & Download”. The way without money needs Terminal or a Discord account.",
          "If you can choose, take the one named “2ch”.",
          "Open the file you got and follow its steps.",
        ]}
      />
      <NewTab href={SOUND_PROGRAM} strong>
        Open the BlackHole page
      </NewTab>
      <p className="text-muted-foreground">
        This page notices it by itself. Nothing changed after a few minutes? Restart your Mac, then open Bluebox from your Applications folder again. You go on right here.
      </p>
      <p>Is this too much? Ask somebody to help you with this one step. Everything you wrote waits here.</p>
    </>
  );
}

function InstallAgain() {
  return (
    <>
      <p>A part of Bluebox is missing on this Mac. Get Bluebox again and put it in your Applications folder, where it takes the place of the old one. Your people and your settings stay.</p>
      <NewTab href={START_PAGE} strong>
        Get Bluebox again
      </NewTab>
      <ForDevelopers lines={[["Put it on this Mac again from Terminal:", INSTALL_LINE]]} />
    </>
  );
}

function stepsOf({ home, account, phone }: SetUpFacts): readonly Step[] {
  return [
    { title: "Connect your account", done: hasKey(account), how: <ConnectAccount account={account} /> },
    { title: "Your iPhone makes the call", done: home.iPhoneIsSet, how: <CallsFromTheIPhone />, after: <AfterTheIPhone /> },
    { title: "Bluebox may hang up", done: phone.mayHangUp, how: <LetItHangUp helper={phone.helper} /> },
    { title: "Bluebox may hear and speak", done: mayHearAndSpeak(phone), how: phone.isWhole ? <GetTheSoundProgram /> : <InstallAgain /> },
  ];
}

export function WaitingWish({ lines: { who, what } }: { readonly lines: Lines }) {
  return (
    <section aria-label="Your call is waiting" className="flex items-center justify-between gap-3 rounded-xl bg-accent py-4 pr-2 pl-5 text-accent-foreground sm:pl-7">
      <div className="min-w-0">
        <p className="text-muted-foreground">Your call is waiting</p>
        <p className="line-clamp-2 text-lg font-semibold break-words">{[who, what].filter((each) => each !== "").join(". ")}</p>
      </div>
      <QuietPress onClick={changeSomething}>Change</QuietPress>
    </section>
  );
}

export function SetUp({ facts }: { readonly facts: SetUpFacts }) {
  useFreshPhone();
  const steps = stepsOf(facts);
  const left = steps.filter(({ done }) => !done).length;
  const isReady = stepOf(facts) === "ReadyStep";
  return (
    <>
      <div className="flex flex-col gap-3">
        <Title>{isReady ? "Your Mac is ready" : "Get your Mac ready"}</Title>
        <Lead>
          {isReady ? "Nothing is missing. Next time just open Bluebox from your Applications folder." : `Only once. ${left === 1 ? "One thing is" : `${String(left)} things are`} left, and nobody is called.`}
        </Lead>
      </div>
      {isReady ? (
        <BigPress kind="blue" asChild>
          <a href="/">Make a call</a>
        </BigPress>
      ) : null}
      <Steps steps={steps} />
      {isReady ? (
        <>
          <Connected account={facts.account} />
          <OtherAccount />
        </>
      ) : (
        <p className="text-lg text-muted-foreground">
          Something isn&apos;t working? <a href="/call/help">What to try</a>
        </p>
      )}
    </>
  );
}
