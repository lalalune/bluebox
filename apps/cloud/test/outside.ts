import { createHash, randomBytes } from "node:crypto";
import { wavFile } from "./speaks.ts";
import { standIn, type Heard, type Said, type StandIn } from "./stand-in.ts";
import { OUTSIDE, PORTS, SEEN_OUTSIDE, SEEN_SERVICE, SERVICE, type Town } from "./town.ts";

type Payment = ReturnType<Town["stripe"]["pay"]>["payment"];

interface Agent {
  readonly address: string;
  readonly clientId: string;
  readonly tokenAt: string;
  readonly verifier: string;
}

interface Engines {
  readonly voices: () => Promise<readonly { readonly id: string }[]>;
  readonly hear: (wav: Uint8Array) => Promise<string>;
  readonly think: (
    messages: readonly { readonly role: string; readonly content: string }[],
    mostTokens: number,
    onText: (text: string) => void,
  ) => Promise<void>;
  readonly speak: (text: string, voiceId: string, onSound: (pcm: Uint8Array) => void) => Promise<void>;
  readonly close: () => void;
}

interface HomeProgram {
  readonly connectHosted: (access: { readonly address: string; readonly key: string }) => Engines;
}

const HOME_PROGRAM = new URL("../../../packages/cli/src/hosted.ts", import.meta.url).href;
const CALLER_SAYS = "Hello, do you have a table at three?";
const CALLER_SECONDS = 2;
const CALL_RATE = 16_000;
const MOST_TOKENS = 100;
const BACK = `${SEEN_OUTSIDE}/agent/back`;
const STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color-scheme:light dark}
section{border:1px solid;padding:1rem;margin:1rem 0}h1{font-size:1.4rem}h2{font-size:1.1rem;margin:0 0 .5rem}
form{display:inline-block;margin:.25rem .5rem .25rem 0}input{font:inherit;width:24rem;max-width:100%}button{font:inherit}pre{white-space:pre-wrap;overflow-wrap:anywhere}`;

function safe(text: unknown): string {
  return String(text).replace(/[&<>"']/g, (sign) => `&#${String(sign.charCodeAt(0))};`);
}

function page(title: string, body: string): Said {
  return {
    type: "text/html; charset=utf-8",
    body: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(title)}</title><style>${STYLE}</style><h1>${safe(title)}</h1>${body}</html>`,
  };
}

function go(location: string): Said {
  return { status: 303, location };
}

function press(action: string, name: string): string {
  return `<form method="post" action="${safe(action)}"><button>${safe(name)}</button></form>`;
}

function money(cents: unknown): string {
  return `$${(Number(cents) / 100).toFixed(2)}`;
}

function quietRecording(): Uint8Array {
  return wavFile(new Int16Array(CALLER_SECONDS * CALL_RATE), CALL_RATE);
}

async function json(address: string, init?: RequestInit): Promise<Readonly<Record<string, unknown>>> {
  return (await (await fetch(address, init)).json()) as Readonly<Record<string, unknown>>;
}

async function knock(address: string): Promise<{ readonly agent: Agent; readonly signInAt: string }> {
  const { pathname } = new URL(address);
  const resource = await json(`${SERVICE}/.well-known/oauth-protected-resource${pathname}`);
  const issuer = new URL(String((resource.authorization_servers as readonly unknown[])[0]));
  const about = await json(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname}`);
  const client = await json(String(about.registration_endpoint), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Travel helper",
      redirect_uris: [BACK],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  const verifier = randomBytes(32).toString("base64url");
  const signIn = new URL(String(about.authorization_endpoint));
  signIn.search = new URLSearchParams({
    response_type: "code",
    client_id: String(client.client_id),
    redirect_uri: BACK,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: "town",
    resource: address,
    scope: "voice:read voice:speak",
  }).toString();
  const agent = { address, clientId: String(client.client_id), tokenAt: String(about.token_endpoint), verifier };
  return { agent, signInAt: signIn.href };
}

async function askLink(address: string, bearer: string, method: string, params: unknown): Promise<string> {
  const response = await fetch(address, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.text();
  if (!response.ok) return `refused with ${String(response.status)}: ${(JSON.parse(body) as { readonly message: string }).message}`;
  const { result } = JSON.parse(body) as { readonly result: { readonly tools?: readonly { readonly name: string }[]; readonly isError?: boolean } };
  if (result.tools !== undefined) return result.tools.map((tool) => tool.name).join(", ");
  return result.isError === true ? "the Bluebox refused" : `worked, ${String(body.length)} letters came back`;
}

export async function openOutside(town: Town): Promise<StandIn> {
  const { stripe, mail } = town;
  const paid = new Map<string, Payment>();
  let computer = "";
  let agent: Agent | undefined;
  let bearer: string | undefined;

  const board = () =>
    page(
      "The world outside",
      `<p>Everything here is pretend: no card, no money, no email and no phone. The service itself is at <a href="${SEEN_SERVICE}/">${SEEN_SERVICE}</a>.</p>
      <section aria-label="Letters"><h2>Letters</h2>${mail.letters
        .toReversed()
        .map((letter) => `<p>To ${safe(letter.to)}</p><pre>${safe(letter.text)}</pre>`)
        .join("") || "<p>No letter yet.</p>"}</section>
      <section aria-label="Payments"><h2>Payments</h2>${[...paid.values()]
        .map(({ id, amount }) => {
          const { amount_refunded: returned } = stripe.get(String(stripe.get(id).latest_charge));
          const disputed = stripe.all("dispute").some((dispute) => dispute.payment_intent === id);
          return `<p>${safe(id)}: ${money(amount)} paid, ${money(returned)} given back${disputed ? ", disputed" : ""}</p>
            ${press(`/refund/${id}`, `Refund ${id}`)}${
              disputed ? press(`/won/${id}`, `Win the dispute of ${id}`) + press(`/lost/${id}`, `Lose the dispute of ${id}`) : press(`/dispute/${id}`, `Dispute ${id}`)
            }`;
        })
        .join("") || "<p>No payment yet.</p>"}</section>
      <section aria-label="Computer"><h2>A pretend computer</h2><p>Paste the connect command from the account page.</p>
        <form method="post" action="/computer"><label>Command <input name="command" required></label> <button>Run it</button></form><pre>${safe(computer)}</pre></section>
      <section aria-label="Agent"><h2>A pretend online agent</h2><p>Paste the address of a link.</p>
        <form method="post" action="/agent"><label>Address <input name="address" required></label> <button>Let it knock</button></form>${
          bearer === undefined ? "" : press("/agent/again", "Let it work again")
        }</section>
      <section aria-label="Program"><h2>A pretend program with a key</h2>
        <form method="post" action="/speech"><label>Key <input name="key" required></label> <label>Text <input name="text" required></label> <button>Speak it</button>
        <button formaction="/round" formnovalidate>Do one round of a call</button></form></section>`,
    );

  const work = async (): Promise<Said> => {
    if (agent === undefined || bearer === undefined) return go("/");
    const { address } = agent;
    const token = bearer;
    const did = [
      `Tools: ${await askLink(address, token, "tools/list", {})}`,
      `Speaking: ${await askLink(address, token, "tools/call", { name: "voice_speak", arguments: { text: "Hello from the link." } })}`,
      `Dialing: ${await askLink(address, token, "tools/call", { name: "call_dial", arguments: { callId: "call_1", humanConfirmed: true } })}`,
    ];
    return page("What the agent did", `${did.map((line) => `<p>${safe(line)}</p>`).join("")}<p><a href="/">Back</a></p>`);
  };

  const callRound = async (key: string): Promise<Said> => {
    const { connectHosted } = (await import(HOME_PROGRAM)) as HomeProgram;
    const engines = connectHosted({ address: SERVICE, key });
    try {
      const [voice] = await engines.voices();
      if (voice === undefined) throw new Error("There is no voice yet. Make one first.");
      town.speech.hear(CALLER_SAYS);
      const heard = await engines.hear(quietRecording()).finally(town.hearReading);
      let words = "";
      await engines.think(
        [
          { role: "system", content: "You answer the phone of a restaurant. Answer in one short sentence." },
          { role: "user", content: heard },
        ],
        MOST_TOKENS,
        (text) => {
          words += text;
        },
      );
      let bytes = 0;
      await engines.speak(words, voice.id, (pcm) => {
        bytes += pcm.byteLength;
      });
      return page(
        "One round of a call",
        `<p>Heard: ${safe(heard)}</p><p>Thought: ${safe(words)}</p><p>Spoke: ${String(bytes)} bytes of sound</p><p><a href="/">Back</a></p>`,
      );
    } finally {
      engines.close();
    }
  };

  const answer = async ({ method, path, body }: Heard): Promise<Said> => {
    const url = new URL(path, OUTSIDE);
    const fields = new URLSearchParams(body.toString("utf8"));
    const [, what = "", id = ""] = url.pathname.split("/");
    const from = `${method} /${what}`;
    if (from === "GET /") return board();
    if (from === "GET /pay") {
      const { amount_total: total, cancel_url: back } = stripe.get(id);
      return page("Pretend Stripe", `<p>To pay: ${money(total)}</p>${press(url.pathname, "Pay with a pretend card")}<p><a href="${safe(back)}">Go back</a></p>`);
    }
    if (from === "POST /pay") {
      const { payment, messages } = stripe.pay(id);
      paid.set(payment.id, payment);
      await town.tell([...messages, ...messages]);
      return go(String(stripe.get(id).success_url).replace("{CHECKOUT_SESSION_ID}", id));
    }
    if (from === "GET /plan") {
      return page("Pretend Stripe: your plan", `${press(url.pathname, "Cancel the plan")}<p><a href="${safe(stripe.get(id).return_url)}">Go back</a></p>`);
    }
    if (from === "POST /plan") {
      const { customer, return_url: back } = stripe.get(id);
      const running = stripe.all("subscription").filter((plan) => plan.customer === customer && plan.status === "active");
      await town.tell(running.map((plan) => stripe.cancelLater(plan.id)));
      return go(String(back));
    }
    if (from === "POST /refund") {
      const { amount, amount_refunded: returned } = stripe.get(String(stripe.get(id).latest_charge));
      await town.tell(stripe.refund(id, Number(amount) - Number(returned)));
      return go("/");
    }
    if (from === "POST /dispute") {
      await town.tell(stripe.dispute(id));
      return go("/");
    }
    if (from === "POST /won" || from === "POST /lost") {
      await town.tell([stripe.decide(id, what === "won" ? "won" : "lost")]);
      return go("/");
    }
    if (from === "POST /computer") {
      computer = await town.connect(fields.get("command") ?? "");
      return go("/");
    }
    if (from === "POST /agent" && id === "") {
      const knocked = await knock(fields.get("address") ?? "");
      ({ agent } = knocked);
      bearer = undefined;
      return go(knocked.signInAt);
    }
    if (from === "GET /agent" && agent !== undefined) {
      const code = url.searchParams.get("code");
      if (code === null) return page("The agent was not allowed", '<p><a href="/">Back</a></p>');
      const token = await json(agent.tokenAt, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: agent.clientId,
          redirect_uri: BACK,
          code_verifier: agent.verifier,
          resource: agent.address,
        }),
      });
      bearer = String(token.access_token);
      return work();
    }
    if (from === "POST /agent") return work();
    if (from === "POST /round") return callRound(fields.get("key") ?? "");
    if (from === "POST /speech") {
      const response = await fetch(`${SERVICE}/v1/audio/speech`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${fields.get("key") ?? ""}` },
        body: JSON.stringify({ model: "tts-1", input: fields.get("text") ?? "" }),
      });
      const said = response.ok
        ? `${String((await response.arrayBuffer()).byteLength)} bytes of sound came back`
        : `Refused with ${String(response.status)}: ${((await response.json()) as { readonly message: string }).message}`;
      return page("What the program got", `<p>${safe(said)}</p><p><a href="/">Back</a></p>`);
    }
    return { ...page("There is nothing here", '<p><a href="/">Back</a></p>'), status: 404 };
  };

  return standIn(
    (heard) =>
      answer(heard).catch((cause: unknown) => ({
        ...page("That did not work", `<p>${safe(cause instanceof Error ? cause.message : cause)}</p><p><a href="/">Back</a></p>`),
        status: 500,
      })),
    PORTS.outside,
  );
}
