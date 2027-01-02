import {
  Call,
  CoreSpec,
  DEFAULT_LOCAL_VOICES,
  DEFAULT_VOICE_ID,
  Policy,
  REHEARSAL_DEFAULT_DESTINATION,
  formatPhoneDisplay,
  kindOfNumber,
  normalizePhoneNumber,
  type ConsoleSnapshot,
} from "@bluebox/core";
import { Button, Card, CardTitle, Input, Label, Textarea, cn, focusRing } from "@repo/ui";
import { useState, type FormEvent } from "react";
import { useResource } from "../resource.ts";
import type { ConsoleActions } from "../useConsole.ts";
import { CopyButton } from "./CopyButton.tsx";
import { accountVoices, noAccountVoices, runsLocalEngines } from "./accountVoices.ts";

interface VoiceChoice {
  readonly voiceId: string;
  readonly label: string;
}

const USUAL_VOICE: VoiceChoice = { voiceId: "", label: "Your usual voice" };

const CALL_MODES: readonly { readonly mode: Call.CallMode; readonly label: string }[] = [
  { mode: "Rehearsal", label: "Rehearsal" },
  { mode: "Carrier", label: "Carrier (SIP / Streams)" },
  { mode: "MacContinuity", label: "Mac Continuity" },
];

function callStatusTone(status: Call.CallStatus): string {
  switch (status) {
    case "CallLive":
      return "bg-ok";
    case "CallArming":
    case "CallArmed":
      return "bg-warn";
    case "CallKilled":
    case "CallFailed":
      return "bg-destructive";
    case "CallCompleted":
      return "bg-info";
    case "CallPrepared":
    case "CallEnded":
      return "bg-muted-foreground";
  }
}

function callStatusLabel(status: Call.CallStatus): string {
  switch (status) {
    case "CallPrepared":
      return "Prepared";
    case "CallArming":
      return "Arming";
    case "CallArmed":
      return "Armed";
    case "CallLive":
      return "Live";
    case "CallCompleted":
      return "Completed";
    case "CallEnded":
      return "Ended";
    case "CallFailed":
      return "Failed";
    case "CallKilled":
      return "Killed";
  }
}

function CallSessionItem({
  call,
  snapshot,
  voiceName,
  isSelected,
  onSelect,
  actions,
}: {
  readonly call: Call.CallSession;
  readonly snapshot: ConsoleSnapshot;
  readonly voiceName: string;
  readonly isSelected: boolean;
  readonly onSelect: (callId: string) => void;
  readonly actions: ConsoleActions;
}) {
  const kind = kindOfNumber(call.destination);
  const saidNever = snapshot.policy.neverAgain.includes(call.destination);
  const callsInADay = Policy.callsInADayTo(snapshot.policy.auditLog, call.destination, snapshot.policy.clock);
  const policyPermitsLive = CoreSpec.liveDialAllowedByPolicy("ThePerson", kind, saidNever, callsInADay, "OrdinaryTask", false, snapshot.policy.asksFirst, true, call.mode);
  const canDialNow =
    call.status === "CallPrepared" && policyPermitsLive && Call.canArmCall(snapshot.call, call.callId);
  const prepared = call.status === "CallPrepared" ? snapshot.metadata.preparedCalls[call.callId] : undefined;
  const canComplete = Call.canCompleteCall(snapshot.call, call.callId, true);
  const canKill = Call.canKillCall(snapshot.call, call.callId, true);

  const blockReason =
    call.status === "CallPrepared" && !policyPermitsLive
      ? saidNever
        ? "Said never to call again"
        : Policy.calledTooOften(callsInADay)
          ? `Called ${String(callsInADay)} times in the last day`
          : "This number is never called"
      : call.status === "CallPrepared" && !Call.canArmCall(snapshot.call, call.callId)
        ? "CoreAudio lease busy"
        : null;

  return (
    <li
      className={cn(
        "flex flex-col gap-2.5 rounded-lg border p-3.5 transition-colors",
        isSelected ? "border-foreground/50 bg-secondary/50" : "border-border bg-background",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onSelect(call.callId)}
          className={cn("flex cursor-pointer flex-wrap items-center gap-2 rounded-sm text-left", focusRing)}
        >
          <span aria-hidden="true" className={cn("size-2 rounded-full", callStatusTone(call.status))} />
          <span className="font-mono text-xs font-semibold text-foreground">{call.callId}</span>
          <span className="rounded-sm border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs text-secondary-foreground">
            {call.mode}
          </span>
          <span className="font-mono text-xs text-foreground">{formatPhoneDisplay(call.destination)}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {call.audioRouteLeased ? (
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-warn bg-secondary px-1.5 py-0.5 text-foreground">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-warn" />
              Audio Lease
            </span>
          ) : null}
          <span className="text-muted-foreground">{callStatusLabel(call.status)}</span>
          <span className="text-muted-foreground">{call.turnCount} turns</span>
        </div>
      </div>

      {prepared ? (
        <p className="text-xs break-words whitespace-pre-wrap text-foreground">
          Task: {prepared.task} <span className="text-muted-foreground">({voiceName})</span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {prepared && policyPermitsLive ? (
            <span className="inline-flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
              Start it in your terminal:
              <code className="break-all text-foreground">{prepared.command}</code>
              <CopyButton text={prepared.command} ariaLabel="Copy call command" variant="subtle" />
            </span>
          ) : null}
          {call.status === "CallPrepared" && call.mode === "Rehearsal" ? (
            <Button
              size="sm"
              variant="primary"
              disabled={!canDialNow}
              onClick={() => {
                onSelect(call.callId);
                actions.approveAndDial(call.callId);
              }}
            >
              Start Rehearsal
            </Button>
          ) : null}

          {canComplete ? (
            <Button size="sm" variant="outline" onClick={() => actions.completeCall(call.callId)}>
              Complete
            </Button>
          ) : null}

          {canKill ? (
            <Button size="sm" variant="destructive" onClick={() => actions.killCall(call.callId)}>
              Hang Up / Kill
            </Button>
          ) : null}
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          {blockReason ? <span className="text-warn">{blockReason}</span> : null}
        </div>
      </div>
    </li>
  );
}

function ChatRelayCard({
  activeCall,
  snapshot,
  actions,
}: {
  readonly activeCall: Call.CallSession | undefined;
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}) {
  const [relayDraft, setRelayDraft] = useState("");
  const [callerDraft, setCallerDraft] = useState("");

  const activeTranscript = activeCall ? (snapshot.metadata.transcripts[activeCall.callId] ?? []) : [];
  const activeAwaitingReply =
    activeCall !== undefined &&
    activeCall.status === "CallLive" &&
    snapshot.metadata.awaitingReplyCallIds.includes(activeCall.callId);

  const handleSendReply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeCall || relayDraft.trim() === "") return;
    actions.sendRelayReply(activeCall.callId, relayDraft);
    setRelayDraft("");
  };

  const handleSimulateCaller = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeCall || callerDraft.trim() === "") return;
    actions.simulateCallerTurn(activeCall.callId, callerDraft);
    setCallerDraft("");
  };

  return (
    <Card className="flex flex-col justify-between gap-4 p-5 lg:col-span-5">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Agent Chat-Relay</CardTitle>
          {activeCall ? (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-xs",
                activeAwaitingReply
                  ? "border-info bg-secondary text-foreground"
                  : "border-border bg-secondary text-secondary-foreground",
              )}
            >
              {activeAwaitingReply ? <span aria-hidden="true" className="size-1.5 rounded-full bg-info" /> : null}
              {activeAwaitingReply ? "Waiting on Agent Turn" : activeCall.callId}
            </span>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">Standby</span>
          )}
        </div>

        {!activeCall ? (
          <div className="rounded-lg border border-dashed border-border bg-background px-4 py-8 text-center text-xs text-muted-foreground">
            Select or start a live call session to view real-time caller turns and send spoken agent replies.
          </div>
        ) : (
          <div className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-lg border border-border bg-background p-3">
            {activeTranscript.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Session {activeCall.callId} ({callStatusLabel(activeCall.status)}) has no transcript turns yet.
              </p>
            ) : (
              activeTranscript.map((turn) => (
                <div
                  key={turn.turnId}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-md border px-3 py-2 text-xs",
                    turn.speaker === "TurnAgent"
                      ? "border-info/35 bg-info/10"
                      : turn.speaker === "TurnCaller"
                        ? "border-border bg-card"
                        : "border-border bg-muted/60",
                  )}
                >
                  <div className="flex items-center justify-between font-mono text-xs text-muted-foreground">
                    <span>
                      {turn.speaker === "TurnAgent"
                        ? "AGENT"
                        : turn.speaker === "TurnCaller"
                          ? "CALLER"
                          : "SYSTEM"}
                    </span>
                    <span>{turn.timestamp}</span>
                  </div>
                  <p className="text-foreground">{turn.text}</p>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {activeCall && activeCall.status === "CallLive" ? (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          <form onSubmit={handleSendReply} className="flex flex-col gap-2">
            <Label htmlFor="bluebox-relay-reply" className="text-xs text-muted-foreground">
              Speak Agent Reply
            </Label>
            <Textarea
              id="bluebox-relay-reply"
              aria-label="Agent relay reply"
              placeholder="Type what Bluebox should speak to the caller…"
              value={relayDraft}
              onChange={(event) => setRelayDraft(event.target.value)}
              rows={2}
            />
            <Button type="submit" size="sm" disabled={relayDraft.trim() === ""}>
              Send Agent Reply
            </Button>
          </form>

          {activeCall.mode === "Rehearsal" ? (
            <form onSubmit={handleSimulateCaller} className="flex items-center gap-2">
              <Input
                aria-label="Simulate caller utterance"
                placeholder="Simulate caller utterance…"
                value={callerDraft}
                onChange={(event) => setCallerDraft(event.target.value)}
                className="text-xs"
              />
              <Button type="submit" size="sm" variant="secondary" disabled={callerDraft.trim() === ""}>
                Caller Says
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

export function CallStagePanel({
  snapshot,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}) {
  const isLocal = runsLocalEngines(snapshot);
  const theirs = useResource(isLocal ? noAccountVoices : accountVoices);
  const activeVoices = snapshot.voice.voices.filter((v) => v.active);
  const ofAccount = theirs?.ok === true ? theirs.gives.voices : [];
  const voiceChoices: readonly VoiceChoice[] = isLocal
    ? (activeVoices.length > 0 ? activeVoices : DEFAULT_LOCAL_VOICES).map(({ voiceId, name }) => ({ voiceId, label: `${name} (${voiceId})` }))
    : ofAccount.length > 0
      ? ofAccount.map(({ voiceId, name, isChosen }) => ({ voiceId, label: isChosen ? `${name} (speaks in your calls)` : name }))
      : [USUAL_VOICE];
  const usualVoiceId = isLocal
    ? (voiceChoices[0]?.voiceId ?? DEFAULT_VOICE_ID)
    : (ofAccount.find(({ isChosen }) => isChosen)?.voiceId ?? voiceChoices[0]?.voiceId ?? USUAL_VOICE.voiceId);
  const named = (voiceId: string) => (isLocal ? voiceId : ofAccount.find((voice) => voice.voiceId === voiceId)?.name);
  const voiceNameOf = (voiceId: string) => `voice ${named(voiceId) ?? "that speaks in your calls"}`;
  const [destinationInput, setDestinationInput] = useState("");
  const [taskInput, setTaskInput] = useState("");
  const [selectedVoiceId, setSelectedVoiceId] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<Call.CallMode>("Rehearsal");
  const [selectedCallId, setSelectedCallId] = useState("");

  const effectiveVoiceId = voiceChoices.some((voice) => voice.voiceId === selectedVoiceId) && selectedVoiceId !== null ? selectedVoiceId : usualVoiceId;

  const orderedCalls = snapshot.call.calls.slice().reverse();
  const activeCall =
    orderedCalls.find((c) => c.callId === selectedCallId) ??
    orderedCalls.find((c) => c.status === "CallLive") ??
    orderedCalls[0];

  const normalizedDestination =
    destinationInput.trim() === "" && selectedMode === "Rehearsal"
      ? REHEARSAL_DEFAULT_DESTINATION
      : normalizePhoneNumber(destinationInput);

  const handlePrepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (normalizedDestination === undefined) return;
    actions.prepareCall({
      destination: normalizedDestination,
      voiceId: effectiveVoiceId,
      mode: selectedMode,
      objective: taskInput.trim(),
    });
  };

  const handleQuickRehearsal = () => {
    actions.prepareCall({
      destination: normalizedDestination ?? REHEARSAL_DEFAULT_DESTINATION,
      voiceId: effectiveVoiceId,
      mode: "Rehearsal",
      objective: taskInput.trim(),
    });
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 lg:col-span-7">
        <Card className="gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Prepare Session</CardTitle>
            <span
              aria-label="CoreAudio lease owner"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-xs",
                snapshot.call.audioLeaseOwner !== ""
                  ? "border-warn bg-secondary text-foreground"
                  : "border-border bg-secondary text-secondary-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  snapshot.call.audioLeaseOwner !== "" ? "bg-warn" : "bg-ok",
                )}
              />
              CoreAudio Lease: {snapshot.call.audioLeaseOwner !== "" ? snapshot.call.audioLeaseOwner : "Free"}
            </span>
          </div>

          <form onSubmit={handlePrepare} className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="bluebox-call-dest" className="text-xs text-muted-foreground">
                  Destination
                </Label>
                <Input
                  id="bluebox-call-dest"
                  aria-label="Call destination"
                  placeholder="+1 (555) 010-0199"
                  value={destinationInput}
                  invalid={destinationInput.trim() !== "" && normalizedDestination === undefined}
                  onChange={(event) => setDestinationInput(event.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex flex-col gap-1">
                <Label htmlFor="bluebox-call-voice" className="text-xs text-muted-foreground">
                  Voice
                </Label>
                <select
                  id="bluebox-call-voice"
                  aria-label="Call voice"
                  data-story='spec/core/home.md, "Story: Pick who speaks for me and see what I have left"'
                  data-quint="whoSpeaks"
                  value={effectiveVoiceId}
                  onChange={(event) => setSelectedVoiceId(event.target.value)}
                  className={cn(
                    "h-11 w-full rounded-md border border-input bg-card px-3 font-mono text-xs text-foreground",
                    focusRing,
                  )}
                >
                  {voiceChoices.map((voice) => (
                    <option key={voice.voiceId} value={voice.voiceId}>
                      {voice.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <Label htmlFor="bluebox-call-task" className="text-xs text-muted-foreground">
                Task
              </Label>
              <Textarea
                id="bluebox-call-task"
                aria-label="Call task"
                placeholder="What should the agent do on this call?"
                value={taskInput}
                maxLength={300}
                onChange={(event) => setTaskInput(event.target.value)}
                rows={2}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label="Call mode" className="flex flex-wrap items-center gap-1.5">
                {CALL_MODES.map((item) => (
                  <button
                    key={item.mode}
                    type="button"
                    aria-pressed={selectedMode === item.mode}
                    onClick={() => setSelectedMode(item.mode)}
                    className={cn(
                      "cursor-pointer rounded-md border px-2.5 py-1 font-mono text-xs transition-colors",
                      focusRing,
                      selectedMode === item.mode
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-secondary text-secondary-foreground hover:border-foreground/40 hover:bg-accent",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="primary" size="sm" disabled={normalizedDestination === undefined}>
                Prepare {selectedMode}
              </Button>
              {selectedMode !== "Rehearsal" ? (
                <Button type="button" variant="outline" size="sm" onClick={handleQuickRehearsal}>
                  Quick Rehearsal
                </Button>
              ) : null}
            </div>
          </form>
        </Card>

        <Card className="gap-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Call Sessions</CardTitle>
            <span className="font-mono text-xs text-muted-foreground">{orderedCalls.length} total</span>
          </div>

          {orderedCalls.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-background px-4 py-6 text-center text-xs text-muted-foreground">
              No calls prepared yet. Use Prepare Rehearsal to practise without touching the phone line.
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {orderedCalls.map((call) => (
                <CallSessionItem
                  key={call.callId}
                  call={call}
                  snapshot={snapshot}
                  voiceName={voiceNameOf(call.voiceId)}
                  isSelected={activeCall?.callId === call.callId}
                  onSelect={setSelectedCallId}
                  actions={actions}
                />
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ChatRelayCard activeCall={activeCall} snapshot={snapshot} actions={actions} />
    </div>
  );
}
