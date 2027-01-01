import { left } from "../gen/cloud__money.ts";
import { Plans, type CloudCalls, type RefusalCode, type WalletView } from "@bluebox/core";
import { readWallet } from "../src/money/wallet.vibe";
import { PUBLIC_URL, addAccount, run, signIn, startCloud, type RunningCloud } from "./cloud.ts";
import { FakeStripe, type StripeMessage } from "./fake-stripe.ts";

export const NOBODY_SPEAKS = { CLOUD_VOICE_KIND: "own", CLOUD_VOICE_API: "http://127.0.0.1:9", CLOUD_VOICE_KEY: "fake-voice-key" } as const;

export interface Shop {
  readonly cloud: RunningCloud;
  readonly stripe: FakeStripe;
  readonly close: () => Promise<void>;
}

export interface Visitor {
  readonly id: string;
  readonly ask: <K extends keyof CloudCalls>(
    call: K,
    ...asks: CloudCalls[K]["asks"] extends null ? [] : [CloudCalls[K]["asks"]]
  ) => Promise<CloudCalls[K]["gives"]>;
  readonly refusal: (call: keyof CloudCalls, asks?: unknown) => Promise<RefusalCode | "done">;
}

export async function openShop(vars: Readonly<Record<string, string>> = {}): Promise<Shop> {
  const stripe = new FakeStripe();
  stripe.key = vars.STRIPE_SECRET_KEY ?? stripe.key;
  await stripe.start();
  const cloud = await startCloud({ ...stripe.vars(), ...NOBODY_SPEAKS, ...vars });
  await cloud.env.DB.prepare("UPDATE desk SET links_open = 1, speaking_open = 1, listening_open = 1").run();
  return {
    cloud,
    stripe,
    close: async () => {
      await cloud.close();
      await stripe.stop();
    },
  };
}

export async function visitor(cloud: RunningCloud, name: string, email = `${name}@example.com`): Promise<Visitor> {
  const id = `acc_${name}`;
  await addAccount(cloud.env, id, email);
  const headers = { ...(await signIn(cloud.env, id, `${name}-session`)), origin: PUBLIC_URL, "x-bluebox": "1" };
  const send = async (call: string, asks: unknown) => {
    const [method = "GET", path = "/"] = call.split(" ");
    const response = await cloud.fetch(path, { method, headers, ...(method === "GET" ? {} : { body: JSON.stringify(asks ?? {}) }) });
    return { ok: response.ok, body: await response.json() };
  };
  return {
    id,
    ask: async (call, ...asks) => {
      const { ok, body } = await send(call, asks[0]);
      if (!ok) {
        throw new Error(`${call} was refused: ${JSON.stringify(body)}`);
      }
      return body as CloudCalls[typeof call]["gives"];
    },
    refusal: async (call, asks) => {
      const { ok, body } = await send(call, asks);
      return ok ? "done" : (body as { readonly error: RefusalCode }).error;
    },
  };
}

export async function whileOnAPlan<A>(
  cloud: Pick<RunningCloud, "env">,
  accountId: string,
  item: Plans.Item,
  buys: () => Promise<A>,
): Promise<A> {
  if (Plans.isMonthly(item)) return buys();
  const plan = `sub_while_${accountId}`;
  await cloud.env.DB.prepare(
    "INSERT INTO plans (account_id, item, subscription_id, paid_until, as_of) VALUES (?, 'Starter', ?, 4000000000, 1) ON CONFLICT DO NOTHING",
  )
    .bind(accountId, plan)
    .run();
  try {
    return await buys();
  } finally {
    await cloud.env.DB.prepare("DELETE FROM plans WHERE subscription_id = ?").bind(plan).run();
  }
}

export async function tell(shop: Shop, message: StripeMessage): Promise<number> {
  const body = JSON.stringify(message);
  const response = await shop.cloud.fetch("/stripe/webhook", {
    method: "POST",
    body,
    headers: { "stripe-signature": shop.stripe.signature(body) },
  });
  await response.arrayBuffer();
  return response.status;
}

export async function tellAll(shop: Shop, messages: readonly StripeMessage[]): Promise<readonly number[]> {
  const answers: number[] = [];
  for (const message of messages) {
    answers.push(await tell(shop, message));
  }
  return answers;
}

export function sessionOf(url: string): string {
  return new URL(url).pathname.split("/").at(-1) ?? "";
}

export async function moneyLeft(cloud: RunningCloud, accountId: string): Promise<number> {
  return left(await run(readWallet(cloud.env.DB, accountId)));
}

export function wallet(person: Visitor): Promise<WalletView> {
  return person.ask("GET /api/cloud/wallet");
}
