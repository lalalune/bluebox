import type { AccountView, OfferView } from "@bluebox/core";
import { Alert, Button, Input } from "@repo/ui";
import { useId, useState, type ReactNode } from "react";
import { CopyButton } from "../components/CopyButton.tsx";
import { AppShell, NavLink, Panel } from "../components/shared.tsx";
import { hostedAddress, surroundings, takesNewPeople } from "../place.ts";
import { useResource, type Resource } from "../resource.ts";
import type { Reply } from "./client.ts";
import { fieldText } from "./forms.ts";
import { account, useWork } from "./state.ts";
import { parseDollars } from "./words.ts";

type Size = "sm" | "md" | "lg";

export function LinkButton({
  href,
  strong = false,
  size = "md",
  children,
}: {
  readonly href: string;
  readonly strong?: boolean;
  readonly size?: Size;
  readonly children: ReactNode;
}) {
  return (
    <Button asChild size={size} variant={strong ? "primary" : "outline"}>
      <a href={href}>{children}</a>
    </Button>
  );
}

export function NewTabLink({ href, children }: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function PressButton({
  busy = false,
  off = false,
  strong = false,
  quiet = false,
  size = "md",
  submit = false,
  label,
  onPress,
  children,
}: {
  readonly busy?: boolean;
  readonly off?: boolean;
  readonly strong?: boolean;
  readonly quiet?: boolean;
  readonly size?: Size;
  readonly submit?: boolean;
  readonly label?: string | undefined;
  readonly onPress?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Button
      type={submit ? "submit" : "button"}
      size={size}
      variant={strong ? "primary" : quiet ? "ghost" : "outline"}
      aria-label={label}
      loading={busy}
      disabled={off}
      onClick={onPress}
    >
      {children}
    </Button>
  );
}

export function AskTwice({
  action,
  question,
  yes,
  busy,
  onYes,
}: {
  readonly action: ReactNode;
  readonly question: string;
  readonly yes: string;
  readonly busy: boolean;
  readonly onYes: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <PressButton label={question.replace(/\?.*$/s, "")} onPress={() => setAsking(true)}>
        {action}
      </PressButton>
    );
  }
  return (
    <div role="group" aria-label={question} className="flex w-full flex-col gap-3 rounded-lg border border-border bg-muted p-4">
      <p>{question}</p>
      <div className="flex flex-wrap gap-2">
        <PressButton
          busy={busy}
          onPress={() => {
            onYes();
            setAsking(false);
          }}
        >
          {yes}
        </PressButton>
        <Button autoFocus variant="outline" onClick={() => setAsking(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}

export function SignInAgain({ what, next }: { readonly what: string; readonly next: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p>{what} needs a sign-in from the last hour.</p>
      <LinkButton href={`/sign-in?next=${next}`}>Sign in again</LinkButton>
    </div>
  );
}

export function showFromTheTop(part: HTMLElement | null): void {
  part?.scrollIntoView();
}

function bringIntoView(part: HTMLElement | null): void {
  part?.scrollIntoView({ block: "nearest" });
}

export function Problem({ message, children }: { readonly message: string; readonly children?: ReactNode }) {
  return message === "" ? null : (
    <Alert key={message} ref={bringIntoView} variant="destructive" className="scroll-my-20">
      {message}
      {children}
    </Alert>
  );
}

export function AskForm({
  onAsk,
  ...props
}: Omit<ComponentProps<"form">, "action" | "onSubmit"> & { readonly onAsk: (fields: FormData, form: HTMLFormElement) => void }) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onAsk(new FormData(event.currentTarget), event.currentTarget);
      }}
      {...props}
    />
  );
}

export function NameForm({
  label,
  button,
  hint,
  busy,
  onName,
}: {
  readonly label: string;
  readonly button: string;
  readonly hint: string;
  readonly busy: boolean;
  readonly onName: (name: string, form: HTMLFormElement) => void;
}) {
  return (
    <AskForm
      onAsk={(fields, form) => {
        const name = fieldText(fields, "name");
        if (name !== "") onName(name, form);
      }}
    >
      <Field label={label}>
        {(control) => (
          <div className="flex flex-wrap items-center gap-2">
            <Input {...control} name="name" required maxLength={60} placeholder={hint} autoComplete="off" className="min-w-0 flex-1 basis-44" />
            <PressButton submit busy={busy}>
              {button}
            </PressButton>
          </div>
        )}
      </Field>
    </AskForm>
  );
}

const NOT_AN_AMOUNT = "Write an amount in dollars, like 5 or 7.50.";

export function AmountForm<T>({
  label,
  set,
  show,
}: {
  readonly label: string;
  readonly set: (micros: number) => Promise<Reply<T>>;
  readonly show: (gives: T) => void;
}) {
  const work = useWork();
  return (
    <AskForm
      onAsk={(fields, form) => {
        const micros = parseDollars(fieldText(fields, "dollars"));
        work.attempt(async () => {
          if (micros === undefined) return NOT_AN_AMOUNT;
          const reply = await set(micros);
          if (!reply.ok) return reply.refusal.message;
          show(reply.gives);
          return "";
        }, form);
      }}
      className="flex flex-col gap-1.5"
    >
      <Field label={label}>
        {(control) => (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              {...control}
              name="dollars"
              required
              inputMode="decimal"
              autoComplete="off"
              invalid={work.problem === NOT_AN_AMOUNT}
              className="max-w-32"
            />
            <PressButton submit busy={work.busy}>
              Set the limit
            </PressButton>
          </div>
        )}
      </Field>
      <Problem message={work.problem} />
    </AskForm>
  );
}

export function Command({ name, text }: { readonly name: string; readonly text: string }) {
  return (
    <div className="flex w-full flex-col items-start gap-2">
      <pre
        role="region"
        aria-label={name}
        tabIndex={0}
        className="w-full overflow-x-auto rounded-md border border-border bg-muted p-3.5 font-mono text-sm"
      >
        <code>{text}</code>
      </pre>
      <CopyButton text={text} variant="subtle" ariaLabel={`Copy: ${name}`} />
    </div>
  );
}

export function ShownOnce({
  title,
  text,
  copyLabel,
  children,
}: {
  readonly title: string;
  readonly text: string;
  readonly copyLabel: string;
  readonly children: ReactNode;
}) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border border-info bg-muted p-4">
      <p className="font-semibold">{title}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 basis-36 font-mono text-sm break-all">
          {text}
        </code>
        <CopyButton text={text} variant="primary" ariaLabel={copyLabel} />
      </div>
      <p>{children}</p>
    </div>
  );
}

function PersonLinks({ at, open }: { readonly at: string; readonly open: boolean }) {
  const person = useResource(account);
  if (person?.ok === true) {
    return (
      <>
        <NavLink href="/create" here={at === "/create"}>
          Create
        </NavLink>
        <NavLink href="/voice" here={at === "/voice"}>
          My voice
        </NavLink>
        <NavLink href="/account" here={at === "/account"}>
          Account
        </NavLink>
      </>
    );
  }
  return (
    <>
      <span className="hidden sm:inline-flex">
        <NavLink href="/plans" here={at === "/plans"}>
          Pricing
        </NavLink>
      </span>
      {at === "/sign-in" ? null : <NavLink href="/sign-in">Sign in</NavLink>}
      {at === "/voice" || !open ? null : (
        <span className="mr-2 ml-1.5 inline-flex sm:mr-0">
          <LinkButton href="/voice" strong={at !== "/" && at !== "/sign-in"} size="sm">
            Make my voice
          </LinkButton>
        </span>
      )}
    </>
  );
}

export function Page({ at = "", wide = false, children }: { readonly at?: string; readonly wide?: boolean; readonly children: ReactNode }) {
  const here = useResource(surroundings);
  const nav =
    here.place === "HostedService" ? (
      <PersonLinks at={at} open={takesNewPeople(here)} />
    ) : here.place === "PublicSite" ? (
      <NavLink href="/plans" here={at === "/plans"}>
        Pricing
      </NavLink>
    ) : here.settled ? (
      <>
        <NavLink href="/console">
          {here.live ? <span aria-hidden="true" data-bbx="pulse" className="mr-2 size-2 rounded-full bg-ok" /> : null}
          Control Panel
        </NavLink>
        <span className="hidden sm:inline-flex">
          <NavLink href="/developers" here={at === "/developers"}>
            For developers
          </NavLink>
        </span>
      </>
    ) : null;
  return (
    <AppShell nav={nav} help={here.offer?.supportEmail ?? null}>
      <main className={wide ? "mx-auto flex max-w-5xl flex-col gap-10 px-[min(1rem,5vw)] pt-8 pb-20 sm:gap-14 sm:px-6 sm:pt-14" : "mx-auto flex max-w-2xl flex-col gap-6 px-[min(1rem,5vw)] pt-8 pb-20 sm:px-6 sm:pt-12"}>
        {children}
      </main>
    </AppShell>
  );
}

export function PageTitle({ children }: { readonly children: ReactNode }) {
  return <h1 className="text-[min(1.875rem,13vw)] leading-tight font-semibold tracking-tight text-balance sm:text-4xl">{children}</h1>;
}

let lastStep: HTMLElement | null = null;

function showStep(title: HTMLElement | null): void {
  if (title === null || title === lastStep) return;
  const pageJustOpened = lastStep === null;
  lastStep = title;
  if (pageJustOpened) return;
  window.scrollTo({ top: 0 });
  title.focus({ preventScroll: true });
}

export function StepTitle({ children }: { readonly children: string }) {
  return (
    <h1 key={children} ref={showStep} tabIndex={-1} className="text-[min(1.875rem,13vw)] leading-tight font-semibold tracking-tight text-balance outline-none sm:text-4xl">
      {children}
    </h1>
  );
}

export function Lead({ children }: { readonly children: ReactNode }) {
  return <p className="text-lg text-pretty text-muted-foreground">{children}</p>;
}

function Waiting() {
  return (
    <Panel>
      <p role="status">Loading…</p>
    </Panel>
  );
}

export function HostedLink() {
  const address = hostedAddress();
  return address === undefined ? (
    <p>The hosted service is not open yet.</p>
  ) : (
    <LinkButton href={address} strong>
      Open the hosted service
    </LinkButton>
  );
}

export function HostedOnly({ children }: { readonly children: (offer: OfferView) => ReactNode }) {
  const here = useResource(surroundings);
  if (!here.settled) return <Waiting />;
  if (here.offer !== null) return children(here.offer);
  return here.place === "OwnComputer" ? (
    <Panel>
      <PageTitle>There are no accounts here</PageTitle>
      <p>This is the Bluebox on your own computer. Your account, your voice and your plan are on the Bluebox website.</p>
      <div>
        <LinkButton href="/console">Open the Control Panel</LinkButton>
      </div>
    </Panel>
  ) : (
    <Panel>
      <PageTitle>We can&apos;t do this here yet</PageTitle>
      <p>The part of Bluebox that makes voices does not answer at this address right now.</p>
      <div className="flex flex-wrap items-center gap-3">
        <HostedLink />
        <PressButton onPress={surroundings.reload}>Try again</PressButton>
      </div>
    </Panel>
  );
}

export function Loaded<T>({
  from,
  next,
  children,
}: {
  readonly from: Resource<Reply<T> | null>;
  readonly next: string;
  readonly children: (gives: T) => ReactNode;
}) {
  const reply = useResource(from);
  if (reply === null) return <Waiting />;
  if (reply.ok) return children(reply.gives);
  if (reply.refusal.error === "SIGN_IN") {
    return (
      <Panel>
        <StepTitle>Sign in first</StepTitle>
        <p>This page is only for the person it belongs to.</p>
        <div>
          <LinkButton href={`/sign-in?next=${encodeURIComponent(next)}`} strong>
            Sign in
          </LinkButton>
        </div>
      </Panel>
    );
  }
  return (
    <Panel>
      <StepTitle>That did not work</StepTitle>
      <Problem message={reply.refusal.message} />
      <div>
        <PressButton onPress={from.reload}>Try again</PressButton>
      </div>
    </Panel>
  );
}

export function SignedIn({
  next,
  children,
}: {
  readonly next: string;
  readonly children: (person: AccountView, offer: OfferView) => ReactNode;
}) {
  return (
    <HostedOnly>
      {(offer) => (
        <Loaded from={account} next={next}>
          {(person) => children(person, offer)}
        </Loaded>
      )}
    </HostedOnly>
  );
}
