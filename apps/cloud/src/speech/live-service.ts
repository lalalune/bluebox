import type { WebSocket as Socket } from "@cloudflare/workers-types";
import { liveEars, type EarsSay, type LiveEars } from "../../gen/cloud__ears.ts";
import { serviceAddress, standInAddress, type Env } from "../env.vibe";
import { hasModels } from "./model.ts";

const INK = "ink-2";
const FLUX = "@cf/deepgram/flux";
const THINKS_EARLY_AT = "0.5";
const CARTESIA_VERSION = "2026-08-14";
const NO_PLAN = 402;
const NO_MODEL = 404;
const BROKEN = 500;
const OPEN = 101;
const STATUS_OF: Readonly<Record<string, number>> = { quota_exceeded: NO_PLAN, plan_upgrade_required: NO_PLAN, model_not_found: NO_MODEL };
const WHAT_STOPS = "Calls listen to one sentence at a time until then, which is slower, and pay nothing for live listening.";

export interface Wish {
  readonly rate: number;
  readonly names: readonly string[];
}

export interface HeardLive {
  readonly says: EarsSay;
  readonly words: string;
}

export interface EarsBroke {
  readonly status: number;
}

interface Message {
  readonly type?: unknown;
  readonly event?: unknown;
  readonly transcript?: unknown;
  readonly error_code?: unknown;
  readonly status_code?: unknown;
}

export class EarsRefused extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`The live ears answered ${String(status)}`);
    this.status = status;
  }
}

export interface LiveService {
  readonly open: (env: Env, wish: Wish, signal: AbortSignal) => Promise<Socket>;
  readonly read: (message: Message) => EarsSay | EarsBroke | undefined;
  readonly forOwner: (status: number) => string;
  readonly close: string;
  readonly endsTurnWhenClosed: boolean;
}

const INK_SAYS: Readonly<Record<string, EarsSay>> = {
  "turn.start": "TheyStarted",
  "turn.update": "MoreWords",
  "turn.eager_end": "MaybeOver",
  "turn.resume": "TheyGoOn",
  "turn.end": "TurnOver",
};

const FLUX_SAYS: Readonly<Record<string, EarsSay>> = {
  StartOfTurn: "TheyStarted",
  Update: "MoreWords",
  EagerEndOfTurn: "MaybeOver",
  TurnResumed: "TheyGoOn",
  EndOfTurn: "TurnOver",
};

/** @throws {never} */
function saidBy(says: Readonly<Record<string, EarsSay>>, name: unknown): EarsSay | undefined {
  return typeof name === "string" && Object.hasOwn(says, name) ? says[name] : undefined;
}

function socketOf(answer: unknown): Socket {
  const { webSocket, status = BROKEN } = answer as { readonly webSocket?: Socket | null; readonly status?: number };
  if (webSocket === undefined || webSocket === null) {
    throw new EarsRefused(status);
  }
  return webSocket;
}

/** @throws {never} */
function brokenBy({ error_code: code, status_code: status }: Message): EarsBroke {
  if (typeof code === "string" && Object.hasOwn(STATUS_OF, code)) return { status: STATUS_OF[code] ?? BROKEN };
  return { status: typeof status === "number" ? status : BROKEN };
}

// spec/cloud/ears.md, "Story: Be heard right and at once / Ears that only the owner can bring back are gone at once, and the owner is told"
/** @throws {never} */
function cartesiaNote(status: number): string {
  if (status === NO_PLAN) return `The plan at Cartesia is used up. ${WHAT_STOPS} Look at https://play.cartesia.ai.`;
  if (status === NO_MODEL) return `Cartesia does not have ${INK} any more. ${WHAT_STOPS} Look at https://docs.cartesia.ai.`;
  return `Cartesia does not take our key any more. ${WHAT_STOPS} Put a new one in as CLOUD_VOICE_KEY.`;
}

async function dial(address: string, headers: Readonly<Record<string, string>>, signal: AbortSignal): Promise<Socket> {
  const answer = await fetch(address, { headers: { upgrade: "websocket", ...headers }, redirect: "manual", signal });
  if (answer.status !== OPEN) await answer.body?.cancel();
  return socketOf(answer);
}

/** @throws {never} */
function cartesiaOf(env: Env): { readonly address: string; readonly key: string } | undefined {
  const { CLOUD_VOICE_KIND: kind, CLOUD_VOICE_KEY: key = "" } = env;
  const address = serviceAddress(env.CLOUD_VOICE_API ?? "");
  return kind === "cartesia" && address !== undefined && key !== "" ? { address, key } : undefined;
}

const SERVICES: Readonly<Record<Exclude<LiveEars, "NobodyHearsLive">, LiveService>> = {
  InkHears: {
    open: async (env, { rate, names }, signal) => {
      const { address = "", key = "" } = cartesiaOf(env) ?? {};
      const asks = new URLSearchParams([
        ["model", INK],
        ["encoding", "pcm_s16le"],
        ["sample_rate", String(rate)],
        ["cartesia_version", CARTESIA_VERSION],
        ...names.map((name) => ["keyterm", name]),
      ]);
      return dial(`${address}/stt/turns/websocket?${asks.toString()}`, { "x-api-key": key }, signal);
    },
    read: (message) => (message.type === "error" ? brokenBy(message) : saidBy(INK_SAYS, message.type)),
    forOwner: cartesiaNote,
    close: JSON.stringify({ type: "close" }),
    endsTurnWhenClosed: true,
  },
  FluxHears: {
    open: async (env, { rate, names }, signal) => {
      const asks = { encoding: "linear16", sample_rate: String(rate), eager_eot_threshold: THINKS_EARLY_AT };
      const standIn = standInAddress(env.CLOUD_SPEECH_API);
      if (standIn === undefined) {
        const wish = { ...asks, ...(names.length === 0 ? {} : { keyterm: names }) };
        return socketOf(await env.AI?.run(FLUX, wish, { websocket: true, signal }));
      }
      const search = new URLSearchParams([...Object.entries(asks), ...names.map((name) => ["keyterm", name])]);
      return dial(`${standIn}/${FLUX}?${search.toString()}`, {}, signal);
    },
    read: ({ type, event }) => (type === "TurnInfo" ? saidBy(FLUX_SAYS, event) : type === "Error" ? { status: BROKEN } : undefined),
    forOwner: (status) => `The live ears for tests answered ${String(status)}.`,
    close: JSON.stringify({ type: "CloseStream" }),
    endsTurnWhenClosed: false,
  },
};

// spec/cloud/ears.md, "Story: Be heard right and at once / Cartesia listens live, and without its key nobody does"
/** @throws {never} */
export function liveServiceOf(env: Env): LiveService | undefined {
  const ears = liveEars(env.CLOUD_EARS_KIND ?? "", cartesiaOf(env) !== undefined, hasModels(env));
  return ears === "NobodyHearsLive" ? undefined : SERVICES[ears];
}

/** @throws {never} */
export function readHeard(service: LiveService, raw: unknown): HeardLive | EarsBroke | undefined {
  if (typeof raw !== "string") return undefined;
  let message: Message | null;
  try {
    message = JSON.parse(raw) as Message | null;
  } catch {
    return undefined;
  }
  if (typeof message !== "object" || message === null) return undefined;
  const says = service.read(message);
  if (typeof says !== "string") return says;
  return { says, words: typeof message.transcript === "string" ? message.transcript.trim() : "" };
}
