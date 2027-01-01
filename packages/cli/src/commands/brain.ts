import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isRecord, scrubSecrets, tryParseJsonRecord } from "@bluebox/core";
import type { CallBrain } from "@bluebox/phone";
import { LOCAL_FLAG, defineCommand, parsePortFlag, refuseLocalFlags, type CommandResult } from "../runner.ts";

export type BrainBackendKind = "hosted" | "custom" | "eliza" | "mlx-lm" | "ollama" | "lm-studio" | "chat-relay";

export interface DiscoveredBrain {
  readonly kind: BrainBackendKind;
  readonly label: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly hasApiKey?: boolean;
}

export interface BrainProbeEntry {
  readonly kind: BrainBackendKind;
  readonly label: string;
  readonly url: string;
  readonly reachable: boolean;
  readonly model?: string;
}

export interface DiscoverBrainOptions {
  readonly explicitUrl?: string;
  readonly explicitModel?: string;
  readonly timeoutMs?: number;
}

export const DEFAULT_LOCAL_MLX_MODEL = "mlx-community/Llama-3.2-3B-Instruct-4bit";
export const DEFAULT_LOCAL_MLX_PORT = 4292;

const DEFAULT_BRAIN_REPLY_TIMEOUT_MS = 20_000;
const TOKENS_TO_THINK = 2_000;
const LETTERS_IN_A_TOKEN = 5;
const MOST_ERROR_LETTERS = 300;
const TAKES_ONLY_NEWER_NAMES = /max_completion_tokens|temperature/;

interface OpenAiModelList {
  readonly data?: readonly { readonly id?: string }[];
  readonly models?: readonly { readonly name?: string; readonly id?: string }[];
}

export function validateBrainUrl(
  raw: string,
): { readonly ok: true; readonly url: string } | { readonly ok: false; readonly message: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, message: "Brain URL must be non-empty." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: "Invalid brain URL. Write it like http://127.0.0.1:11434/v1" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: "Brain URL must use http:// or https://." };
  }
  if (parsed.username !== "" || parsed.password !== "" || parsed.search !== "" || parsed.hash !== "") {
    return {
      ok: false,
      message:
        'This address has a user name, a password or something after "?" or "#" in it. Take that out. The key of a language model goes into BLUEBOX_LLM_API_KEY.',
    };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "0.0.0.0" ||
    host === "::" ||
    host.startsWith("169.254.") ||
    host.startsWith("fe80:") ||
    host === "fd00:ec2::254" ||
    host === "metadata.google.internal" ||
    host === "metadata.goog"
  ) {
    return { ok: false, message: `Brain URL host "${parsed.hostname}" is blocked (link-local/metadata range).` };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, "") };
}

function readBrainKey(kind: BrainBackendKind): string | undefined {
  if (kind === "custom") return process.env.BLUEBOX_LLM_API_KEY?.trim();
  return kind === "eliza" ? process.env.ELIZA_API_KEY?.trim() : undefined;
}

async function probeJsonEndpoint(url: string, timeoutMs: number, kind: BrainBackendKind): Promise<Record<string, unknown> | undefined> {
  const checked = validateBrainUrl(url);
  if (!checked.ok) return undefined;
  const apiKey = readBrainKey(kind);
  try {
    const res = await fetch(checked.url, {
      headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return undefined;
    const text = await res.text();
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return undefined;
  }
}

const NOT_FOR_CHAT = /embed|bge-|tts|whisper|asr|parakeet|kokoro/i;

function firstChatModel(payload: Record<string, unknown> | undefined, fallback: string): string | undefined {
  const list = payload as OpenAiModelList | undefined;
  const ids = [...(list?.data ?? []).map((m) => m.id), ...(list?.models ?? []).map((m) => m.id ?? m.name)].flatMap((id) => id?.trim() || []);
  return ids.length === 0 ? fallback : ids.find((id) => !NOT_FOR_CHAT.test(id));
}

function normalizeOpenAiBase(raw: string): string {
  const checked = validateBrainUrl(raw);
  if (!checked.ok) {
    throw new Error(checked.message);
  }
  return checked.url.endsWith("/v1") ? checked.url : `${checked.url}/v1`;
}

export function chosenBrainUrl(explicitUrl?: string): string | undefined {
  const chosen = [explicitUrl ?? process.env.BLUEBOX_LLM_URL, process.env.ELIZA_API_URL].find((url) => url && url.trim() !== "");
  return chosen?.trim();
}

export async function discoverLiveBrain(
  options: DiscoverBrainOptions = {},
): Promise<{ readonly selected: DiscoveredBrain; readonly probes: readonly BrainProbeEntry[] }> {
  const timeoutMs = options.timeoutMs ?? 900;
  const probes: BrainProbeEntry[] = [];

  const explicitUrl = options.explicitUrl ?? process.env.BLUEBOX_LLM_URL;
  const explicitModel = options.explicitModel ?? process.env.BLUEBOX_LLM_MODEL;

  if (explicitUrl && explicitUrl.trim() !== "") {
    const baseUrl = normalizeOpenAiBase(explicitUrl);
    const payload = await probeJsonEndpoint(`${baseUrl}/models`, timeoutMs, "custom");
    const model = explicitModel?.trim() || (firstChatModel(payload, DEFAULT_LOCAL_MLX_MODEL) ?? DEFAULT_LOCAL_MLX_MODEL);
    probes.push({ kind: "custom", label: "Custom LLM", url: baseUrl, reachable: payload !== undefined, model });
    return {
      selected: {
        kind: "custom",
        label: "Custom OpenAI-compatible LLM",
        baseUrl,
        model,
        hasApiKey: Boolean(readBrainKey("custom")),
      },
      probes,
    };
  }

  const elizaCheck = validateBrainUrl(process.env.ELIZA_API_URL?.trim() || "http://127.0.0.1:3000");
  if (!elizaCheck.ok) {
    throw new Error(`ELIZA_API_URL: ${elizaCheck.message}`);
  }
  const elizaBase = elizaCheck.url;

  const localCandidates: readonly {
    readonly kind: "mlx-lm" | "ollama" | "lm-studio";
    readonly label: string;
    readonly baseUrl: string;
    readonly fallbackModel?: string;
    readonly startedWith?: string;
  }[] = [
    { kind: "mlx-lm", label: "Local MLX-LM (:4292)", baseUrl: "http://127.0.0.1:4292/v1", startedWith: "default_model" },
    { kind: "ollama", label: "Ollama (:11434)", baseUrl: "http://127.0.0.1:11434/v1", fallbackModel: "llama3.2:3b" },
    { kind: "lm-studio", label: "LM Studio (:1234)", baseUrl: "http://127.0.0.1:1234/v1", fallbackModel: "local-model" },
  ];

  const [elizaProbe, ...candidatePayloads] = await Promise.all([
    probeJsonEndpoint(`${elizaBase}/api/agents`, timeoutMs, "eliza"),
    ...localCandidates.map((candidate) => probeJsonEndpoint(`${candidate.baseUrl}/models`, timeoutMs, candidate.kind)),
  ]);

  probes.push({ kind: "eliza", label: "ElizaOS v4", url: elizaBase, reachable: elizaProbe !== undefined });
  if (elizaProbe !== undefined) {
    return {
      selected: {
        kind: "eliza",
        label: "ElizaOS v4 Runtime",
        baseUrl: elizaBase,
        model: explicitModel ?? "eliza-runtime",
        hasApiKey: Boolean(readBrainKey("eliza")),
      },
      probes,
    };
  }

  let selectedCandidate: DiscoveredBrain | undefined;
  for (let i = 0; i < localCandidates.length; i += 1) {
    const candidate = localCandidates[i];
    if (!candidate) continue;
    const payload = candidatePayloads[i];
    const model = explicitModel ?? candidate.startedWith ?? firstChatModel(payload, candidate.fallbackModel ?? "");
    const hasChatModel = payload !== undefined && model !== undefined;
    probes.push({
      kind: candidate.kind,
      label: candidate.label,
      url: candidate.baseUrl,
      reachable: hasChatModel,
      ...(hasChatModel ? { model } : {}),
    });
    if (hasChatModel && selectedCandidate === undefined) {
      selectedCandidate = {
        kind: candidate.kind,
        label: candidate.label,
        baseUrl: candidate.baseUrl,
        model,
      };
    }
  }

  if (selectedCandidate !== undefined) {
    return { selected: selectedCandidate, probes };
  }

  probes.push({ kind: "chat-relay", label: "Agent Chat-Relay (SKILL.md / MCP)", url: "http://127.0.0.1:4290/api/relay", reachable: true });
  return {
    selected: {
      kind: "chat-relay",
      label: "Agent Chat-Relay (SKILL.md / MCP)",
      baseUrl: "http://127.0.0.1:4290",
      model: "agent-relay",
    },
    probes,
  };
}

export interface ChatTurnMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

function withoutThoughts(text: string): string {
  return text
    .replace(/<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/gi, " ")
    .replace(/^[\s\S]*<\/think(?:ing)?>/i, " ")
    .replace(/<\/?t?h?i?n?k?i?n?g?$/i, "");
}

function wholeSentences(text: string, mostLetters: number): string {
  const words = text.trim();
  if (words.length <= mostLetters) return words;
  const start = words.slice(0, mostLetters);
  const end = Math.max(...[...start.matchAll(/[.!?…]["')\]]*(?=\s|$)/g)].map(({ index, 0: mark }) => index + mark.length), 0);
  return end > 0 ? start.slice(0, end) : start.slice(0, Math.max(start.lastIndexOf(" "), 1));
}

function wordsIn(data: string): string {
  const answer = tryParseJsonRecord(data);
  if (answer?.error !== undefined && answer.error !== null) throw new Error(`Local brain: ${scrubSecrets(data.slice(0, MOST_ERROR_LETTERS)).text}`);
  const choice: unknown = Array.isArray(answer?.choices) ? answer.choices[0] : undefined;
  if (!isRecord(choice)) return "";
  const said = [choice.delta, choice.message].find(isRecord);
  return [said?.content, choice.text].find((words) => typeof words === "string") ?? "";
}

async function readOwnBrain(answer: Response, mostLetters: number): Promise<string> {
  if (!(answer.headers.get("content-type") ?? "").includes("event-stream")) return wholeSentences(withoutThoughts(wordsIn(await answer.text())), mostLetters);
  const letters = new TextDecoder();
  let begun = "";
  let said = "";
  const take = (rows: readonly string[]) => {
    for (const row of rows) said += wordsIn(/^data:\s*(\{.*)$/.exec(row.trim())?.[1] ?? "");
  };
  for await (const part of answer.body ?? []) {
    const rows = (begun + letters.decode(part, { stream: true })).split("\n");
    begun = rows.pop() ?? "";
    take(rows);
    if (withoutThoughts(said).trim().length > mostLetters) break;
  }
  take([begun]);
  return wholeSentences(withoutThoughts(said), mostLetters);
}

// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
async function askOwnBrain(options: {
  readonly url: string;
  readonly apiKey: string | undefined;
  readonly model: string;
  readonly messages: readonly { readonly role: string; readonly content: string }[];
  readonly mostTokens: number;
  readonly signal: AbortSignal;
}): Promise<string> {
  const { url, apiKey, model, messages, mostTokens, signal } = options;
  const most = mostTokens + TOKENS_TO_THINK;
  const ask = (limits: Readonly<Record<string, number>>) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, messages, stream: true, ...limits }),
      redirect: "error",
      signal,
    });
  let answer = await ask({ max_tokens: most, temperature: 0.72 });
  let problem = answer.ok ? "" : await answer.text();
  if (answer.status === 400 && TAKES_ONLY_NEWER_NAMES.test(problem)) {
    answer = await ask({ max_completion_tokens: most });
    problem = answer.ok ? "" : await answer.text();
  }
  if (!answer.ok) throw new Error(`Local brain HTTP ${String(answer.status)}: ${scrubSecrets(problem.slice(0, MOST_ERROR_LETTERS)).text}`);
  return readOwnBrain(answer, mostTokens * LETTERS_IN_A_TOKEN);
}

export async function generateBrainReply(
  brain: DiscoveredBrain,
  systemPrompt: string,
  history: readonly ChatTurnMessage[],
  maxTokens = 64,
  timeoutMs = DEFAULT_BRAIN_REPLY_TIMEOUT_MS,
): Promise<{ readonly spoken: string; readonly endCall: boolean; readonly latencyMs: number }> {
  const checked = validateBrainUrl(brain.baseUrl);
  if (!checked.ok) {
    throw new Error(checked.message);
  }
  const t0 = performance.now();
  const apiKey = readBrainKey(brain.kind);
  const signal = AbortSignal.timeout(Math.max(100, timeoutMs));
  const raw =
    brain.kind === "eliza"
      ? await (await import("@bluebox/phone")).askModel({
          name: "ElizaOS brain",
          url: `${checked.url}/api/messaging/submit`,
          apiKey,
          signal,
          body: {
            text: history.findLast((turn) => turn.role === "user")?.content ?? "",
            system: systemPrompt,
            source: "bluebox",
          },
        })
      : await askOwnBrain({
          url: `${checked.url}/chat/completions`,
          apiKey,
          model: brain.model,
          messages: [{ role: "system", content: systemPrompt }, ...history],
          mostTokens: maxTokens,
          signal,
        });
  const reply = formatReplyOutput(raw, t0);
  if (reply.spoken === "" && !reply.endCall) throw new Error(`${brain.label} gave an empty answer.`);
  return reply;
}

function formatReplyOutput(
  raw: string,
  startedAt: number,
): { readonly spoken: string; readonly endCall: boolean; readonly latencyMs: number } {
  const endCall = raw.includes("[END_CALL]");
  const spoken = raw
    .replace(/\[END_CALL\]/g, "")
    .replace(/[*_`~#]/g, "")
    .replace(/,\s*\./g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
  return {
    spoken,
    endCall,
    latencyMs: Math.round(performance.now() - startedAt),
  };
}

const PRACTICE_PROMPT = "You are an AI voice assistant practising a phone call.";

async function createHostedCallBrain(dataDir: string): Promise<CallBrain> {
  const [{ toErrorMessage }, { CallBrainError }, { answerInSentences }, { connectHosted, needHostedAccess }, { Effect }] =
    await Promise.all([import("@bluebox/core"), import("@bluebox/phone"), import("../hosted-call.ts"), import("../hosted.ts"), import("effect")]);
  return {
    kind: "live",
    reply: (turn) =>
      Effect.tryPromise({
        try: async () => {
          const engines = connectHosted(needHostedAccess(dataDir));
          try {
            const history = turn.history.flatMap((entry): ChatTurnMessage[] =>
              entry.speaker === "TurnSystem" ? [] : [{ role: entry.speaker === "TurnAgent" ? "assistant" : "user", content: entry.text }],
            );
            const { spoken } = await answerInSentences(
              engines,
              { callerName: "" },
              `${PRACTICE_PROMPT} Objective: ${turn.objective} Reply naturally in 1-2 short sentences, zero markdown.`,
              [...history, { role: "user", content: turn.heard }],
              () => undefined,
            );
            return spoken;
          } finally {
            engines.close();
          }
        },
        catch: (cause) => new CallBrainError({ adapter: "live", detail: scrubSecrets(toErrorMessage(cause)).text }),
      }),
  };
}

export async function createLiveCallBrain(
  options: DiscoverBrainOptions & { readonly dataDir: string; readonly local: boolean },
): Promise<CallBrain> {
  if (!options.local) return createHostedCallBrain(options.dataDir);
  const [{ toErrorMessage }, { CallBrainError, NO_BRAIN_MESSAGE }, { Effect }] = await Promise.all([
    import("@bluebox/core"),
    import("@bluebox/phone"),
    import("effect"),
  ]);
  return {
    kind: "live",
    reply: (turn) =>
      Effect.tryPromise({
        try: async () => {
          const { selected } = await discoverLiveBrain(options);
          if (selected.kind === "chat-relay") throw new Error(NO_BRAIN_MESSAGE);
          const { spoken } = await generateBrainReply(
            selected,
            `${PRACTICE_PROMPT} Objective: ${turn.objective} Reply naturally in 1-2 short sentences, zero markdown.`,
            [
              ...turn.history.flatMap((entry): ChatTurnMessage[] =>
                entry.speaker === "TurnSystem"
                  ? []
                  : [{ role: entry.speaker === "TurnAgent" ? "assistant" : "user", content: entry.text }],
              ),
              { role: "user", content: turn.heard },
            ],
          );
          return spoken;
        },
        catch: (cause) => new CallBrainError({ adapter: "live", detail: scrubSecrets(toErrorMessage(cause)).text }),
      }),
  };
}

async function checkHostedBrain(dataDirFlag: string | undefined, cwd: string): Promise<CommandResult> {
  const [{ toErrorMessage }, { answerInSentences, describeHostedBrain }, { connectHosted, needHostedAccess }, { resolveDataDir }] = await Promise.all([
    import("@bluebox/core"),
    import("../hosted-call.ts"),
    import("../hosted.ts"),
    import("../context.ts"),
  ]);
  try {
    const engines = connectHosted(needHostedAccess(resolveDataDir(dataDirFlag, cwd)));
    try {
      const { latencyMs } = await answerInSentences(engines, { callerName: "" }, "Answer with one word.", [{ role: "user", content: "Are you there?" }], () => undefined);
      const brain = describeHostedBrain(engines.address);
      return { ok: true, data: { selected: brain, latencyMs }, lines: [`The hosted brain answers (${brain.model} at ${brain.baseUrl}, ${String(latencyMs)} ms).`] };
    } finally {
      engines.close();
    }
  } catch (cause: unknown) {
    return { ok: false, exitCode: 1, message: toErrorMessage(cause) };
  }
}

export const brainCommand = defineCommand({
  name: "brain",
  summary: "Check that the hosted brain answers with your Bluebox key (for developers: --local shows and starts brains on this computer)",
  usage: "bluebox brain <status|start> [--local] [--model <hf-id>] [--port 4292] [--llm-url <url>] [--data-dir <dir>] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
    model: { kind: "string", short: "m", description: `Local MLX model ID (default ${DEFAULT_LOCAL_MLX_MODEL})` },
    port: { kind: "string", short: "p", description: `Local MLX server port (default ${String(DEFAULT_LOCAL_MLX_PORT)})` },
    "llm-url": { kind: "string", description: "Explicit OpenAI-compatible base URL to probe (with --local)" },
    local: LOCAL_FLAG,
  },
  run: async ({ flags, positionals }, ctx) => {
    const sub = positionals[0] ?? "status";

    if (!flags.local) {
      const refused = refuseLocalFlags(flags, ["model", "port", "llm-url"]);
      if (refused !== undefined) return refused;
      if (sub === "start") {
        return { ok: false, exitCode: 2, message: "The brain is hosted, so there is nothing to start. For developers: add --local to start one on this computer." };
      }
      if (sub === "status") return checkHostedBrain(flags["data-dir"], ctx.cwd);
    }

    if (sub === "status") {
      if (flags["llm-url"]) {
        const urlCheck = validateBrainUrl(flags["llm-url"]);
        if (!urlCheck.ok) {
          return { ok: false, exitCode: 2, message: urlCheck.message };
        }
      }
      const discovery = await discoverLiveBrain({
        ...(flags["llm-url"] ? { explicitUrl: flags["llm-url"] } : {}),
        ...(flags.model ? { explicitModel: flags.model } : {}),
      });
      return {
        ok: true,
        data: discovery,
        lines: [
          `Active Bluebox brain: ${discovery.selected.label} (${discovery.selected.model} @ ${discovery.selected.baseUrl})`,
          ...discovery.probes.map(
            (p) => `  [${p.reachable ? "READY" : "OFF"}] ${p.label}: ${p.url}${p.model ? ` (${p.model})` : ""}`,
          ),
        ],
      };
    }

    if (sub === "start") {
      const portCheck = parsePortFlag(flags.port, DEFAULT_LOCAL_MLX_PORT, { allowZero: false, flagName: "--port" });
      if (!portCheck.ok) {
        return { ok: false, exitCode: 2, message: portCheck.message };
      }
      const [{ inspectVoiceEnvironment }, { resolveDataDir, waitForShutdownSignal }, { Duration, Effect }] =
        await Promise.all([import("@bluebox/voice"), import("../context.ts"), import("effect")]);
      const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
      const env = inspectVoiceEnvironment(dataDir);
      const pythonBin = process.env.BLUEBOX_VOICE_PYTHON ?? env.venvPython;
      if (!fs.existsSync(pythonBin)) {
        return {
          ok: false,
          exitCode: 1,
          message: `Bluebox Python venv missing at ${pythonBin}. Run packages/voice/native/setup-voice-env.sh --local first.`,
        };
      }
      const model = flags.model ?? DEFAULT_LOCAL_MLX_MODEL;
      const port = portCheck.value;
      const logOut = (text: string) => {
        if (ctx.json) {
          ctx.io.writeErr(text);
        } else {
          ctx.io.writeOut(text);
        }
      };

      const child = spawn(
        pythonBin,
        ["-m", "mlx_lm", "server", "--model", model, "--host", "127.0.0.1", "--port", String(port)],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      child.stdout.on("data", (chunk: Buffer) => logOut(chunk.toString("utf8")));
      child.stderr.on("data", (chunk: Buffer) => ctx.io.writeErr(chunk.toString("utf8")));
      logOut(`Starting local MLX brain (${model}) on http://127.0.0.1:${String(port)}/v1 (Ctrl-C to stop)...\n`);

      let spawnErr: string | undefined;
      const exitPromise = new Promise<number>((resolve) => {
        child.once("error", (err) => {
          spawnErr = err.message;
          resolve(1);
        });
        child.once("close", (code) => resolve(code ?? 0));
      });

      const signalAbort = new AbortController();
      let stoppedBySignal = false;
      const stopPromise = waitForShutdownSignal(false, signalAbort.signal).then(async () => {
        if (signalAbort.signal.aborted) {
          return 0;
        }
        stoppedBySignal = true;
        if (child.exitCode === null) {
          child.kill("SIGTERM");
          await Promise.race([
            exitPromise,
            Effect.runPromise(Effect.sleep(Duration.millis(3000))).then(() => {
              if (child.exitCode === null) {
                child.kill("SIGKILL");
              }
            }),
          ]);
        }
        return 0;
      });

      let exitCode: number;
      try {
        exitCode = await Promise.race([exitPromise, stopPromise]);
      } finally {
        signalAbort.abort();
      }
      if (stoppedBySignal) {
        await exitPromise;
        exitCode = 0;
      }
      const data = { model, url: `http://127.0.0.1:${String(port)}/v1`, bin: path.basename(pythonBin), exitCode };
      return exitCode === 0
        ? { ok: true, data }
        : { ok: false, exitCode, message: spawnErr ?? `mlx_lm server exited with code ${String(exitCode)}`, data };
    }

    return { ok: false, exitCode: 2, message: `Unknown brain subcommand "${sub}". Use status or start.` };
  },
});
