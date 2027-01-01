// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / A key belongs to one account for ever and never works again once it is removed"
import { MAC_PROOF, macWord, type AccountView } from "@bluebox/core";
import { Panel } from "../components/shared.tsx";
import type { PageProps } from "../pages.ts";
import { callCloud } from "./client.ts";
import { leaveTo } from "./leave.ts";
import { LinkButton, Page, PageTitle, PressButton, Problem, SignInAgain, SignedIn } from "./parts.tsx";
import { useWork } from "./state.ts";

interface OwnMac {
  readonly proof: string;
  readonly port: string;
  readonly state: string;
}

const PORT = /^\d{2,5}$/;
const STATE = /^[A-Za-z0-9_-]{8,128}$/;

function readMac({ pathname, searchParams }: URL): OwnMac | undefined {
  const [, , proof = ""] = pathname.split("/");
  const [port, state] = [searchParams.get("port") ?? "", searchParams.get("state") ?? ""];
  return MAC_PROOF.test(proof) && PORT.test(port) && Number(port) <= 65_535 && STATE.test(state) ? { proof, port, state } : undefined;
}

function Question({ mac, person, next }: { readonly mac: OwnMac; readonly person: AccountView; readonly next: string }) {
  const work = useWork();
  const connect = () =>
    work.attempt(async () => {
      const reply = await callCloud("POST /api/cloud/keys/code", { asks: { proof: mac.proof } });
      if (!reply.ok) return reply.refusal.message;
      const back = new URLSearchParams({ code: reply.gives.code, state: mac.state });
      return leaveTo(`http://127.0.0.1:${mac.port}/api/console/signed-in?${back.toString()}`);
    });
  return (
    <section
      aria-label="Is this your Mac?"
      data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"'
      data-quint="makeKey"
    >
      <Panel ariaLabel={undefined}>
        <PageTitle>Is this your Mac?</PageTitle>
        <p>Bluebox on your Mac shows the same word:</p>
        <p className="text-4xl font-semibold tracking-widest">{macWord(mac.proof)}</p>
        <p>
          Say yes only if you just pressed the button in Bluebox. This Mac then calls for you and can make and delete your voices. It is paid from{" "}
          <strong className="break-words">{person.email}</strong>.
        </p>
        {person.mayAddKeys ? (
          <div className="flex flex-wrap gap-2">
            <PressButton strong size="lg" busy={work.busy} onPress={connect}>
              Yes, this is my Mac
            </PressButton>
            <LinkButton href="/account">No</LinkButton>
          </div>
        ) : (
          <SignInAgain what="A new Mac" next={encodeURIComponent(next)} />
        )}
        <Problem message={work.problem} />
      </Panel>
    </section>
  );
}

export default function MacPage({ address }: PageProps) {
  const mac = readMac(address);
  const next = `${address.pathname}${address.search}`;
  return (
    <Page>
      {mac === undefined ? (
        <Panel>
          <PageTitle>Open this page from Bluebox</PageTitle>
          <p>Go to your Mac, open Bluebox and press the button there. It brings you back here.</p>
        </Panel>
      ) : (
        <SignedIn next={next}>{(person) => <Question mac={mac} person={person} next={next} />}</SignedIn>
      )}
    </Page>
  );
}
