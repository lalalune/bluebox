// spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the person and their own Mac look after the voices, and no agent ever makes one"; spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"
import path from "node:path";
import { CLOUD_LIMITS, READY_VOICE_PREVIEW, VOICE_PREVIEW, VOICE_SCRIPT, base64Encode, isRecord, sha256Hex, tryParseJsonRecord, type VoiceView } from "@bluebox/core";
import { spendApproval, type ApprovalDesk, type ApprovalSubject } from "@bluebox/phone";
import { computePcm16Rms, decodeWavToPcm16, readTextIfExists, writePrivateFile } from "@bluebox/voice";
import { Effect } from "effect";
import { kindRefusal, type HomeAnswer } from "./home-calls.ts";
import { SOUND_RATE, VOICE_LINES_FOLDER, fetchLine, forgetFetchedLines, pickVoice, samplesOf, wavMadeByAi } from "./hosted-call.ts";
import { HostedTrouble, connectHosted, needHostedAccess, readPickedVoice, savePickedVoice, type HostedEngines, type HostedVoiceEntry } from "./hosted.ts";
import { cleanText } from "./saved.ts";

export interface VoiceAtHome {
  readonly voiceId: string;
  readonly name: string;
  readonly line: string;
  readonly kind: "ready" | "own";
  readonly isChosen: boolean;
}

export interface VoicesAtHome {
  readonly voices: readonly VoiceAtHome[];
  readonly ownAllowed: number;
  readonly ownUsed: number;
  readonly whyNoOwn: string | null;
}

export interface VoiceSample {
  readonly sound: string;
  readonly said: string;
}

type Asked = Readonly<Record<string, unknown>> | undefined;
type No = { readonly ok: false; readonly error: string; readonly message: string };

export const VOICES_ROUTE = "/api/console/voices";
export const MOST_SOUND_LETTERS = Math.ceil(CLOUD_LIMITS.speechFileBytes / 3) * 4 + 4_000;
const CLOUD_VOICES = "/api/cloud/voices";
const LOOK_MS = 8_000;
const COPY_MS = 70_000;
const ONE_VOICE = /^voices\/([A-Za-z0-9_-]{1,128})$/;
const OWN_LINE = "Your own voice";
const OWN_VOICES_FILE = "own-voices";
const RIFF = "RIFF";
const NOT_THIS_KEY: ReadonlySet<string> = new Set(["NOT_ALLOWED", "SIGN_IN", "NOT_FOUND"]);
const CONNECT_AGAIN = "To make your own voice here, connect this Mac with your account again.";
const CLOSED_NOW = "No new voices can be made right now. Try again a little later.";
const NO_SUCH_VOICE: No = { ok: false, error: "not_found", message: "This voice is not there any more." };
const READY_STAYS: No = { ok: false, error: "not_yours", message: "This voice belongs to Bluebox and stays as it is. You can pick another one." };
const WRONG_NAME: No = { ok: false, error: "invalid_name", message: `Give your voice a name with 1 to ${String(CLOUD_LIMITS.voiceNameLetters)} letters.` };
const NO_RECORDING: No = { ok: false, error: "invalid_sound", message: "This is not a recording that Bluebox can use. Record it again." };
const TOO_LARGE: No = { ok: false, error: "invalid_sound", message: "This recording is too large. Read the text once, then stop." };
const TOO_SHORT: No = { ok: false, error: "VOICE_CHECK", message: `That was too short. Read all of the text. It takes at least ${String(CLOUD_LIMITS.voiceClipLeastSeconds)} seconds.` };
const TOO_LONG: No = { ok: false, error: "VOICE_CHECK", message: `That was too long. Read the text once, in at most ${String(CLOUD_LIMITS.voiceClipMostSeconds)} seconds.` };
const HEARD_NOTHING: No = { ok: false, error: "VOICE_CHECK", message: "The recording is silent. Look if the right microphone is on, then read it again." };

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function whyNotUsable(sound: Buffer): No | undefined {
  if (sound.byteLength > CLOUD_LIMITS.speechFileBytes) return TOO_LARGE;
  const heard = sound.subarray(0, 4).toString("latin1") === RIFF ? decodeWavToPcm16(new Uint8Array(sound)) : undefined;
  if (heard === undefined) return NO_RECORDING;
  const seconds = heard.samples.length / heard.sampleRate / heard.channels;
  if (seconds < CLOUD_LIMITS.voiceClipLeastSeconds) return TOO_SHORT;
  if (seconds > CLOUD_LIMITS.voiceClipMostSeconds) return TOO_LONG;
  return computePcm16Rms(heard.samples) === 0 ? HEARD_NOTHING : undefined;
}

function ownVoicesIn(view: Readonly<Record<string, unknown>>): readonly Pick<VoiceView, "id" | "name">[] {
  return (Array.isArray(view.voices) ? view.voices : []).filter(isRecord).map(({ id, name }) => ({ id: text(id), name: text(name) }));
}

function fullWords(allowed: number): string {
  const room = allowed === 1 ? "one voice of your own" : `${String(allowed)} voices of your own`;
  return `You have room for ${room}. Record one again or delete one.`;
}

async function roomForOwn(service: HostedEngines, ownUsed: number): Promise<Pick<VoicesAtHome, "ownAllowed" | "whyNoOwn">> {
  try {
    const { allowed, mayAdd } = await service.ask({ method: "GET", route: CLOUD_VOICES });
    const ownAllowed = typeof allowed === "number" ? allowed : ownUsed;
    if (mayAdd === true) return { ownAllowed, whyNoOwn: null };
    return { ownAllowed, whyNoOwn: ownUsed >= ownAllowed ? fullWords(ownAllowed) : CLOSED_NOW };
  } catch (cause: unknown) {
    if (cause instanceof HostedTrouble && NOT_THIS_KEY.has(cause.code)) return { ownAllowed: ownUsed, whyNoOwn: CONNECT_AGAIN };
    throw cause;
  }
}

export function createVoicesAtHome(options: { readonly dataDir: string; readonly approvals: ApprovalDesk }) {
  const { dataDir, approvals } = options;

  const withService = async <A>(waitMs: number, work: (service: HostedEngines) => Promise<HomeAnswer<A>>): Promise<HomeAnswer<A>> => {
    try {
      const service = connectHosted(needHostedAccess(dataDir), () => waitMs);
      try {
        return await work(service);
      } finally {
        service.close();
      }
    } catch (cause: unknown) {
      return kindRefusal(cause);
    }
  };

  const shown = (voices: readonly HostedVoiceEntry[]): readonly VoiceAtHome[] => {
    const speaks = voices.length === 0 ? "" : pickVoice(voices, "", readPickedVoice(dataDir)).id;
    return voices.map(({ id, name, kind, line }) => ({ voiceId: id, name, line: kind === "own" ? OWN_LINE : line, kind, isChosen: id === speaks }));
  };

  const forgetSoundsOfGoneVoices = (own: readonly string[]): void => {
    const file = path.join(dataDir, OWN_VOICES_FILE);
    const known = (readTextIfExists(file) ?? "").split("\n").filter((id) => id !== "");
    if (known.some((id) => !own.includes(id))) forgetFetchedLines(dataDir);
    if (known.join() !== own.join()) writePrivateFile(file, own.join("\n"));
  };

  const view = async (service: HostedEngines): Promise<HomeAnswer<VoicesAtHome>> => {
    const voices = shown(await service.voices());
    const own = voices.filter(({ kind }) => kind === "own").map(({ voiceId }) => voiceId);
    const ownUsed = own.length;
    forgetSoundsOfGoneVoices(own);
    return { ok: true, gives: { voices, ownUsed, ...(await roomForOwn(service, ownUsed)) } };
  };

  const withVoice = <A>(voiceId: string, waitMs: number, work: (service: HostedEngines, voice: HostedVoiceEntry) => Promise<HomeAnswer<A>>) =>
    withService(waitMs, async (service) => {
      const voice = (await service.voices()).find(({ id }) => id === voiceId);
      return voice === undefined ? NO_SUCH_VOICE : work(service, voice);
    });

  const withOwnVoice = (voiceId: string, work: (service: HostedEngines) => Promise<unknown>) =>
    withVoice<VoicesAtHome>(voiceId, LOOK_MS, async (service, voice) => {
      if (voice.kind === "ready") return READY_STAYS;
      await work(service);
      return view(service);
    });

  const fetchSample = async (service: HostedEngines, voice: HostedVoiceEntry): Promise<VoiceSample> => {
    const said = voice.kind === "own" ? VOICE_PREVIEW : READY_VOICE_PREVIEW;
    try {
      return { sound: base64Encode(await service.fetchFile({ method: "POST", route: `${CLOUD_VOICES}/${voice.id}/preview` })), said };
    } catch (cause: unknown) {
      if (!(cause instanceof HostedTrouble) || !NOT_THIS_KEY.has(cause.code)) throw cause;
      return { sound: base64Encode(wavMadeByAi(samplesOf(await fetchLine(service, dataDir, said, voice.id)), SOUND_RATE)), said };
    }
  };

  const listen = (voiceId: string) =>
    withVoice(voiceId, COPY_MS, async (service, voice): Promise<HomeAnswer<VoiceSample>> => {
      const file = path.join(dataDir, VOICE_LINES_FOLDER, `${sha256Hex(`${service.address}|${voice.id}|try`)}.json`);
      const kept = tryParseJsonRecord(readTextIfExists(file) ?? "");
      if (typeof kept?.sound === "string" && typeof kept.said === "string") return { ok: true, gives: { sound: kept.sound, said: kept.said } };
      const sample = await fetchSample(service, voice);
      writePrivateFile(file, JSON.stringify(sample));
      return { ok: true, gives: sample };
    });

  const personSaysYes = async (name: string, insteadOf: string | undefined): Promise<No | undefined> => {
    const subject: ApprovalSubject = { action: "voice", destination: "", text: name, ...(insteadOf === undefined ? {} : { insteadOf }) };
    const answer = await Effect.runPromise(approvals.request(subject));
    if (answer.approved && spendApproval(answer.approval, subject)) return undefined;
    return { ok: false, error: "person_required", message: `No voice was made. ${answer.approved ? "Stop was pressed." : answer.detail}` };
  };

  const make = (asked: Asked): Promise<HomeAnswer<VoiceAtHome>> => {
    const name = cleanText(asked?.name);
    const [sentenceId, replaces] = [text(asked?.sentenceId), text(asked?.replaces)];
    if (name === "" || [...name].length > CLOUD_LIMITS.voiceNameLetters) return Promise.resolve(WRONG_NAME);
    const sound = Buffer.from(text(asked?.sound), "base64");
    const wrong = whyNotUsable(sound);
    if (wrong !== undefined) return Promise.resolve(wrong);
    return withService(COPY_MS, async (service) => {
      const now = await service.ask({ method: "GET", route: CLOUD_VOICES });
      const before = ownVoicesIn(now);
      const old = before.find(({ id }) => id === replaces);
      if (replaces !== "" && old === undefined) return NO_SUCH_VOICE;
      if (old === undefined && typeof now.allowed === "number" && before.length >= now.allowed) return { ok: false, error: "no_room", message: fullWords(now.allowed) };
      const no = await personSaysYes(name, old?.name);
      if (no !== undefined) return no;
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(sound)], { type: "audio/wav" }), "me.wav");
      for (const [field, value] of Object.entries({ sentenceId, name, agree: "yes", replaces })) form.append(field, value);
      const sent = new Response(form);
      const after = ownVoicesIn(
        await service.ask({
          method: "POST",
          route: CLOUD_VOICES,
          type: sent.headers.get("content-type") ?? "",
          body: new Uint8Array(await sent.arrayBuffer()),
        }),
      );
      const made = after.find(({ id }) => !before.some((one) => one.id === id));
      if (made === undefined) throw new HostedTrouble("NO_ANSWER", "The hosted service gave an answer Bluebox does not understand.");
      savePickedVoice(dataDir, made.id);
      forgetSoundsOfGoneVoices(after.map(({ id }) => id));
      return { ok: true, gives: { voiceId: made.id, name: made.name, line: OWN_LINE, kind: "own", isChosen: true } };
    });
  };

  const newSentence = () =>
    withService(LOOK_MS, async (service) => {
      const { sentenceId, sentence, page } = await service.ask({ method: "POST", route: `${CLOUD_VOICES}/sentence` });
      const parts = Array.isArray(page) ? page.filter((part) => typeof part === "string") : VOICE_SCRIPT;
      return { ok: true, gives: { sentenceId: text(sentenceId), words: text(sentence), page: parts.join("\n\n") } };
    });

  return {
    answer: (method: string, route: string, asked: Asked): Promise<HomeAnswer<unknown>> | undefined => {
      const voiceId = text(asked?.voiceId);
      switch (`${method} ${route}`) {
        case "GET voices":
          return withService(LOOK_MS, view);
        case "POST voices":
          return make(asked);
        case "POST voices/sentence":
          return newSentence();
        case "POST voices/try":
          return listen(voiceId);
        case "POST voices/choose":
          return withVoice(voiceId, LOOK_MS, (service) => {
            savePickedVoice(dataDir, voiceId);
            return view(service);
          });
        case "POST voices/rename": {
          const name = cleanText(asked?.name);
          if (name === "" || [...name].length > CLOUD_LIMITS.voiceNameLetters) return Promise.resolve(WRONG_NAME);
          return withOwnVoice(voiceId, (service) =>
            service.ask({ method: "POST", route: `${CLOUD_VOICES}/${voiceId}/name`, type: "application/json", body: JSON.stringify({ name }) }),
          );
        }
        default: {
          const [, removed] = method === "DELETE" ? (ONE_VOICE.exec(route) ?? []) : [];
          return removed === undefined
            ? undefined
            : withOwnVoice(removed, async (service) => {
                forgetFetchedLines(dataDir);
                await service.ask({ method: "DELETE", route: `${CLOUD_VOICES}/${removed}` });
              });
        }
      }
    },
  };
}
