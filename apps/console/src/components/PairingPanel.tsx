import { CoreSpec, Pairing, type ConsoleSnapshot, type IssuedToken } from "@bluebox/core";
import { Alert, Button, Card, CardTitle, Field, Input, cn } from "@repo/ui";
import { useState, type FormEvent } from "react";
import type { ConsoleActions } from "../useConsole.ts";
import { CopyButton } from "./CopyButton.tsx";

function pairingStatusLabel(status: Pairing.PairingStatus): string {
  switch (status) {
    case "PairPending":
      return "Pending Human";
    case "PairApproved":
      return "Human Approved";
    case "PairCollected":
      return "Collected";
    case "PairExpired":
      return "Expired";
    case "PairRevoked":
      return "Revoked";
  }
}

export function PairingPanel({
  snapshot,
  nodeOrigin,
  issuedToken,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly nodeOrigin: string;
  readonly issuedToken: IssuedToken | undefined;
  readonly actions: ConsoleActions;
}) {
  const [clientName, setClientName] = useState("");
  const mcpUrl = `${nodeOrigin.replace(/\/+$/, "")}/mcp`;

  const handleStartPairing = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (clientName.trim() === "") return;
    actions.startPairing(clientName.trim());
    setClientName("");
  };

  const orderedSessions = snapshot.pairing.sessions.slice().reverse();
  const orderedTokens = snapshot.pairing.tokens.slice().reverse();

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="gap-4 p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Human-Only Pairing Approvals</CardTitle>
            <span className="font-mono text-xs text-muted-foreground">Agents Never Self-Approve</span>
          </div>

          <form onSubmit={handleStartPairing}>
            <Field label="Agent Client Name">
              {(control) => (
                <div className="flex items-center gap-2">
                  <Input
                    {...control}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="mcp-client"
                    value={clientName}
                    onChange={(event) => setClientName(event.target.value)}
                  />
                  <Button type="submit" size="sm" variant="secondary" disabled={clientName.trim() === ""}>
                    Request Code
                  </Button>
                </div>
              )}
            </Field>
          </form>

          {orderedSessions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-background px-4 py-6 text-center text-xs text-muted-foreground">
              No pending agent pairing requests. Launch an agent above or initiate a local pairing request.
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {orderedSessions.map((session) => {
                const canApprove = Pairing.canApprovePairing(snapshot.pairing, session.sessionId, true);
                const canCollect = Pairing.canCollectPairing(
                  snapshot.pairing,
                  session.sessionId,
                  `preview-tok-${session.sessionId}`,
                  "preview-hash",
                  snapshot.pairing.clock + 10,
                );
                const canRevoke = Pairing.canRevokePairing(snapshot.pairing, session.sessionId);
                const rights = snapshot.metadata.pairingRights[session.sessionId] ?? [];

                return (
                  <li
                    key={session.sessionId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-3"
                  >
                    <div className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-2 font-mono text-xs font-semibold text-foreground">
                        <span>{session.userCode}</span>
                        <span className="font-sans font-normal text-muted-foreground">{session.clientName}</span>
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {pairingStatusLabel(session.status)} · expires T+{session.expiresAt}
                      </span>
                      {rights.length > 0 ? (
                        <span className="text-xs text-foreground">If you connect it, it may: {rights.join("; ").toLowerCase()}.</span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {canApprove ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => actions.approvePairing(session.sessionId)}
                        >
                          Connect
                        </Button>
                      ) : null}
                      {canCollect ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => actions.collectPairing(session.sessionId)}
                        >
                          Issue Token
                        </Button>
                      ) : null}
                      {canRevoke ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => actions.revokePairing(session.sessionId)}
                        >
                          Revoke
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="gap-4 p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Capability Tokens</CardTitle>
            <span className="font-mono text-xs text-muted-foreground">
              {snapshot.pairing.tokens.filter((t) => t.status === "TokenActive").length} active
            </span>
          </div>

          {issuedToken ? (
            <Alert variant="ok">
              <span className="flex flex-col gap-2">
                <span>Token {issuedToken.tokenId}, shown once. Copy it to your agent now:</span>
                <code className="font-mono text-xs break-all">{issuedToken.bearerToken}</code>
                <span className="flex items-center gap-2">
                  <CopyButton text={issuedToken.bearerToken} ariaLabel="Copy bearer token" variant="primary" />
                  <Button size="sm" variant="ghost" onClick={actions.hideIssuedToken}>
                    Done
                  </Button>
                </span>
              </span>
            </Alert>
          ) : null}

          {orderedTokens.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-background px-4 py-6 text-center text-xs text-muted-foreground">
              No capability tokens issued. Bluebox shows a token once when it is issued and keeps only its SHA-256 hash.
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {orderedTokens.map((token) => {
                const usable = CoreSpec.pairingTokenUsable(
                  token.status,
                  token.expiresAt,
                  snapshot.pairing.clock,
                );
                const canRevoke = Pairing.canRevokeToken(snapshot.pairing, token.tokenId);
                return (
                  <li
                    key={token.tokenId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-2 font-mono text-xs font-medium text-foreground">
                        <span
                          aria-hidden="true"
                          className={cn("size-2 rounded-full", usable ? "bg-ok" : "bg-muted-foreground")}
                        />
                        {token.tokenId}
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        sha256:{token.tokenHash.slice(0, 16)} · {token.status.replace("Token", "")}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={!canRevoke}
                      onClick={() => actions.revokeToken(token.tokenId)}
                    >
                      Revoke
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card className="gap-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Ecosystem Integrations</CardTitle>
          <span className="font-mono text-xs text-muted-foreground">Open Standards · Local Loopback</span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-background p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">ElizaOS v4</span>
              <span className="font-mono text-xs text-muted-foreground">
                {snapshot.metadata.integrations.elizaPlugin}
              </span>
            </div>
            <code className="font-mono text-xs text-muted-foreground">@elizaos/plugin-bluebox</code>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-background p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">MCP Server</span>
              <span className="font-mono text-xs text-info">
                {snapshot.metadata.integrations.mcpTransport === "stdio+http" ? "stdio + OAuth 2.1" : "stdio"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <code className="truncate font-mono text-xs text-muted-foreground">{mcpUrl}</code>
              <CopyButton text={mcpUrl} ariaLabel="Copy MCP endpoint URL" variant="subtle" />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-background p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">Agent Skill</span>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 font-mono text-xs",
                  snapshot.metadata.integrations.agentSkill === "connected"
                    ? "text-ok"
                    : "text-muted-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    snapshot.metadata.integrations.agentSkill === "connected"
                      ? "bg-ok"
                      : "bg-muted-foreground",
                  )}
                />
                {snapshot.metadata.integrations.agentSkill}
              </span>
            </div>
            <span className="font-mono text-xs text-muted-foreground">/SKILL.md · CRM &amp; agent workflows</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
