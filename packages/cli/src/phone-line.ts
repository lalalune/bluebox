// spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"
import { Call } from "@bluebox/core";
import type { BlueboxStoreHandle } from "@bluebox/phone";
import {
  computePcm16Rms,
  concatPcm16,
  decodeMulaw,
  decodeWavToPcm16,
  encodeMulaw,
  encodePcm16ToWav,
  resamplePcm16,
  type VoiceClient,
} from "@bluebox/voice";
import { Duration, Effect } from "effect";
import {
  discoverLiveBrain,
  generateBrainReply,
  type ChatTurnMessage,
  type DiscoverBrainOptions,
  type DiscoveredBrain,
} from "./commands/brain.ts";
import { createLineNote } from "./call-note.ts";
import { recordCallTrouble } from "./context.ts";
import { answerWhetherItIsAnAi, callPrompt, withoutSayingItAgain, onlyTrueText, sayOnlyWhoItIs, taskAlone, taskForAnAgent, type FirstWords } from "./first-words.ts";
import { CARRIER_TONE_LOUDNESS, holdTheLine, promptAfter, talkWhileTheyListen, type HeldLine, type HoldLine } from "./hold/attach.ts";
import type { HoldKeeper } from "./hold/keeper.ts";
import { ONE_MOMENT, SAY_AGAIN, SORRY_GOODBYE, SOUND_RATE, createTroubleCounter, describeHostedBrain, type HostedCall } from "./hosted-call.ts";
import { askConnectedAgent, type CallerRelay } from "./relay.ts";
import { createSpeechQueue } from "./speech-queue.ts";

const LINE_RATE = 8000;
const LISTEN_RATE = 16_000;
const LOWEST_WAV_RATE = 8000;
const HIGHEST_WAV_RATE = 96_000;
const SPEECH_LOUDNESS = 0.015;
const SHORTEST_UTTERANCE = 1600;
const LONGEST_UTTERANCE = 120_000;
const SILENCE_AFTER_UTTERANCE = 4400;
const SILENCE_BEFORE_HOSTED_ANSWER = 3040;
const MAX_WAITING_UTTERANCES = 4;
const MAX_HISTORY_TURNS = 14;
const FAILED_TURNS_BEFORE_HANGUP = 2;
const SAMPLES_AT_ONCE = (SOUND_RATE * 20) / 1000;
const FIRST_MOVE_LOOK_MS = 50;
const BETWEEN_TWO_PARTS_MS = 100;

export interface PhoneLine {
  readonly store: BlueboxStoreHandle;
  readonly voiceClient: VoiceClient;
  readonly openHosted?: () => Promise<HostedCall>;
  readonly first: FirstWords;
  readonly relayHub: CallerRelay | undefined;
  readonly call: { readonly callId: string; readonly voiceId: string; readonly objective: string };
  readonly brain?: DiscoverBrainOptions;
  readonly holdMinutes?: number;
  readonly onOutcome?: (outcome: string) => void;
  readonly isOpen: () => boolean;
  readonly sendAudio: (ulaw: Uint8Array) => Promise<void> | void;
  readonly giveUp: (trouble: string, wordsAreOnTheLine?: boolean) => void;
  readonly onGoodbye: () => void;
  readonly onOpen?: () => Promise<void>;
  readonly onTurn?: (speaker: "TurnAgent" | "TurnCaller", text: string) => void;
  readonly onTrouble: (trouble: string) => void;
}

export interface PhoneConversation {
  readonly open: () => void;
  readonly hear: (ulaw: Uint8Array) => void;
  readonly forgetSpeech: () => void;
  readonly sayGoodbye: (text: string) => void;
  readonly turnCount: () => number;
  readonly close: () => void;
}

function wavToLineAudio(wav: Uint8Array): Uint8Array {
  const decoded = decodeWavToPcm16(wav);
  if (decoded === undefined || decoded.sampleRate < LOWEST_WAV_RATE || decoded.sampleRate > HIGHEST_WAV_RATE) {
    return new Uint8Array(0);
  }
  return encodeMulaw(resamplePcm16(decoded.samples, decoded.sampleRate, LINE_RATE));
}

function toLineSound(send: (ulaw: Uint8Array) => Promise<void> | void) {
  let kept = new Uint8Array(0);
  let before = 0;
  const encode = (bytes: Uint8Array) => {
    const pcm = new Int16Array(new Uint8Array(bytes).buffer);
    const smooth = Int16Array.from(pcm, (sample, at) => Math.round(((pcm[at - 1] ?? before) + sample + (pcm[at + 1] ?? sample)) / 3));
    before = pcm.at(-1) ?? 0;
    return encodeMulaw(resamplePcm16(smooth, SOUND_RATE, LINE_RATE));
  };
  return {
    sound: async (part: Uint8Array) => {
      const all = new Uint8Array(kept.byteLength + part.byteLength);
      all.set(kept);
      all.set(part, kept.byteLength);
      const whole = all.byteLength - (all.byteLength % (SAMPLES_AT_ONCE * 2));
      kept = all.slice(whole);
      if (whole > 0) await send(encode(all.slice(0, whole)));
    },
    end: async () => {
      const rest = kept.slice(0, kept.byteLength - (kept.byteLength % 6));
      kept = new Uint8Array(0);
      if (rest.byteLength > 0) await send(encode(rest));
    },
  };
}

// spec/call/hold.md, "Story: Wait on hold and get through a menu"
type Waiting = Pick<HoldLine, "isSpeaking" | "isOver" | "greet" | "introduce" | "answer" | "say" | "sayGoodbye" | "finish" | "trouble">;

function waitOnTheLine({ store, call, holdMinutes = 0 }: PhoneLine, hosted: HostedCall, waiting: Waiting): HeldLine {
  return holdTheLine({
    ...waiting,
    hosted,
    holdMinutes,
    objective: call.objective,
    soundRate: SOUND_RATE,
    toneLoudness: CARRIER_TONE_LOUDNESS,
    openAfterMs: Call.quietSecondsBeforeTheOpening * 1000,
    rate: LINE_RATE,
    show: createLineNote(store, call.callId),
    note: (text) => void Effect.runPromise(store.recordCallTurn({ callId: call.callId, speaker: "TurnSystem", text })).catch(() => undefined),
  });
}

function createMouth(line: Pick<PhoneLine, "sendAudio">) {
  let speakingUntil = 0;
  return {
    isSpeaking: () => performance.now() < speakingUntil + BETWEEN_TWO_PARTS_MS,
    send: (ulaw: Uint8Array) => {
      speakingUntil = Math.max(performance.now(), speakingUntil) + (ulaw.byteLength / LINE_RATE) * 1000;
      return line.sendAudio(ulaw);
    },
  };
}

function createTurnQueue(
  takeTurn: (pcm8k: Int16Array) => Promise<void>,
  onFailure: (error: unknown, inARow: number) => Promise<void>,
): { readonly start: (work: () => Promise<void>) => void; readonly hear: (pcm8k: Int16Array) => void } {
  let busy = false;
  let waiting: Int16Array[] = [];
  let failures = 0;
  const run = async (work: () => Promise<void>): Promise<void> => {
    busy = true;
    try {
      await work();
      failures = 0;
    } catch (error: unknown) {
      failures += 1;
      await onFailure(error, failures);
    }
    busy = false;
    if (waiting.length > 0) {
      const next = concatPcm16(waiting);
      waiting = [];
      await run(() => takeTurn(next));
    }
  };
  return {
    start: (work) => {
      if (!busy) void run(work);
    },
    hear: (pcm8k) => {
      if (busy) {
        waiting = [...waiting, pcm8k].slice(-MAX_WAITING_UTTERANCES);
      } else {
        void run(() => takeTurn(pcm8k));
      }
    },
  };
}

export function createPhoneConversation(line: PhoneLine): PhoneConversation {
  const { store, voiceClient, call, first } = line;
  let brain: DiscoveredBrain | undefined;
  let history: readonly ChatTurnMessage[] = [];
  let turnCount = 0;
  let opened = false;
  let theyHaveTalked = false;
  let leaving = false;
  let saying: Promise<void> = Promise.resolve();
  let speech: Int16Array[] = [];
  let speechSamples = 0;
  let silentSamples = 0;

  const forgetSpeech = () => {
    speech = [];
    speechSamples = 0;
    silentSamples = 0;
  };

  const remember = (role: "user" | "assistant", content: string) => {
    history = [...history, { role, content }].slice(-MAX_HISTORY_TURNS);
  };

  const recordTurn = async (speaker: "TurnAgent" | "TurnCaller", text: string) => {
    turnCount += 1;
    line.onTurn?.(speaker, text);
    await Effect.runPromise(store.recordCallTurn({ callId: call.callId, speaker, text })).catch(() => undefined);
  };

  let hosted: HostedCall | undefined;
  let keeper: HoldKeeper | undefined;
  let hasSaidWhy = false;
  const waitingWords: { readonly heard: string; readonly hello: string }[] = [];
  const mouth = createMouth(line);
  const mayTalk = () => line.isOpen() && !leaving && keeper?.mayTalk() !== false;
  const speechQueue = createSpeechQueue();
  const beginTurn = createTroubleCounter();
  let turn = beginTurn();
  let lastWordsAt = 0;

  const sayHosted = (voice: HostedCall, text: string): Promise<void> =>
    speechQueue((onSound) => voice.say(text, onSound), () => {
      const place = toLineSound((ulaw) => (line.isOpen() ? mouth.send(ulaw) : undefined));
      return { sound: place.sound, end: place.end };
    });

  const speak = async (text: string) => {
    const tts = await Effect.runPromise(
      voiceClient.synthesize({
        text,
        voiceId: call.voiceId,
        modelId: "paradee-8m",
        sampleRate: 24000,
        container: "wav",
        encoding: "pcm_s16le",
      }),
    );
    if (!line.isOpen()) return;
    await recordTurn("TurnAgent", text);
    await line.sendAudio(wavToLineAudio(tts.audio));
  };

  const say = (text: string): Promise<void> => {
    lastWordsAt = performance.now();
    if (hosted !== undefined) {
      void recordTurn("TurnAgent", text);
      saying = sayHosted(hosted, text);
      void saying.catch(() => undefined);
      return saying;
    }
    const said = saying.then(() => speak(text));
    saying = said.catch(() => undefined);
    return said;
  };

  const sayGoodbye = (text: string) => {
    if (leaving) return;
    leaving = true;
    forgetSpeech();
    void (turnCount > 0 ? say(text) : Promise.resolve()).catch(() => undefined).then(line.onGoodbye);
  };

  const untilTheFirstMove = async () => {
    const since = performance.now();
    const move = () => Call.firstMove(true, speech.length > 0, theyHaveTalked, Math.floor((performance.now() - since) / 1000));
    while (line.isOpen() && move() === "KeepListening") await Effect.runPromise(Effect.sleep(Duration.millis(FIRST_MOVE_LOOK_MS)));
  };

  const openCall = async () => {
    if (opened) return;
    await line.onOpen?.();
    hosted ??= await line.openHosted?.();
    if (hosted !== undefined && line.holdMinutes !== undefined) {
      keeper = keepTheLine(hosted);
      keeper.pickedUp();
      opened = true;
      return;
    }
    if (first.asks) await untilTheFirstMove();
    if (!line.isOpen()) return;
    await say(first.words);
    if (first.asks) remember("assistant", first.words);
    opened = true;
  };

  const writeDownWhatTheySaidMeanwhile = async (wav: Uint8Array) => {
    const heard = await hosted?.hear(wav).catch(() => "");
    if (heard === undefined || heard.replace(/[^a-zA-Z0-9]/g, "").length < 2) return;
    remember("user", heard);
    await recordTurn("TurnCaller", heard);
  };

  const askBrain = async (heard: string, hello: string): Promise<{ readonly spoken: string; readonly endCall: boolean; readonly saying?: Promise<void> }> => {
    const { callId, objective } = call;
    brain ??= hosted === undefined ? (await discoverLiveBrain(line.brain)).selected : describeHostedBrain(hosted.address);
    const agentReply = await askConnectedAgent({ relayHub: line.relayHub, brain, callId, heard, objective: taskForAnAgent(first, objective) });
    if (agentReply !== undefined) return { ...agentReply, spoken: onlyTrueText(first, agentReply.spoken, SAY_AGAIN) };
    remember("user", heard);
    const itIsAnAi = answerWhetherItIsAnAi(first, heard) || hello;
    if (itIsAnAi !== "") await say(itIsAnAi);
    const systemPrompt = promptAfter(callPrompt(first, taskAlone(objective)), itIsAnAi, hello !== "");
    if (hosted !== undefined) {
      const voice = hosted;
      const sentences: Promise<void>[] = [];
      const talk = talkWhileTheyListen(mayTalk, (words) => {
        lastWordsAt = performance.now();
        const said = sayHosted(voice, words);
        void said.catch(() => undefined);
        sentences.push(said);
      });
      const reply = talk.over((await voice.answer(systemPrompt, history, itIsAnAi === "" ? talk.say : (sentence) => talk.say(withoutSayingItAgain(sentence)))).endCall);
      if (reply.spoken !== "") {
        remember("assistant", reply.spoken);
        await recordTurn("TurnAgent", reply.spoken);
      }
      return { ...reply, saying: Promise.all(sentences).then(() => undefined) };
    }
    const reply = await generateBrainReply(brain, systemPrompt, history);
    const spoken = onlyTrueText(first, reply.spoken, SAY_AGAIN);
    if (spoken) remember("assistant", spoken);
    return { ...reply, spoken };
  };

  const askForAMoment = async (asked: typeof turn, askedAt: number) => {
    await Effect.runPromise(Effect.sleep(Duration.seconds(Call.secondsUntilAMoment)));
    if (hosted !== undefined && turn === asked && lastWordsAt < askedAt && mayTalk()) await say(ONE_MOMENT).catch(() => undefined);
  };

  const takeTurn = async (pcm8k: Int16Array) => {
    if (pcm8k.length < SHORTEST_UTTERANCE || !line.isOpen()) return;
    await openCall();
    turn = beginTurn();
    void askForAMoment(turn, performance.now());
    const wav = encodePcm16ToWav(resamplePcm16(pcm8k, LINE_RATE, LISTEN_RATE), LISTEN_RATE);
    const heard =
      hosted === undefined
        ? (await Effect.runPromise(voiceClient.transcribe({ audio: wav, sampleRate: LISTEN_RATE, language: "en" }))).text.trim()
        : await hosted.hear(wav);
    if (heard.replace(/[^a-zA-Z0-9]/g, "").length < 2) {
      lastWordsAt = performance.now();
      return;
    }
    await answerWords(heard);
  };

  const answerWords = async (heard: string, hello = "") => {
    await recordTurn("TurnCaller", heard);
    const { spoken, endCall, saying: saidMeanwhile } = await askBrain(heard, hello);
    if (saidMeanwhile !== undefined) await saidMeanwhile;
    if ((!spoken && !endCall) || !line.isOpen() || leaving) return;
    if (saidMeanwhile === undefined) await say(spoken);
    turn.done();
    if (endCall && !leaving) line.onGoodbye();
  };

  const takeTrouble = async (error: unknown, inARow: number) => {
    if (hosted !== undefined && opened) {
      if (!line.isOpen() || leaving) return;
      const next = keeper?.personIsThere() === false ? "goodbye" : turn.wordsAfter(error);
      const trouble = await recordCallTrouble(store, call.callId, error);
      line.onTrouble(trouble);
      if (next === "goodbye") leaving = true;
      await say(next === "goodbye" ? SORRY_GOODBYE : SAY_AGAIN).catch(() => undefined);
      if (next === "goodbye") line.giveUp(trouble, true);
      return;
    }
    const trouble = await recordCallTrouble(store, call.callId, error);
    line.onTrouble(trouble);
    if (!opened || inARow >= FAILED_TURNS_BEFORE_HANGUP) line.giveUp(trouble);
  };
  const turns = createTurnQueue(takeTurn, takeTrouble);

  const answerThem = (heard: string, hello = "") => {
    waitingWords.push({ heard, hello });
    turns.start(async () => {
      for (let next = waitingWords.shift(); next !== undefined; next = waitingWords.shift()) {
        turn = beginTurn();
        void askForAMoment(turn, performance.now());
        await answerWords(next.heard, next.hello);
      }
    });
  };

  const sayWhyWeCall = () => {
    hasSaidWhy = true;
    remember("assistant", first.words);
    void say(first.words).catch(() => undefined);
  };

  const keepTheLine = (voice: HostedCall): HoldKeeper => {
    const held = waitOnTheLine(line, voice, {
      isSpeaking: mouth.isSpeaking,
      isOver: () => leaving || !line.isOpen(),
      greet: (heard) => {
        if (heard !== "" && !hasSaidWhy && first.asks) {
          remember("user", heard);
          void recordTurn("TurnCaller", heard);
        }
        if (heard !== "" && (hasSaidWhy || !first.asks)) answerThem(heard, hasSaidWhy ? sayOnlyWhoItIs(first.callerName).words : "");
        if (!hasSaidWhy) sayWhyWeCall();
      },
      introduce: sayWhyWeCall,
      answer: (heard) => answerThem(heard),
      say: (words) => void sayHosted(held.voice, words).catch(() => undefined),
      sayGoodbye: (words) => void say(words).catch(() => undefined),
      finish: (outcome, words) => {
        line.onOutcome?.(outcome);
        leaving = true;
        void (words === "" || !hasSaidWhy ? Promise.resolve() : say(words)).catch(() => undefined).then(line.onGoodbye);
      },
      trouble: (cause) => {
        turn = beginTurn();
        void takeTrouble(cause, 1);
      },
    });
    hosted = held.voice;
    return held.keeper;
  };

  return {
    open: () => turns.start(openCall),
    hear: (ulaw) => {
      if (leaving) return;
      const pcm = decodeMulaw(ulaw);
      if (keeper !== undefined) {
        keeper.sound(pcm);
        return;
      }
      const isLoud = computePcm16Rms(pcm) >= SPEECH_LOUDNESS;
      if (!isLoud && speech.length === 0) return;
      speech.push(pcm);
      speechSamples += pcm.length;
      silentSamples = isLoud ? 0 : silentSamples + pcm.length;
      if (speechSamples >= LONGEST_UTTERANCE || silentSamples >= (hosted === undefined ? SILENCE_AFTER_UTTERANCE : SILENCE_BEFORE_HOSTED_ANSWER)) {
        const utterance = concatPcm16(speech);
        forgetSpeech();
        if (opened || !first.asks) {
          turns.hear(utterance);
        } else if (utterance.length >= SHORTEST_UTTERANCE) {
          theyHaveTalked = true;
          void writeDownWhatTheySaidMeanwhile(encodePcm16ToWav(resamplePcm16(utterance, LINE_RATE, LISTEN_RATE), LISTEN_RATE));
        }
      }
    },
    forgetSpeech,
    sayGoodbye,
    turnCount: () => turnCount,
    close: () => hosted?.close(),
  };
}
