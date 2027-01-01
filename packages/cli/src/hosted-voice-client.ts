// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import { CLOUD_ADDRESS, Voice } from "@bluebox/core";
import {
  VoiceError,
  VoiceNotFoundError,
  computePcm16Rms,
  decodeWavToPcm16,
  encodeAlaw,
  encodeMulaw,
  encodePcm16ToWav,
  pcm16ToBytes,
  resamplePcm16,
  type VoiceClient,
  type VoiceObject,
} from "@bluebox/voice";
import type { BlueboxStoreHandle } from "@bluebox/phone";
import { Effect } from "effect";
import { SOUND_RATE, pickVoice, wavMadeByAi } from "./hosted-call.ts";
import { HostedTrouble, connectHosted, needHostedAccess, readPickedVoice, whyNoKey, type HostedEngines, type HostedVoiceEntry } from "./hosted.ts";

const HEALTH_KEPT_MS = 60_000;
const LISTEN_RATE = 16_000;
const STATUS_OF_TROUBLE: Readonly<Record<string, number>> = { NO_KEY: 401, SIGN_IN: 401, NO_MONEY: 402, NO_PLAN: 402, NOT_FOUND: 404, BAD_REQUEST: 400 };

export const COPY_VOICE_MESSAGE = `Copy your voice on ${CLOUD_ADDRESS}/voice, where you read a sentence out loud first.`;
const REMOVE_VOICE_MESSAGE = `Remove a voice on ${CLOUD_ADDRESS}/voice.`;

function asVoiceError(cause: unknown): VoiceError {
  return cause instanceof HostedTrouble
    ? new VoiceError({ reason: cause.message, statusCode: STATUS_OF_TROUBLE[cause.code] ?? 503, code: cause.code })
    : new VoiceError({ reason: cause instanceof Error ? cause.message : String(cause), statusCode: 503 });
}

function asVoiceObject(voice: HostedVoiceEntry): VoiceObject {
  return {
    id: voice.id,
    name: voice.name,
    description: voice.kind === "ready" ? voice.line : "Your own voice, hosted by Bluebox",
    language: voice.language,
    is_public: false,
    access: "private",
    created_at: new Date(voice.createdAt).toISOString(),
    engine: "EngineCartesiaCloud",
    cloned: voice.kind === "own",
    consent_recorded: voice.kind === "own",
    clone_ready: true,
  };
}

export function createHostedVoiceClient(options: {
  readonly dataDir: string;
  readonly machine?: BlueboxStoreHandle["voiceMachine"];
}): VoiceClient {
  let connection: { readonly key: string; readonly engines: HostedEngines } | undefined;
  let checked: { readonly key: string; readonly at: number; readonly trouble: string } | undefined;

  const engines = (): HostedEngines => {
    const access = needHostedAccess(options.dataDir);
    const key = `${access.address} ${access.key}`;
    if (connection?.key !== key) {
      connection?.engines.close();
      connection = { key, engines: connectHosted(access) };
    }
    return connection.engines;
  };

  const ask = <A>(work: (hosted: HostedEngines) => Promise<A>): Effect.Effect<A, VoiceError> =>
    Effect.tryPromise({ try: async () => work(engines()), catch: asVoiceError });

  const troubleNow = async (): Promise<string> => {
    let key = "";
    try {
      const access = needHostedAccess(options.dataDir);
      key = `${access.address} ${access.key}`;
      if (checked?.key === key && Date.now() - checked.at < HEALTH_KEPT_MS) return checked.trouble;
      pickVoice(await engines().voices(), "", readPickedVoice(options.dataDir));
      checked = { key, at: Date.now(), trouble: "" };
    } catch (cause: unknown) {
      checked = { key, at: Date.now(), trouble: asVoiceError(cause).reason };
    }
    return checked.trouble;
  };

  const findVoice = (voiceId: string): Effect.Effect<HostedVoiceEntry, VoiceError | VoiceNotFoundError> =>
    ask((hosted) => hosted.voices()).pipe(
      Effect.flatMap((voices) =>
        Effect.try({
          try: () => pickVoice(voices, voiceId, readPickedVoice(options.dataDir)),
          catch: (cause) => (voices.length === 0 ? asVoiceError(cause) : new VoiceNotFoundError({ voiceId })),
        }),
      ),
    );

  const health = () =>
    Effect.promise(troubleNow).pipe(
      Effect.map((trouble) => {
        const ready = trouble === "";
        const detail = ready ? "Answers with your Bluebox key" : trouble;
        const available = whyNoKey(options.dataDir) === "";
        return {
          ok: ready,
          status: ready ? ("ready" as const) : ("degraded" as const),
          engines: {
            tts: [{ id: "hosted-voice", available, ready, detail }],
            stt: [{ id: "hosted-ears", available, ready, detail }],
          },
          warmupMs: 0,
          activeVoices: 0,
          defaultTtsEngine: "hosted-voice",
          defaultSttEngine: "hosted-ears",
          cloneCapable: false,
        };
      }),
    );

  return {
    mode: "cloud",
    baseUrl: CLOUD_ADDRESS,
    health,
    syncMachine: () =>
      Effect.gen(function* () {
        const { machine } = options;
        if (machine === undefined) return Voice.initial;
        const nextStatus = (yield* health()).ok ? "DaemonReady" : "DaemonDegraded";
        const now = yield* machine.get();
        return Voice.canSetDaemonStatus(now, nextStatus)
          ? yield* machine.send({ type: "setDaemonStatus", nextStatus }).pipe(Effect.catch(() => Effect.succeed(now)))
          : now;
      }),
    listVoices: () => ask(async (hosted) => (await hosted.voices()).map(asVoiceObject)),
    getVoice: (voiceId) => findVoice(voiceId).pipe(Effect.map(asVoiceObject)),
    deleteVoice: () => Effect.fail(new VoiceError({ reason: REMOVE_VOICE_MESSAGE, statusCode: 501 })),
    cloneVoice: () => Effect.fail(new VoiceError({ reason: COPY_VOICE_MESSAGE, statusCode: 501 })),
    synthesize: (request) =>
      Effect.gen(function* () {
        const text = request.text.trim();
        if (text === "") return yield* new VoiceError({ reason: "Write something to say.", statusCode: 400 });
        const container = request.container ?? "wav";
        const encoding = request.encoding ?? "pcm_s16le";
        const sampleRate = request.sampleRate ?? SOUND_RATE;
        if (container === "mp3" || encoding === "pcm_f32le") {
          return yield* new VoiceError({ reason: "The hosted voice gives wav, or raw 16-bit sound.", statusCode: 400 });
        }
        if (request.speed !== undefined && request.speed !== 1) {
          return yield* new VoiceError({ reason: "The hosted voice speaks at its own speed. Leave the speed out.", statusCode: 400 });
        }
        const startedAt = performance.now();
        const voice = yield* findVoice(request.voiceId ?? "");
        const parts: Uint8Array[] = [];
        yield* ask((hosted) => hosted.speak(text, voice.id, (part) => parts.push(part)));
        const bytes = new Uint8Array(Buffer.concat(parts));
        const samples = resamplePcm16(new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2)), SOUND_RATE, sampleRate);
        const raw = encoding === "pcm_mulaw" ? encodeMulaw : encoding === "pcm_alaw" ? encodeAlaw : pcm16ToBytes;
        return {
          audio: container === "wav" ? wavMadeByAi(samples, sampleRate) : raw(samples),
          mimeType: container === "wav" ? "audio/wav" : "application/octet-stream",
          sampleRate,
          container,
          encoding,
          voiceId: voice.id,
          engine: "EngineCartesiaCloud" as const,
          latencyMs: Math.round(performance.now() - startedAt),
        };
      }),
    transcribe: (request) =>
      Effect.gen(function* () {
        const startedAt = performance.now();
        const decoded = decodeWavToPcm16(request.audio);
        const samples = decoded?.samples ?? new Int16Array(new Uint8Array(request.audio).buffer, 0, Math.floor(request.audio.byteLength / 2));
        const rate = decoded?.sampleRate ?? request.sampleRate ?? LISTEN_RATE;
        if (samples.length === 0) return yield* new VoiceError({ reason: "There is no sound to listen to.", statusCode: 400 });
        const wav = decoded === undefined ? encodePcm16ToWav(samples, rate, 1) : request.audio;
        const language = request.language ?? "en";
        const text = computePcm16Rms(samples) === 0 ? "" : yield* ask((hosted) => hosted.hear(wav, language));
        return {
          text,
          duration: samples.length / rate / (decoded?.channels ?? 1),
          language,
          engine: "SttCartesiaCloud" as const,
          latencyMs: Math.round(performance.now() - startedAt),
          isFinal: true,
        };
      }),
  };
}
