import { Alert, Button } from "@repo/ui";
import { PERMISSION_WORDS, type ConsoleSnapshot, type OwnLinkView } from "@bluebox/core";
import { lazy, Suspense, useState } from "react";
import { AskTwice } from "./cloud/parts.tsx";
import { CONSOLE_LINE, START_LINE } from "./commands.ts";
import { SafetyPanel } from "./components/SafetyPanel.tsx";
import { AppShell, NavLink, Panel } from "./components/shared.tsx";
import { useConsole, type ConsoleActions, type ConsoleConnectionState } from "./useConsole.ts";

const LazyCallStagePanel = lazy(() =>
  import("./components/CallStagePanel.tsx").then((module) => ({ default: module.CallStagePanel })),
);
const LazyVoiceLabPanel = lazy(() =>
  import("./components/VoiceLabPanel.tsx").then((module) => ({ default: module.VoiceLabPanel })),
);
const LazyPairingPanel = lazy(() =>
  import("./components/PairingPanel.tsx").then((module) => ({ default: module.PairingPanel })),
);
const LazySetupPanel = lazy(() =>
  import("./components/SetupPanel.tsx").then((module) => ({ default: module.SetupPanel })),
);

type DeckTab = "safety" | "calls" | "voice" | "pairing" | "setup";

function PanelLoadingFallback() {
  return (
    <div role="status" className="rounded-lg border border-border bg-card p-5 text-sm text-muted-foreground">
      Loading panel…
    </div>
  );
}

function ConsoleNav({ connectionState }: { readonly connectionState: ConsoleConnectionState }) {
  return (
    <>
      <span className="hidden sm:inline-flex">
        <NavLink href="/developers">For developers</NavLink>
      </span>
      <span
        aria-label="Console connection mode"
        className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium"
      >
        {connectionState === "live" ? <span aria-hidden="true" data-bbx="pulse" className="size-2 rounded-full bg-ok" /> : null}
        {{ live: "Live Daemon", connecting: "Connecting", locked: "Locked", disconnected: "Offline" }[connectionState]}
      </span>
    </>
  );
}

function ConsoleOfflineView({ nav, locked }: { readonly nav: React.ReactNode; readonly locked: boolean }) {
  return (
    <AppShell nav={nav}>
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 pt-10 pb-20 sm:px-6">
        <Panel ariaLabel="Control Panel">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">
            {locked ? "Open the Control Panel From Your Terminal" : "No Local Bluebox Daemon Connected"}
          </h1>
          <pre
            role="region"
            aria-label={locked ? "Unlock the Control Panel" : "Start local bluebox daemon"}
            tabIndex={0}
            className="overflow-x-auto rounded-md border border-border bg-muted p-3.5 font-mono text-sm"
          >
            <code>{locked ? CONSOLE_LINE : `${START_LINE}\n${CONSOLE_LINE}`}</code>
          </pre>
          {locked ? null : (
            <p>
              Not installed yet? <a href="/run">See how to run it</a>.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <a href="/">Back</a>
            </Button>
            <Button asChild variant="ghost">
              <a href="/SKILL.md" target="_blank" rel="noopener noreferrer">
                SKILL.md
              </a>
            </Button>
          </div>
        </Panel>
      </main>
    </AppShell>
  );
}

function ConsoleHeader({
  snapshot,
  activeTokenCount,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly activeTokenCount: number;
  readonly actions: ConsoleActions;
}) {
  return (
    <div className="flex flex-col gap-4 border-b border-border pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            Control Panel
          </h1>
          <output aria-label="Version" className="rounded-md border border-border bg-secondary px-2 py-0.5 font-mono text-xs">
            v{snapshot.version}
          </output>
        </div>

        <Button size="sm" variant="destructive" onClick={actions.stopEverything}>
          Stop all calls
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 font-mono text-xs lg:grid-cols-4">
        <div className="flex justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
          <span className="text-muted-foreground">Asks first</span>
          <span>{snapshot.policy.asksFirst ? "Yes" : "No"}</span>
        </div>
        <div className="flex justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
          <span className="text-muted-foreground">Lease</span>
          <span>{snapshot.call.audioLeaseOwner !== "" ? snapshot.call.audioLeaseOwner : "Free"}</span>
        </div>
        <div className="flex justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
          <span className="text-muted-foreground">Voice</span>
          <span>{snapshot.voice.daemonStatus.replace("Daemon", "")}</span>
        </div>
        <div className="flex justify-between gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
          <span className="text-muted-foreground">Tokens</span>
          <span>{activeTokenCount} active</span>
        </div>
      </div>
    </div>
  );
}

function LinkStatus({ link, onSwitchOff }: { readonly link: OwnLinkView | null; readonly onSwitchOff: () => void }) {
  return (
    <section
      aria-label="Link to online agents"
      data-story='spec/core/link.md, "Story: Reach my own Bluebox from an online agent"'
      className="flex flex-col items-start gap-2 rounded-lg border border-border bg-muted p-4"
    >
      {link === null ? (
        <p>Link to online agents: off</p>
      ) : (
        <>
          <p className="font-semibold">
            {link.connected
              ? "Online agents can reach this computer through a link"
              : "A link for online agents is set up, but not connected right now"}
          </p>
          <p className="w-full break-all">
            Address: <code className="font-mono text-sm">{link.address}</code>
          </p>
          <p>Allowed: {link.allowed.map((each) => PERMISSION_WORDS[each].toLowerCase()).join("; ")}. You approve each agent on your account page.</p>
          <AskTwice
            action="Switch the link off"
            question="Switch the link off? Online agents lose this computer at once. To link it again you need a new code from your account page."
            yes="Yes, switch it off"
            busy={false}
            onYes={onSwitchOff}
          />
        </>
      )}
    </section>
  );
}

export default function ConsolePage() {
  const { snapshot, connectionState, audition, actionError, issuedToken, actions } = useConsole();
  const [activeTab, setActiveTab] = useState<DeckTab>("safety");
  const nav = <ConsoleNav connectionState={connectionState} />;

  if (connectionState === "connecting") {
    return (
      <AppShell nav={nav}>
        <main className="mx-auto max-w-2xl px-4 pt-10 pb-20 sm:px-6">
          <Panel ariaLabel="Control Panel">
            <h1 className="text-xl font-semibold">Connecting to Bluebox…</h1>
          </Panel>
        </main>
      </AppShell>
    );
  }

  if (connectionState === "disconnected") {
    return <WithoutDaemon statusBadge={statusBadge} />;
  }
  if (connectionState !== "live" || snapshot === undefined) {
    return <ConsoleOfflineView nav={nav} locked={connectionState === "locked"} />;
  }

  const activeVoiceCount = snapshot.voice.voices.filter((v) => v.active).length;
  const liveCallCount = snapshot.call.calls.filter((c) => c.status === "CallLive").length;
  const pendingPairCount = snapshot.pairing.sessions.filter((s) => s.status === "PairPending").length;
  const activeTokenCount = snapshot.pairing.tokens.filter((t) => t.status === "TokenActive").length;

  const tabs: readonly { readonly id: DeckTab; readonly label: string; readonly count: number }[] = [
    { id: "safety", label: "Calls & Address Book", count: snapshot.policy.addressBook.length },
    { id: "calls", label: "Call Stage & Relay", count: liveCallCount },
    { id: "voice", label: "Local Voice Lab", count: activeVoiceCount },
    { id: "pairing", label: "Agent Pairing", count: pendingPairCount },
    { id: "setup", label: "Setup", count: 0 },
  ];

  return (
    <AppShell nav={nav}>
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pt-6 pb-20 sm:px-6">
        <Panel id="console" ariaLabel="Control Panel">
          <ConsoleHeader snapshot={snapshot} activeTokenCount={activeTokenCount} actions={actions} />

          <p className="truncate font-mono text-xs text-muted-foreground">{snapshot.dataDir}</p>

          <LinkStatus link={snapshot.link} onSwitchOff={actions.switchOffLink} />

          <nav aria-label="Airgap control panels" className="flex flex-wrap items-center gap-2">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <Button
                  key={tab.id}
                  size="sm"
                  variant={isActive ? "primary" : "outline"}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => setActiveTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 ? <span className="text-xs">({tab.count})</span> : null}
                </Button>
              );
            })}
          </nav>

          {actionError !== "" ? (
            <Alert variant="destructive">{actionError}</Alert>
          ) : snapshot.metadata.lastNotice !== "" ? (
            <Alert variant="info">{snapshot.metadata.lastNotice}</Alert>
          ) : null}

          {activeTab === "safety" ? <SafetyPanel snapshot={snapshot} actions={actions} /> : null}
          {activeTab !== "safety" ? (
            <Suspense fallback={<PanelLoadingFallback />}>
              {activeTab === "calls" ? <LazyCallStagePanel snapshot={snapshot} actions={actions} /> : null}
              {activeTab === "voice" ? (
                <LazyVoiceLabPanel
                  snapshot={snapshot}
                  audition={audition}
                  actions={actions}
                />
              ) : null}
              {activeTab === "pairing" ? (
                <LazyPairingPanel
                  snapshot={snapshot}
                  nodeOrigin={snapshot.baseUrl}
                  issuedToken={issuedToken}
                  actions={actions}
                />
              ) : null}
              {activeTab === "setup" ? <LazySetupPanel /> : null}
            </Suspense>
          ) : null}
        </Panel>
      </main>
    </AppShell>
  );
}
