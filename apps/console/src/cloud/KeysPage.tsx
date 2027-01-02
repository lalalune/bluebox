// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"; spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import { CLOUD_ADDRESS, CLOUD_LIMITS, PERMISSION_WORDS, type KeyView, type LinkView, type ProjectView } from "@bluebox/core";
import { useState } from "react";
import { OWN_BLUEBOX } from "../commands.ts";
import { CopyButton } from "../components/CopyButton.tsx";
import { Panel } from "../components/shared.tsx";
import { useResource } from "../resource.ts";
import { KeyHelp } from "./KeyHelp.tsx";
import { LinkOffer } from "./LinkOffer.tsx";
import { AskTwice, Lead, LinkButton, NameForm, Page, PageTitle, PressButton, Problem, ShownOnce, SignInAgain, SignedIn } from "./parts.tsx";
import { arrivals, showAccount, useWork } from "./state.ts";
import { counted, dayWords, usedWords } from "./words.ts";

const LINK_STATUS: Readonly<Record<LinkView["status"], string>> = {
  LinkOnline: "Connected",
  LinkOffline: "Your computer is not connected",
  LinkRemoved: "Removed",
};

function KeyRow({ apiKey }: { readonly apiKey: KeyView }) {
  const work = useWork();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-3">
      <span className="min-w-0">
        <span className="block font-semibold break-words">{apiKey.name}</span>
        <span className="block text-muted-foreground">
          ends in {apiKey.lastFour}, {usedWords(apiKey.usedAt)}
        </span>
      </span>
      <AskTwice
        action="Remove"
        question={`Remove the key ${apiKey.name}? It stops working at once and cannot come back.`}
        yes="Yes, remove it"
        busy={work.busy}
        onYes={() => work.run("DELETE /api/cloud/keys/:id", { params: { id: apiKey.id } }, showAccount)}
      />
      <Problem message={work.problem} />
    </li>
  );
}

function ConnectSteps({ code }: { readonly code: string }) {
  const { origin } = window.location;
  const command = `${OWN_BLUEBOX} connect ${code}${origin === CLOUD_ADDRESS ? "" : ` --cloud ${origin}`}`;
  return (
    <ShownOnce title="Run this on your own computer" text={command} copyLabel="Copy the connect command">
      It works once, for {String(CLOUD_LIMITS.connectCodeSeconds / 60)} minutes. Bluebox must be running there. This page
      shows it when your computer is connected. From the source, write <code className="font-mono text-sm">pnpm bluebox</code> in place of{" "}
      <code className="font-mono text-sm">{OWN_BLUEBOX}</code>. In the container, write{" "}
      <code className="font-mono text-sm">docker compose exec bluebox bluebox</code>.
    </ShownOnce>
  );
}

function LinkRow({ link, freshCode }: { readonly link: LinkView; readonly freshCode: string | undefined }) {
  const [code, setCode] = useState<string>();
  const work = useWork();
  const shownCode = link.codeWaiting ? (code ?? freshCode) : undefined;
  const newCode = () =>
    work.run("POST /api/cloud/links/:id/code", { params: { id: link.id } }, (gives) => {
      setCode(gives.code);
      showAccount(gives.account);
      arrivals.reload();
    });
  return (
    <li className="flex flex-col gap-3 border-t border-border py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-semibold break-words">{link.name}</span>
        <span className={link.status === "LinkOnline" ? "text-ok" : "text-muted-foreground"}>
          {link.claimed ? LINK_STATUS[link.status] : "Waiting for your computer"}
        </span>
      </div>

      {link.claimed ? (
        <>
          <div className="flex items-center gap-2">
            <code className="font-mono text-sm min-w-0 flex-1 break-all">
              {link.address}
            </code>
            <CopyButton text={link.address} variant="subtle" ariaLabel={`Copy the address of ${link.name}`} />
          </div>
          <p>Give this address to your online agent. You approve each agent before it can do anything.</p>
          <p className="text-muted-foreground">
            This month: {counted(link.requestsThisMonth, "request")}, {counted(link.minutesThisMonth, "minute")} in use.
          </p>
          <p className="text-muted-foreground">
            Allowed: {link.allowed.length === 0 ? "nothing" : link.allowed.map((each) => PERMISSION_WORDS[each].toLowerCase()).join("; ")}.
            You change this on your own computer.
          </p>
          <div>
            <h4 className="font-semibold">Agents</h4>
            {link.agents.length === 0 ? <p className="text-muted-foreground">No agent is approved yet.</p> : null}
            <ul aria-label={`Agents of ${link.name}`}>
              {link.agents.map((agent) => (
                <li key={agent.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="block break-words">{agent.name}</span>
                    <span className="block text-muted-foreground">
                      approved {dayWords(agent.approvedAt)}, {usedWords(agent.usedAt)}
                    </span>
                  </span>
                  <AskTwice
                    action="Remove"
                    question={`Remove the agent ${agent.name}? It loses access at once.`}
                    yes="Yes, remove it"
                    busy={work.busy}
                    onYes={() =>
                      work.run(
                        "DELETE /api/cloud/links/:id/agents/:agent",
                        { params: { id: link.id, agent: agent.id } },
                        showAccount,
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}

      {shownCode === undefined ? null : <ConnectSteps code={shownCode} />}

      <div className="flex flex-wrap gap-2">
        {link.claimed ? (
          <AskTwice
            action="Move this link to another computer"
            question={`Move the link ${link.name} to another computer? The computer connected now stops as soon as the new one connects.`}
            yes="Yes, show the command"
            busy={work.busy}
            onYes={newCode}
          />
        ) : (
          <PressButton busy={work.busy} onPress={newCode}>
            New connect command
          </PressButton>
        )}
        <AskTwice
          action="Remove the link"
          question={`Remove the link ${link.name}? Its address and every agent on it stop at once.`}
          yes="Yes, remove it"
          busy={work.busy}
          onYes={() => work.run("DELETE /api/cloud/links/:id", { params: { id: link.id } }, showAccount)}
        />
      </div>
      <Problem message={work.problem} />
    </li>
  );
}

function ProjectWindow({ project, mayAddKeys }: { readonly project: ProjectView; readonly mayAddKeys: boolean }) {
  const [newKey, setNewKey] = useState<string>();
  const [newLink, setNewLink] = useState<{ readonly id: string | undefined; readonly code: string }>();
  const keyWork = useWork();
  const linkWork = useWork();
  return (
    <Panel title={project.name} ariaLabel={`Project ${project.name}`} className="gap-8">
      <section
        aria-label={`Links in ${project.name}`}
        data-story='spec/core/link.md, "Story: Reach my own Bluebox from an online agent"'
        className="flex flex-col gap-3"
      >
        <h3 className="text-xl font-semibold">
          Links
        </h3>
        <p>A link lets online agents use the Bluebox on your own computer. Your computer must be awake.</p>
        <ul>
          {project.links.map((link) => (
            <LinkRow key={link.id} link={link} freshCode={newLink?.id === link.id ? newLink.code : undefined} />
          ))}
        </ul>
        <NameForm
          label="Name of the computer"
          button="Make a link"
          hint="Desk Mac"
          busy={linkWork.busy}
          onName={(name) =>
            linkWork.run("POST /api/cloud/projects/:id/links", { params: { id: project.id }, asks: { name } }, (gives) => {
              const before = new Set(project.links.map(({ id }) => id));
              const made = gives.account.projects.flatMap(({ links }) => links).find(({ id }) => !before.has(id));
              setNewLink({ id: made?.id, code: gives.code });
              showAccount(gives.account);
              arrivals.reload();
            })
          }
        />
        <Problem message={linkWork.problem} />
      </section>

      <section
        aria-label={`Keys in ${project.name}`}
        data-story='spec/cloud/access.md, "Story: Open an account and keep my keys to myself"'
        className="flex flex-col gap-3"
      >
        <h3 className="text-xl font-semibold">
          Keys
        </h3>
        <p>A key lets the Bluebox program on your Mac use your voice and your minutes. It also opens the links in this project. Keep it secret.</p>
        {newKey === undefined ? null : (
          <ShownOnce title="Your new key" text={newKey} copyLabel="Copy the new key">
            Copy it now. We keep only a fingerprint of it, so we cannot show it again.
          </ShownOnce>
        )}
        <ul>
          {project.keys.map((apiKey) => (
            <KeyRow key={apiKey.id} apiKey={apiKey} />
          ))}
        </ul>
        <KeyHelp open={newKey !== undefined} />
        {mayAddKeys ? (
          <NameForm
            label="Name of the key"
            button="Make a key"
            hint="Laptop"
            busy={keyWork.busy}
            onName={(name) =>
              keyWork.run("POST /api/cloud/projects/:id/keys", { params: { id: project.id }, asks: { name } }, (gives) => {
                setNewKey(gives.key);
                showAccount(gives.account);
              })
            }
          />
        ) : (
          <SignInAgain what="A new key" next="/keys" />
        )}
        <Problem message={keyWork.problem} />
      </section>
    </Panel>
  );
}

function NewProjectWindow() {
  const work = useWork();
  return (
    <Panel title="New project">
      <p>Projects keep keys and links apart. All of them share one balance.</p>
      <NameForm
        label="Name of the project"
        button="Make a project"
        hint="Reception"
        busy={work.busy}
        onName={(name) => work.run("POST /api/cloud/projects", { asks: { name } }, showAccount)}
      />
      <Problem message={work.problem} />
    </Panel>
  );
}

function LookForComputers() {
  useResource(arrivals);
  return null;
}

export default function KeysPage() {
  return (
    <Page at="/keys">
      <SignedIn next="/keys">
        {(person) => (
          <>
            <LookForComputers />
            <PageTitle>Keys and links</PageTitle>
            <Lead>For the Bluebox program on your Mac, and for online agents. You don&apos;t need any of this to <a href="/dashboard">call</a> or to use your voice here.</Lead>
            {person.projects.map((project) => (
              <ProjectWindow key={project.id} project={project} mayAddKeys={person.mayAddKeys} />
            ))}
            <LinkOffer />
            <NewProjectWindow />
            <div>
              <LinkButton href="/account">Back to your account</LinkButton>
            </div>
          </>
        )}
      </SignedIn>
    </Page>
  );
}
