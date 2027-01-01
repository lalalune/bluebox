import { LOCAL_FLAG, defineCommand, parsePortFlag, refuseLocalFlags, type CliContext } from "../runner.ts";

async function askForName(ctx: CliContext): Promise<string> {
  const { createInterface } = await import("node:readline/promises");
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  try {
    ctx.io.writeErr('Your name, please. The other side hears it first: "Hi, I\'m an AI, calling for Dave."\n');
    return await lines.question("Your name: ");
  } finally {
    lines.close();
  }
}

export const callCommand = defineCommand({
  name: "call",
  summary: "Call somebody, practise, look at calls, hang up, or stop everything",
  usage: "bluebox call <rehearse|prepare|dial|live|status|hangup|kill-all> [--data-dir <dir>] [--to <number-or-contact>] [--objective <text>] [--for <your name>] [--voice <id>] [--mode Rehearsal|MacContinuity|Carrier] [--id <callId>] [--confirm] [--dry-run] [--auto-ui] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
    to: { kind: "string", description: "Destination phone number (E.164/NANP) or macOS Contact name (for live)" },
    objective: { kind: "string", description: "Plain-English purpose of the call" },
    "hold-minutes": { kind: "string", description: "How long to wait on hold, 1 to 25 minutes (default 20)" },
    for: { kind: "string", description: "For live: your name. The other side hears it first: \"Hi, I'm an AI, calling for Dave.\" Bluebox remembers it" },
    voice: { kind: "string", short: "v", description: "Id of one of your voices (default: your newest one)" },
    mode: { kind: "string", description: "Call mode: Rehearsal | MacContinuity | Carrier" },
    id: { kind: "string", description: "Call ID (for dial, status, hangup, or prepare). For live: a prepared call, whose number, task, voice and kind are used" },
    "idempotency-key": { kind: "string", description: "Optional idempotency key" },
    "caller-turn": { kind: "string", description: "Simulated caller turn for rehearsal" },
    "llm-url": { kind: "string", description: "Address of your own OpenAI-compatible brain (for call live and rehearse, with --local)" },
    "llm-model": { kind: "string", description: "Name of its model (with --local)" },
    "sip-host": { kind: "string", description: "Direct SIP trunk host (Telnyx, Twilio SIP, VoIP.ms, SignalWire)" },
    "sip-port": { kind: "string", description: "Direct SIP trunk UDP port (default 5060)" },
    "sip-user": { kind: "string", description: "Direct SIP trunk username" },
    "sip-from": { kind: "string", description: "Direct SIP caller ID / From number" },
    "bluebox-url": { kind: "string", description: "Address of the voices on this computer (default http://127.0.0.1:4290, with --local)" },
    monitor: { kind: "string", description: "Optional local monitor speaker device (omitted by default to keep calls silent and avoid AEC echo)" },
    "audible-tap": { kind: "boolean", description: "Keep tapped Phone/FaceTime audio audible on speakers instead of muting locally" },
    output: { kind: "string", description: "Virtual mic device (default BlackHole 2ch)" },
    "dry-run": { kind: "boolean", description: "Try the number, the voice and the first words without calling anybody" },
    "auto-ui": { kind: "boolean", description: "Attempt non-activating AXPress via bluebox-phone-ui for Phone Call/End" },
    local: LOCAL_FLAG,
    confirm: { kind: "boolean", description: "For hangup: you closed the phone line by hand. Bluebox still presses End first, and takes your word only when it cannot see the line itself" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const sub = positionals[0] ?? "status";
    const refused = flags.local ? undefined : refuseLocalFlags(flags, ["llm-url", "llm-model", "bluebox-url"]);
    if (refused !== undefined) return refused;
    if (sub === "live") {
      if (flags.mode !== undefined && flags.mode !== "Carrier" && flags.mode !== "MacContinuity") {
        return {
          ok: false,
          exitCode: 2,
          message: `Invalid --mode "${flags.mode}" for "call live". Use MacContinuity or Carrier.`,
        };
      }
      if (flags["sip-port"] !== undefined) {
        const sipPortCheck = parsePortFlag(flags["sip-port"], 5060, { allowZero: false, flagName: "--sip-port" });
        if (!sipPortCheck.ok) {
          return { ok: false, exitCode: 2, message: sipPortCheck.message };
        }
      }
    }

    const [
      { Call, DEFAULT_VOICE_ID, REHEARSAL_DEFAULT_DESTINATION, isVoiceId },
      { createCallOrchestrator, describeStrandedCall, spendApproval },
      { createLiveCallBrain },
      { Effect },
      { GENERAL_CALL_TASK, approvalDeskOf, createCliTransports, createCliVoiceClient, describeStillRunning, resolveDataDir, withBlueboxStore },
    ] = await Promise.all([
      import("@bluebox/core"),
      import("@bluebox/phone"),
      import("./brain.ts"),
      import("effect"),
      import("../context.ts"),
    ]);

    if (flags.voice !== undefined && !isVoiceId(flags.voice)) {
      return { ok: false, exitCode: 2, message: "A voice name has only letters, digits, - and _." };
    }
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withBlueboxStore(dataDir, async (store) => {
      const approvals = approvalDeskOf(ctx, store);
      const orchestrator = createCallOrchestrator({
        store,
        brain: await createLiveCallBrain({
          dataDir,
          local: flags.local,
          ...(flags["llm-url"] ? { explicitUrl: flags["llm-url"] } : {}),
          ...(flags["llm-model"] ? { explicitModel: flags["llm-model"] } : {}),
        }),
        approvals,
        transports: createCliTransports(dataDir, createCliVoiceClient({ dataDir, local: flags.local })),
      });

      if (sub === "status") {
        const callId = flags.id ?? positionals[1];
        const callState = await Effect.runPromise(store.callMachine.get());
        if (callId) {
          const session = Call.findCall(callState.calls, callId);
          if (session.callId === "") {
            return { ok: false, exitCode: 1, message: `Unknown callId "${callId}"` };
          }
          const record = await Effect.runPromise(store.getCallRecord(callId));
          const turns = await Effect.runPromise(store.listCallTurns(callId));
          return {
            ok: true,
            data: { session, record, turns, audioLeaseOwner: callState.audioLeaseOwner },
            lines: [
              `Call ${session.callId}: ${session.status} (${session.mode} -> ${session.destination}, turns=${String(session.turnCount)})`,
              ...turns.map((t) => `  [${t.speaker}] ${t.text}`),
            ],
          };
        }
        const records = await Effect.runPromise(store.listCalls(50));
        const stranded = await Effect.runPromise(store.listStrandedCalls());
        return {
          ok: true,
          data: { audioLeaseOwner: callState.audioLeaseOwner, calls: callState.calls, records, stranded },
          lines: [
            `Calls (${String(callState.calls.length)}, audioLeaseOwner=${callState.audioLeaseOwner || "none"}):`,
            ...callState.calls.map((c) => `  ${c.callId} [${c.status}] ${c.mode} -> ${c.destination} (turns=${String(c.turnCount)})`),
            ...stranded.map((record) => `  ${record.callId} ${describeStrandedCall(record)}`),
          ],
        };
      }

      if (sub === "rehearse") {
        const destination = flags.to ?? positionals[1] ?? REHEARSAL_DEFAULT_DESTINATION;
        const objective = flags.objective ?? "Rehearse local Bluebox assistant call";
        const callerTurns = flags["caller-turn"] ? [flags["caller-turn"]] : ["Hello, how can I help you today?"];
        const result = await Effect.runPromise(
          orchestrator.rehearseCall({
            ...(flags.id ? { callId: flags.id } : {}),
            ...(flags["idempotency-key"] ? { idempotencyKey: flags["idempotency-key"] } : {}),
            destination,
            voiceId: flags.voice ?? DEFAULT_VOICE_ID,
            objective,
            callerTurns,
          }),
        );
        return {
          ok: true,
          data: result,
          lines: [
            `Rehearsal ${result.session.callId} completed (${String(result.turns.length)} turns, ${String(result.synthesizedBytes)}B synthesized)`,
            ...result.turns.map((t) => `  [${t.speaker}] ${t.text}`),
          ],
        };
      }

      if (sub === "prepare") {
        const destination = flags.to ?? positionals[1] ?? "";
        const objective = flags.objective ?? "Prepared call";
        if (destination === "") {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox call prepare --to <number> --objective <text>" };
        }
        const modeRaw = flags.mode ?? "MacContinuity";
        if (modeRaw !== "Rehearsal" && modeRaw !== "MacContinuity" && modeRaw !== "Carrier") {
          return { ok: false, exitCode: 2, message: `Invalid mode "${modeRaw}". Use Rehearsal, MacContinuity, or Carrier.` };
        }
        const result = await Effect.runPromise(
          orchestrator.prepareCall({
            ...(flags.id ? { callId: flags.id } : {}),
            ...(flags["idempotency-key"] ? { idempotencyKey: flags["idempotency-key"] } : {}),
            destination,
            voiceId: flags.voice ?? DEFAULT_VOICE_ID,
            mode: modeRaw,
            objective,
          }),
        );
        return {
          ok: true,
          data: { ...result, telUri: `tel:${result.session.destination}` },
          lines: [
            `Prepared ${result.session.callId} (${result.session.mode} -> ${result.session.destination}, deduplicated=${String(result.deduplicated)})`,
          ],
        };
      }

      if (sub === "dial") {
        const callId = flags.id ?? positionals[1] ?? "";
        if (callId === "") {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox call dial <callId>" };
        }
        const result = await Effect.runPromise(
          orchestrator.dialCall({ callId }),
        );
        return {
          ok: true,
          data: result,
          lines: [`Dialed ${result.session.callId} (${result.session.status}, mode=${result.session.mode})`],
        };
      }

      if (sub === "live") {
        const [{ runLiveCallCommand, takePreparedCall }, { noteInWords, writeCallNote }, { readHostedAccess }] = await Promise.all([
          import("./call-live.ts"),
          import("../call-note.ts"),
          import("../hosted.ts"),
        ]);
        const destination = flags.to ?? positionals[1];
        if (flags.id !== undefined && [destination, flags.objective, flags.voice, flags.mode].some((given) => given !== undefined)) {
          return {
            ok: false,
            exitCode: 2,
            message: "--id takes the number, task, voice and kind from the prepared call. Leave out --to, --objective, --voice and --mode, or prepare the call again.",
          };
        }
        const prepared = flags.id === undefined ? undefined : takePreparedCall(store, flags.id);
        if (prepared !== undefined && !prepared.ok) {
          return { ok: false, exitCode: 1, message: prepared.message };
        }
        const modeChoice =
          flags.mode === "Carrier" || flags.mode === "MacContinuity" ? flags.mode : undefined;
        const sipPortRes = flags["sip-port"]
          ? parsePortFlag(flags["sip-port"], 5060, { allowZero: false, flagName: "--sip-port" })
          : undefined;
        let placed = "";
        const result = await runLiveCallCommand(
          store,
          {
            to: destination ?? "",
            voiceId: flags.voice ?? DEFAULT_VOICE_ID,
            objective: flags.objective ?? GENERAL_CALL_TASK,
            holdMinutes: Math.floor(Number(flags["hold-minutes"] ?? 0)) || 0,
            blueboxUrl: flags["bluebox-url"] ?? process.env.BLUEBOX_URL ?? "http://127.0.0.1:4290",
            dataDir,
            local: flags.local,
            ...(modeChoice ? { mode: modeChoice } : {}),
            ...(flags["sip-host"] ? { sipHost: flags["sip-host"] } : {}),
            ...(sipPortRes?.ok ? { sipPort: sipPortRes.value } : {}),
            ...(flags["sip-user"] ? { sipUser: flags["sip-user"] } : {}),
            ...(flags["sip-from"] ? { sipFrom: flags["sip-from"] } : {}),
            ...(flags["llm-url"] ? { llmUrl: flags["llm-url"] } : {}),
            ...(flags["llm-model"] ? { llmModel: flags["llm-model"] } : {}),
            dryRun: flags["dry-run"] === true,
            autoUi: flags["auto-ui"] === true,
            audibleTap: flags["audible-tap"] === true,
            ...(flags.monitor ? { monitorDevice: flags.monitor } : {}),
            outputDevice: flags.output ?? "BlackHole 2ch",
            ...(flags.for === undefined ? {} : { callerName: flags.for }),
            ...(process.stdin.isTTY && !ctx.json ? { askForName: () => askForName(ctx) } : {}),
            onPlaced: (callId) => {
              placed = callId;
            },
            ...prepared?.options,
          },
          ctx,
        );
        if (placed === "") return result;
        const note = await writeCallNote({ store, callId: placed, access: () => (flags.local ? undefined : readHostedAccess(dataDir)) });
        if (note === undefined || !result.ok) return result;
        return { ...result, data: { ...(result.data as object), ...note }, lines: [...(result.lines ?? []), `What came out: ${noteInWords(note)}`] };
      }

      if (sub === "hangup") {
        const callId = flags.id ?? positionals[1] ?? "";
        if (callId === "") {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox call hangup <callId> [--confirm]" };
        }
        const hangUp = (hangupConfirmed: boolean) => orchestrator.hangupCall({ callId, hangupConfirmed });
        const result = await Effect.runPromise(
          hangUp(false).pipe(
            Effect.catchTag("HangupRequiredError", (notClosed) =>
              Effect.gen(function* () {
                const record = yield* store.getCallRecord(callId);
                if (!flags.confirm || record === undefined) return yield* notClosed;
                const subject = { action: "line-closed" as const, destination: record.destination, text: "", mode: record.mode };
                const answer = yield* approvals.request(subject);
                if (!answer.approved || !spendApproval(answer.approval, subject)) return yield* notClosed;
                return yield* hangUp(true);
              }),
            ),
          ),
        );
        return {
          ok: true,
          data: result,
          lines: [`Ended ${result.session.callId} (status=${result.session.status})`],
        };
      }

      if (sub === "kill-all") {
        const result = await Effect.runPromise(orchestrator.emergencyKillAll("CLI emergency kill-all"));
        if (result.stillRunning.length > 0) {
          return { ok: false, exitCode: 1, message: describeStillRunning(result.stillRunning), data: result };
        }
        return {
          ok: true,
          data: result,
          lines: [
            `Stopped. ${String(result.killedCallIds.length)} call(s) ended. The next call works at once.`,
          ],
        };
      }

      return { ok: false, exitCode: 2, message: `Unknown call subcommand "${sub}".` };
    });
  },
});
