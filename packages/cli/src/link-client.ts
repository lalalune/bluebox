// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import fs from "node:fs";
import path from "node:path";
import {
  BLUEBOX_VERSION,
  CLOUD_LIMITS,
  CLOUD_REFUSALS,
  Links,
  isPermission,
  parseLinkMessage,
  tryParseJsonRecord,
  type LinkMessage,
  type OwnLinkView,
  type RefusalCode,
} from "@bluebox/core";
import {
  answerLinkedAgent,
  permissionOfMessage,
  type BlueboxMcpCoreServices,
} from "@bluebox/mcp";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import { Duration, Effect, Fiber, type Layer } from "effect";
import { WebSocket } from "ws";
import { isSafeCloudAddress } from "./cloud-address.ts";

const LINK_FILE = "link.json";
const LONGEST_MESSAGE = 2 * CLOUD_LIMITS.linkMessageBytes + 100_000;
const FIRST_WAIT_SECONDS = 1;
const LONGEST_WAIT_SECONDS = 60;
const QUIET_SECONDS = 30;
const LOOK_MS = 500;
const PLAIN_REASON = /^[\x20-\x7e]{1,200}$/;

export interface SavedLink {
  readonly cloud: string;
  readonly linkId: string;
  readonly key: string;
  readonly socket: string;
  readonly allowed: readonly Links.Permission[];
}

type Ask = Extract<LinkMessage, { readonly type: "ask" }>;
type Answer = Extract<LinkMessage, { readonly type: "answer" }>;
type Ended =
  | { readonly why: "lost"; readonly lastedSeconds: number }
  | { readonly why: "refused"; readonly code: RefusalCode }
  | { readonly why: "removed" }
  | { readonly why: "replaced" };

export function readLink(dataDir: string): SavedLink | undefined {
  const saved = tryParseJsonRecord(readTextIfExists(path.join(dataDir, LINK_FILE)) ?? "");
  if (
    typeof saved?.cloud !== "string" ||
    typeof saved.linkId !== "string" ||
    typeof saved.key !== "string" ||
    typeof saved.socket !== "string" ||
    !Array.isArray(saved.allowed) ||
    !isSafeCloudAddress(saved.cloud) ||
    !isSafeCloudAddress(saved.socket)
  ) {
    return undefined;
  }
  return {
    cloud: saved.cloud,
    linkId: saved.linkId,
    key: saved.key,
    socket: saved.socket,
    allowed: saved.allowed.filter(isPermission).filter((permission) => !Links.neverPasses(permission)),
  };
}

export function saveLink(dataDir: string, link: SavedLink): void {
  writePrivateFile(path.join(dataDir, LINK_FILE), `${JSON.stringify(link, undefined, 2)}\n`);
}

function forgetLink(dataDir: string): void {
  fs.rmSync(path.join(dataDir, LINK_FILE), { force: true });
}

export interface CloudAnswer {
  readonly ok: boolean;
  readonly body: Readonly<Record<string, unknown>> | undefined;
  readonly why: string;
  readonly code: unknown;
}

export async function askCloud(address: string, init: RequestInit): Promise<CloudAnswer> {
  const response = await fetch(address, { ...init, signal: AbortSignal.timeout(20_000), redirect: "error" }).catch(() => undefined);
  const body = tryParseJsonRecord((await response?.text().catch(() => "")) ?? "");
  const code = body?.error;
  const said = typeof body?.message === "string" && PLAIN_REASON.test(body.message) ? body.message : undefined;
  const why =
    response === undefined
      ? "The hosted service did not answer. Check your connection, then try again."
      : isRefusalCode(code)
        ? (said ?? CLOUD_REFUSALS[code].message)
        : "The hosted service gave an answer Bluebox does not understand.";
  return { ok: response?.ok === true, body, why, code };
}

export async function switchOffLink(dataDir: string): Promise<CloudAnswer | undefined> {
  const link = readLink(dataDir);
  if (link === undefined) return undefined;
  forgetLink(dataDir);
  return askCloud(`${link.cloud}/link/${link.linkId}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${link.key}` },
  });
}

export function describeSwitchOff(told: CloudAnswer | undefined): readonly string[] {
  return told === undefined
    ? ["No link is set up. Nothing changed."]
    : [
        "The link is off. This computer connects to nothing now.",
        told.ok
          ? "Its key no longer works."
          : `Its key could not be switched off online: ${told.why} Remove the link on your account page to be sure.`,
      ];
}

export async function answerAsk(
  allowed: readonly Links.Permission[],
  ask: Ask,
  tools: Layer.Layer<BlueboxMcpCoreServices>,
): Promise<Answer> {
  const answer = (status: number, body = ""): Answer => ({ type: "answer", id: ask.id, status, body });
  const here: Links.LinkState = { ...Links.initial, status: "LinkOnline", allowed: [...allowed], agents: [ask.agent.id] };
  const mayPass = (permission: Links.Permission) =>
    ask.permissions.includes(permission) && Links.canPass(here, ask.agent.id, permission, here.month);
  const wanted = permissionOfMessage(ask.body);
  if (wanted === undefined) return answer(400);
  if (!mayPass(wanted)) return answer(403);
  const done = await Effect.runPromise(
    Effect.provide(answerLinkedAgent(ask.agent, ask.permissions.filter(mayPass), ask.body), tools),
  );
  return done.body.length > CLOUD_LIMITS.linkMessageBytes ? answer(413) : answer(done.status, done.body);
}

function isRefusalCode(value: unknown): value is RefusalCode {
  return typeof value === "string" && Object.hasOwn(CLOUD_REFUSALS, value);
}

function connectOnce(
  link: SavedLink,
  tools: Layer.Layer<BlueboxMcpCoreServices>,
  onOpen: () => void,
): Effect.Effect<Ended> {
  return Effect.suspend(() => {
    const socket = new WebSocket(link.socket, {
      headers: { authorization: `Bearer ${link.key}` },
      maxPayload: LONGEST_MESSAGE,
      handshakeTimeout: 15_000,
      perMessageDeflate: false,
    });
    const send = (message: LinkMessage) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };
    let openedAt = Number.POSITIVE_INFINITY;
    let working = 0;
    let heardSincePing = true;

    const ended = Effect.callback<Ended>((resume) => {
      const end = (how: Ended) => resume(Effect.succeed(how));
      const lose = () => end({ why: "lost", lastedSeconds: Math.max(0, (Date.now() - openedAt) / 1000) });
      socket.on("open", () => {
        openedAt = Date.now();
        send({ type: "hello", version: BLUEBOX_VERSION, allowed: link.allowed });
        onOpen();
      });
      socket.on("message", (raw: Buffer) => {
        heardSincePing = true;
        const message = parseLinkMessage(raw.toString("utf8"));
        if (message?.type === "bye") {
          if (message.reason === "closing") lose();
          else end({ why: message.reason });
        } else if (message?.type === "ask") {
          if (working >= CLOUD_LIMITS.linkRequestsAtOnce) {
            send({ type: "answer", id: message.id, status: 429, body: "" });
            return;
          }
          working += 1;
          void answerAsk(link.allowed, message, tools)
            .catch((): Answer => ({ type: "answer", id: message.id, status: 500, body: "" }))
            .then(send)
            .finally(() => {
              working -= 1;
            });
        }
      });
      socket.on("unexpected-response", (request, response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => {
          body = `${body}${chunk.toString("utf8")}`.slice(0, 2_000);
        });
        response.on("end", () => {
          const code = tryParseJsonRecord(body)?.error;
          request.destroy();
          if (isRefusalCode(code)) end({ why: "refused", code });
          else lose();
        });
      });
      socket.on("close", lose);
      socket.on("error", lose);
    });

    const stayAwake = Effect.gen(function* () {
      for (;;) {
        yield* Effect.sleep(Duration.seconds(QUIET_SECONDS));
        if (!heardSincePing) {
          socket.terminate();
        } else if (socket.readyState === WebSocket.OPEN) {
          heardSincePing = false;
          socket.send("ping");
        }
      }
    });

    return Effect.raceFirst(ended, stayAwake).pipe(Effect.ensuring(Effect.sync(() => socket.close(1000))));
  });
}

function stayConnected(
  link: SavedLink,
  tools: Layer.Layer<BlueboxMcpCoreServices>,
  say: (line: string) => void,
  see: (connected: boolean) => void,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    let wait = FIRST_WAIT_SECONDS;
    let lastSaid = "";
    const sayOnce = (line: string) => {
      if (line !== lastSaid) say(line);
      lastSaid = line;
    };
    for (;;) {
      const ended = yield* connectOnce(link, tools, () => {
        see(true);
        sayOnce("Link: connected.");
      }).pipe(Effect.ensuring(Effect.sync(() => see(false))));
      if (ended.why === "removed" || (ended.why === "refused" && (ended.code === "NOT_ALLOWED" || ended.code === "NOT_FOUND"))) {
        say('Link: this link no longer works. Make a new code on your account page, then run "pnpm bluebox connect <code>".');
        return;
      }
      if (ended.why === "replaced") {
        say("Link: another computer uses this link now.");
        return;
      }
      if (ended.why === "refused") {
        sayOnce(`Link: not connected. ${CLOUD_REFUSALS[ended.code].message}`);
        wait = LONGEST_WAIT_SECONDS;
      } else {
        sayOnce("Link: no connection. Trying again.");
        wait = ended.lastedSeconds > LONGEST_WAIT_SECONDS ? FIRST_WAIT_SECONDS : Math.min(wait * 2, LONGEST_WAIT_SECONDS);
      }
      yield* Effect.sleep(Duration.millis(Math.ceil(wait * 1000 * (0.5 + Math.random() / 2))));
    }
  });
}

export function keepLinked(options: {
  readonly dataDir: string;
  readonly tools: Layer.Layer<BlueboxMcpCoreServices>;
  readonly say: (line: string) => void;
}): { readonly close: () => Promise<void>; readonly view: () => OwnLinkView | null } {
  let known = "";
  let connected = false;
  let running = Effect.runFork(Effect.void);
  const refresh = () => {
    const link = readLink(options.dataDir);
    const next = link === undefined ? "" : JSON.stringify(link);
    if (next === known) return;
    if (known !== "" && link === undefined) options.say("Link: switched off.");
    known = next;
    const before = running;
    running = Effect.runFork(
      Effect.gen(function* () {
        yield* Fiber.interrupt(before);
        if (link !== undefined) {
          yield* stayConnected(link, options.tools, options.say, (now) => {
            connected = now;
          });
        }
      }),
    );
  };
  const watcher = fs.watch(options.dataDir, (_event, name) => {
    if (name === null || name === LINK_FILE) refresh();
  });
  watcher.on("error", () => {
    watcher.close();
  });
  const lookAgain = Effect.runFork(Effect.forever(Effect.sleep(Duration.millis(LOOK_MS)).pipe(Effect.andThen(Effect.sync(refresh)))));
  refresh();
  return {
    view: () => {
      const link = readLink(options.dataDir);
      return link === undefined ? null : { address: `${link.cloud}/mcp/${link.linkId}`, connected, allowed: link.allowed };
    },
    close: async () => {
      watcher.close();
      await Effect.runPromise(Fiber.interrupt(lookAgain));
      await Effect.runPromise(Fiber.interrupt(running));
    },
  };
}
