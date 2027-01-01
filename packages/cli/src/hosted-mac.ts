// spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import { SOUND_RATE, type HostedCall } from "./hosted-call.ts";
import { isRefusal } from "./hosted.ts";
import type { WhenToBegin } from "./talk-order.ts";

const BYTES_A_MESSAGE = 9_600;
const MOST_EARLY_ASKS = 2;
const QUICK_FAILURE_MS = 1_000;

export interface BridgeEvent {
  readonly type?: string;
  readonly id?: string;
  readonly text?: string;
  readonly engine?: string;
  readonly sttLatencyMs?: number;
  readonly audioMs?: number;
  readonly quietMs?: number;
  readonly wav?: string;
}

export interface HeardWords<Mark> {
  readonly type: "heard";
  readonly text: string;
  readonly engine: string;
  readonly sttLatencyMs: number;
  readonly audioMs: number;
  readonly mark: Mark | undefined;
}

export interface BridgeVoice<Mark = undefined> {
  readonly speak: (text: string, when?: WhenToBegin) => string;
  readonly drop: (id: string) => void;
  readonly take: (event: BridgeEvent, mark?: Mark) => boolean;
}

export function createBridgeVoice<Mark = undefined>(options: {
  readonly hosted: Pick<HostedCall, "say" | "hear">;
  readonly send: (message: Readonly<Record<string, unknown>>) => void;
  readonly onHeard: (event: HeardWords<Mark>) => void;
  readonly onTrouble: (cause: unknown, mark?: Mark) => void;
  readonly onFirstSound: (afterLastWordMs: number) => void;
}): BridgeVoice<Mark> {
  const { hosted, send } = options;
  const dropped = new Set<string>();
  let count = 0;
  let early: { readonly id: string; readonly sound: Uint8Array; readonly words: Promise<string> | undefined; failedAfterMs: number } | undefined;
  let earlyAsks = 0;
  let theyWereDoneAt: number | undefined;
  let earlierWords: Promise<void> = Promise.resolve();

  const hear = async (sound: Promise<string>, before: Promise<void>, startedAt: number, audioMs: number, mark: Mark | undefined): Promise<void> => {
    try {
      const text = await sound;
      const sttLatencyMs = Math.round(performance.now() - startedAt);
      await before;
      options.onHeard({ type: "heard", text, engine: "hosted", sttLatencyMs, audioMs, mark });
    } catch (cause: unknown) {
      options.onTrouble(cause, mark);
    }
  };

  const wordsOf = async (event: BridgeEvent): Promise<string> => {
    if (event.wav !== undefined) return hosted.hear(Buffer.from(event.wav, "base64"));
    const heard = early;
    if (heard === undefined || heard.id !== event.id) throw new Error("The sound of these words is missing.");
    if (heard.words === undefined) return hosted.hear(heard.sound);
    try {
      return await heard.words;
    } catch (cause: unknown) {
      if (isRefusal(cause) || heard.failedAfterMs > QUICK_FAILURE_MS) throw cause;
      return hosted.hear(heard.sound);
    }
  };

  return {
    speak: (text, when = "now") => {
      count += 1;
      const id = String(count);
      send({ type: "speak", id, text, rate: SOUND_RATE, ...(when === "only-if-quiet" ? { onlyIfQuiet: true } : when === "wait-for-quiet" ? { waitForQuiet: true } : {}) });
      void hosted
        .say(text, (pcm) => {
          for (let at = 0; at < pcm.byteLength; at += BYTES_A_MESSAGE) {
            send({ type: "sound", id, pcm: Buffer.from(pcm.subarray(at, at + BYTES_A_MESSAGE)).toString("base64") });
          }
        })
        .finally(() => send({ type: "said", id }))
        .catch((cause: unknown) => {
          if (!dropped.has(id)) options.onTrouble(cause);
        });
      return id;
    },
    drop: (id) => {
      dropped.add(id);
      send({ type: "drop", id });
    },
    take: (event, mark) => {
      if (event.type === "sounding") {
        if (theyWereDoneAt !== undefined) options.onFirstSound(Math.round(performance.now() - theyWereDoneAt));
        theyWereDoneAt = undefined;
        return true;
      }
      if (event.type === "pause" && event.id !== undefined && event.wav !== undefined) {
        const sound = Buffer.from(event.wav, "base64");
        earlyAsks += 1;
        const words = earlyAsks > MOST_EARLY_ASKS ? undefined : hosted.hear(sound);
        const asked = { id: event.id, sound, words, failedAfterMs: 0 };
        const askedAt = performance.now();
        void words?.catch(() => {
          asked.failedAfterMs = performance.now() - askedAt;
        });
        early = asked;
        return true;
      }
      if (event.type !== "utterance") return false;
      const startedAt = performance.now();
      earlyAsks = 0;
      theyWereDoneAt = startedAt - (event.quietMs ?? 0);
      earlierWords = hear(wordsOf(event), earlierWords, startedAt, event.audioMs ?? 0, mark);
      return true;
    },
  };
}
