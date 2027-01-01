import { serviceAddress, type Env } from "../env.vibe";

export type PartName = "Voice" | "Ears" | "Brain" | "Buying";

const ANSWER_MS = 8_000;
const KEY_REFUSED: readonly number[] = [401, 403];
const BROKEN = 500;

interface Company {
  readonly name: string;
  readonly status: string;
  readonly secret: string;
  readonly plan: string;
}

const CLOUDFLARE: Company = { name: "Cloudflare", status: "https://www.cloudflarestatus.com", secret: "", plan: "" };
const CARTESIA: Company = {
  name: "Cartesia",
  status: "https://status.cartesia.ai",
  secret: "CLOUD_VOICE_KEY",
  plan: "Most often the plan there is used up, or more people speak at once than it allows. Look at https://play.cartesia.ai.",
};
const CEREBRAS: Company = {
  name: "Cerebras",
  status: "https://status.cerebras.ai",
  secret: "CLOUD_BRAIN_KEY",
  plan: "Most often the credits there are used up. Look at https://cloud.cerebras.ai.",
};
const STRIPE: Company = { name: "Stripe", status: "https://status.stripe.com", secret: "", plan: "" };
const OWN: Company = { name: "Your own voice server", status: "", secret: "CLOUD_VOICE_KEY", plan: "" };

interface Question {
  readonly company: Company;
  readonly address?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/** @throws {never} */
function inkListens({ CLOUD_VOICE_KIND: voice, CLOUD_EARS_KIND: ears = "" }: Env): boolean {
  return voice === "cartesia" && (ears === "" || ears === "cartesia");
}

/** @throws {never} */
function questionFor(env: Env, part: PartName): Question {
  if (part === "Buying") return { company: STRIPE };
  if (part === "Voice" || (part === "Ears" && inkListens(env))) {
    const address = serviceAddress(env.CLOUD_VOICE_API);
    const isCartesia = env.CLOUD_VOICE_KIND === "cartesia";
    return {
      company: isCartesia ? CARTESIA : OWN,
      ...(address === undefined ? {} : { address: `${address}${isCartesia ? "/voices?limit=1" : "/health"}` }),
      headers: { authorization: `Bearer ${env.CLOUD_VOICE_KEY ?? ""}`, ...(isCartesia ? { "cartesia-version": "2026-08-14" } : {}) },
    };
  }
  if (part === "Brain" && env.CLOUD_BRAIN_KIND === "cerebras") {
    const address = serviceAddress((env.CLOUD_BRAIN_API ?? "").replace(/\/v1$/, ""));
    return {
      company: CEREBRAS,
      ...(address === undefined ? {} : { address: `${address}/v1/models` }),
      headers: { authorization: `Bearer ${env.CLOUD_BRAIN_KEY ?? ""}` },
    };
  }
  return { company: CLOUDFLARE };
}

async function statusOf({ address, headers = {} }: Question): Promise<number> {
  if (address === undefined) return 0;
  const answer = await fetch(address, { headers, redirect: "manual", signal: AbortSignal.timeout(ANSWER_MS) });
  await answer.body?.cancel();
  return answer.status;
}

// spec/cloud/watch.md, "Story: Know when something is wrong without looking / A part is called down only when most of its work fails, and a quiet hour changes nothing"
export async function whyItFails(env: Env, part: PartName): Promise<string> {
  const question = questionFor(env, part);
  const { name, status: page, secret, plan } = question.company;
  const look = page === "" ? "" : ` Look at ${page}.`;
  if (question.address === undefined) return `This part comes from ${name}.${look}`;
  const status = await statusOf(question).catch(() => BROKEN);
  if (KEY_REFUSED.includes(status)) return `${name} does not take our key any more. Put a new one in as ${secret}.`;
  if (status >= BROKEN) return `${name} does not answer.${look}`;
  return `${name} answers, but does not do the work.${plan === "" ? look : ` ${plan}`}`;
}
