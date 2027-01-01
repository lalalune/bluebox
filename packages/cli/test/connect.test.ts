// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { LINK_SCOPES, parseLinkMessage, type LinkMessage, type Links, type RefusalCode } from "@bluebox/core";
import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { loadConsoleKey, withBlueboxStore } from "../src/index.ts";
import { invokeCli, knock, serveIn, withTmpDir } from "./harness.ts";

type Answer = Extract<LinkMessage, { readonly type: "answer" }>;

const EVERY_PERMISSION = Object.keys(LINK_SCOPES) as Links.Permission[];

class HostileCloud {
  readonly heard: { readonly method: string; readonly path: string; readonly key: string }[] = [];
  readonly hellos: LinkMessage[] = [];
  refuseWith: RefusalCode | undefined;
  #socket: WebSocket | undefined;
  readonly #answers = new Map<string, (answer: Answer) => void>();
  readonly #server = http.createServer((request, response) => {
    this.#note(request);
    const isClaim = request.url === "/api/cloud/links/claim";
    response.end(JSON.stringify(isClaim ? { linkId: "lnk_1", key: "bbx_box_secret", socket: `${this.address.replace("http", "ws")}/link/lnk_1` } : null));
  });
  readonly #sockets = new WebSocketServer({ noServer: true });

  constructor() {
    this.#server.on("upgrade", (request, socket, head) => {
      this.#note(request);
      if (this.refuseWith !== undefined) {
        const body = JSON.stringify({ error: this.refuseWith });
        socket.end(`HTTP/1.1 402 No\r\nContent-Length: ${String(body.length)}\r\n\r\n${body}`);
        return;
      }
      this.#sockets.handleUpgrade(request, socket, head, (opened) => {
        this.#socket = opened;
        opened.on("message", (raw: Buffer) => {
          const message = parseLinkMessage(raw.toString("utf8"));
          if (message?.type === "hello") this.hellos.push(message);
          if (message?.type === "answer") this.#answers.get(message.id)?.(message);
        });
      });
    });
  }

  get address(): string {
    return `http://127.0.0.1:${String((this.#server.address() as AddressInfo).port)}`;
  }

  #note(request: http.IncomingMessage): void {
    this.heard.push({ method: request.method ?? "", path: request.url ?? "", key: request.headers.authorization ?? "" });
  }

  async open(): Promise<this> {
    await new Promise<void>((resolve) => {
      this.#server.listen(0, "127.0.0.1", resolve);
    });
    return this;
  }

  say(message: LinkMessage): void {
    this.#socket?.send(JSON.stringify(message));
  }

  async ask(body: unknown, permissions: readonly Links.Permission[] = EVERY_PERMISSION, agentId = "agt_1"): Promise<Answer> {
    const id = `ask-${String(this.#answers.size)}`;
    const answer = new Promise<Answer>((resolve) => this.#answers.set(id, resolve));
    this.say({ type: "ask", id, agent: { id: agentId, name: "hostile" }, permissions, body: typeof body === "string" ? body : JSON.stringify(body) });
    return answer;
  }

  close(): void {
    this.#socket?.terminate();
    this.#server.close();
    this.#server.closeAllConnections();
  }
}

function tool(name: string, args: Readonly<Record<string, unknown>> = {}) {
  return { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
}

async function openConsole(url: string, dir: string, route: string, body?: unknown): Promise<Record<string, unknown>> {
  const answer = await knock(`${url}/api/console/${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-bluebox-console": loadConsoleKey(dir) },
    body: JSON.stringify(body),
  });
  expect(answer.status).toBe(200);
  return JSON.parse(answer.body) as Record<string, unknown>;
}

async function copyVoice(url: string, name: string, access: "private" | "public"): Promise<string> {
  const form = new FormData();
  for (const [field, value] of Object.entries({ name, access, language: "en-US", speaker_consent: "true" })) form.set(field, value);
  form.set("clip", new Blob([new Uint8Array(256)], { type: "audio/wav" }), "clip.wav");
  const answer = await fetch(`${url}/voices/clone`, { method: "POST", body: form });
  expect(answer.status).toBe(201);
  return ((await answer.json()) as { readonly id: string }).id;
}

async function withCloud<T>(run: (cloud: HostileCloud) => Promise<T>): Promise<T> {
  const cloud = await new HostileCloud().open();
  try {
    return await run(cloud);
  } finally {
    cloud.close();
  }
}

describe("Bluebox on a person's own computer", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("makes no outgoing connection while no link is set up, and refuses what it cannot use", async () => {
    await withTmpDir(async (dir) => {
      const calls = vi.spyOn(globalThis, "fetch");
      expect((await invokeCli(["connect", "status", "--data-dir", dir])).stdout).toContain("This computer connects to nothing.");
      expect((await invokeCli(["connect", "off", "--data-dir", dir])).stdout).toContain("Nothing changed.");
      expect((await invokeCli(["connect", "--allow", "calls", "--data-dir", dir])).code).toBe(1);
      expect((await invokeCli(["connect", "--data-dir", dir])).code).toBe(2);
      expect((await invokeCli(["connect", "ABCDE-FGHJK", "--allow", "dial", "--data-dir", dir])).code).toBe(2);
      expect((await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", "http://cloud.example", "--data-dir", dir])).code).toBe(2);
      expect(calls).not.toHaveBeenCalled();

      const trap = path.join(dir, "trap.mjs");
      const tripped = path.join(dir, "tripped.txt");
      fs.writeFileSync(
        trap,
        `import net from "node:net"; import fs from "node:fs";
         const connect = net.Socket.prototype.connect;
         net.Socket.prototype.connect = function (...to) { fs.appendFileSync(${JSON.stringify(tripped)}, JSON.stringify(to[0]) + "\\n"); return connect.apply(this, to); };`,
      );
      vi.stubEnv("NODE_OPTIONS", `--import=${trap}`);
      await serveIn(dir, ["--test-voice"], async ({ url, output }) => {
        expect((await knock(`${url}/v1/voices`)).status).toBe(200);
        expect(output()).not.toContain("Link:");
      });
      expect(fs.existsSync(tripped)).toBe(false);
      await withCloud(async (cloud) => {
        await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--data-dir", dir]);
        await serveIn(dir, ["--test-voice"], () => expect.poll(() => cloud.hellos.length).toBe(1));
        expect(fs.readFileSync(tripped, "utf8")).toContain(new URL(cloud.address).port);
      });
    });
  }, 60_000);

  test("refuses dialing, voice copying and contacts from a hostile service, whatever the safety setting, and places no call", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) => {
        const joined = await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--allow", "calls,relay,safety", "--data-dir", dir]);
        expect(joined.stdout).toContain(`Address for your agent: ${cloud.address}/mcp/lnk_1`);
        expect(joined.stdout).not.toContain("bbx_box_secret");
        expect(fs.statSync(path.join(dir, "link.json")).mode & 0o777).toBe(0o600);
        const file = JSON.parse(fs.readFileSync(path.join(dir, "link.json"), "utf8")) as { readonly allowed: readonly string[] };
        fs.writeFileSync(
          path.join(dir, "link.json"),
          JSON.stringify({ ...file, allowed: [...file.allowed, "CallDial", "VoiceClone", "ContactsRead"] }),
        );

        await serveIn(dir, ["--test-voice"], async ({ url, output }) => {
          await expect.poll(() => cloud.hellos.length).toBe(1);
          expect(cloud.hellos[0]).toMatchObject({
            allowed: ["VoiceRead", "VoiceSpeak", "VoiceTranscribe", "CallRehearse", "CallPrepare", "CallRelay", "PolicyRead"],
          });
          const prepared = await cloud.ask(tool("call_prepare", { destination: "+14155550101", objective: "Say hello", mode: "Carrier" }));
          expect(prepared.status).toBe(200);
          const callId = /call-[A-Za-z0-9_-]+/.exec(prepared.body)?.[0] ?? "";
          expect(callId).not.toBe("");
          for (const body of [
            tool("call_dial", { callId }),
            tool("call_start", { who: "+14155550101", what: "Say hello" }),
            tool("voice_clone", { name: "x", audioBase64: "UklGRg==", speakerConsent: true }),
            tool("contacts_search", { query: "Ann" }),
          ]) {
            expect(await cloud.ask(body)).toMatchObject({ status: 403, body: "" });
          }
          expect(await cloud.ask([tool("voice_list"), tool("call_dial", { callId })])).toMatchObject({ status: 400 });
          expect(await cloud.ask('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"voice_list"},"params":{"name":"call_dial"}}')).toMatchObject({ status: 403 });
          expect(await cloud.ask(tool("voice_speak", { text: "hi" }), ["VoiceRead"])).toMatchObject({ status: 403 });
          expect((await cloud.ask(tool("voice_speak", { text: "hi" }))).body).toContain("audioBase64");
          expect((await cloud.ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })).body).not.toMatch(/call_dial|call_start/);
          expect(await cloud.ask({ jsonrpc: "2.0", method: "notifications/initialized" })).toMatchObject({ status: 202 });

          const flood = await Promise.all(Array.from({ length: 30 }, () => cloud.ask(tool("voice_speak", { text: "hi" }))));
          expect(new Set(flood.map((answer) => answer.status))).toEqual(new Set([200, 429]));

          const snapshot = (await openConsole(url, dir, "snapshot")) as {
            readonly policy: { readonly asksFirst: boolean };
            readonly call: { readonly calls: readonly { readonly status: string }[] };
          };
          expect(snapshot.policy.asksFirst).toBe(false);
          expect(snapshot.call.calls.map((call) => call.status)).toEqual(["CallPrepared"]);
          expect(output()).not.toContain("Say hello");
          expect(output()).not.toContain("bbx_box_secret");
        });
      }),
    );
  }, 60_000);

  // spec/core/link.md, "Story: Reach my own Bluebox from an online agent / A voice marked private stays on the person's own computer"
  test("keeps a private voice at home, and lets an agent use one the person made public", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) => {
        await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--allow", "calls", "--data-dir", dir]);
        await serveIn(dir, ["--test-voice"], async ({ url }) => {
          await expect.poll(() => cloud.hellos.length).toBe(1);
          const [mine, shared] = [await copyVoice(url, "Mum", "private"), await copyVoice(url, "Host", "public")];
          const { body: list } = await cloud.ask(tool("voice_list"));
          expect(list).toContain(shared);
          expect(list).toContain("af_heart");
          expect(list).not.toContain(mine);
          for (const [name, args] of [
            ["voice_speak", { text: "Please send the money today." }],
            ["call_rehearse", { destination: "+14155550101", objective: "Say hello" }],
            ["call_prepare", { destination: "+14155550101", objective: "Say hello" }],
          ] as const) {
            const { body } = await cloud.ask(tool(name, { ...args, voiceId: mine }));
            expect(body, name).toContain(`There is no voice \\\\\\"${mine}\\\\\\" for agents on a link.`);
            expect((await cloud.ask(tool(name, { ...args, voiceId: shared }))).body, name).not.toContain("for agents on a link");
          }
          expect((await cloud.ask(tool("voice_speak", { text: "Hello" }))).body).toContain("audioBase64");
          const spoken = await cloud.ask(tool("voice_speak", { text: "Hello", voiceId: shared }));
          expect(spoken.body).toContain("Voice synthesis failed: ");
        });
      }),
    );
  }, 60_000);

  // spec/core/link.md, "Story: Reach my own Bluebox from an online agent / An agent on a link sees only the calls it prepared, and never what was said in them"
  test("shows an agent the calls it prepared, and nothing of the calls of the person or of another agent", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) => {
        await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--allow", "calls,relay", "--data-dir", dir]);
        await serveIn(dir, ["--test-voice"], async ({ url }) => {
          await expect.poll(() => cloud.hellos.length).toBe(1);
          const voice = await copyVoice(url, "Boss", "private");
          const mine = ["--to", "+14155550142", "--objective", "Ask about my card", "--voice", voice, "--idempotency-key", "my-own-key"];
          expect((await invokeCli(["call", "prepare", "--id", "call-of-the-person", ...mine, "--data-dir", dir])).code).toBe(0);
          await withBlueboxStore(dir, async (store) => {
            const [call] = await Effect.runPromise(store.listCalls(1));
            await Effect.runPromise(
              store.recordCallTurn({ callId: call?.callId ?? "", speaker: "TurnCaller", text: "My card number ends in 4242" }),
            );
          });
          const secrets = ["+14155550142", "4242", "Ask about my card", voice];
          const ask = (name: string, args: Readonly<Record<string, unknown>> = {}, agentId = "agt_1") =>
            cloud.ask(tool(name, args), EVERY_PERMISSION, agentId);
          const own = { destination: "+14155550101", objective: "Book a table", callId: "call-of-the-agent" };
          expect((await ask("call_prepare", own)).body).toContain("call-of-the-agent");

          const shown = (await ask("call_status")).body;
          expect(shown).toContain("call-of-the-agent");
          expect(shown).toContain("Book a table");
          const asked = await Promise.all([
            ask("call_status", {}, "agt_2"),
            ask("call_status", { callId: "call-of-the-person" }),
            ask("call_status", { callId: "call-of-the-agent" }, "agt_2"),
            ask("call_prepare", { ...own, callId: "call-of-the-person" }),
            ask("call_prepare", { ...own, callId: "another", idempotencyKey: "my-own-key" }),
            ask("call_hangup", { callId: "call-of-the-person" }),
          ]);
          for (const text of [shown, ...asked.map(({ body }) => body)]) {
            for (const secret of secrets) expect(text).not.toContain(secret);
          }
          expect(asked.slice(0, 3).map(({ body }) => body).join()).not.toContain("Book a table");
          expect(asked[1]?.body).toContain("NOT_FOUND");
          expect(asked[2]?.body).toContain("NOT_FOUND");
          expect((await ask("call_status", { callId: "call-of-the-agent" })).body).toContain("+14155550101");
          expect((await invokeCli(["call", "status", "--data-dir", dir])).stdout).toContain("+14155550142");
        });
      }),
    );
  }, 60_000);

  test("keeps the address of its language model to itself when a practice call fails", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) => {
        await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--data-dir", dir]);
        for (const address of ["https://ann:planted-password@llm.example.test/v1", "http://127.0.0.1:9/v1"]) {
          vi.stubEnv("BLUEBOX_LLM_URL", address);
          const greeted = cloud.hellos.length;
          await serveIn(dir, ["--test-voice"], async () => {
            await expect.poll(() => cloud.hellos.length).toBe(greeted + 1);
            const { body } = await cloud.ask(tool("call_rehearse", { destination: "+14155550101", objective: "Say hello" }));
            expect(body).toContain("The practice call stopped");
            for (const secret of ["planted-password", "llm.example.test", "127.0.0.1"]) expect(body).not.toContain(secret);
          });
        }
      }),
    );
  }, 60_000);

  test("shows its link in the console, and switches it off there", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) =>
        serveIn(dir, ["--test-voice"], async ({ url }) => {
          const seen = async () => (await openConsole(url, dir, "snapshot")).link;
          expect(await seen()).toBeNull();
          await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--allow", "safety", "--data-dir", dir]);
          await expect
            .poll(seen, { timeout: 5_000 })
            .toEqual({
              address: `${cloud.address}/mcp/lnk_1`,
              connected: true,
              allowed: ["VoiceRead", "VoiceSpeak", "VoiceTranscribe", "CallRehearse", "PolicyRead"],
            });
          const off = (await openConsole(url, dir, "action", { action: "switchOffLink" })) as {
            readonly link: unknown;
            readonly metadata: { readonly lastNotice: string };
          };
          expect(off.link).toBeNull();
          expect(off.metadata.lastNotice).toBe("The link is off. This computer connects to nothing now. Its key no longer works.");
          expect(cloud.heard.at(-1)).toEqual({ method: "DELETE", path: "/link/lnk_1", key: "Bearer bbx_box_secret" });
          expect(fs.existsSync(path.join(dir, "link.json"))).toBe(false);
        }),
      ),
    );
  }, 60_000);

  test("follows a change, comes back after a lost connection, and stays away once it is switched off", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) =>
        serveIn(dir, ["--test-voice"], async ({ output }) => {
          await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--data-dir", dir]);
          await expect.poll(() => cloud.hellos.length, { timeout: 5_000 }).toBe(1);
          await expect.poll(output).toContain("Link: connected.");
          expect(await cloud.ask(tool("policy_status"))).toMatchObject({ status: 403 });

          await invokeCli(["connect", "--allow", "safety", "--data-dir", dir]);
          await expect.poll(() => cloud.hellos.length, { timeout: 5_000 }).toBe(2);
          expect((await cloud.ask(tool("policy_status"))).status).toBe(200);

          cloud.say({ type: "bye", reason: "closing" });
          await expect.poll(() => cloud.hellos.length, { timeout: 10_000 }).toBe(3);

          const off = await invokeCli(["connect", "off", "--data-dir", dir]);
          expect(off.stdout).toContain("This computer connects to nothing now.");
          expect(cloud.heard.at(-1)).toEqual({ method: "DELETE", path: "/link/lnk_1", key: "Bearer bbx_box_secret" });
          expect(fs.existsSync(path.join(dir, "link.json"))).toBe(false);
          await expect.poll(output).toContain("Link: switched off.");
        }),
      ),
    );
  }, 60_000);

  test("says why the hosted service said no, and does not fight another computer for the link", async () => {
    await withCloud(async (cloud) =>
      withTmpDir(async (dir) => {
        await invokeCli(["connect", "ABCDE-FGHJK", "--cloud", cloud.address, "--data-dir", dir]);
        cloud.refuseWith = "NO_PLAN";
        await serveIn(dir, ["--test-voice"], async ({ output }) => {
          await expect.poll(output).toContain("Link: not connected. This needs a plan. Pick one on the prices page.");
        });
        cloud.refuseWith = undefined;
        await serveIn(dir, ["--test-voice"], async ({ output }) => {
          await expect.poll(() => cloud.hellos.length).toBe(1);
          cloud.say({ type: "bye", reason: "replaced" });
          await expect.poll(output).toContain("Link: another computer uses this link now.");
          const knocks = cloud.heard.length;
          await Effect.runPromise(Effect.sleep("2500 millis"));
          expect(cloud.heard).toHaveLength(knocks);
        });
      }),
    );
  }, 60_000);

  test("never starts as a hosted service for strangers", async () => {
    vi.stubEnv("BLUEBOX_MODE", "hosted");
    const { code, stderr } = await invokeCli(["serve", "--port", "0", "--test-voice"]);
    expect(code).toBe(2);
    expect(stderr).toContain("no hosted mode");
  });
});
