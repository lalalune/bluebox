import type { ReadyVoiceView, VoiceView } from "@bluebox/core";
import { anotherMaySpeak, louderBy, whoSpeaksUnasked, type Picked } from "../../gen/cloud__voices.ts";
import type { Env } from "../env.vibe";
import type { Copies, Copy } from "../speech/speak.vibe";

const LANGUAGE = "en";
const HEARD_ON = "2026-12-31";

interface ReadyVoice extends ReadyVoiceView {
  readonly at: Readonly<Record<"cartesia" | "own", string | null>>;
  readonly checked: string;
  readonly loudness: number;
}

// spec/cloud/voices.md, "Story: Speak with my own copied voice / Ready voices speak from the first day, without any copy"
export const READY_VOICES: readonly ReadyVoice[] = [
  {
    id: "ready_skylar",
    name: "Skylar",
    line: "Warm and friendly, an American woman",
    at: { cartesia: "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4", own: null },
    checked: HEARD_ON,
    loudness: -143,
  },
  {
    id: "ready_daniel",
    name: "Daniel",
    line: "Calm and steady, an American man",
    at: { cartesia: "47c38ca4-5f35-497b-b1a3-415245fb35e1", own: null },
    checked: HEARD_ON,
    loudness: -191,
  },
  {
    id: "ready_jacqueline",
    name: "Jacqueline",
    line: "Pleasant and clear, an American woman",
    at: { cartesia: "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc", own: null },
    checked: HEARD_ON,
    loudness: -170,
  },
  {
    id: "ready_gemma",
    name: "Gemma",
    line: "Pleasant and calm, a British woman",
    at: { cartesia: "62ae83ad-4f6a-430b-af41-a9bede9286ca", own: null },
    checked: HEARD_ON,
    loudness: -179,
  },
  {
    id: "ready_archie",
    name: "Archie",
    line: "Calm and steady, a British man",
    at: { cartesia: "ef191366-f52f-447a-a398-ed8c0f2943a1", own: null },
    checked: HEARD_ON,
    loudness: -221,
  },
];

export interface UsableVoice extends ReadyVoiceView, Copy {
  readonly kind: "own" | "ready";
  readonly createdAt: number;
}

/** @throws {never} */
export function readyVoices(env: Pick<Env, "CLOUD_VOICE_KIND">): readonly UsableVoice[] {
  const { CLOUD_VOICE_KIND: kind } = env;
  if (kind !== "cartesia" && kind !== "own") return [];
  return READY_VOICES.flatMap(({ id, name, line, at, loudness }): readonly UsableVoice[] => {
    const there = at[kind];
    return there === null ? [] : [{ id, name, line, kind: "ready", createdAt: 0, language: LANGUAGE, providerId: `${kind}:${there}`, louderBy: louderBy(loudness) }];
  });
}

interface Choice {
  readonly own: readonly (VoiceView & Copy)[];
  readonly gone: ReadonlySet<string>;
}

/** @throws {never} */
export function voicesToUse(env: Pick<Env, "CLOUD_VOICE_KIND">, { own, gone }: Choice): readonly UsableVoice[] {
  return [
    ...own.map((voice) => ({ ...voice, kind: "own", line: "Your own voice" }) as const),
    ...readyVoices(env).filter(({ id }) => !gone.has(id)),
  ];
}

// spec/cloud/voices.md, "Story: Speak with my own copied voice / A ready voice that is gone is replaced by the next one"
/** @throws {never} */
export function whoMaySpeak(env: Pick<Env, "CLOUD_VOICE_KIND">, choice: Choice, pickedId?: string): Copies | undefined {
  const all = voicesToUse(env, choice);
  const wanted = pickedId === undefined ? all[0] : all.find(({ id }) => id === pickedId);
  const picked: Picked = pickedId === undefined ? "NobodyPicked" : readyVoices(env).some(({ id }) => id === pickedId) ? "AReadyVoice" : "AnOwnVoice";
  const left = all.filter((voice) => voice.kind === "ready" && voice !== wanted);
  const [first, ...others] = [...(wanted === undefined ? [] : [wanted]), ...(anotherMaySpeak(picked, left.length) ? left : [])];
  return first === undefined ? undefined : [first, ...others];
}

/** @throws {never} */
export function speaksUnasked(own: readonly VoiceView[], ready: readonly ReadyVoiceView[]): string | null {
  const speaker = whoSpeaksUnasked(own.length, ready.length);
  return { TheNewestOwnVoice: own[0]?.id, TheFirstReadyVoice: ready[0]?.id, NobodySpeaks: undefined }[speaker] ?? null;
}
