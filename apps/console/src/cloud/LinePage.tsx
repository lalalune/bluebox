// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An address stands in line once, and only the owner lets somebody in while sign-ups are closed"
import { Input } from "@repo/ui";
import { useState } from "react";
import { Panel } from "../components/shared.tsx";
import type { PageProps } from "../pages.ts";
import { takesNewPeople } from "../place.ts";
import { fieldText } from "./forms.ts";
import { GetInLine } from "./GetInLine.tsx";
import { HostedOnly, Lead, LinkButton, Page, PageTitle, PressButton, Problem } from "./parts.tsx";
import { useWork } from "./state.ts";

const LEAVES = /^#leave(?:=([A-Za-z0-9_-]{16,200}))?$/;

function AskForTheLink() {
  const [asked, setAsked] = useState("");
  const work = useWork();
  if (asked !== "") {
    return (
      <p role="status">
        If <span className="font-medium break-words">{asked}</span> is in line, a mail with a link is on its way. Look in the spam folder too.
      </p>
    );
  }
  return (
    <form
      aria-label="Get the link that takes my address away"
      action={(fields) => {
        const email = fieldText(fields, "email");
        work.run("POST /api/cloud/line/link", { asks: { email } }, () => setAsked(email));
      }}
      className="flex flex-col gap-2"
    >
      <label htmlFor="leave-email" className="font-medium">
        The address that is in line
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input id="leave-email" name="email" type="email" required maxLength={254} autoComplete="email" inputMode="email" className="min-w-0 flex-1 basis-44" />
        <PressButton submit busy={work.busy}>
          Send me the link
        </PressButton>
      </div>
      <p className="text-sm text-muted-foreground">Only somebody who can read your mail can take your address away.</p>
      <Problem message={work.problem} />
    </form>
  );
}

function Leave({ token }: { readonly token: string }) {
  const [isGone, setIsGone] = useState(false);
  const work = useWork();
  if (isGone) {
    return (
      <Panel ariaLabel="Your address is gone">
        <PageTitle>Your address is gone</PageTitle>
        <p role="status">We forgot it. You get no mail from us.</p>
        <div>
          <LinkButton href="/">Back to the start</LinkButton>
        </div>
      </Panel>
    );
  }
  return (
    <Panel ariaLabel="Take my address away">
      <PageTitle>Take my address away</PageTitle>
      {token === "" ? null : (
        <>
          <p>Then you are no longer in line, and we forget your address.</p>
          <div data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"' data-quint="leaveLine">
            <PressButton strong busy={work.busy} onPress={() => work.run("POST /api/cloud/line/leave", { asks: { token } }, () => setIsGone(true))}>
              Take my address away
            </PressButton>
          </div>
          <Problem message={work.problem} />
        </>
      )}
      {token === "" || work.problem !== "" ? <AskForTheLink /> : null}
    </Panel>
  );
}

export default function LinePage({ address }: PageProps) {
  const [isLeaving, token = ""] = LEAVES.exec(address.hash) ?? [];
  return (
    <Page at="/line">
      <HostedOnly>
        {(offer) =>
          isLeaving !== undefined ? (
            <Leave token={token} />
          ) : takesNewPeople({ offer }) && offer.mailGoesTo === "Everybody" ? (
            <Panel ariaLabel="No line">
              <PageTitle>There is no line</PageTitle>
              <p>Bluebox is open. You can start right now.</p>
              <div>
                <LinkButton href="/sign-in" strong>
                  Open my account
                </LinkButton>
              </div>
            </Panel>
          ) : (
            <Panel ariaLabel="Get in line">
              <PageTitle>Get in line</PageTitle>
              <Lead>We let people in a few at a time.</Lead>
              <GetInLine />
            </Panel>
          )
        }
      </HostedOnly>
    </Page>
  );
}
