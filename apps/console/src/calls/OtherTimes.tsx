// spec/console/calls.md, "Story: Call somebody from my own phone"; spec/console/calls.md, "Story: Get Bluebox ready to call"
import { LinkButton, PageTitle } from "../cloud/parts.tsx";
import { CONSOLE_LINE, START_LINE } from "../commands.ts";
import { Panel } from "../components/shared.tsx";
import { ForDevelopers, NewTab } from "./parts.tsx";
import { START_PAGE } from "./words.ts";

export function OpenFromTheApp() {
  return (
    <Panel>
      <PageTitle>Please open Bluebox this way</PageTitle>
      <p>So that nobody else can use your phone, this page opens only from the app. On the Mac where Bluebox runs, open Bluebox from your Applications folder.</p>
      <ForDevelopers lines={[["Open this page from Terminal:", CONSOLE_LINE]]} />
    </Panel>
  );
}

export function NotRunning() {
  return (
    <Panel>
      <PageTitle>Bluebox is not open</PageTitle>
      <p>It was closed, or your Mac was restarted. Open Bluebox from your Applications folder.</p>
      <p role="status" className="text-muted-foreground">
        This page comes back by itself as soon as Bluebox runs.
      </p>
      <p className="text-muted-foreground">
        No Bluebox on this Mac yet? <a href={START_PAGE}>See how to get it</a>.
      </p>
      <ForDevelopers lines={[["Start it from Terminal, and leave that window open:", START_LINE]]} />
    </Panel>
  );
}

export function TooOld() {
  return (
    <Panel>
      <PageTitle>This Bluebox is too old to make calls</PageTitle>
      <p>Nobody was called. Get the new one and put it in your Applications folder, where it takes the place of the old one. Your people and your earlier calls stay.</p>
      <NewTab href={START_PAGE} strong>
        Get the new Bluebox
      </NewTab>
    </Panel>
  );
}

export function Loading() {
  return (
    <Panel>
      <p role="status">Loading…</p>
    </Panel>
  );
}

export function OnYourOwnMac() {
  return (
    <Panel>
      <PageTitle>Calls start on your Mac</PageTitle>
      <p>This website can&apos;t call for you. Bluebox on your own Mac does it, with your own phone.</p>
      <LinkButton href="/calls?to=start" strong size="lg">
        How to start
      </LinkButton>
    </Panel>
  );
}
