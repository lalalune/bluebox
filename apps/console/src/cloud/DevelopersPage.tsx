// spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"
import { BLUEBOX_VERSION, CLOUD_ADDRESS } from "@bluebox/core";
import { INSTALL_LINE, KEY_LINE, START_LINE } from "../commands.ts";
import { AgentLauncherBar } from "../components/AgentLauncherBar.tsx";
import { Panel } from "../components/shared.tsx";
import { surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import { CodeExamples } from "./KeyHelp.tsx";
import { LinkOffer } from "./LinkOffer.tsx";
import { Command, Lead, LinkButton, Page, PageTitle } from "./parts.tsx";
import { SPEECH_API_SHOWN } from "./words.ts";

const SOURCE = "https://github.com/NubsCarson/bluebox";

const CALL_SAFETY: readonly { readonly name: string; readonly means: string }[] = [
  { name: "You say so, it calls", means: "Go on the page, the command, or an AI app you connected once. Nothing else is asked, and no number has to be allowed first." },
  { name: "Stop", means: "Ends every call and everything still to come. The next call works at once." },
  { name: "Never called", means: "Emergency numbers, numbers that cost extra, and anybody who said never to call again." },
  { name: "Ask me before each call", means: "A switch for people who want it, off from the start. Then your Mac asks with Touch ID or your password." },
];

export default function DevelopersPage() {
  const here = useResource(surroundings);
  const own = here.settled && here.place === "OwnComputer";
  return (
    <Page at="/developers">
      <PageTitle>For developers</PageTitle>
      <Lead>Connect your AI app, and let it call from your own phone line with your own voice.</Lead>
      {here.place === "HostedService" ? (
        <p>
          You don&apos;t need any of this to make a call. Bluebox calls for you from its own number on the page <a href="/dashboard">Calls</a>. This page is the other
          way: from your own number, with an iPhone and a Mac.
        </p>
      ) : null}
      <nav aria-label="On this page" className="grid gap-3 sm:grid-cols-3">
        {own ? <LinkButton href="/console">Control Panel</LinkButton> : <LinkButton href="/keys">Get a key</LinkButton>}
        <LinkButton href="#agents">Connect an AI app</LinkButton>
        <LinkButton href="/run">Run it yourself</LinkButton>
      </nav>

      {own || !SPEECH_API_SHOWN ? null : (
        <Panel title="Your voice from your own code">
          <CodeExamples origin={here.place === "HostedService" ? window.location.origin : CLOUD_ADDRESS} />
        </Panel>
      )}

      <AgentLauncherBar nodeOrigin={window.location.origin} />

      <Panel title="On your own Mac">
        <p>
          The program on your Mac is the bridge to your own phone line. It dials with your iPhone, carries the sound and hangs up. The voice, the listening and the
          answers come from our hosted service.
        </p>
        <p>The program is open source and free. It needs your Bluebox key. Your first call is free. After it, what is spoken, heard and answered is paid from your plan.</p>
        <Command name="Install and start" text={`${INSTALL_LINE}\n${START_LINE}`} />
        <p>Enter your key once, in a second window:</p>
        <Command name="Enter your key" text={KEY_LINE} />
        <div>
          <LinkButton href="/run">All the steps</LinkButton>
        </div>
      </Panel>

      <Panel title="When it calls from your Mac">
        <p>A Bluebox on your own Mac calls from your own number. It says first that it is an AI. Bluebox can also place a call for you from its own number, on its website.</p>
        <dl className="flex flex-col gap-3">
          {CALL_SAFETY.map(({ name, means }) => (
            <div key={name}>
              <dt className="font-semibold">{name}</dt>
              <dd className="text-muted-foreground">{means}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <LinkOffer />

      <Panel title="Open source" ariaLabel="Open source">
        <p>Bluebox {BLUEBOX_VERSION}, MIT license. Its rules are written down and proved.</p>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>
            <a href={SOURCE} target="_blank" rel="noopener noreferrer">
              Source code on GitHub
            </a>
          </li>
          <li>
            <a href={`${SOURCE}#formal-verification`} target="_blank" rel="noopener noreferrer">
              What is proved
            </a>
          </li>
          <li>
            <a href="/SKILL.md" target="_blank" rel="noopener noreferrer">
              The guide for AI apps
            </a>
          </li>
          <li>
            <a href="/licenses.txt">Licenses and notices</a>
          </li>
          <li>
            Made with{" "}
            <a href="https://vibestack.fun" target="_blank" rel="noopener noreferrer">
              Vibestack
            </a>{" "}
            and{" "}
            <a href="https://vibelang.sh" target="_blank" rel="noopener noreferrer">
              VibeLang
            </a>
          </li>
        </ul>
      </Panel>
    </Page>
  );
}
