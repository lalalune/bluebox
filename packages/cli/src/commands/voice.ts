import fs from "node:fs";
import path from "node:path";
import type { SampleRate } from "@bluebox/voice";
import { LOCAL_FLAG, defineCommand, parsePortFlag, refuseLocalFlags } from "../runner.ts";

const VALID_SAMPLE_RATES = new Set<number>([8000, 16000, 22050, 24000, 44100, 48000]);
const MAX_AUDIO_FILE_BYTES = 50 * 1024 * 1024;

function readBoundedAudioFile(
  filePath: string,
  label: string,
): { readonly ok: true; readonly bytes: Uint8Array } | { readonly ok: false; readonly message: string } {
  if (!fs.existsSync(filePath)) {
    return { ok: false, message: `${label} not found: ${filePath}` };
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    return { ok: false, message: `${label} is not a regular file: ${filePath}` };
  }
  if (stat.size > MAX_AUDIO_FILE_BYTES) {
    return {
      ok: false,
      message: `${label} exceeds maximum supported size (${String(MAX_AUDIO_FILE_BYTES)} bytes): ${filePath}`,
    };
  }
  const raw = fs.readFileSync(filePath);
  return { ok: true, bytes: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) };
}

export const voiceCommand = defineCommand({
  name: "voice",
  summary: "List your voices, say a text with one of them, or write down what a sound file says",
  usage: "bluebox voice <list|health|speak|transcribe|clone> [--data-dir <dir>] [--voice <id>] [--out <file>] [--file <path>] [--test-voice] [--local [--voice-port <port>] [--model <id>] [--name <name>] [--consent]] [--json]",
  flags: {
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory" },
    "voice-port": { kind: "string", description: "Port of the voices on this computer (default 4291, with --local)" },
    voice: { kind: "string", short: "v", description: "Id of one of your voices (default: your newest one)" },
    model: { kind: "string", short: "m", description: "Model of the voices on this computer (with --local)" },
    out: { kind: "string", short: "o", description: "Output WAV file path for speak" },
    file: { kind: "string", short: "f", description: "Input audio file path for transcribe or clone" },
    name: { kind: "string", short: "n", description: "Cloned voice display name" },
    language: { kind: "string", description: "BCP-47 language code (default en-US)" },
    "sample-rate": { kind: "string", description: "Sample rate (8000|16000|22050|24000|44100|48000)" },
    consent: { kind: "boolean", description: "Confirm explicit recorded speaker consent for voice cloning" },
    "test-voice": { kind: "boolean", description: "Use deterministic local test synthesizer/STT" },
    local: LOCAL_FLAG,
  },
  run: async ({ flags, positionals }, ctx) => {
    const sub = positionals[0] ?? "list";
    const refused = flags.local || flags["test-voice"] ? undefined : refuseLocalFlags(flags, ["voice-port", "model"]);
    if (refused !== undefined) return refused;
    const portCheck = parsePortFlag(flags["voice-port"], 4291, { allowZero: false, flagName: "--voice-port" });
    if (!portCheck.ok) {
      return { ok: false, exitCode: 2, message: portCheck.message };
    }
    const voicePort = portCheck.value;

    let sampleRate: SampleRate = 24000;
    if (flags["sample-rate"] !== undefined) {
      const trimmed = flags["sample-rate"].trim();
      const parsed = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
      if (!VALID_SAMPLE_RATES.has(parsed)) {
        return {
          ok: false,
          exitCode: 2,
          message: `Invalid --sample-rate "${flags["sample-rate"]}". Expected one of 8000, 16000, 22050, 24000, 44100, 48000.`,
        };
      }
      sampleRate = parsed as SampleRate;
    }

    const [{ DEFAULT_VOICE_ID, base64Encode }, { Effect }, { createCliVoiceClient, resolveDataDir, withBlueboxStore }] =
      await Promise.all([import("@bluebox/core"), import("effect"), import("../context.ts")]);

    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);

    return withBlueboxStore(dataDir, async (store) => {
      const client = createCliVoiceClient({
        dataDir,
        voicePort,
        testMode: flags["test-voice"],
        local: flags.local,
        machine: store.voiceMachine,
      });
      const place = client.mode === "cloud" ? "The hosted voice" : `Voice daemon (${client.baseUrl})`;

      if (sub === "health") {
        const health = await Effect.runPromise(client.health());
        if (!health.ok) {
          const why = client.mode === "cloud" ? health.engines.tts[0]?.detail : undefined;
          return { ok: false, message: why ?? `${place} is ${health.status}`, data: health };
        }
        return {
          ok: true,
          data: health,
          lines: [
            `${place}: ${health.status} (mode=${client.mode}, warmup=${String(health.warmupMs)}ms)`,
            `  TTS: ${health.engines.tts.map((e) => `${e.id}:${e.ready ? "ready" : "off"}`).join(", ") || "none"}`,
            `  STT: ${health.engines.stt.map((e) => `${e.id}:${e.ready ? "ready" : "off"}`).join(", ") || "none"}`,
          ],
        };
      }

      if (sub === "list") {
        const voices = await Effect.runPromise(
          client.listVoices().pipe(
            Effect.catch((trouble) =>
              client.mode === "cloud"
                ? Effect.fail(trouble)
                : store.voiceMachine.get().pipe(
                    Effect.map((st) =>
                      st.voices
                        .filter((v) => v.active)
                        .map((v) => ({
                          id: v.voiceId,
                          name: v.name,
                          description: "",
                          language: v.language,
                          is_public: v.access === "VoicePublic",
                          access: v.access === "VoicePublic" ? ("public" as const) : ("private" as const),
                          created_at: "",
                          engine: v.engine,
                          cloned: v.cloned,
                          consent_recorded: v.consentRecorded,
                        })),
                    ),
                  ),
            ),
          ),
        );
        return {
          ok: true,
          data: { count: voices.length, voices },
          lines: [
            `Voices (${String(voices.length)}):`,
            ...voices.map((v) => `  ${v.id} — ${v.name} [${v.language}] (${v.engine}${v.cloned ? ", cloned" : ""})`),
          ],
        };
      }

      if (sub === "speak") {
        const text = positionals.slice(1).join(" ").trim();
        if (text === "") {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox voice speak <text> [--voice <id>] [--out <file>]" };
        }
        const result = await Effect.runPromise(
          client.synthesize({
            text,
            voiceId: flags.voice ?? DEFAULT_VOICE_ID,
            ...(flags.model ? { modelId: flags.model } : {}),
            container: "wav",
            encoding: "pcm_s16le",
            sampleRate,
          }),
        );
        let outputPath: string | undefined;
        if (flags.out) {
          outputPath = path.isAbsolute(flags.out) ? flags.out : path.resolve(ctx.cwd, flags.out);
          fs.mkdirSync(path.dirname(outputPath), { recursive: true });
          fs.writeFileSync(outputPath, result.audio);
        }
        return {
          ok: true,
          data: {
            voiceId: result.voiceId,
            engine: result.engine,
            mimeType: result.mimeType,
            sampleRate: result.sampleRate,
            byteLength: result.audio.byteLength,
            latencyMs: result.latencyMs,
            ...(outputPath ? { outputPath } : { audioBase64: base64Encode(result.audio) }),
          },
          lines: [
            `Synthesized ${String(result.audio.byteLength)} bytes (${result.engine}, ${String(result.latencyMs)}ms)${outputPath ? ` -> ${outputPath}` : ""}`,
          ],
        };
      }

      if (sub === "transcribe") {
        const fileArg = flags.file ?? positionals[1];
        if (!fileArg) {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox voice transcribe --file <audio.wav>" };
        }
        const filePath = path.isAbsolute(fileArg) ? fileArg : path.resolve(ctx.cwd, fileArg);
        const readRes = readBoundedAudioFile(filePath, "Audio file");
        if (!readRes.ok) {
          return { ok: false, exitCode: 2, message: readRes.message };
        }
        const result = await Effect.runPromise(
          client.transcribe({
            audio: readRes.bytes,
            mimeType: "audio/wav",
            ...(flags.language ? { language: flags.language } : {}),
            ...(flags.model ? { model: flags.model } : {}),
          }),
        );
        return {
          ok: true,
          data: result,
          lines: [`[${result.engine}] ${result.text}`],
        };
      }

      if (sub === "clone") {
        if (client.mode === "cloud") {
          const { COPY_VOICE_MESSAGE } = await import("../hosted-voice-client.ts");
          return { ok: false, exitCode: 1, message: COPY_VOICE_MESSAGE };
        }
        const fileArg = flags.file ?? positionals[1];
        const name = flags.name?.trim() ?? "";
        if (!fileArg || name === "") {
          return { ok: false, exitCode: 2, message: "Usage: pnpm bluebox voice clone --file <clip.wav> --name <name> --consent" };
        }
        if (!flags.consent) {
          return { ok: false, exitCode: 2, message: "Refused: --consent is required to record explicit speaker consent before cloning." };
        }
        const filePath = path.isAbsolute(fileArg) ? fileArg : path.resolve(ctx.cwd, fileArg);
        const readRes = readBoundedAudioFile(filePath, "Audio clip");
        if (!readRes.ok) {
          return { ok: false, exitCode: 2, message: readRes.message };
        }
        const cloned = await Effect.runPromise(
          client.cloneVoice({
            clip: readRes.bytes,
            clipFileName: path.basename(filePath),
            name,
            language: flags.language ?? "en-US",
            access: "private",
            speakerConsent: true,
          }),
        );
        return {
          ok: true,
          data: cloned,
          lines: [`Cloned voice ${cloned.id} (${cloned.name}, consent recorded)`],
        };
      }

      return { ok: false, exitCode: 2, message: `Unknown voice subcommand "${sub}". Expected list, health, speak, transcribe, or clone.` };
    });
  },
});
