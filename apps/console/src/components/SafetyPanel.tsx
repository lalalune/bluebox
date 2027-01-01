import { Policy, formatPhoneDisplay, normalizePhoneNumber, type ConsoleSnapshot } from "@bluebox/core";
import { Button, Card, CardTitle, Checkbox, Input, Label, cn } from "@repo/ui";
import { useState, type FormEvent } from "react";
import type { ConsoleActions } from "../useConsole.ts";
import { phoneHint } from "./phone-hint.ts";

function NumberLine({ destination, action, onPress }: { readonly destination: string; readonly action: string; readonly onPress: () => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
      <div className="flex flex-col">
        <span className="font-mono text-xs font-medium text-foreground">{formatPhoneDisplay(destination)}</span>
        <span className="font-mono text-xs text-muted-foreground">{destination}</span>
      </div>
      <Button variant="ghost" size="sm" onClick={onPress}>
        {action}
      </Button>
    </li>
  );
}

function AddressBookCard({ snapshot, actions }: { readonly snapshot: ConsoleSnapshot; readonly actions: ConsoleActions }) {
  const [phoneInput, setPhoneInput] = useState("");
  const normalized = normalizePhoneNumber(phoneInput);
  const canSave = normalized !== undefined && Policy.canSaveNumber(snapshot.policy, normalized);
  const { addressBook, neverAgain } = snapshot.policy;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) return;
    actions.saveNumber(normalized);
    setPhoneInput("");
  };

  return (
    <Card className="gap-4 p-5">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Address Book</CardTitle>
        <span className="font-mono text-xs text-muted-foreground">{addressBook.length} saved</span>
      </div>
      <p className="text-xs text-muted-foreground">People Bluebox has called and those you saved. It never decides whether a call goes out.</p>

      <form onSubmit={save} className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Input
            aria-label="Phone number to save"
            placeholder="+1 (555) 010-0199"
            value={phoneInput}
            invalid={phoneInput.trim() !== "" && normalized === undefined}
            onChange={(event) => setPhoneInput(event.target.value)}
            className="font-mono text-xs"
          />
          <Button type="submit" size="sm" disabled={!canSave}>
            Save
          </Button>
        </div>
        {phoneInput.trim() !== "" && normalized === undefined ? (
          <p className="font-mono text-xs text-muted-foreground">Write the whole number, with the area code.</p>
        ) : null}
      </form>

      {addressBook.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-background px-4 py-5 text-center text-xs text-muted-foreground">Nobody is saved yet.</div>
      ) : (
        <ul className="flex flex-col gap-2">
          {addressBook.map((destination) => (
            <NumberLine key={destination} destination={destination} action="Remove" onPress={() => actions.forgetNumber(destination)} />
          ))}
        </ul>
      )}
      {neverAgain.length === 0 ? null : (
        <>
          <p className="text-xs text-muted-foreground">Said never to call again. Bluebox does not call them.</p>
          <ul aria-label="Said never to call again" className="flex flex-col gap-2">
            {neverAgain.map((destination) => (
              <NumberLine key={destination} destination={destination} action="Allow again" onPress={() => actions.allowCallsAgain(destination)} />
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function PolicyAuditCard({ snapshot }: { readonly snapshot: ConsoleSnapshot }) {
  const recentAudit = snapshot.policy.auditLog.slice().reverse().slice(0, 8);
  const recentConsoleEvents = snapshot.metadata.auditEvents
    .filter((entry) => entry.category === "policy")
    .slice(0, 5);

  return (
    <Card className="gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Policy Audit Log</CardTitle>
        <span className="font-mono text-xs text-muted-foreground">
          {snapshot.policy.auditLog.length} dial evals
        </span>
      </div>

      {recentAudit.length === 0 && recentConsoleEvents.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-background px-4 py-4 text-center text-xs text-muted-foreground">
          Append-only policy audit trail is empty.
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5 font-mono text-xs">
          {recentAudit.map((entry) => (
            <li
              key={`dial-${String(entry.seq)}`}
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-1.5"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn("size-1.5 shrink-0 rounded-full", entry.permitted ? "bg-ok" : "bg-destructive")}
                />
                <span className="text-muted-foreground">#{entry.seq}</span>
                <span className="truncate text-foreground">
                  {entry.actionKind} {formatPhoneDisplay(entry.destination)}
                </span>
              </span>
              <span className={entry.permitted ? "text-ok" : "text-destructive"}>
                {entry.permitted ? "PERMITTED" : "BLOCKED"}
              </span>
            </li>
          ))}
          {recentConsoleEvents.map((event) => (
            <li
              key={event.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary/40 px-3 py-1.5"
            >
              <span className="truncate text-foreground">{event.summary}</span>
              <span className="shrink-0 text-muted-foreground">{event.timestamp}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function SafetyPanel({
  snapshot,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly actions: ConsoleActions;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-3.5 lg:col-span-6">
        <Card className="gap-3 p-4">
          <CardTitle>Before and During a Call</CardTitle>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5">
            <Label htmlFor="bluebox-asks-first" className="cursor-pointer">
              <Checkbox id="bluebox-asks-first" checked={snapshot.policy.asksFirst} onCheckedChange={(checked) => actions.setAsksFirst(checked === true)} />
              <span>Ask me before each call</span>
            </Label>
            <span className="font-mono text-xs text-muted-foreground">{snapshot.policy.asksFirst ? "ON" : "OFF"}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5">
            <span className="text-xs text-muted-foreground">Hangs up every call and calls nobody who was still to come. The next call works at once.</span>
            <Button variant="destructive" size="sm" onClick={actions.stopEverything}>
              Stop everything
            </Button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5">
            <Label htmlFor="bluebox-require-disclosure" className="cursor-pointer">
              <Checkbox
                id="bluebox-require-disclosure"
                checked={snapshot.policy.requireDisclosure}
                onCheckedChange={(checked) => {
                  const next = checked === true;
                  if (Policy.canSetRequireDisclosure(snapshot.policy, next)) {
                    actions.setRequireDisclosure(next);
                  }
                }}
              />
              <span>Say the AI sentence in practice calls, too</span>
            </Label>
            <span className="font-mono text-xs text-muted-foreground">
              {snapshot.policy.requireDisclosure ? "ON" : "OFF"}
            </span>
          </div>
        </Card>
      </div>

      <div className="flex flex-col gap-3.5 lg:col-span-6">
        <AddressBookCard snapshot={snapshot} actions={actions} />
        <PolicyAuditCard snapshot={snapshot} />
      </div>
    </div>
  );
}
