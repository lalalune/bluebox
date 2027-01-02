// spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"
import type { ReactNode } from "react";
import { CONSOLE_LINE, INSTALL_LINE, KEY_LINE, START_LINE } from "../commands.ts";
import { Panel } from "../components/shared.tsx";
import { surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import { Command, Lead, Page, PageTitle } from "./parts.tsx";

const SCRIPT_TO_READ = "https://github.com/NubsCarson/bluebox/blob/main/scripts/install.sh";

function Way({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Panel title={title}>{children}</Panel>
  );
}

export default function RunPage() {
  const { place } = useResource(surroundings);
  return (
    <Page at="/run">
      <PageTitle>Run it yourself</PageTitle>
      <Lead>
        This is the open Bluebox program for your own computer. It is the bridge to your own phone line. The voice, the listening and the answers come from our
        hosted service, so it needs your Bluebox key.
      </Lead>
      {place === "HostedService" ? (
        <p>
          You don&apos;t need this to make a call. Bluebox calls for you from its own number on the page <a href="/dashboard">Calls</a>. Run it yourself when you want
          calls from your own number.
        </p>
      ) : null}

      <Way title="On your Mac">
        <p>Real calls need a Mac and an iPhone with the same Apple account. On a Linux computer you get practice calls only.</p>
        <p>Paste this into the app Terminal:</p>
        <Command name="Install" text={INSTALL_LINE} />
        <p>
          It downloads the program and what it needs to carry the sound. That takes a few minutes. It brings no voices of its own, and it never asks for your
          password.{" "}
          <a href={SCRIPT_TO_READ} target="_blank" rel="noopener noreferrer">
            Read the script first
          </a>{" "}
          if you like.
        </p>
        <p>
          Then enter your key once. You make it on the page <a href="/keys">Keys and links</a>. It does not show while you paste it, and only you can read the
          file it is kept in.
        </p>
        <Command name="Enter your key" text={KEY_LINE} />
        <p>Then start it, and leave the window open:</p>
        <Command name="Start" text={START_LINE} />
        <p>In a second window, open the Control Panel to see your safety settings and your calls:</p>
        <Command name="Open the Control Panel" text={CONSOLE_LINE} />
        <p>To update, run the first line again. Then stop Bluebox and start it again.</p>
        <p>Without a key the program on your Mac calls nobody. Your first call is free. After it, what is spoken, heard and answered is paid from your plan.</p>
        <p className="break-words">
          To remove it, delete ~/.local/share/bluebox and ~/.local/bin/bluebox. Your calls, your settings and your key are in ~/.bluebox. Delete that too if you
          want to keep nothing.
        </p>
      </Way>

      <Way title="In a container">
        <p>For Linux, or to try it without installing anything. You get practice calls. You need Docker and your key.</p>
        <Command name="Start the container" text={"git clone https://github.com/NubsCarson/bluebox\ncd bluebox\ndocker compose up -d"} />
        <p>The first start builds it, so it takes a while. Then enter your key once:</p>
        <Command name="Enter your key in the container" text="docker compose exec bluebox bluebox key add" />
        <p>This prints the link to the Control Panel:</p>
        <Command name="Link to the Control Panel" text="docker compose exec bluebox bluebox console" />
        <div>
          <h3 className="font-semibold">What the container cannot do</h3>
          <ul className="list-disc pl-5">
            <li>Real calls over your iPhone. They need a Mac</li>
            <li>Hear your microphone or play through your loudspeaker</li>
            <li>Look up your Mac contacts</li>
          </ul>
        </div>
        <p>Only your own computer can open it. Do not share the link: it has the key to your Control Panel.</p>
      </Way>

      <Way title="Then">
        <p>Tell your agent:</p>
        <Command name="Words for your agent" text="Read http://127.0.0.1:4290/SKILL.md and follow it." />
        <p>It starts in the safe setting: practice calls only, no real phone rings. You change that yourself, in the Control Panel.</p>
      </Way>
    </Page>
  );
}
