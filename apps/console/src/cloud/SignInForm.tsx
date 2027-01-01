// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import { CLOUD_LIMITS, CLOUD_WORDS_VERSION, isRecord, type AccountView, type MailGoesTo, type OfferView } from "@bluebox/core";
import { Alert, Checkbox, Input } from "@repo/ui";
import { useState } from "react";
import { keepHere, keptHere } from "../keep.ts";
import { takesNewPeople } from "../place.ts";
import { callCloud, type Reply } from "./client.ts";
import { fieldText } from "./forms.ts";
import { LinkButton, NewTabLink, PressButton, Problem } from "./parts.tsx";
import { passkeysWork, signInWithPasskey } from "./passkeys.ts";
import { useWork } from "./state.ts";
import { newDayWords } from "./words.ts";

const WRONG_CODE = "That code did not work. Look at it again, or ask for a new one.";

interface Sent {
  readonly email: string;
  readonly codeId: string;
}

function keepSent(sent: Sent | null): void {
  keepHere("tab closes", "code", sent === null ? null : JSON.stringify({ ...sent, until: Date.now() + CLOUD_LIMITS.signInCodeSeconds * 1000 }));
}

function sentBefore(): Sent | null {
  try {
    const kept = JSON.parse(keptHere("tab closes", "code") ?? "null") as unknown;
    if (!isRecord(kept)) return null;
    const { email, codeId, until } = kept;
    return typeof email === "string" && typeof codeId === "string" && typeof until === "number" && until > Date.now() ? { email, codeId } : null;
  } catch {
    return null;
  }
}

type WayIn = (agreed?: number) => Promise<Reply<AccountView>>;

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An account opens only after one yes to being 18 and to the terms"
function OneYes({ busy, onYes, onNo }: { readonly busy: boolean; readonly onYes: () => void; readonly onNo: () => void }) {
  const [ticked, setTicked] = useState(false);
  const [forgot, setForgot] = useState(false);
  return (
    <form
      aria-label="One last thing"
      data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"'
      data-quint="tryCode"
      action={() => (ticked ? onYes() : setForgot(true))}
      className="flex flex-col gap-4"
    >
      <p className="text-lg font-medium">One last thing</p>
      <div className="flex items-start gap-3">
        <Checkbox id="agree" checked={ticked} invalid={forgot && !ticked} onCheckedChange={(checked) => setTicked(checked === true)} className="mt-0.5" />
        <label htmlFor="agree">I am 18 or older and I agree to the terms and the privacy page.</label>
      </div>
      <p className="text-sm text-muted-foreground">
        Read them here: <NewTabLink href="/terms">terms</NewTabLink>, <NewTabLink href="/privacy">privacy page</NewTabLink>. We note the day of your yes. We ask
        again only when the words change.
      </p>
      <Problem message={forgot && !ticked ? "Tick the line first. Without it we cannot open an account." : ""} />
      <div className="flex flex-wrap gap-2">
        <PressButton submit strong size="lg" busy={busy}>
          Go on
        </PressButton>
        <PressButton quiet size="lg" off={busy} onPress={onNo}>
          Not now
        </PressButton>
      </div>
    </form>
  );
}

function NewHere() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p>New here? Get in line, and we write to you when it is your turn.</p>
      <LinkButton href="/line">Get in line</LinkButton>
    </div>
  );
}

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / When no more sign-in mails go out, the page says so and shows the line"
function NoMailToday({ goesTo }: { readonly goesTo: MailGoesTo }) {
  if (goesTo === "Everybody") return null;
  return (
    <div className="flex flex-col gap-4">
      <Alert variant="info">
        {goesTo === "Nobody"
          ? "Our mails do not go out right now, so no code would reach you. If you switched on your face or fingerprint, you can still sign in with it. Otherwise try again later."
          : `So many new people came today that we send no more codes to new addresses until ${newDayWords()} your time. If you already have an account, your code still comes.`}
      </Alert>
      <NewHere />
    </div>
  );
}

export function SignInForm({ offer, onIn }: { readonly offer: OfferView; readonly onIn: (person: AccountView) => string }) {
  const [sent, setSent] = useState(sentBefore);
  const [goesTo, setGoesTo] = useState(offer.mailGoesTo);
  const [waiting, setWaiting] = useState<{ readonly comeIn: WayIn } | null>(null);
  const work = useWork();
  const note = (next: Sent | null) => {
    keepSent(next);
    setSent(next);
  };
  const enter = async (comeIn: WayIn, agreed?: number) => {
    const reply = await comeIn(agreed);
    if (!reply.ok && reply.refusal.error === "MUST_AGREE" && agreed === undefined) {
      setWaiting({ comeIn });
      return "";
    }
    if (!reply.ok) {
      setWaiting(null);
      return reply.refusal.message;
    }
    keepSent(null);
    return onIn(reply.gives);
  };
  const sendCode = (email: string) =>
    work.run("POST /api/cloud/codes", { asks: { email } }, ({ codeId, mailGoesTo }) => {
      setGoesTo(mailGoesTo);
      note({ email, codeId });
    });

  if (waiting !== null) {
    return (
      <div className="flex flex-col gap-5">
        <OneYes busy={work.busy} onYes={() => work.attempt(() => enter(waiting.comeIn, CLOUD_WORDS_VERSION))} onNo={() => setWaiting(null)} />
        <Problem message={work.problem} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {sent === null ? (
        <form
          aria-label="Get a code"
          data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"'
          data-quint="askCode"
          action={(fields) => sendCode(fieldText(fields, "email"))}
          className="flex flex-col gap-3"
        >
          <label htmlFor="email" className="font-medium">
            Your email
          </label>
          <Input id="email" name="email" type="email" required maxLength={254} autoComplete="email" inputMode="email" />
          <p className="text-muted-foreground">
            {offer.signupsOpen
              ? `No password. We send you a code to type in.${takesNewPeople({ offer }) ? " If you are new, the code opens your account." : ""}`
              : "New accounts are closed for now. If you already have one, or we let you in, we send you a code by email."}
          </p>
          <PressButton submit strong size="lg" busy={work.busy}>
            Send code
          </PressButton>
        </form>
      ) : (
        <form
          aria-label="Enter the code"
          data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"'
          data-quint="tryCode"
          action={(fields) => {
            const code = fieldText(fields, "code");
            work.attempt(() =>
              enter(async (agreed) => {
                const reply = await callCloud("POST /api/cloud/sessions", { asks: { codeId: sent.codeId, code, ...(agreed === undefined ? {} : { agreed }) } });
                return !reply.ok && reply.refusal.error === "NOT_ALLOWED" ? { ok: false, refusal: { ...reply.refusal, message: WRONG_CODE } } : reply;
              }),
            );
          }}
          className="flex flex-col gap-3"
        >
          <p role="status">
            If <span className="font-medium break-words">{sent.email}</span> can sign in, a code is on its way. It works once, for{" "}
            {String(CLOUD_LIMITS.signInCodeSeconds / 60)} minutes. Look in the spam folder too.
            {offer.signupsOpen ? "" : " New accounts are closed for now, so an email address without an account gets no code, except when we let it in."}
          </p>
          <label htmlFor="code" className="font-medium">
            Code from the email
          </label>
          <Input
            id="code"
            name="code"
            required
            autoFocus
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            pattern="\s*(?:[A-Za-z2-9][\s\-]*){8}"
            title="Eight letters and digits"
            placeholder="ABCD-2345"
            className="font-mono tracking-widest"
          />
          <PressButton submit strong size="lg" busy={work.busy}>
            Sign in
          </PressButton>
          <div className="flex flex-wrap gap-2">
            <PressButton quiet size="sm" off={work.busy} onPress={() => sendCode(sent.email)}>
              Send a new code
            </PressButton>
            <PressButton quiet size="sm" onPress={() => note(null)}>
              Use another email
            </PressButton>
          </div>
        </form>
      )}

      <Problem message={work.problem} />

      <NoMailToday goesTo={goesTo} />
      {goesTo !== "Everybody" || offer.signupsOpen ? null : (
        <div className="border-t border-border pt-5">
          <NewHere />
        </div>
      )}

      {passkeysWork() && sent === null ? (
        <div className="flex flex-col gap-2 border-t border-border pt-5">
          <PressButton off={work.busy} onPress={() => work.attempt(() => enter(signInWithPasskey))}>
            Use my face or fingerprint
          </PressButton>
          <p className="text-center text-sm text-muted-foreground">Only if you switched this on in your account before.</p>
        </div>
      ) : null}

      <p className="text-sm text-muted-foreground">
        Read the <NewTabLink href="/terms">terms</NewTabLink> and <NewTabLink href="/privacy">what we keep about you</NewTabLink>. Both are drafts.
      </p>
    </div>
  );
}
