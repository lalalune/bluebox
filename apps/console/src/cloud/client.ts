import type { AccountView, AskView, CallsView, CloudCalls, DemoAnswerView, DemoView, DeskView, OfferView, RefusalCode, VoiceCheckWhy, VoicesView, WalletView } from "@bluebox/core";
import { withTimeout } from "../timeout.ts";
import { newDayWords } from "./words.ts";

export interface Refusal {
  readonly error: RefusalCode | "NO_ANSWER";
  readonly message: string;
  readonly why?: VoiceCheckWhy;
}

export type Reply<T> = { readonly ok: true; readonly gives: T } | { readonly ok: false; readonly refusal: Refusal };

type Gives<K extends keyof CloudCalls> = CloudCalls[K]["gives"];

type ParamsOf<Name extends string> = Name extends `${string}:${infer Param}/${infer Rest}`
  ? Param | ParamsOf<Rest>
  : Name extends `${string}:${infer Param}`
    ? Param
    : never;

export type Sending<K extends keyof CloudCalls> = {
  readonly signal?: AbortSignal;
} & (CloudCalls[K]["asks"] extends null ? { readonly asks?: undefined } : { readonly asks: CloudCalls[K]["asks"] }) &
  ([ParamsOf<K>] extends [never]
    ? { readonly params?: undefined }
    : { readonly params: Readonly<Record<ParamsOf<K>, string>> });

const ANSWER_TIMEOUT_MS = 30_000;

type FieldKind = "string" | "number" | "boolean" | "list" | "record";

function kindOf(value: unknown): string {
  if (Array.isArray(value)) return "list";
  return typeof value === "object" && value !== null ? "record" : typeof value;
}

function has<T>(fields: Readonly<Partial<Record<keyof T & string, FieldKind>>>): (value: unknown) => value is T {
  return (value): value is T =>
    kindOf(value) === "record" &&
    Object.entries(fields).every(([name, kind]) => kindOf((value as Readonly<Record<string, unknown>>)[name]) === kind);
}

const isAccount = has<AccountView>({ id: "string", email: "string", owner: "boolean", passkeys: "list", projects: "list" });
const isWallet = has<WalletView>({ left: "number", stopped: "boolean", frozen: "boolean", plan: "record", freeCall: "record", lines: "list" });
const isDesk = has<DeskView>({ line: "record", neverCalled: "record", stopped: "boolean", dayTotal: "number", dayLimit: "number", free: "record", held: "list", attention: "list" });
export const isVoices = has<VoicesView>({ voices: "list", allowed: "number", mayAdd: "boolean", maySpeak: "boolean" });
const isCalls = has<CallsView>({ open: "boolean", freeSeconds: "number", paidSeconds: "number", voices: "list", calls: "list" });
const isDemo = has<DemoView>({ id: "string", secondsLeft: "number" });
const isDemoAnswer = has<DemoAnswerView>({ heard: "string", said: "string", sound: "string", secondsLeft: "number" });
const isUrl = has<{ readonly url: string }>({ url: "string" });
const isCode = has<{ readonly code: string; readonly account: AccountView }>({ code: "string", account: "record" });
const isNothing = (value: unknown): value is null => value === null;

const ANSWERS: { readonly [K in keyof CloudCalls]: (value: unknown) => value is Gives<K> } = {
  "GET /api/cloud/offer": has<OfferView>({ signupsOpen: "boolean", stopped: "boolean", dayLimit: "number", items: "list", prices: "list" }),
  "POST /api/cloud/codes": has<Gives<"POST /api/cloud/codes">>({ codeId: "string", mailGoesTo: "string" }),
  "POST /api/cloud/line": isNothing,
  "POST /api/cloud/line/link": isNothing,
  "POST /api/cloud/line/leave": isNothing,
  "POST /api/cloud/sessions": isAccount,
  "GET /api/cloud/calls": isCalls,
  "POST /api/cloud/calls": isCalls,
  "POST /api/cloud/calls/:id/end": isCalls,
  "POST /api/cloud/passkeys/challenge": has<Gives<"POST /api/cloud/passkeys/challenge">>({ challenge: "string", rpId: "string" }),
  "POST /api/cloud/passkeys/sign-in": isAccount,
  "POST /api/cloud/links/claim": has<Gives<"POST /api/cloud/links/claim">>({ linkId: "string", key: "string", socket: "string" }),
  "POST /api/cloud/keys/claim": has<Gives<"POST /api/cloud/keys/claim">>({ key: "string", email: "string" }),
  "POST /api/cloud/keys/code": has<Gives<"POST /api/cloud/keys/code">>({ code: "string", expiresAt: "number" }),
  "GET /api/cloud/account": isAccount,
  "DELETE /api/cloud/account": isNothing,
  "DELETE /api/cloud/sessions": isNothing,
  "DELETE /api/cloud/sessions/all": isNothing,
  "POST /api/cloud/passkeys": isAccount,
  "DELETE /api/cloud/passkeys/:id": isAccount,
  "POST /api/cloud/projects": isAccount,
  "POST /api/cloud/projects/:id/keys": has<Gives<"POST /api/cloud/projects/:id/keys">>({ key: "string", account: "record" }),
  "DELETE /api/cloud/keys/:id": isAccount,
  "POST /api/cloud/projects/:id/links": isCode,
  "POST /api/cloud/links/:id/code": isCode,
  "DELETE /api/cloud/links/:id": isAccount,
  "DELETE /api/cloud/links/:id/agents/:agent": isAccount,
  "GET /api/cloud/asks/:id": has<AskView>({ id: "string", agentName: "string", returnsTo: "string", permissions: "list" }),
  "POST /api/cloud/asks/:id": has<Gives<"POST /api/cloud/asks/:id">>({ returnTo: "string" }),
  "GET /api/cloud/voices": isVoices,
  "POST /api/cloud/voices/sentence": has<Gives<"POST /api/cloud/voices/sentence">>({ sentenceId: "string", sentence: "string", page: "list" }),
  "DELETE /api/cloud/voices/:id": isVoices,
  "GET /api/cloud/wallet": isWallet,
  "POST /api/cloud/wallet/stopped": isWallet,
  "POST /api/cloud/wallet/day-limit": isWallet,
  "POST /api/cloud/checkout": isUrl,
  "POST /api/cloud/checkout/arrived": isWallet,
  "POST /api/cloud/portal": isUrl,
  "GET /api/cloud/desk": isDesk,
  "POST /api/cloud/desk/switch": isDesk,
  "POST /api/cloud/desk/day-limit": isDesk,
  "POST /api/cloud/desk/free-limit": isDesk,
  "POST /api/cloud/desk/freeze": isDesk,
  "POST /api/cloud/desk/let-in": isDesk,
  "POST /api/cloud/desk/invite": isDesk,
  "POST /api/cloud/desk/voices": isDesk,
  "POST /api/cloud/desk/never": isDesk,
  "POST /api/cloud/desk/done": isDesk,
};

const isRefusal = has<Refusal>({ error: "string", message: "string" });

export function readRefusal(body: unknown): Refusal | undefined {
  if (!isRefusal(body)) return undefined;
  return { ...body, message: body.message.replace("midnight UTC", () => `${newDayWords()} your time`).replace("on the prices page", "on the page Pricing") };
}

function noAnswer(method: string): Reply<never> {
  return {
    ok: false,
    refusal: {
      error: "NO_ANSWER",
      message:
        method === "GET"
          ? "No answer came. Check your connection, then try again."
          : "No answer came, so we do not know if it worked. Reload this page and look before you try again.",
    },
  };
}

export async function callCloud<K extends keyof CloudCalls>(name: K, sending: Sending<K>): Promise<Reply<Gives<K>>> {
  const [method = "GET", pattern = "/"] = name.split(" ");
  const params: Readonly<Record<string, string>> = sending.params ?? {};
  const path = pattern.replace(/:([a-z]+)/g, (_, param: string) => encodeURIComponent(params[param] ?? ""));
  try {
    const response = await fetch(path, {
      method,
      headers: {
        accept: "application/json",
        ...(method === "GET" ? {} : { "x-bluebox": "1" }),
        ...(sending.asks === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(sending.asks === undefined ? {} : { body: JSON.stringify(sending.asks) }),
      signal: withTimeout(sending.signal, ANSWER_TIMEOUT_MS) ?? null,
    });
    const body = (await response.json()) as unknown;
    if (!response.ok) {
      const refusal = readRefusal(body);
      return refusal === undefined ? noAnswer(method) : { ok: false, refusal };
    }
    return ANSWERS[name](body) ? { ok: true, gives: body } : noAnswer(method);
  } catch {
    return noAnswer(method);
  }
}

async function sendClip<T>(path: string, clip: Blob, good: (body: unknown) => body is T): Promise<Reply<T>> {
  const form = new FormData();
  form.set("file", clip, "clip");
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { accept: "application/json", "x-bluebox": "1" },
      body: form,
      signal: withTimeout(undefined, ANSWER_TIMEOUT_MS) ?? null,
    });
    const body = (await response.json()) as unknown;
    if (!response.ok) {
      const refusal = readRefusal(body);
      return refusal === undefined ? noAnswer("POST") : { ok: false, refusal };
    }
    return good(body) ? { ok: true, gives: body } : noAnswer("POST");
  } catch {
    return noAnswer("POST");
  }
}

// spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"
export function startDemo(clip: Blob): Promise<Reply<DemoView>> {
  return sendClip("/api/cloud/demo", clip, isDemo);
}

export function sayInDemo(id: string, clip: Blob): Promise<Reply<DemoAnswerView>> {
  return sendClip(`/api/cloud/demo/${encodeURIComponent(id)}/say`, clip, isDemoAnswer);
}
