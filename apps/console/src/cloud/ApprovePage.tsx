// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import { Links, PERMISSION_WORDS, type AskView } from "@bluebox/core";
import { useState } from "react";
import { Panel } from "../components/shared.tsx";
import type { PageProps } from "../pages.ts";
import { createResource } from "../resource.ts";
import { callCloud, type Reply } from "./client.ts";
import { leaveTo } from "./leave.ts";
import { Loaded, Page, PageTitle, PressButton, Problem, SignedIn } from "./parts.tsx";
import { useWork } from "./state.ts";
import { NEVER_THROUGH_A_LINK } from "./words.ts";

function whereItGoes(address: string): string {
  if (!URL.canParse(address)) return "an address we cannot read";
  const { protocol, host } = new URL(address);
  return protocol === "https:" ? host : host === "" ? `an app on your device (${protocol})` : `${host} on your device`;
}

function Question({ ask }: { readonly ask: AskView }) {
  const work = useWork();
  const answer = (allow: boolean) =>
    work.attempt(async () => {
      const reply = await callCloud("POST /api/cloud/asks/:id", { params: { id: ask.id }, asks: { allow } });
      return reply.ok ? leaveTo(reply.gives.returnTo) : reply.refusal.message;
    });
  return (
    <section
      aria-label="Allow an agent"
      data-story='spec/core/link.md, "Story: Reach my own Bluebox from an online agent"'
      data-quint="approveAgent"
    >
      <Panel ariaLabel={undefined}>
        <PageTitle>
          Let <span className="break-words">{ask.agentName}</span> use {ask.linkName}?
        </PageTitle>
        <p>
          The agent chose this name itself. Say yes only if you just started this. After your answer you go back to{" "}
          <strong className="break-words">{whereItGoes(ask.returnsTo)}</strong>.
        </p>
        <div>
          <h2 className="font-semibold">It could</h2>
          <ul className="list-disc pl-5">
            {ask.permissions.map((permission) => (
              <li key={permission}>
                {PERMISSION_WORDS[permission]}
                {Links.needsAllowing(permission) ? ", but only if you also allowed that on your own computer" : ""}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="font-semibold">It can never</h2>
          <ul className="list-disc pl-5">
            {NEVER_THROUGH_A_LINK.map((permission) => (
              <li key={permission}>{PERMISSION_WORDS[permission]}</li>
            ))}
          </ul>
        </div>
        <p>You can remove it at any time on the page Keys and links in your account.</p>
        <div className="flex flex-wrap gap-2">
          <PressButton busy={work.busy} onPress={() => answer(true)}>
            Allow
          </PressButton>
          <PressButton busy={work.busy} onPress={() => answer(false)}>
            Do not allow
          </PressButton>
        </div>
        <Problem message={work.problem} />
      </Panel>
    </section>
  );
}

export default function ApprovePage({ address }: PageProps) {
  const [, , id = ""] = address.pathname.split("/");
  const [asked] = useState(() =>
    createResource<Reply<AskView> | null>(null, (signal) =>
      callCloud("GET /api/cloud/asks/:id", { params: { id }, signal }),
    ),
  );
  return (
    <Page>
      <SignedIn next={address.pathname}>
        {() => (
          <Loaded from={asked} next={address.pathname}>
            {(ask) => <Question ask={ask} />}
          </Loaded>
        )}
      </SignedIn>
    </Page>
  );
}
