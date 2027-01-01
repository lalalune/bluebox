import { defineCommand } from "../runner.ts";

export const pairCommand = defineCommand({
  name: "pair",
  summary: "Manage agent pairing sessions (a person approves each one with Touch ID or password) and revocable capability tokens",
  usage: "bluebox pair <start|approve|tokens|revoke> [<id>] [--data-dir <dir>] [--client <name>] [--collect] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
    client: { kind: "string", short: "c", description: "Client name when starting a pairing session" },
    collect: { kind: "boolean", description: "Immediately collect a single-use bearer token after human approval" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const sub = positionals[0] ?? "tokens";
    if (sub !== "start" && sub !== "approve" && sub !== "tokens" && sub !== "revoke") {
      return { ok: false, exitCode: 2, message: `Unknown pair subcommand "${sub}". Expected start, approve, tokens, or revoke.` };
    }

    const [
      { CoreSpec, Pairing, sha256Hex },
      { randomOpaqueToken, randomUserCode, rightsOfPairing },
      { createApprovalDesk, spendApproval },
      { Effect },
      { resolveDataDir, withBlueboxStore },
    ] =
      await Promise.all([
        import("@bluebox/core"),
        import("@bluebox/mcp"),
        import("@bluebox/phone"),
        import("effect"),
        import("../context.ts"),
      ]);

    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withBlueboxStore(dataDir, async (store) => {
      let state = await Effect.runPromise(store.pairingMachine.get());
      const nowSec = Math.floor(Date.now() / 1000);
      if (Pairing.canAdvanceClock(state, nowSec)) {
        state = await Effect.runPromise(store.pairingMachine.send({ type: "advanceClock", nextClock: nowSec }));
      }

      if (sub === "start") {
        const clientName = flags.client?.trim() || positionals[1]?.trim() || "mcp-agent";
        const sessionId = `pair-${randomOpaqueToken(8).slice(0, 12)}`;
        const userCode = randomUserCode();
        state = await Effect.runPromise(
          store.pairingMachine.send({
            type: "startPairing",
            sessionId,
            userCode,
            clientName,
            expiresAt: state.clock + 600,
          }),
        );
        const created = Pairing.findPairing(state.sessions, sessionId);
        return {
          ok: true,
          data: { session: created },
          lines: [
            `Pairing started for ${clientName}: sessionId=${sessionId} userCode=${userCode}`,
            `  Approve locally with: pnpm bluebox pair approve ${sessionId} --collect`,
          ],
        };
      }

      if (sub === "approve") {
        const target = positionals[1] ?? "";
        if (target === "") {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox pair approve <sessionId|userCode> [--collect]" };
        }
        const match = state.sessions.find((s) => s.sessionId === target || s.userCode === target);
        if (!match) {
          return { ok: false, exitCode: 1, message: `Unknown pairing session or code "${target}".` };
        }
        if (!Pairing.canApprovePairing(state, match.sessionId, true)) {
          return { ok: false, exitCode: 1, message: `Pairing session "${match.sessionId}" cannot be approved (status=${match.status}).` };
        }
        const rights = rightsOfPairing(dataDir, match.sessionId);
        if (rights === undefined) {
          return { ok: false, exitCode: 1, message: `The question of "${match.clientName}" is not open any more. Let the agent ask again.` };
        }
        const subject = { action: "pairing" as const, destination: match.sessionId, text: match.clientName, rights };
        const answer = await Effect.runPromise((ctx.makeApprovalDesk ?? createApprovalDesk)(store).request(subject));
        const humanConfirmed = answer.approved && spendApproval(answer.approval, subject);
        if (!humanConfirmed) {
          return {
            ok: false,
            exitCode: 1,
            message: `"${match.clientName}" was not paired. ${answer.approved ? "Stop was pressed again." : answer.detail}`,
          };
        }
        state = await Effect.runPromise(
          store.pairingMachine.send({ type: "approvePairing", sessionId: match.sessionId, humanConfirmed }),
        );
        if (flags.collect) {
          const tokenId = `tok-${randomOpaqueToken(8).slice(0, 12)}`;
          const rawToken = `bbx_${randomOpaqueToken(32)}`;
          const tokenHash = sha256Hex(rawToken);
          const collectEvent = Pairing.parseEvent({
            type: "collectPairing",
            sessionId: match.sessionId,
            tokenId,
            tokenHash,
            secretToken: `sha256:${tokenHash}`,
            tokenExpiresAt: state.clock + Pairing.connectedSeconds,
          });
          if (collectEvent === undefined || collectEvent.type !== "collectPairing") {
            return { ok: false, exitCode: 1, message: `Failed to construct collectPairing event for "${match.sessionId}".` };
          }
          state = await Effect.runPromise(store.pairingMachine.send(collectEvent));
          return {
            ok: true,
            data: {
              session: Pairing.findPairing(state.sessions, match.sessionId),
              token: Pairing.findToken(state.tokens, tokenId),
              bearerToken: rawToken,
            },
            lines: [
              `Approved and collected token ${tokenId} for ${match.clientName}`,
              `  Bearer token (shown once): ${rawToken}`,
            ],
          };
        }
        return {
          ok: true,
          data: { session: Pairing.findPairing(state.sessions, match.sessionId) },
          lines: [`Human approved pairing session ${match.sessionId} (${match.userCode})`],
        };
      }

      if (sub === "tokens") {
        const tokens = state.tokens.map((t) => ({
          ...t,
          usable: CoreSpec.pairingTokenUsable(t.status, t.expiresAt, state.clock),
        }));
        return {
          ok: true,
          data: { clock: state.clock, sessions: state.sessions, tokens },
          lines: [
            `Pairing sessions (${String(state.sessions.length)}), tokens (${String(tokens.length)}):`,
            ...tokens.map((t) => `  ${t.tokenId} [${t.status}] session=${t.sessionId} hash=${t.tokenHash.slice(0, 12)}`),
          ],
        };
      }

      const target = positionals[1] ?? "";
      if (target === "") {
        return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox pair revoke <tokenId|sessionId>" };
      }
      if (Pairing.canRevokeToken(state, target)) {
        state = await Effect.runPromise(store.pairingMachine.send({ type: "revokeToken", tokenId: target }));
        return { ok: true, data: { revokedTokenId: target }, lines: [`Revoked token ${target}`] };
      }
      if (Pairing.canRevokePairing(state, target)) {
        state = await Effect.runPromise(store.pairingMachine.send({ type: "revokePairing", sessionId: target }));
        return { ok: true, data: { revokedSessionId: target }, lines: [`Revoked pairing session ${target}`] };
      }
      return { ok: false, exitCode: 1, message: `No active token or pending pairing session matches "${target}".` };
    });
  },
});
