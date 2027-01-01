// spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import fs from "node:fs";
import path from "node:path";
import { CLOUD_ADDRESS, CLOUD_BRAIN_MODEL, CLOUD_LIMITS, Call, DEFAULT_LOCAL_VOICES, HomeRules, sha256Hex } from "@bluebox/core";
import { computePcm16Rms, encodePcm16ToWav, writePrivateFile } from "@bluebox/voice";
import type { ChatTurnMessage } from "./commands/brain.ts";
import {
  noItIsAnAi,
  onlyTrueWords,
  openWith,
  questionPrompt,
  readQuestion,
  sayOnlyWhoItIs,
  yesItIsAnAi,
  type FirstWords,
} from "./first-words.ts";
import {
  ANSWER_IN_A_CALL_MS,
  ANSWER_MS,
  HostedTrouble,
  connectHosted,
  isRefusal,
  needHostedAccess,
  readPickedVoice,
  thinkWhole,
  type HostedAccess,
  type HostedEngines,
  type HostedVoiceEntry,
} from "./hosted.ts";
import { openLiveEars, type LiveEars, type LiveNews } from "./live-ears.ts";
import { createSentenceCutter } from "./sentences.ts";
import { FREE_CALL_GOODBYE } from "./free-call.ts";

export const SOUND_RATE = CLOUD_LIMITS.speechSampleRate;
export const GENERAL_QUESTION = "Can you help me with something?";
export const SORRY_GOODBYE = "I am sorry, I have to hang up now. Goodbye.";
export const SAY_AGAIN = "Sorry, I did not catch that. Could you say it again?";
export const ONE_MOMENT = "One moment, please.";

const MADE_BY_AI = "This sound was made by AI (Bluebox).";
export const VOICE_LINES_FOLDER = "voice-lines";
const STANDARD_NAMES: ReadonlySet<string> = new Set([
  "",
  "alloy",
  "echo",
  "fable",
  "onyx",
  "nova",
  "shimmer",
  ...DEFAULT_LOCAL_VOICES.map(({ voiceId }) => voiceId),
]);
const MOST_REPLY_TOKENS = 600;
const QUESTION_TRIES = 2;
const WRITE_IT_NOW = "Write the question now.";
const LINES_AT_ONCE = 2;
const EARS_RATE = 16_000;
const LEAST_BYTES_A_LETTER = 960;
const SOFTEST_LINE = 0.001;

export interface HostedCall {
  readonly address: string;
  readonly voiceId: string;
  readonly first: FirstWords;
  readonly say: (text: string, onSound: (pcm: Uint8Array) => void) => Promise<void>;
  readonly hear: (wav: Uint8Array) => Promise<string>;
  readonly hearLive?: (rate: number, news: LiveNews) => LiveEars;
  readonly think: HostedEngines["think"];
  readonly answer: (
    systemPrompt: string,
    history: readonly ChatTurnMessage[],
    onSentence: (sentence: string) => void,
  ) => Promise<{ readonly spoken: string; readonly endCall: boolean; readonly latencyMs: number }>;
  readonly isFree?: boolean;
  readonly close: () => void;
}

export function forgetFetchedLines(dataDir: string): void {
  fs.rmSync(path.join(dataDir, VOICE_LINES_FOLDER), { recursive: true, force: true });
}

// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"
function usualVoice(voices: readonly HostedVoiceEntry[], picked: string): HostedVoiceEntry | undefined {
  const chosen = voices.find(({ id }) => id === picked);
  const [newest] = voices.filter(({ kind }) => kind === "own").sort((a, b) => b.createdAt - a.createdAt);
  const ready = voices.find(({ kind }) => kind === "ready");
  const speaker = HomeRules.whoSpeaks(chosen !== undefined, newest !== undefined, ready !== undefined);
  return { ThePickedVoice: chosen, TheNewestOwnVoice: newest, TheFirstReadyVoice: ready, NoVoiceYet: undefined }[speaker];
}

export function pickVoice(voices: readonly HostedVoiceEntry[], wanted: string, picked = ""): HostedVoiceEntry {
  const named = voices.find(({ id }) => id === wanted);
  if (named !== undefined) return named;
  const usual = usualVoice(voices.filter(({ needsPlan }) => needsPlan !== true), picked) ?? usualVoice(voices, picked);
  if (usual === undefined) {
    throw new HostedTrouble("NOT_FOUND", `You have no voice yet. Make one on ${CLOUD_ADDRESS}/voice first.`);
  }
  if (!STANDARD_NAMES.has(wanted)) {
    throw new HostedTrouble("NOT_FOUND", `You have no voice with the id "${wanted}". Your voices: ${voices.map(({ id, name }) => `${id} (${name})`).join(", ")}`);
  }
  return usual;
}

export function samplesOf(pcm: Uint8Array): Int16Array {
  const copy = new Uint8Array(pcm);
  return new Int16Array(copy.buffer, 0, Math.floor(copy.byteLength / 2));
}

export function wavMadeByAi(samples: Int16Array, rate: number): Uint8Array {
  const words = Buffer.from(`${MADE_BY_AI}${"\0".repeat(2 - (MADE_BY_AI.length % 2))}`, "latin1");
  const head = Buffer.alloc(20);
  head.write("LIST", 0, "latin1");
  head.writeUInt32LE(words.length + 12, 4);
  head.write("INFOICMT", 8, "latin1");
  head.writeUInt32LE(words.length, 16);
  const file = Buffer.concat([encodePcm16ToWav(samples, rate, 1), head, words]);
  file.writeUInt32LE(file.length - 8, 4);
  return new Uint8Array(file);
}

function isWholeLine(text: string, pcm: Uint8Array): boolean {
  if (pcm.byteLength % 2 !== 0 || pcm.byteLength < text.length * LEAST_BYTES_A_LETTER) return false;
  return computePcm16Rms(samplesOf(pcm)) >= SOFTEST_LINE;
}

async function fetchSound(engines: HostedEngines, text: string, voiceId: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  await engines.speak(text, voiceId, (part) => parts.push(part));
  const pcm = new Uint8Array(Buffer.concat(parts));
  if (!isWholeLine(text, pcm)) throw new HostedTrouble("NO_ANSWER", "The hosted voice sent no usable sound.");
  return pcm;
}

export async function fetchLine(engines: HostedEngines, dataDir: string, text: string, voiceId: string): Promise<Uint8Array> {
  const file = path.join(dataDir, VOICE_LINES_FOLDER, `${sha256Hex(`${engines.address}|${voiceId}|${text}`)}.pcm`);
  if (fs.existsSync(file)) {
    const kept = new Uint8Array(fs.readFileSync(file));
    if (isWholeLine(text, kept)) return kept;
  }
  const pcm = await fetchSound(engines, text, voiceId);
  writePrivateFile(file, pcm);
  return pcm;
}

export async function askInOneBreath(engines: HostedEngines, callerName: string, task: string): Promise<FirstWords> {
  const prompt = questionPrompt(callerName, task);
  for (let tries = 0; tries < QUESTION_TRIES; tries += 1) {
    const question = readQuestion({ callerName }, await thinkWhole(engines, prompt, WRITE_IT_NOW, MOST_REPLY_TOKENS, 0.2), task);
    if (question !== "") return openWith(callerName, question);
  }
  return openWith(callerName, GENERAL_QUESTION);
}

export async function onlyIfTheBrainAnswers(engines: HostedEngines, first: FirstWords): Promise<FirstWords> {
  await engines.think([{ role: "user", content: "Say only: ready" }], MOST_REPLY_TOKENS, () => undefined);
  return first;
}

export async function answerInSentences(
  engines: HostedEngines,
  first: Pick<FirstWords, "callerName">,
  systemPrompt: string,
  history: readonly ChatTurnMessage[],
  onSentence: (sentence: string) => void,
): Promise<{ readonly spoken: string; readonly endCall: boolean; readonly latencyMs: number }> {
  const startedAt = performance.now();
  let latencyMs: number | undefined;
  let hasSpoken = false;
  const cutter = createSentenceCutter((sentence) => {
    hasSpoken = true;
    latencyMs ??= Math.round(performance.now() - startedAt);
    onSentence(sentence);
  }, (sentence) => onlyTrueWords(first, sentence));
  try {
    await engines.think([{ role: "system", content: systemPrompt }, ...history], MOST_REPLY_TOKENS, cutter.add);
  } catch (cause: unknown) {
    if (!hasSpoken) throw cause;
  }
  const { spoken, endCall } = cutter.finish();
  if (spoken === "" && !endCall) throw new HostedTrouble("NO_ANSWER", "The brain gave an empty answer.");
  return { spoken, endCall, latencyMs: latencyMs ?? Math.round(performance.now() - startedAt) };
}

function withVoice(engines: HostedEngines, voiceId: string, first: FirstWords, lines: ReadonlyMap<string, Uint8Array>): HostedCall {
  return {
    address: engines.address,
    voiceId,
    first,
    say: async (text, onSound) => {
      const fetched = lines.get(text);
      if (fetched === undefined) await engines.speak(text, voiceId, onSound);
      else onSound(fetched);
    },
    hear: (wav) => engines.hear(wav),
    think: engines.think,
    answer: (systemPrompt, history, onSentence) => answerInSentences(engines, first, systemPrompt, history, onSentence),
    close: engines.close,
  };
}

export async function openHostedTalk(access: HostedAccess, voiceId: string, picked = ""): Promise<HostedCall> {
  const engines = connectHosted(access);
  try {
    return withVoice(engines, pickVoice(await engines.voices(), voiceId, picked).id, sayOnlyWhoItIs(""), new Map());
  } catch (cause: unknown) {
    engines.close();
    throw cause;
  }
}

export async function fetchOpening(dataDir: string, access: HostedAccess, text: string): Promise<Uint8Array> {
  const engines = connectHosted(access);
  try {
    const { id } = pickVoice(await engines.voices(), "", readPickedVoice(dataDir));
    return wavMadeByAi(samplesOf(await fetchLine(engines, dataDir, text, id)), SOUND_RATE);
  } finally {
    engines.close();
  }
}

export async function openHostedCall(options: {
  readonly dataDir: string;
  readonly voiceId: string;
  readonly begin: (engines: HostedEngines) => Promise<FirstWords>;
  readonly callerName: string;
  readonly goodbyes: readonly string[];
}): Promise<HostedCall> {
  let mostWaitMs = ANSWER_MS;
  const access = needHostedAccess(options.dataDir);
  const engines = connectHosted(access, () => mostWaitMs);
  const lines = new Map<string, Uint8Array>();
  try {
    const [voices, money] = await Promise.all([engines.voices(), engines.money()]);
    const isFree = money?.hasPlan === false && money.freeCall?.answer === "ItIsThere";
    const { id: voiceId } = pickVoice(voices, options.voiceId, readPickedVoice(options.dataDir));
    const { callerName } = options;
    const wanted = [...(isFree ? [FREE_CALL_GOODBYE] : []), ...options.goodbyes, sayOnlyWhoItIs(callerName).words, SORRY_GOODBYE, SAY_AGAIN, ONE_MOMENT, yesItIsAnAi({ callerName }), noItIsAnAi({ callerName })];
    const fetchNext = async (): Promise<void> => {
      for (let text = wanted.shift(); text !== undefined; text = wanted.shift()) {
        lines.set(text, await fetchLine(engines, options.dataDir, text, voiceId));
      }
    };
    const fetchOpeningWords = async (): Promise<FirstWords> => {
      const first = await options.begin(engines);
      lines.set(first.words, await fetchSound(engines, first.words, voiceId));
      return first;
    };
    const [first] = await Promise.all([
      fetchOpeningWords(),
      engines.hear(encodePcm16ToWav(new Int16Array(EARS_RATE / 2), EARS_RATE, 1)),
      ...Array.from({ length: LINES_AT_ONCE }, fetchNext),
    ]);
    mostWaitMs = ANSWER_IN_A_CALL_MS;
    const names = callerName === "" ? [] : [callerName];
    return { ...withVoice(engines, voiceId, first, lines), isFree, hearLive: (rate, news) => openLiveEars(access, { rate, names }, news) };
  } catch (cause: unknown) {
    engines.close();
    throw cause;
  }
}

export interface Turn {
  readonly start: () => void;
  readonly done: () => void;
  readonly wordsAfter: (cause: unknown) => "nothing" | "ask-again" | "goodbye";
}

export function createTroubleCounter(): () => Turn {
  let failedInARow = 0;
  let lastWentWell = false;
  const lookBack = () => {
    if (lastWentWell) failedInARow = 0;
  };
  return () => {
    let hasFailed = false;
    lookBack();
    return {
      start: lookBack,
      done: () => {
        if (!hasFailed) lastWentWell = true;
      },
      wordsAfter: (cause) => {
        if (hasFailed && !isRefusal(cause)) return "nothing";
        const words = Call.wordsAfterTurn(isRefusal(cause) ? "TurnRefused" : "TurnFailed", failedInARow);
        if (!hasFailed) failedInARow += 1;
        hasFailed = true;
        lastWentWell = false;
        return words === "AskAgain" ? "ask-again" : "goodbye";
      },
    };
  };
}

export function describeHostedBrain(address: string) {
  return { kind: "hosted", label: "Bluebox", baseUrl: address, model: CLOUD_BRAIN_MODEL } as const;
}
