import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { HostedCall } from "../hosted-call.ts";
import type { BridgeEvent } from "../hosted-mac.ts";
import type { HostedAccess } from "../hosted.ts";
import { LOCAL_FLAG, defineCommand, parseNumericFlag, refuseLocalFlags, envForTheBridge, withoutHostedKey, type CliContext, type CommandResult } from "../runner.ts";
import { discoverLiveBrain, generateBrainReply, validateBrainUrl, type ChatTurnMessage } from "./brain.ts";

interface DuplexEvent extends BridgeEvent {
  readonly ttsLatencyMs?: number;
}

interface VoiceTurnPayload {
  readonly ok?: boolean;
  readonly error?: string;
  readonly voice?: string;
  readonly model?: string;
  readonly ttsLatencyMs?: number;
  readonly ttsEngine?: string;
  readonly speechMs?: number;
  readonly timedOut?: boolean;
  readonly heard?: string;
  readonly sttLatencyMs?: number;
  readonly sttEngine?: string;
  readonly vad?: { readonly threshold?: number; readonly peakBand?: number };
}

interface SingleTurnOptions {
  readonly dataDirFlag?: string;
  readonly voiceId: string;
  readonly modelId: string;
  readonly voiceUrl: string;
  readonly sayText: string;
  readonly shouldListen: boolean;
  readonly waitTimeoutSec: number;
  readonly silenceMs: number;
  readonly maxSpeechSec: number;
  readonly noChime: boolean;
  readonly inputFlag?: string;
  readonly outputFlag?: string;
  readonly access: HostedAccess | undefined;
  readonly dryRun: boolean;
}

interface ContinuousTalkOptions {
  readonly dataDirFlag?: string;
  readonly cmdTemplate: string;
  readonly voiceId: string;
  readonly systemPrompt: string;
  readonly llmUrl?: string;
  readonly llmModel?: string;
  readonly blueboxUrl: string;
  readonly inputDevice: string;
  readonly outputDevice: string;
  readonly access: HostedAccess | undefined;
  readonly dryRun: boolean;
}

const MAX_TALK_HISTORY_TURNS = 24;
const DEFAULT_VOICE_URL = "http://127.0.0.1:4291";
const DEFAULT_VOICE_MODEL = "kokoro";
const DEFAULT_WAIT_TIMEOUT_SEC = 25;
const DEFAULT_SILENCE_MS = 1750;
const DEFAULT_MAX_SPEECH_SEC = 20;

async function parseLastJsonObject(stdout: string): Promise<VoiceTurnPayload | undefined> {
  const { tryParseJsonRecord } = await import("@bluebox/core");
  for (const line of stdout.split("\n").reverse()) {
    const parsed = tryParseJsonRecord(line);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function runVoiceTurnHelper(options: {
  readonly pythonBin: string;
  readonly scriptPath: string;
  readonly args: readonly string[];
  readonly timeoutMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
}): Promise<{
  readonly ok: boolean;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly errorMessage?: string;
}> {
  return new Promise((resolve) => {
    execFile(
      options.pythonBin,
      [options.scriptPath, ...options.args],
      {
        encoding: "utf8",
        timeout: options.timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        signal: options.signal,
        env: options.env,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ ok: true, exitCode: 0, stdout, stderr, timedOut: false });
          return;
        }
        const execErr = err as Error & { readonly code?: string | number; readonly killed?: boolean };
        const numericCode = typeof execErr.code === "number" ? execErr.code : 1;
        const timedOut =
          execErr.code === "ETIMEDOUT" || (execErr.killed === true && !options.signal.aborted);
        resolve({
          ok: false,
          exitCode: numericCode === 2 ? 2 : 1,
          stdout: typeof stdout === "string" ? stdout : "",
          stderr: typeof stderr === "string" ? stderr : "",
          timedOut,
          errorMessage: err.message,
        });
      },
    );
  });
}

function splitCommandString(raw: string): readonly string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] ?? "";
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (escaped || quote !== null) {
    throw new Error("Unterminated quote or escape in --cmd value.");
  }
  if (current !== "") tokens.push(current);
  return tokens;
}

function runCliAgentCommand(
  cmdTemplate: string,
  prompt: string,
  signal: AbortSignal,
): Promise<{ readonly spoken: string; readonly latencyMs: number }> {
  const started = performance.now();
  const parts = splitCommandString(cmdTemplate);
  const bin = parts[0] ?? "";
  const baseArgs = parts.slice(1);
  if (bin === "") {
    return Promise.reject(new Error("Empty --cmd value"));
  }
  const hasPlaceholder = baseArgs.some((arg) => arg.includes("{prompt}"));
  const finalArgs = hasPlaceholder ? baseArgs.map((arg) => arg.replaceAll("{prompt}", prompt)) : [...baseArgs, prompt];

  return new Promise((resolve, reject) => {
    execFile(
      bin,
      finalArgs,
      { encoding: "utf8", timeout: 45_000, maxBuffer: 1024 * 1024, signal, env: withoutHostedKey() },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr.trim() || err.message));
          return;
        }
        const cleaned = stdout
          .replace(/```[\s\S]*?```/g, "")
          .replace(/[*_`~#]/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 360);
        resolve({
          spoken: cleaned,
          latencyMs: Math.round(performance.now() - started),
        });
      },
    );
  });
}

async function runSingleTurnVoiceMode(options: SingleTurnOptions, ctx: CliContext): Promise<CommandResult> {
  const inputDevice = options.inputFlag?.trim() || "system-default";
  const outputDevice = options.outputFlag?.trim() || "system-default";

  const [{ inspectVoiceEnvironment }, { resolveDataDir }] = await Promise.all([
    import("@bluebox/voice"),
    import("../context.ts"),
  ]);
  const dataDir = resolveDataDir(options.dataDirFlag, ctx.cwd);
  const env = inspectVoiceEnvironment(dataDir);
  const envPythonOverride = process.env.BLUEBOX_VOICE_PYTHON?.trim();
  const pythonBin =
    envPythonOverride && envPythonOverride !== ""
      ? envPythonOverride
      : fs.existsSync(env.venvPython)
        ? env.venvPython
        : "python3";
  const siblingScript = path.join(path.dirname(env.duplexScript), "bluebox_voice_turn.py");
  const fallbackScript = path.resolve(ctx.rootDir, "packages/voice/native/bluebox_voice_turn.py");
  const turnScript = fs.existsSync(siblingScript) ? siblingScript : fallbackScript;
  const scriptExists = fs.existsSync(turnScript);

  if (options.dryRun) {
    const actions = [
      ...(options.sayText !== "" ? ["say"] : []),
      ...(options.shouldListen ? ["listen"] : []),
    ].join(" + ");
    return {
      ok: true,
      data: {
        dryRun: true,
        mode: "once",
        voice: options.voiceId,
        voiceId: options.voiceId,
        model: options.modelId,
        say: options.sayText,
        listen: options.shouldListen,
        voiceUrl: options.voiceUrl,
        waitTimeoutSec: options.waitTimeoutSec,
        silenceMs: options.silenceMs,
        maxSpeechSec: options.maxSpeechSec,
        chime: !options.noChime,
        inputDevice,
        outputDevice,
        pythonBin,
        script: turnScript,
        scriptExists,
      },
      lines: [
        `Bluebox single-turn Voice Mode ready [voice=${options.voiceId}${options.access === undefined ? `, model=${options.modelId}` : ""}]`,
        `  Action: ${actions}`,
        `  Voice:  ${options.voiceUrl}`,
        `  Audio:  in="${inputDevice}" -> out="${outputDevice}"`,
        `  Script: ${turnScript}`,
      ],
    };
  }

  if (!scriptExists) {
    return {
      ok: false,
      exitCode: 1,
      message: `Missing voice turn helper script: ${turnScript}`,
    };
  }

  const { access } = options;
  let { voiceId } = options;
  if (access !== undefined) {
    const [{ openHostedTalk }, { readPickedVoice }, { toErrorMessage }] = await Promise.all([import("../hosted-call.ts"), import("../hosted.ts"), import("@bluebox/core")]);
    try {
      const hosted = await openHostedTalk(access, voiceId, readPickedVoice(dataDir));
      voiceId = hosted.voiceId;
      hosted.close();
    } catch (cause: unknown) {
      return { ok: false, exitCode: 1, message: toErrorMessage(cause) };
    }
  }

  const keyName = access === undefined ? "BLUEBOX_API_KEY" : "BLUEBOX_KEY";
  const scriptArgs: string[] = [
    "--voice",
    voiceId,
    ...(access === undefined ? ["--model", options.modelId] : ["--hosted"]),
    "--voice-url",
    options.voiceUrl,
    "--wait-timeout",
    String(options.waitTimeoutSec),
    "--silence-ms",
    String(options.silenceMs),
    "--max-speech-sec",
    String(options.maxSpeechSec),
    "--api-key-env",
    keyName,
  ];
  if (options.sayText !== "") {
    scriptArgs.push("--say", options.sayText);
  }
  if (options.shouldListen) {
    scriptArgs.push("--listen");
  }
  if (options.inputFlag?.trim()) {
    scriptArgs.push("--input", options.inputFlag.trim());
  }
  if (options.outputFlag?.trim()) {
    scriptArgs.push("--output", options.outputFlag.trim());
  }
  if (options.noChime) {
    scriptArgs.push("--no-chime");
  }

  const abortController = new AbortController();
  const onSignal = () => {
    abortController.abort();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  const timeoutMs = Math.round(
    ((options.sayText !== "" ? 35 : 0) +
      (options.shouldListen ? options.waitTimeoutSec + options.maxSpeechSec + 35 : 25)) *
      1000,
  );
  let execResult;
  try {
    execResult = await runVoiceTurnHelper({
      pythonBin,
      scriptPath: turnScript,
      args: scriptArgs,
      timeoutMs,
      env: access === undefined ? withoutHostedKey() : { ...process.env, BLUEBOX_KEY: access.key },
      signal: abortController.signal,
    });
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  const apiKey = access?.key ?? process.env.BLUEBOX_API_KEY?.trim();
  const scrub = (raw: string): string =>
    apiKey && apiKey !== "" ? raw.replaceAll(apiKey, "[REDACTED]") : raw;
  const parsed = await parseLastJsonObject(execResult.stdout);

  if (!execResult.ok) {
    if (parsed && typeof parsed.error === "string" && parsed.error.trim() !== "") {
      return {
        ok: false,
        exitCode: execResult.exitCode,
        message: scrub(parsed.error),
        data: parsed,
      };
    }
    if (execResult.timedOut) {
      return {
        ok: false,
        exitCode: 1,
        message: `Voice turn timed out after ${String(Math.round(timeoutMs / 1000))}s.`,
      };
    }
    return {
      ok: false,
      exitCode: execResult.exitCode,
      message: scrub(execResult.stderr.trim() || execResult.errorMessage || "Voice turn helper failed."),
    };
  }

  if (!parsed || parsed.ok === false) {
    return {
      ok: false,
      exitCode: 1,
      message: scrub(
        typeof parsed?.error === "string" && parsed.error.trim() !== ""
          ? parsed.error
          : "Voice turn helper returned invalid JSON output.",
      ),
      ...(parsed ? { data: parsed } : {}),
    };
  }

  const lines: string[] = [];
  if (typeof parsed.ttsLatencyMs === "number") {
    lines.push(
      `Spoke (${String(parsed.ttsLatencyMs)}ms, voice=${parsed.voice ?? voiceId}, model=${parsed.ttsEngine ?? options.modelId}).`,
    );
    if (access === undefined && options.modelId.startsWith("kokoro") && parsed.ttsEngine?.startsWith("paradee")) {
      lines.push('Kokoro is not installed here, so Paradee-8M spoke. Run "pnpm bluebox doctor --local" to see what is missing.');
    }
  }
  if (options.shouldListen) {
    if (parsed.timedOut === true) {
      lines.push("Listening timed out (no speech detected).");
    } else {
      lines.push(
        `Heard (${String(parsed.sttLatencyMs ?? 0)}ms, ${parsed.sttEngine ?? "unknown"}): ${parsed.heard ?? ""}`,
      );
    }
  }
  return {
    ok: true,
    data: parsed,
    lines: lines.length > 0 ? lines : ["Voice turn complete."],
  };
}

async function runContinuousVoiceMode(options: ContinuousTalkOptions, ctx: CliContext): Promise<CommandResult> {
  if (options.cmdTemplate !== "") {
    try {
      splitCommandString(options.cmdTemplate);
    } catch (err: unknown) {
      return { ok: false, exitCode: 2, message: err instanceof Error ? err.message : String(err) };
    }
  }

  const { access } = options;
  const discovery = options.cmdTemplate
    ? undefined
    : access !== undefined
      ? { selected: (await import("../hosted-call.ts")).describeHostedBrain(access.address) }
    : await discoverLiveBrain({
        ...(options.llmUrl ? { explicitUrl: options.llmUrl } : {}),
        ...(options.llmModel ? { explicitModel: options.llmModel } : {}),
      });

  const targetLabel = options.cmdTemplate
    ? `CLI (${options.cmdTemplate})`
    : `${discovery?.selected.label ?? "Brain"} (${discovery?.selected.model ?? "auto"})`;

  if (options.dryRun) {
    return {
      ok: true,
      data: {
        dryRun: true,
        mode: options.cmdTemplate ? "cli" : discovery?.selected.kind ?? "chat-relay",
        target: targetLabel,
        voiceId: options.voiceId,
        inputDevice: options.inputDevice,
        outputDevice: options.outputDevice,
        blueboxUrl: access?.address ?? options.blueboxUrl,
      },
      lines: [
        `Bluebox Voice Mode ready -> ${targetLabel}`,
        `  Voice:  ${options.voiceId}`,
        `  Audio:  in="${options.inputDevice}" -> out="${options.outputDevice}"`,
      ],
    };
  }

  const [{ inspectVoiceEnvironment }, { SOUND_BRIDGE_MISSING, resolveDataDir }, { Duration, Effect }, { toErrorMessage }, { openHostedTalk }, { createBridgeVoice }, { isRefusal, readPickedVoice }] =
    await Promise.all([
      import("@bluebox/voice"),
      import("../context.ts"),
      import("effect"),
      import("@bluebox/core"),
      import("../hosted-call.ts"),
      import("../hosted-mac.ts"),
      import("../hosted.ts"),
    ]);
  const dataDir = resolveDataDir(options.dataDirFlag, ctx.cwd);
  const env = inspectVoiceEnvironment(dataDir);
  const pythonBin = process.env.BLUEBOX_VOICE_PYTHON ?? env.venvPython;
  if (!fs.existsSync(pythonBin) || !fs.existsSync(env.duplexScript)) {
    return {
      ok: false,
      exitCode: 1,
      message: SOUND_BRIDGE_MISSING,
    };
  }

  const logLine = (line: string) => {
    if (ctx.json) {
      ctx.io.writeErr(line);
    } else {
      ctx.io.writeOut(line);
    }
  };

  let hosted: HostedCall | undefined;
  try {
    hosted = access === undefined ? undefined : await openHostedTalk(access, options.voiceId, readPickedVoice(dataDir));
  } catch (cause: unknown) {
    return { ok: false, exitCode: 1, message: toErrorMessage(cause) };
  }
  const voiceId = hosted?.voiceId ?? options.voiceId;

  logLine(`[bluebox] Live Voice Mode started -> ${targetLabel} [voice=${voiceId}] (Ctrl-C to stop)\n`);

  const duplex = spawn(
    pythonBin,
    [
      env.duplexScript,
      "duplex",
      ...(hosted === undefined ? ["--bluebox-url", options.blueboxUrl, "--stt-model", "phonon-2", "--voice", voiceId] : ["--bridge"]),
      "--input-device",
      options.inputDevice,
      "--output-device",
      options.outputDevice,
      "--silence-hold-ms",
      "550",
      "--voiced-threshold",
      "0.012",
    ],
    { stdio: ["pipe", "pipe", "pipe"], env: envForTheBridge(dataDir) },
  );
  duplex.stdin?.on("error", () => undefined);

  const exitPromise = new Promise<void>((resolve) => {
    duplex.once("error", (err) => {
      ctx.io.writeErr(`[bluebox] Duplex process error: ${err.message}\n`);
      resolve();
    });
    duplex.once("close", () => resolve());
  });

  const writeToDuplex = (payload: Record<string, unknown>) => {
    if (duplex.exitCode !== null || !duplex.stdin || duplex.stdin.destroyed || !duplex.stdin.writable) {
      return;
    }
    try {
      duplex.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch {
      return;
    }
  };

  const cmdAbort = new AbortController();
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    cmdAbort.abort();
    hosted?.close();
    logLine("[bluebox] Stopping Voice Mode...\n");
    if (duplex.exitCode === null) {
      writeToDuplex({ type: "stop" });
      void Effect.runPromise(Effect.sleep(Duration.millis(1500)))
        .then(() => {
          if (duplex.exitCode === null) {
            duplex.kill("SIGTERM");
          }
          return Effect.runPromise(Effect.sleep(Duration.millis(1500)));
        })
        .then(() => {
          if (duplex.exitCode === null) {
            duplex.kill("SIGKILL");
          }
        })
        .catch(() => undefined);
    }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  const history: ChatTurnMessage[] = [];
  let busy = false;
  let turns = 0;
  let refusal = "";
  let rl: ReturnType<typeof createInterface> | undefined;

  duplex.stderr?.on("data", (chunk: Buffer) => {
    ctx.io.writeErr(`[duplex] ${chunk.toString("utf8")}`);
  });

  const onTrouble = (cause: unknown) => {
    if (shuttingDown) return;
    ctx.io.writeErr(`[bluebox] ${toErrorMessage(cause)}\n`);
    if (!isRefusal(cause)) return;
    refusal = toErrorMessage(cause);
    shutdown();
  };
  const bridge =
    hosted === undefined
      ? undefined
      : createBridgeVoice({
          hosted,
          send: writeToDuplex,
          onHeard: (event) => onEvent(event),
          onTrouble,
          onFirstSound: (ms) => logLine(`[bluebox] First sound ${String(ms)} ms after your last word\n`),
        });
  const speak = (text: string) => {
    if (bridge === undefined) writeToDuplex({ type: "speak", text, voiceId });
    else bridge.speak(text);
  };

  const onEvent = (evt: DuplexEvent) => {
    if (evt.type === "ready") {
      logLine(`[bluebox] Listening on "${options.inputDevice}" -> speaking on "${options.outputDevice}"...\n`);
      return;
    }
    if (evt.type === "spoke") {
      logLine(`[VOICE] (${String(evt.ttsLatencyMs ?? 0)}ms) ${evt.text ?? ""}\n`);
      return;
    }
    if (evt.type === "heard" && typeof evt.text === "string") {
      const heard = evt.text.trim();
      if (heard.replace(/[^a-zA-Z0-9]/g, "").length < 2 || busy || shuttingDown) return;
      busy = true;
      turns += 1;
      logLine(`[YOU] (${String(evt.sttLatencyMs ?? 0)}ms) ${heard}\n`);

      const ask = async (): Promise<{ readonly spoken: string; readonly latencyMs: number; readonly isSpoken?: boolean }> => {
        if (options.cmdTemplate) return runCliAgentCommand(options.cmdTemplate, heard, cmdAbort.signal);
        if (discovery === undefined || discovery.selected.kind === "chat-relay") return { spoken: "", latencyMs: 0 };
        const remember = (role: "user" | "assistant", content: string) => {
          history.push({ role, content });
          history.splice(0, Math.max(0, history.length - MAX_TALK_HISTORY_TURNS));
        };
        remember("user", heard);
        const lately = history.slice(-14);
        const reply =
          hosted === undefined
            ? await generateBrainReply(discovery.selected, options.systemPrompt, lately)
            : await hosted.answer(options.systemPrompt, lately, (sentence) => {
                if (!shuttingDown) speak(sentence);
              });
        if (reply.spoken) remember("assistant", reply.spoken);
        return { ...reply, isSpoken: hosted !== undefined };
      };

      void ask()
        .then(({ spoken, latencyMs, isSpoken = false }) => {
          if (spoken !== "" && !shuttingDown) {
            turns += 1;
            logLine(`[REPLY] (${String(latencyMs)}ms) ${spoken}\n`);
            if (!isSpoken) speak(spoken);
          }
        })
        .catch((err: unknown) => {
          if (hosted !== undefined) onTrouble(err);
          else if (!shuttingDown) ctx.io.writeErr(`[bluebox] Voice Mode error: ${String(err)}\n`);
        })
        .finally(() => {
          busy = false;
        });
    }
  };

  if (duplex.stdout) {
    rl = createInterface({ input: duplex.stdout });
    rl.on("line", (line) => {
      let evt: DuplexEvent;
      try {
        evt = JSON.parse(line) as DuplexEvent;
      } catch {
        return;
      }
      if (bridge?.take(evt) !== true) onEvent(evt);
    });
  }

  try {
    await exitPromise;
  } finally {
    cmdAbort.abort();
    hosted?.close();
    rl?.close();
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
  }

  if (refusal !== "") return { ok: false, exitCode: 1, message: refusal };
  return {
    ok: true,
    data: { target: targetLabel, voiceId, turns },
    lines: [`Voice Mode ended (${String(turns)} turns).`],
  };
}

export const talkCommand = defineCommand({
  name: "talk",
  summary: "Talk with Bluebox by voice on this computer (one turn with --once for an agent in its chat, or hands-free, also with --cmd)",
  usage:
    'bluebox talk [--once] [--say <text>] [--listen] [--wait-timeout <sec>] [--silence-ms <ms>] [--max-speech-sec <sec>] [--no-chime] [--cmd "claude -p"|"codex exec"] [--voice <id>] [--input <mic>] [--output <speaker>] [--dry-run] [--local] [--json]',
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
    once: { kind: "boolean", description: "Run one speak/listen voice turn for in-chat agent control" },
    say: { kind: "string", description: "Speak a short reply in single-turn mode" },
    listen: { kind: "boolean", description: "Listen for one user utterance and write it down" },
    model: { kind: "string", short: "m", description: "Model of the voices on this computer for single-turn mode (default kokoro, with --local)" },
    "voice-url": { kind: "string", description: "Address of the voices on this computer for single-turn mode (default http://127.0.0.1:4291, with --local)" },
    "wait-timeout": { kind: "string", description: "Seconds to wait for speech start in single-turn mode (default 25)" },
    "silence-ms": { kind: "string", description: "Trailing silence in ms to end utterance (default 1750)" },
    "max-speech-sec": { kind: "string", description: "Maximum single utterance duration in seconds (default 20)" },
    "no-chime": { kind: "boolean", description: "Disable open/close listening chimes in single-turn mode" },
    cmd: { kind: "string", description: 'External CLI command to drive voice mode (e.g. "claude -p" or "codex exec")' },
    voice: { kind: "string", short: "v", description: "Id of one of your voices (default: your newest one)" },
    system: { kind: "string", description: "Optional system prompt for live voice chat" },
    "llm-url": { kind: "string", description: "Address of your own OpenAI-compatible brain (with --local)" },
    "llm-model": { kind: "string", description: "Name of its model (with --local)" },
    "bluebox-url": { kind: "string", description: "Address of the voices on this computer for hands-free talk (default http://127.0.0.1:4290, with --local)" },
    input: { kind: "string", description: "CoreAudio mic device (default: the one the Mac uses now)" },
    output: { kind: "string", description: "CoreAudio speaker device (default: the one the Mac uses now)" },
    "dry-run": { kind: "boolean", description: "Inspect resolved voice & target without opening microphone" },
    local: LOCAL_FLAG,
  },
  run: async ({ flags }, ctx) => {
    const refused = flags.local ? undefined : refuseLocalFlags(flags, ["model", "voice-url", "llm-url", "llm-model", "bluebox-url"]);
    if (refused !== undefined) return refused;
    const voiceId = flags.voice?.trim() || "af_heart";
    const modelId = flags.model?.trim() || DEFAULT_VOICE_MODEL;
    const blueboxUrl = flags["bluebox-url"] ?? process.env.BLUEBOX_URL ?? "http://127.0.0.1:4290";
    const voiceUrlRaw = flags["voice-url"] ?? process.env.BLUEBOX_VOICE_URL ?? DEFAULT_VOICE_URL;
    const cmdTemplate = flags.cmd?.trim() || "";
    const singleTurn = flags.once === true || flags.say !== undefined || flags.listen === true;

    const waitTimeoutCheck = parseNumericFlag(flags["wait-timeout"], DEFAULT_WAIT_TIMEOUT_SEC, {
      flagName: "--wait-timeout",
      min: 0.5,
      max: 300,
    });
    if (!waitTimeoutCheck.ok) {
      return { ok: false, exitCode: 2, message: waitTimeoutCheck.message };
    }
    const silenceMsCheck = parseNumericFlag(flags["silence-ms"], DEFAULT_SILENCE_MS, {
      flagName: "--silence-ms",
      min: 100,
      max: 30000,
      integer: true,
    });
    if (!silenceMsCheck.ok) {
      return { ok: false, exitCode: 2, message: silenceMsCheck.message };
    }
    const maxSpeechCheck = parseNumericFlag(flags["max-speech-sec"], DEFAULT_MAX_SPEECH_SEC, {
      flagName: "--max-speech-sec",
      min: 1,
      max: 300,
    });
    if (!maxSpeechCheck.ok) {
      return { ok: false, exitCode: 2, message: maxSpeechCheck.message };
    }

    const voiceUrlCheck = validateBrainUrl(voiceUrlRaw);
    if (!voiceUrlCheck.ok) {
      return { ok: false, exitCode: 2, message: `Invalid --voice-url: ${voiceUrlCheck.message}` };
    }
    const blueboxUrlCheck = validateBrainUrl(blueboxUrl);
    if (!blueboxUrlCheck.ok) {
      return { ok: false, exitCode: 2, message: `Invalid --bluebox-url: ${blueboxUrlCheck.message}` };
    }
    if (flags["llm-url"]) {
      const urlCheck = validateBrainUrl(flags["llm-url"]);
      if (!urlCheck.ok) {
        return { ok: false, exitCode: 2, message: urlCheck.message };
      }
    }

    if (singleTurn && cmdTemplate !== "") {
      return {
        ok: false,
        exitCode: 2,
        message: "--cmd cannot be combined with single-turn flags (--once, --say, --listen).",
      };
    }

    let access: HostedAccess | undefined;
    if (!flags.local) {
      const [{ resolveDataDir }, { toErrorMessage }, { chooseEngines }] = await Promise.all([
        import("../context.ts"),
        import("@bluebox/core"),
        import("../hosted.ts"),
      ]);
      try {
        const engines = chooseEngines(resolveDataDir(flags["data-dir"], ctx.cwd), false);
        access = engines.source === "HostedEngines" ? engines.access : undefined;
      } catch (cause: unknown) {
        return { ok: false, exitCode: 1, message: toErrorMessage(cause) };
      }
    }

    if (singleTurn) {
      const sayText = flags.say?.trim() ?? "";
      return runSingleTurnVoiceMode(
        {
          ...(flags["data-dir"] !== undefined ? { dataDirFlag: flags["data-dir"] } : {}),
          voiceId,
          modelId,
          voiceUrl: access?.address ?? voiceUrlCheck.url,
          access,
          sayText,
          shouldListen: flags.listen === true || sayText === "",
          waitTimeoutSec: waitTimeoutCheck.value,
          silenceMs: silenceMsCheck.value,
          maxSpeechSec: maxSpeechCheck.value,
          noChime: flags["no-chime"] === true,
          ...(flags.input !== undefined ? { inputFlag: flags.input } : {}),
          ...(flags.output !== undefined ? { outputFlag: flags.output } : {}),
          dryRun: flags["dry-run"] === true,
        },
        ctx,
      );
    }

    return runContinuousVoiceMode(
      {
        ...(flags["data-dir"] !== undefined ? { dataDirFlag: flags["data-dir"] } : {}),
        cmdTemplate,
        voiceId,
        systemPrompt:
          flags.system ??
          "You are in a live voice conversation via Bluebox. Reply naturally and concisely in 1 or 2 short sentences (under 180 characters) with zero markdown.",
        ...(flags["llm-url"] !== undefined ? { llmUrl: flags["llm-url"] } : {}),
        ...(flags["llm-model"] !== undefined ? { llmModel: flags["llm-model"] } : {}),
        blueboxUrl: blueboxUrlCheck.url,
        access,
        inputDevice: flags.input ?? "default",
        outputDevice: flags.output ?? "default",
        dryRun: flags["dry-run"] === true,
      },
      ctx,
    );
  },
});
