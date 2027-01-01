import { Effect, type Exit } from "effect";
import { standInAddress, type Env } from "../env.vibe";
import { postJson } from "../reply.ts";

export const LISTENING_MODEL = "@cf/openai/whisper-large-v3-turbo";

/** @throws {never} */
export function hasModels(env: Env): boolean {
  return env.AI !== undefined || standInAddress(env.CLOUD_SPEECH_API) !== undefined;
}

export async function askModel(env: Env, model: string, input: unknown, signal?: AbortSignal): Promise<unknown> {
  const standIn = standInAddress(env.CLOUD_SPEECH_API);
  if (standIn === undefined) {
    return env.AI?.run(model, input, signal === undefined ? {} : { signal });
  }
  const answer = await postJson(`${standIn}/${model}`, input, signal);
  if (!answer.ok) {
    throw new Error("The model refused");
  }
  return answer.headers.get("content-type") === "application/json" ? answer.json() : answer.body;
}

/** @throws {never} */
export function evenIfTheyLeave<A, E>(later: (work: Promise<unknown>) => void, work: Effect.Effect<A, E>): Effect.Effect<A, E> {
  return Effect.suspend(() => {
    const running: Promise<Exit.Exit<A, E>> = Effect.runPromiseExit(work);
    later(running);
    return Effect.flatten(Effect.promise(() => running));
  });
}

export interface SentForm {
  readonly file: Uint8Array | undefined;
  readonly fields: Readonly<Record<string, string>>;
}

export async function readForm(body: Uint8Array<ArrayBuffer>, contentType: string): Promise<SentForm> {
  const form = await new Response(body, { headers: { "content-type": contentType } }).formData();
  const file = form.get("file");
  return {
    file: file === null || typeof file === "string" ? undefined : new Uint8Array(await file.arrayBuffer()),
    fields: Object.fromEntries([...form].flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : []))),
  };
}
