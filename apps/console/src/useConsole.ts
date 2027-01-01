import {
  isPermission,
  isRecord,
  toErrorMessage,
  type Call,
  type ConsoleActionRequest,
  type ConsoleSnapshot,
  type IssuedToken,
  type Voice,
} from "@bluebox/core";
import { Effect } from "effect";
import { useSyncExternalStore } from "react";
import { consoleHeaders } from "./consoleKey.ts";
import { withTimeout } from "./timeout.ts";

export type ConsoleConnectionState = "connecting" | "live" | "locked" | "disconnected";

export interface VoiceAuditionState {
  readonly status: "idle" | "loading" | "playing" | "error";
  readonly voiceId: string;
  readonly message: string;
}

interface ConsoleStoreState {
  readonly snapshot: ConsoleSnapshot | undefined;
  readonly connectionState: ConsoleConnectionState;
  readonly audition: VoiceAuditionState;
  readonly actionError: string;
  readonly issuedToken: IssuedToken | undefined;
}

interface ConsoleStore {
  readonly get: () => ConsoleStoreState;
  readonly dispatch: (request: ConsoleActionRequest) => void;
  readonly auditionVoice: (voiceId: string, transcript: string) => void;
  readonly cloneVoice: (sample: VoiceSample) => void;
  readonly hideIssuedToken: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface VoiceSample {
  readonly clip: File;
  readonly name: string;
  readonly language: string;
  readonly access: Voice.VoiceAccess;
}

const IDLE_AUDITION: VoiceAuditionState = { status: "idle", voiceId: "", message: "" };
const INITIAL_STATE: ConsoleStoreState = {
  snapshot: undefined,
  connectionState: "connecting",
  audition: IDLE_AUDITION,
  actionError: "",
  issuedToken: undefined,
};
const SNAPSHOT_TIMEOUT_MS = 8_000;
const ACTION_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 12_000;
const PERSON_ANSWER_TIMEOUT_MS = 65_000;
const PERSON_ACTIONS: ReadonlySet<string> = new Set(["setAsksFirst"]);
const AUDITION_TIMEOUT_MS = 20_000;
const CLONE_TIMEOUT_MS = 120_000;

function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.trim() === "") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isOwnLink(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.address === "string" &&
    typeof value.connected === "boolean" &&
    Array.isArray(value.allowed) &&
    value.allowed.every(isPermission)
  );
}

function isLiveConsoleSnapshot(value: unknown): value is ConsoleSnapshot {
  if (!isRecord(value) || value.mode !== "live" || typeof value.version !== "string") return false;
  if (typeof value.dataDir !== "string" || !isSafeHttpUrl(value.baseUrl)) return false;
  if (value.link !== null && !isOwnLink(value.link)) return false;

  const { voice, policy, call, pairing, metadata } = value;
  if (!isRecord(voice) || typeof voice.daemonStatus !== "string" || !Array.isArray(voice.voices)) return false;
  if (
    !isRecord(policy) ||
    typeof policy.asksFirst !== "boolean" ||
    typeof policy.requireDisclosure !== "boolean" ||
    !Array.isArray(policy.addressBook) ||
    !Array.isArray(policy.neverAgain) ||
    !Array.isArray(policy.auditLog) ||
    !Array.isArray(policy.configuredSecretIds)
  ) {
    return false;
  }
  if (!isRecord(call) || typeof call.audioLeaseOwner !== "string" || !Array.isArray(call.calls)) return false;
  if (
    !isRecord(pairing) ||
    typeof pairing.clock !== "number" ||
    !Array.isArray(pairing.sessions) ||
    !Array.isArray(pairing.tokens)
  ) {
    return false;
  }
  if (
    !isRecord(metadata) ||
    !Array.isArray(metadata.engines) ||
    !Array.isArray(metadata.awaitingReplyCallIds) ||
    !Array.isArray(metadata.auditEvents) ||
    typeof metadata.lastNotice !== "string" ||
    !isRecord(metadata.transcripts) ||
    !isRecord(metadata.integrations)
  ) {
    return false;
  }
  return true;
}

export function extractErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    if (typeof payload.message === "string" && payload.message.trim() !== "") {
      return payload.message.trim();
    }
    if (typeof payload.error === "string" && payload.error.trim() !== "") {
      return payload.error.trim();
    }
  }
  return fallback;
}

async function postLiveAction(
  request: ConsoleActionRequest,
  signal?: AbortSignal,
): Promise<{ readonly ok: true; readonly snapshot: ConsoleSnapshot } | { readonly ok: false; readonly error: string }> {
  const timeoutMs = PERSON_ACTIONS.has(request.action)
    ? PERSON_ANSWER_TIMEOUT_MS
    : request.action === "stopEverything"
      ? STOP_TIMEOUT_MS
      : ACTION_TIMEOUT_MS;
  const response = await fetch("/api/console/action", {
    method: "POST",
    headers: { "content-type": "application/json", ...consoleHeaders() },
    body: JSON.stringify(request),
    signal: withTimeout(signal, timeoutMs),
  });
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    return {
      ok: false,
      error: extractErrorMessage(body, `Action ${request.action} failed (HTTP ${String(response.status)})`),
    };
  }
  if (!isLiveConsoleSnapshot(body)) {
    return {
      ok: false,
      error: `Action ${request.action} returned an invalid console snapshot.`,
    };
  }
  return { ok: true, snapshot: body };
}

async function fetchTtsAuditionBlob(voiceId: string, transcript: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch("/tts/bytes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model_id: "paradee-8m",
      transcript,
      voice: { mode: "id", id: voiceId },
      output_format: { container: "wav", encoding: "pcm_s16le", sample_rate: 24000 },
    }),
    signal: withTimeout(signal, AUDITION_TIMEOUT_MS),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as unknown;
    throw new Error(extractErrorMessage(payload, `TTS returned HTTP ${String(response.status)}`));
  }
  return await response.blob();
}

async function postVoiceSample(sample: VoiceSample, signal: AbortSignal): Promise<ConsoleSnapshot> {
  const form = new FormData();
  form.set("clip", sample.clip);
  form.set("name", sample.name);
  form.set("language", sample.language);
  form.set("access", sample.access === "VoicePublic" ? "public" : "private");
  form.set("speaker_consent", "true");
  const response = await fetch("/voices/clone", {
    method: "POST",
    body: form,
    signal: withTimeout(signal, CLONE_TIMEOUT_MS),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as unknown;
    throw new Error(extractErrorMessage(payload, `The voice was not cloned (HTTP ${String(response.status)})`));
  }
  const snapshot = await fetchLiveSnapshot(signal);
  if (typeof snapshot === "string") {
    throw new Error("The voice was cloned, but the Control Panel lost its connection.");
  }
  return snapshot;
}

async function fetchLiveSnapshot(signal?: AbortSignal): Promise<ConsoleSnapshot | "locked" | "disconnected"> {
  const response = await fetch("/api/console/snapshot", {
    headers: { accept: "application/json", ...consoleHeaders() },
    signal: withTimeout(signal, SNAPSHOT_TIMEOUT_MS),
  });
  if (response.status === 401) return "locked";
  const payload = response.ok ? ((await response.json().catch(() => null)) as unknown) : null;
  return isLiveConsoleSnapshot(payload) ? payload : "disconnected";
}

function createAudioPlayer() {
  let currentAudio: HTMLAudioElement | null = null;
  let currentAudioUrl: string | null = null;

  const release = () => {
    if (currentAudio !== null) {
      const prev = currentAudio;
      currentAudio = null;
      prev.onended = null;
      prev.onerror = null;
      prev.pause();
      prev.removeAttribute("src");
    }
    if (currentAudioUrl !== null && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(currentAudioUrl);
      currentAudioUrl = null;
    }
  };

  const playBlob = (
    blob: Blob,
    voiceId: string,
    isCurrent: () => boolean,
    onUpdate: (audition: VoiceAuditionState) => void,
  ) => {
    if (typeof Audio === "undefined" || typeof URL.createObjectURL !== "function") {
      onUpdate({ status: "playing", voiceId, message: `Received ${String(blob.size)} bytes from /tts/bytes` });
      return;
    }
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    currentAudioUrl = url;
    audio.onended = () => {
      if (isCurrent() && currentAudio === audio) {
        release();
        onUpdate(IDLE_AUDITION);
      }
    };
    audio.onerror = () => {
      if (isCurrent() && currentAudio === audio) {
        release();
        onUpdate({ status: "error", voiceId, message: "Browser could not decode audition audio." });
      }
    };
    onUpdate({ status: "playing", voiceId, message: `Playing ${voiceId} (${String(blob.size)} bytes)` });
    void audio.play().catch((cause: unknown) => {
      if (!isCurrent()) return;
      release();
      onUpdate({ status: "error", voiceId, message: toErrorMessage(cause) });
    });
  };

  return { release, playBlob };
}

function createConsoleStore(): ConsoleStore {
  let state = INITIAL_STATE;
  let auditionSeq = 0;
  let stopAudition: (() => void) | undefined;
  let dispatchGen = 0;
  let drainingQueue = false;
  const actionQueue: ConsoleActionRequest[] = [];
  let stopDrain: (() => void) | undefined;
  const audioPlayer = createAudioPlayer();
  const listeners = new Set<() => void>();
  let stopProbe: (() => void) | undefined;

  const cancelAudition = () => {
    auditionSeq += 1;
    stopAudition?.();
    stopAudition = undefined;
    audioPlayer.release();
  };

  const emit = (change: Partial<ConsoleStoreState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) {
      listener();
    }
  };

  const drainLiveActionQueue = (gen: number) => {
    const program = Effect.gen(function* () {
      while (actionQueue.length > 0 && gen === dispatchGen) {
        const nextRequest = actionQueue.shift();
        if (nextRequest === undefined) break;
        const outcome = yield* Effect.tryPromise({
          try: (signal) => postLiveAction(nextRequest, signal),
          catch: (cause) => toErrorMessage(cause),
        }).pipe(Effect.catch((error) => Effect.succeed({ ok: false as const, error })));

        if (gen !== dispatchGen) return;
        if (outcome.ok) {
          emit({
            snapshot: outcome.snapshot,
            actionError: "",
            issuedToken: outcome.snapshot.issuedToken ?? state.issuedToken,
          });
        } else {
          emit({ actionError: outcome.error });
        }
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (gen === dispatchGen) {
            drainingQueue = false;
            stopDrain = undefined;
          }
        }),
      ),
    );
    const fiber = Effect.runFork(program);
    stopDrain = () => {
      fiber.interruptUnsafe();
    };
  };

  const dispatch = (request: ConsoleActionRequest) => {
    if (request.action === "stopEverything") {
      dispatchGen += 1;
      stopDrain?.();
      stopDrain = undefined;
      actionQueue.length = 0;
      actionQueue.push(request);
      drainingQueue = true;
      drainLiveActionQueue(dispatchGen);
      return;
    }
    actionQueue.push(request);
    if (!drainingQueue) {
      drainingQueue = true;
      drainLiveActionQueue(dispatchGen);
    }
  };

  const auditionVoice = (voiceId: string, transcriptRaw: string) => {
    const transcript = transcriptRaw.trim() || "Bluebox local voice check.";
    cancelAudition();
    const mySeq = auditionSeq;

    emit({ audition: { status: "loading", voiceId, message: `Synthesizing ${voiceId}…` } });

    const fiber = Effect.runFork(
      Effect.tryPromise({
        try: (signal) => fetchTtsAuditionBlob(voiceId, transcript, signal),
        catch: (cause) => toErrorMessage(cause),
      }).pipe(
        Effect.match({
          onFailure: (message) => {
            if (mySeq !== auditionSeq) return;
            emit({ audition: { status: "error", voiceId, message } });
          },
          onSuccess: (blob) => {
            if (mySeq !== auditionSeq) return;
            audioPlayer.playBlob(blob, voiceId, () => mySeq === auditionSeq, (audition) => {
              emit({ audition });
            });
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (mySeq === auditionSeq) {
              stopAudition = undefined;
            }
          }),
        ),
      ),
    );
    stopAudition = () => {
      fiber.interruptUnsafe();
    };
  };

  const cloneVoice = (sample: VoiceSample) => {
    Effect.runFork(
      Effect.tryPromise({
        try: (signal) => postVoiceSample(sample, signal),
        catch: (cause) => toErrorMessage(cause),
      }).pipe(
        Effect.match({
          onFailure: (actionError) => emit({ actionError }),
          onSuccess: (snapshot) => emit({ snapshot, actionError: "" }),
        }),
      ),
    );
  };

  const probe = () => {
    const fiber = Effect.runFork(
      Effect.tryPromise({ try: (signal) => fetchLiveSnapshot(signal), catch: () => undefined }).pipe(
        Effect.orElseSucceed(() => "disconnected" as const),
        Effect.map((found) =>
          emit(typeof found === "string" ? { connectionState: found } : { connectionState: "live", snapshot: found }),
        ),
      ),
    );
    return () => {
      fiber.interruptUnsafe();
    };
  };

  return {
    get: () => state,
    dispatch,
    auditionVoice,
    cloneVoice,
    hideIssuedToken: () => emit({ issuedToken: undefined }),
    subscribe: (listener) => {
      listeners.add(listener);
      stopProbe ??= probe();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stopProbe?.();
        stopProbe = undefined;
        dispatchGen += 1;
        actionQueue.length = 0;
        drainingQueue = false;
        stopDrain?.();
        stopDrain = undefined;
        cancelAudition();
        state = INITIAL_STATE;
      };
    },
  };
}

const store = createConsoleStore();

export interface ConsoleActions {
  readonly setAsksFirst: (asks: boolean) => void;
  readonly stopEverything: () => void;
  readonly setRequireDisclosure: (required: boolean) => void;
  readonly saveNumber: (destination: string) => void;
  readonly forgetNumber: (destination: string) => void;
  readonly allowCallsAgain: (destination: string) => void;
  readonly prepareCall: (input: {
    readonly destination: string;
    readonly voiceId: string;
    readonly mode: Call.CallMode;
    readonly objective: string;
  }) => void;
  readonly approveAndDial: (callId: string) => void;
  readonly sendRelayReply: (callId: string, text: string) => void;
  readonly simulateCallerTurn: (callId: string, text: string) => void;
  readonly completeCall: (callId: string) => void;
  readonly killCall: (callId: string) => void;
  readonly cloneVoice: (sample: VoiceSample) => void;
  readonly hideIssuedToken: () => void;
  readonly deleteVoice: (voiceId: string) => void;
  readonly auditionVoice: (voiceId: string, transcript: string) => void;
  readonly startPairing: (clientName: string) => void;
  readonly approvePairing: (sessionId: string) => void;
  readonly collectPairing: (sessionId: string) => void;
  readonly revokePairing: (sessionId: string) => void;
  readonly revokeToken: (tokenId: string) => void;
  readonly switchOffLink: () => void;
}

const actions: ConsoleActions = {
  setAsksFirst: (asks) => store.dispatch({ action: "setAsksFirst", payload: { asks } }),
  stopEverything: () => store.dispatch({ action: "stopEverything" }),
  setRequireDisclosure: (required) => store.dispatch({ action: "setRequireDisclosure", payload: { required } }),
  saveNumber: (destination) => store.dispatch({ action: "saveNumber", payload: { destination } }),
  forgetNumber: (destination) => store.dispatch({ action: "forgetNumber", payload: { destination } }),
  allowCallsAgain: (destination) => store.dispatch({ action: "allowCallsAgain", payload: { destination } }),
  prepareCall: (payload) => store.dispatch({ action: "prepareCall", payload }),
  approveAndDial: (callId) => store.dispatch({ action: "approveAndDial", payload: { callId } }),
  sendRelayReply: (callId, text) => store.dispatch({ action: "sendRelayReply", payload: { callId, text } }),
  simulateCallerTurn: (callId, text) => store.dispatch({ action: "simulateCallerTurn", payload: { callId, text } }),
  completeCall: (callId) => store.dispatch({ action: "completeCall", payload: { callId } }),
  killCall: (callId) => store.dispatch({ action: "killCall", payload: { callId } }),
  cloneVoice: store.cloneVoice,
  hideIssuedToken: store.hideIssuedToken,
  deleteVoice: (voiceId) => store.dispatch({ action: "deleteVoice", payload: { voiceId } }),
  auditionVoice: store.auditionVoice,
  startPairing: (clientName) => store.dispatch({ action: "startPairing", payload: { clientName } }),
  approvePairing: (sessionId) => store.dispatch({ action: "approvePairing", payload: { sessionId } }),
  collectPairing: (sessionId) => store.dispatch({ action: "collectPairing", payload: { sessionId } }),
  revokePairing: (sessionId) => store.dispatch({ action: "revokePairing", payload: { sessionId } }),
  revokeToken: (tokenId) => store.dispatch({ action: "revokeToken", payload: { tokenId } }),
  switchOffLink: () => store.dispatch({ action: "switchOffLink" }),
};

export function useConsole(): ConsoleStoreState & { readonly actions: ConsoleActions } {
  return { ...useSyncExternalStore(store.subscribe, store.get, store.get), actions };
}
