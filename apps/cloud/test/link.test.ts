// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { LINK_SCOPES, Links, type AccountView } from "@bluebox/core";
import { LinkBook } from "../src/links/book.vibe";
import { boxOf } from "../src/links/links.vibe";
import { changeWallet } from "../src/money/wallet.vibe";
import { OWNER_EMAIL, run } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { FakeComputer, Home, startOpenCloud, type OpenCloud } from "./home.ts";
import { Visitor } from "./people.ts";

const BACK = "http://127.0.0.1:9/back";

let cloud: OpenCloud;
let mail: FakeMail;

beforeAll(async () => {
  mail = await startMail();
  cloud = await startOpenCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" });
  await cloud.env.DB.prepare("UPDATE desk SET links_open = 1, signups_open = 1").run();
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await mail.close();
});

async function payFor(accountId: string, item = "Link"): Promise<void> {
  await cloud.env.DB.prepare(
    "INSERT INTO plans (account_id, item, subscription_id, paid_until, as_of) VALUES (?, ?, ?, 4000000000, 1)",
  )
    .bind(accountId, item, `sub_${accountId}`)
    .run();
}

class OnlineAgent implements OAuthClientProvider {
  readonly redirectUrl = BACK;
  readonly clientMetadata = { client_name: "Travel\u202e agent\n", redirect_uris: [BACK] };
  sentTo: URL | undefined;
  #client: OAuthClientInformationMixed | undefined;
  #tokens: OAuthTokens | undefined;
  #verifier = "";

  clientInformation() {
    return this.#client;
  }
  saveClientInformation(client: OAuthClientInformationMixed) {
    this.#client = client;
  }
  tokens() {
    return this.#tokens;
  }
  saveTokens(tokens: OAuthTokens) {
    this.#tokens = tokens;
  }
  forgetTokens() {
    this.#tokens = undefined;
  }
  redirectToAuthorization(url: URL) {
    this.sentTo = url;
  }
  saveCodeVerifier(verifier: string) {
    this.#verifier = verifier;
  }
  codeVerifier() {
    return this.#verifier;
  }

  async connect(address: string): Promise<{ readonly client: Client; readonly transport: StreamableHTTPClientTransport }> {
    const client = new Client({ name: "travel", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL(address), { authProvider: this });
    await client.connect(transport);
    return { client, transport };
  }
}

async function askId(agent: OnlineAgent): Promise<string> {
  const response = await fetch(agent.sentTo ?? "", { redirect: "manual" });
  expect(response.status).toBe(302);
  const page = new URL(response.headers.get("location") ?? "");
  expect(page.origin).toBe(cloud.address);
  return page.pathname.replace("/approve/", "");
}

async function letIn(owner: Visitor, address: string): Promise<OnlineAgent> {
  const agent = new OnlineAgent();
  await expect(agent.connect(address)).rejects.toThrow("Unauthorized");
  const { returnTo } = (await owner.ask("POST /api/cloud/asks/:id", { allow: true }, { id: await askId(agent) })).body;
  await finish(agent, address, returnTo);
  return agent;
}

async function finish(agent: OnlineAgent, address: string, returnTo: string): Promise<void> {
  await new StreamableHTTPClientTransport(new URL(address), { authProvider: agent }).finishAuth(
    new URL(returnTo).searchParams.get("code") ?? "",
  );
}

async function newOwner(email: string, visitorAddress: string): Promise<{ readonly owner: Visitor; readonly account: AccountView }> {
  const owner = new Visitor(cloud, visitorAddress, cloud.address);
  const account = await owner.enter(mail, email);
  if (email !== OWNER_EMAIL) await payFor(account.id);
  return { owner, account };
}

function speak(client: Client): Promise<{ readonly text: string }> {
  return client
    .callTool({ name: "voice_speak", arguments: { text: "Hello from far away" } })
    .then((result) => ({ text: (result.content as { readonly text: string }[])[0]?.text ?? "" }));
}

interface Linked {
  readonly owner: Visitor;
  readonly account: AccountView;
  readonly project: string;
  readonly linkId: string;
  readonly address: string;
  readonly socket: string;
  readonly key: string;
}

async function claim(code: string): Promise<{ readonly status: number; readonly error: string; readonly key: string; readonly socket: string }> {
  const response = await fetch(`${cloud.address}/api/cloud/links/claim`, { method: "POST", body: JSON.stringify({ code }) });
  const body = (await response.json()) as { readonly error?: string; readonly key?: string; readonly socket?: string };
  return { status: response.status, error: body.error ?? "", key: body.key ?? "", socket: body.socket ?? "" };
}

async function newLink(email: string, visitorAddress: string): Promise<Linked> {
  const { owner, account } = await newOwner(email, visitorAddress);
  const project = account.projects[0]?.id ?? "";
  const made = await owner.ask("POST /api/cloud/projects/:id/links", { name: "Home" }, { id: project });
  const link = made.body.account.projects[0]?.links[0];
  const { key, socket } = await claim(made.body.code);
  return { owner, account, project, linkId: link?.id ?? "", address: link?.address ?? "", socket, key };
}

function call(name: string, args: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } });
}

async function send(
  address: string,
  token: string,
  body = call("voice_list"),
): Promise<{ readonly status: number; readonly error: string; readonly text: string }> {
  const response = await fetch(address, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body,
  });
  const text = await response.text();
  return { status: response.status, error: (/"error":"([A-Z_]+)"/.exec(text) ?? [])[1] ?? "", text };
}

function tokenOf(agent: OnlineAgent): string {
  return agent.tokens()?.access_token ?? "";
}

async function online(linked: Linked): Promise<FakeComputer> {
  const computer = new FakeComputer(linked.socket, linked.key);
  expect(await computer.hello()).toBe(101);
  await expect.poll(async () => (await viewLink(linked))?.status, { timeout: 5_000 }).toBe("LinkOnline");
  return computer;
}

async function viewLink(linked: Linked) {
  return (await linked.owner.ask("GET /api/cloud/account")).body.projects[0]?.links[0];
}

describe("A link to a Bluebox at home", () => {
  test("lets one approved online agent use the tools the person allowed, through the real MCP client", async () => {
    const home = new Home();
    try {
      const { owner, account } = await newOwner(OWNER_EMAIL, "203.0.113.80");
      const made = await owner.ask("POST /api/cloud/projects/:id/links", { name: "My Mac" }, { id: account.projects[0]?.id ?? "" });
      const link = made.body.account.projects[0]?.links[0];
      expect(link).toMatchObject({ name: "My Mac", status: "LinkOffline", claimed: false, agents: [] });
      const address = link?.address ?? "";

      await home.wake();
      const connected = await home.bluebox("connect", made.body.code, "--cloud", cloud.address);
      expect(connected.out).toContain(`Address for your agent: ${address}`);
      await expect.poll(() => home.output, { timeout: 10_000 }).toContain("Link: connected.");
      const second = await owner.ask("POST /api/cloud/projects/:id/links", { name: "Two" }, { id: account.projects[0]?.id ?? "" });
      expect(second.error).toBe("NO_PLAN");
      const stranger = new Visitor(cloud, "203.0.113.79", cloud.address);
      const { projects } = await stranger.enter(mail, "without-a-plan@example.com");
      expect((await stranger.ask("POST /api/cloud/projects/:id/links", { name: "Free" }, { id: projects[0]?.id ?? "" })).error).toBe("NO_PLAN");

      const agent = new OnlineAgent();
      await expect(agent.connect(address)).rejects.toThrow("Unauthorized");
      const id = await askId(agent);
      const question = await owner.ask("GET /api/cloud/asks/:id", undefined, { id });
      expect(question.body).toEqual({
        id,
        agentName: "Travel agent",
        returnsTo: BACK,
        linkId: link?.id,
        linkName: "My Mac",
        permissions: ["VoiceRead", "VoiceSpeak", "VoiceTranscribe", "CallRehearse"],
      });
      const { returnTo } = (await owner.ask("POST /api/cloud/asks/:id", { allow: true }, { id })).body;
      await finish(agent, address, returnTo);

      const { client } = await agent.connect(address);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual(["call_rehearse", "voice_list", "voice_speak", "voice_transcribe"]);
      expect((await speak(client)).text).toContain("audioBase64");
      await expect(client.callTool({ name: "call_dial", arguments: { callId: "x" } })).rejects.toThrow("NOT_ALLOWED");
      await expect(client.callTool({ name: "contacts_search", arguments: { query: "Ann" } })).rejects.toThrow("NOT_ALLOWED");

      const after = (await owner.ask("GET /api/cloud/account")).body.projects[0]?.links[0];
      expect(after).toMatchObject({ status: "LinkOnline", claimed: true, minutesThisMonth: 1 });
      expect(after?.agents).toMatchObject([{ name: "Travel agent" }]);
      expect(after?.requestsThisMonth).toBeGreaterThanOrEqual(4);

      const status = await home.bluebox("connect", "status");
      expect(status.out).toMatch(/^Connected\.\nAddress for your agent: /);
      expect(status.out).toContain(`This month: ${String(after?.requestsThisMonth)} of 100000 requests and 1 of 10000 minutes in use.`);
      expect((await home.bluebox("connect", "off")).out).toContain("Its key no longer works.");
      await expect(speak(client)).rejects.toThrow("OFFLINE");
      expect((await owner.ask("GET /api/cloud/account")).body.projects[0]?.links[0]).toMatchObject({ status: "LinkOffline", claimed: false });
    } finally {
      await home.leave();
    }
  }, 60_000);

  test("answers every reason for no in its own words, before the computer hears anything", async () => {
    const linked = await newLink("ida@example.com", "203.0.113.81");
    const agent = tokenOf(await letIn(linked.owner, linked.address));
    expect(await send(linked.address, agent)).toMatchObject({ status: 503, error: "OFFLINE" });
    const computer = await online(linked);
    expect((await send(linked.address, agent)).status).toBe(200);
    expect(computer.asks).toHaveLength(1);

    const db = cloud.env.DB;
    const during = async (change: string, undo: string, expected: string) => {
      await db.prepare(change).run();
      expect(await send(linked.address, agent), change).toMatchObject({ error: expected });
      await db.prepare(undo).run();
    };
    const plan = `UPDATE plans SET paid_until = ? WHERE account_id = '${linked.account.id}'`;
    await during("UPDATE desk SET stopped = 1", "UPDATE desk SET stopped = 0", "STOPPED");
    await during("UPDATE desk SET links_open = 0", "UPDATE desk SET links_open = 1", "NOT_OPEN");
    await during(plan.replace("?", "1"), plan.replace("?", "4000000000"), "NO_PLAN");
    const on = Math.floor(Date.now() / 1000);
    const switchWallet = (type: "stop" | "resume" | "freeze" | "unfreeze") =>
      run(
        changeWallet(db, linked.account.id, on, () => ({
          event: { type },
          otherwise: "BAD_REQUEST",
          line: () => ({ kind: "setting", amount: 0, day: 0 }),
        })),
      );
    for (const [change, undo, expected] of [["stop", "resume", "STOPPED"], ["freeze", "unfreeze", "FROZEN"]] as const) {
      await switchWallet(change);
      expect(await send(linked.address, agent), change).toMatchObject({ error: expected });
      await switchWallet(undo);
    }
    expect(computer.asks).toHaveLength(1);
    for (const [body, error] of [
      [call("call_dial", { callId: "x" }), "NOT_ALLOWED"],
      [call("voice_clone"), "NOT_ALLOWED"],
      [call("contacts_search"), "NOT_ALLOWED"],
      [call("call_prepare"), "NOT_ALLOWED"],
      [call("policy_status"), "NOT_ALLOWED"],
      [call("no_such_tool"), "BAD_REQUEST"],
      [`[${call("voice_list")},${call("call_dial")}]`, "BAD_REQUEST"],
      ["not json", "BAD_REQUEST"],
      [call("voice_speak", { text: "x".repeat(8_000_000) }), "TOO_LARGE"],
    ] as const) {
      expect((await send(linked.address, agent, body)).error, body.slice(0, 80)).toBe(error);
    }
    expect(computer.asks).toHaveLength(1);
    expect((await send(linked.address, agent)).status).toBe(200);
    computer.leave();
  }, 60_000);

  test("stops an agent at once when the person removes it, also halfway through a request", async () => {
    const linked = await newLink("jon@example.com", "203.0.113.82");
    const computer = await online(linked);
    const agent = await letIn(linked.owner, linked.address);
    computer.answer = () => "nothing";
    const waiting = send(linked.address, tokenOf(agent));
    await expect.poll(() => computer.asks.length).toBe(1);
    const agentId = (await viewLink(linked))?.agents[0]?.id ?? "";
    const other = await newOwner("kim@example.com", "203.0.113.83");
    expect((await other.owner.ask("DELETE /api/cloud/links/:id/agents/:agent", undefined, { id: linked.linkId, agent: agentId })).error).toBe("NOT_FOUND");

    const removed = await linked.owner.ask("DELETE /api/cloud/links/:id/agents/:agent", undefined, { id: linked.linkId, agent: agentId });
    expect(removed.body.projects[0]?.links[0]?.agents).toEqual([]);
    expect(await waiting).toMatchObject({ status: 403, error: "NOT_ALLOWED" });
    expect((await send(linked.address, tokenOf(agent))).status).toBe(401);
    const again = await fetch(`${cloud.address}/oauth/${linked.linkId}/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: agent.tokens()?.refresh_token ?? "",
        client_id: agent.clientInformation()?.client_id ?? "",
      }),
    });
    expect(again.status).toBe(400);
    computer.leave();
  }, 60_000);

  test("gives back a clear answer when the connection breaks halfway, and one computer replaces another", async () => {
    const linked = await newLink("lea@example.com", "203.0.113.84");
    const agent = tokenOf(await letIn(linked.owner, linked.address));
    const first = await online(linked);
    first.answer = () => "hang up";
    expect(await send(linked.address, agent)).toMatchObject({ status: 503, error: "OFFLINE" });
    await expect.poll(async () => (await viewLink(linked))?.status).toBe("LinkOffline");

    const second = await online(linked);
    second.answer = () => "nothing";
    const atOnce = Array.from({ length: 9 }, () => send(linked.address, agent));
    await expect.poll(() => second.asks.length).toBe(8);
    const third = new FakeComputer(linked.socket, linked.key);
    expect(await third.hello()).toBe(101);
    const answers = (await Promise.all(atOnce)).map((answer) => answer.error).sort();
    expect(answers).toEqual([...Array.from({ length: 8 }, () => "OFFLINE"), "TOO_OFTEN"]);
    await expect.poll(() => second.said).toEqual(["replaced"]);
    expect((await send(linked.address, agent)).status).toBe(200);
    expect(third.asks).toHaveLength(1);

    const intruder = new FakeComputer(linked.socket, `${linked.key}x`);
    expect(await intruder.hello()).toBe(403);

    const allowedNow = async () => (await viewLink(linked))?.allowed;
    const fourth = new FakeComputer(linked.socket, linked.key);
    expect(await fourth.open()).toBe(101);
    third.say({ type: "hello", version: "test", allowed: ["VoiceRead"] });
    await expect.poll(allowedNow).toEqual(["VoiceRead"]);
    expect(await fourth.hello(["VoiceSpeak"])).toBe(101);
    await expect.poll(allowedNow).toEqual(["VoiceSpeak"]);
    await expect.poll(() => third.said).toEqual(["replaced"]);
    expect(fourth.said).toEqual([]);
    fourth.leave();
  }, 60_000);

  test("keeps approvals and the sign-in over a restart of the service", async () => {
    const linked = await newLink("max@example.com", "203.0.113.85");
    const agent = await letIn(linked.owner, linked.address);
    const before = await online(linked);
    expect((await send(linked.address, tokenOf(agent))).status).toBe(200);
    await cloud.restart();
    await expect.poll(async () => (await send(linked.address, tokenOf(agent))).error, { timeout: 10_000 }).toBe("OFFLINE");
    before.leave();
    const after = await online(linked);
    expect((await send(linked.address, tokenOf(agent))).status).toBe(200);
    expect((await viewLink(linked))?.requestsThisMonth).toBe(2);

    const [first] = (await viewLink(linked))?.agents ?? [];
    agent.forgetTokens();
    await expect(agent.connect(linked.address)).rejects.toThrow("Unauthorized");
    const { returnTo } = (await linked.owner.ask("POST /api/cloud/asks/:id", { allow: true }, { id: await askId(agent) })).body;
    await finish(agent, linked.address, returnTo);
    expect((await send(linked.address, tokenOf(agent))).status).toBe(200);
    const agents = (await viewLink(linked))?.agents ?? [];
    expect(agents.map((each) => each.name)).toEqual(["Travel agent"]);
    expect(agents[0]?.id).not.toBe(first?.id);
    after.leave();
  }, 60_000);

  test("asks only the person who owns the link, and a no lets nothing in", async () => {
    const linked = await newLink("nia@example.com", "203.0.113.86");
    const { owner: stranger } = await newOwner("oli@example.com", "203.0.113.87");
    const agent = new OnlineAgent();
    await expect(agent.connect(linked.address)).rejects.toThrow("Unauthorized");
    const id = await askId(agent);
    expect((await stranger.ask("GET /api/cloud/asks/:id", undefined, { id })).error).toBe("NOT_FOUND");
    expect((await stranger.ask("POST /api/cloud/asks/:id", { allow: true }, { id })).error).toBe("NOT_FOUND");
    expect((await new Visitor(cloud, "203.0.113.88", cloud.address).ask("GET /api/cloud/asks/:id", undefined, { id })).error).toBe("SIGN_IN");
    const { returnTo } = (await linked.owner.ask("POST /api/cloud/asks/:id", { allow: false }, { id })).body;
    expect(new URL(returnTo).searchParams.get("error")).toBe("access_denied");
    expect((await linked.owner.ask("POST /api/cloud/asks/:id", { allow: true }, { id })).error).toBe("NOT_FOUND");
    expect((await viewLink(linked))?.agents).toEqual([]);
    const greedy = await fetch(`${cloud.address}/oauth/${linked.linkId}/register`, {
      method: "POST",
      body: JSON.stringify({ client_name: "Greedy", redirect_uris: [BACK], scope: "call:dial voice:clone contacts:read" }),
    });
    expect(greedy.status).toBe(400);
  }, 60_000);

  test("is claimed by one computer with a code that works once for ten minutes, and a new code replaces the old key", async () => {
    const { owner, account } = await newOwner("pia@example.com", "203.0.113.89");
    const project = account.projects[0]?.id ?? "";
    const made = await owner.ask("POST /api/cloud/projects/:id/links", { name: "Home" }, { id: project });
    const linkId = made.body.account.projects[0]?.links[0]?.id ?? "";
    expect(made.body.code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect((await claim("AAAAA-AAAAA")).error).toBe("NOT_ALLOWED");
    const both = await Promise.all([claim(made.body.code), claim(made.body.code.toLowerCase().replace("-", ""))]);
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 403]);
    const old = both.find((answer) => answer.status === 200);
    expect(old?.key).toMatch(/^bbx_box_[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify((await cloud.env.DB.prepare("SELECT * FROM links").all()).results)).not.toContain(old?.key);

    const late = (await owner.ask("POST /api/cloud/links/:id/code", undefined, { id: linkId })).body.code;
    await cloud.env.DB.prepare("UPDATE links SET code_expires_at = 1 WHERE id = ?").bind(linkId).run();
    expect((await claim(late)).error).toBe("NOT_ALLOWED");
    const before = new FakeComputer(old?.socket ?? "", old?.key ?? "");
    expect(await before.hello()).toBe(101);
    const fresh = await claim((await owner.ask("POST /api/cloud/links/:id/code", undefined, { id: linkId })).body.code);
    await expect.poll(() => before.said).toEqual(["replaced"]);
    expect(await new FakeComputer(old?.socket ?? "", old?.key ?? "").hello()).toBe(403);
    const now = new FakeComputer(fresh.socket, fresh.key);
    expect(await now.hello()).toBe(101);

    const { owner: stranger } = await newOwner("quin@example.com", "203.0.113.90");
    expect((await stranger.ask("POST /api/cloud/links/:id/code", undefined, { id: linkId })).error).toBe("NOT_FOUND");
    expect((await stranger.ask("DELETE /api/cloud/links/:id", undefined, { id: linkId })).error).toBe("NOT_FOUND");
    expect((await owner.ask("POST /api/cloud/projects/:id/links", { name: "Two" }, { id: project })).error).toBe("NO_PLAN");
    expect((await owner.ask("DELETE /api/cloud/links/:id", undefined, { id: linkId })).body.projects[0]?.links).toEqual([]);
    await expect.poll(() => now.said).toEqual(["removed"]);
    expect(await new FakeComputer(fresh.socket, fresh.key).hello()).toBe(404);
    expect((await owner.ask("POST /api/cloud/projects/:id/links", { name: "Two" }, { id: project })).status).toBe(200);
  }, 60_000);

  test("opens for a key of the same project, until the key or its place on the link is removed", async () => {
    const linked = await newLink("rob@example.com", "203.0.113.91");
    const { owner } = linked;
    const computer = await online(linked);
    const keyIn = async (project: string) =>
      (await owner.ask("POST /api/cloud/projects/:id/keys", { name: "Robot" }, { id: project })).body.key;
    const key = await keyIn(linked.project);
    expect((await send(linked.address, key)).status).toBe(200);
    expect(computer.asks[0]).toMatchObject({ agent: { name: "Robot" } });
    const [agent] = (await viewLink(linked))?.agents ?? [];
    expect(agent?.name).toBe("Robot");

    const elsewhere = (await owner.ask("POST /api/cloud/projects", { name: "Other" })).body.projects.find((each) => each.name === "Other")?.id ?? "";
    expect((await send(linked.address, await keyIn(elsewhere))).status).toBe(401);
    await owner.ask("DELETE /api/cloud/links/:id/agents/:agent", undefined, { id: linked.linkId, agent: agent?.id ?? "" });
    expect((await send(linked.address, key)).error).toBe("NOT_ALLOWED");
    const second = await keyIn(linked.project);
    expect((await send(linked.address, second)).status).toBe(200);
    const secondId = (await viewLink(linked))?.agents[0]?.id ?? "";
    await owner.ask("DELETE /api/cloud/keys/:id", undefined, { id: secondId });
    expect((await send(linked.address, second)).status).toBe(401);
    expect((await viewLink(linked))?.agents).toEqual([]);

    const third = await owner.ask("POST /api/cloud/projects/:id/keys", { name: "Never used here" }, { id: linked.project });
    const unused = third.body.account.projects[0]?.keys.at(-1);
    await owner.ask("DELETE /api/cloud/keys/:id", undefined, { id: unused?.id ?? "" });
    const onItsWay = { id: unused?.id ?? "", name: "Never used here", permissions: ["VoiceRead"], byKey: true } as const;
    expect(await boxOf(cloud.env, linked.linkId).pass(onItsWay, "VoiceRead", call("voice_list"))).toEqual({ refused: "NOT_ALLOWED" });
    expect((await viewLink(linked))?.agents).toEqual([]);
    computer.leave();
  }, 60_000);

  test("writes no words and no sound of a request into its database, objects or logs", async () => {
    const linked = await newLink("sam@example.com", "203.0.113.92");
    const computer = await online(linked);
    const agent = tokenOf(await letIn(linked.owner, linked.address));
    const secret = "marmalade-elephant-secret";
    computer.answer = () => ({ status: 200, body: JSON.stringify({ jsonrpc: "2.0", id: 7, result: { heard: secret } }) });
    expect((await send(linked.address, agent, call("voice_speak", { text: secret }))).text).toContain(secret);
    expect(computer.asks[0]?.body).toContain(secret);
    expect(JSON.stringify(cloud.server.getLogs())).not.toContain(secret);
    const { results } = await cloud.env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'").all<{ name: string }>();
    expect(results.length).toBeGreaterThan(10);
    for (const { name } of results) {
      const rows = await cloud.env.DB.prepare(`SELECT * FROM "${name}"`).all();
      expect(JSON.stringify(rows.results), name).not.toContain(secret);
      expect(JSON.stringify(rows.results), name).not.toContain(agent);
    }
    computer.leave();
  }, 60_000);

  test("does what the proved rules say on a long random walk through the real object", async () => {
    const linked = await newLink("tia@example.com", "203.0.113.93");
    const box = boxOf(cloud.env, linked.linkId);
    const permissions = Object.keys(LINK_SCOPES) as Links.Permission[];
    const agents = ["key_1", "key_2"].map((id) => ({ id, name: id, permissions, byKey: false }));
    let rules: Links.LinkState = Links.initial;
    let computer: FakeComputer | undefined;
    let draw = 20_261_227;
    const pick = <T>(from: readonly T[]): T => {
      draw = (draw * 48_271) % 2_147_483_647;
      return from[draw % from.length];
    };
    const follow = (event: Links.Event): boolean => {
      const open = Links.enabled(rules, event);
      rules = Links.step(rules, event);
      return open;
    };
    const tally = { passed: 0, refused: 0 };
    for (let turn = 0; turn < 140; turn += 1) {
      const agent = pick(agents);
      const permission = pick([pick(permissions), ...rules.allowed]);
      switch (pick(["connect", "connect", "disconnect", "allow", "approve", "approve", "remove", "pass", "pass", "pass", "pass"] as const)) {
        case "connect": {
          const allowed = permissions.filter(() => pick([true, false]));
          computer = new FakeComputer(linked.socket, linked.key);
          expect(await computer.hello(allowed), String(turn)).toBe(101);
          follow({ type: "connect" });
          for (const each of permissions) follow({ type: allowed.includes(each) ? "allow" : "disallow", permission: each });
          break;
        }
        case "disconnect":
          computer?.leave();
          computer = undefined;
          follow({ type: "disconnect" });
          break;
        case "allow":
          if (computer !== undefined) {
            computer.say({ type: "hello", version: "test", allowed: [permission] });
            for (const each of permissions) follow({ type: each === permission ? "allow" : "disallow", permission: each });
          }
          break;
        case "approve":
          if (!rules.agents.includes(agent.id)) {
            const answer = await box.pass({ ...agent, id: `${agent.id}_${String(turn)}`, byKey: true }, permission, call("voice_list"));
            follow({ type: "approveAgent", agentId: `${agent.id}_${String(turn)}`, humanConfirmed: true });
            const passes = follow({ type: "pass", agentId: `${agent.id}_${String(turn)}`, permission, month: rules.month });
            expect("refused" in answer, String(turn)).toBe(!passes);
          }
          break;
        case "remove": {
          const id = pick([...rules.agents, "nobody"]);
          expect(await box.removeAgent(id), String(turn)).toBe(follow({ type: "removeAgent", agentId: id }));
          break;
        }
        case "pass": {
          const id = pick([...rules.agents, ...rules.agents, "nobody"]);
          const answer = await box.pass({ ...agent, id }, permission, call("voice_list"));
          const passes = follow({ type: "pass", agentId: id, permission, month: rules.month });
          expect("refused" in answer, String(turn)).toBe(!passes);
          tally[passes ? "passed" : "refused"] += 1;
          break;
        }
      }
      await expect
        .poll(async () => {
          const seen = await box.view();
          return { ...seen, allowed: [...seen.allowed].sort(), agents: seen.agents.map((each) => each.id).sort(), minutesThisMonth: 0 };
        })
        .toEqual({
          status: rules.status,
          allowed: [...rules.allowed].sort(),
          agents: [...rules.agents].sort(),
          requestsThisMonth: rules.requests,
          minutesThisMonth: 0,
        });
    }
    expect(tally.passed).toBeGreaterThan(10);
    expect(tally.refused).toBeGreaterThan(10);
    computer?.leave();
  }, 60_000);
});

describe("The month of a link", () => {
  const noon = 1_800_000_000;
  const agent = { id: "a", name: "A", permissions: ["VoiceRead"], byKey: true } as const;

  function openBook(link: Partial<Links.LinkState>) {
    const kept = new Map<string, unknown>([
      ["link", { link: { ...Links.initial, status: "LinkOnline", ...link }, agents: {}, lastMinute: 0 }],
    ]);
    const shelf = {
      read: <T,>(name: string) => kept.get(name) as T | undefined,
      write: (name: string, value: unknown) => void kept.set(name, value),
      drop: (name: string) => void kept.delete(name),
    };
    return new LinkBook(shelf, () => true);
  }

  test("ends at 100,000 requests, and the next month starts again at zero", () => {
    const book = openBook({ month: monthNumber(noon), requests: 99_999 });
    expect(book.pass(agent, "VoiceRead", noon)).toBeUndefined();
    expect(book.pass(agent, "VoiceRead", noon)).toBe("LINK_LIMIT");
    expect(book.view(noon).requestsThisMonth).toBe(100_000);
    const nextMonth = noon + 31 * 86_400;
    expect(book.pass(agent, "VoiceRead", nextMonth)).toBeUndefined();
    expect(book.view(nextMonth)).toMatchObject({ requestsThisMonth: 1, minutesThisMonth: 1 });
  });

  test("counts a minute once however many requests it carries, and ends at 10,000", () => {
    const book = openBook({ month: monthNumber(noon), minutes: 9_998 });
    for (const later of [0, 5, 59]) expect(book.pass(agent, "VoiceRead", noon + later)).toBeUndefined();
    expect(book.view(noon).minutesThisMonth).toBe(9_999);
    book.countUse(agent.id, noon + 61);
    expect(book.view(noon).minutesThisMonth).toBe(10_000);
    expect(book.pass(agent, "VoiceRead", noon + 62)).toBe("LINK_LIMIT");
  });
});

function monthNumber(now: number): number {
  const date = new Date(now * 1000);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}
