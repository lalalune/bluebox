import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { Duration, Effect } from "effect";
import { commands, type RegisteredCommand } from "../src/index.ts";
import { runCliAsTestPerson } from "../src/testing.ts";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

export async function withTmpDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-cli-"));
  try {
    return await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

interface RunningServe {
  readonly url: string;
  readonly dir: string;
  readonly output: () => string;
}

export async function serveIn<T>(
  dir: string,
  args: readonly string[],
  run: (server: RunningServe) => Promise<T>,
): Promise<T> {
  const child = spawn(
    process.execPath,
    [path.join(REPO_ROOT, "packages/cli/src/main.ts"), "serve", "--port", "0", "--data-dir", dir, ...args],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        output += chunk.toString("utf8");
        const listening = /listening on (http:\S+)[\s\S]*Telephony/.exec(output)?.[1];
        if (listening) resolve(listening);
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("exit", () => reject(new Error(`bluebox serve stopped: ${output}`)));
    });
    return await run({ url, dir, output: () => output });
  } finally {
    child.kill("SIGTERM");
    await exited;
  }
}

export function withServe<T>(args: readonly string[], run: (server: RunningServe) => Promise<T>): Promise<T> {
  return withTmpDir((dir) => serveIn(dir, args, run));
}

export async function invokeCli(
  argv: readonly string[],
  customCommands: readonly RegisteredCommand[] = commands,
): Promise<{
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json?: Record<string, unknown>;
}> {
  let stdout = "";
  let stderr = "";
  const code = await runCliAsTestPerson(
    {
      argv,
      commands: customCommands,
      rootDir: REPO_ROOT,
      cwd: REPO_ROOT,
      io: {
        writeOut: (text) => {
          stdout += text;
        },
        writeErr: (text) => {
          stderr += text;
        },
      },
    },
    () => Promise.resolve({ approved: true, detail: "test person" }),
  );
  let json: Record<string, unknown> | undefined;
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    json = undefined;
  }
  return { code, stdout, stderr, ...(json ? { json } : {}) };
}

export function knock(
  url: string,
  init: { readonly method?: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string } = {},
): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: init.method ?? "GET", headers: init.headers }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => {
        body += chunk.toString("utf8");
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, body: "" });
    });
    req.on("error", reject);
    req.end(init.body);
  });
}

export function later<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (cause: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (cause: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

export const pause = (ms: number) => Effect.runPromise(Effect.sleep(Duration.millis(ms)));

export async function startModel(
  statusFor: (asked: number) => number = () => 200,
): Promise<{ readonly url: string; readonly stop: () => void }> {
  let asked = 0;
  const model = http.createServer((req, res) => {
    void (async () => {
      if (req.url === "/v1/models") {
        res.end(JSON.stringify({ data: [{ id: "tiny" }] }));
        return;
      }
      asked += 1;
      const status = statusFor(asked);
      await pause(200);
      res.statusCode = status;
      res.end(JSON.stringify(status === 200 ? { choices: [{ message: { content: `Reply ${String(asked)}.` } }] } : { error: "model crashed" }));
    })();
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${String((model.address() as AddressInfo).port)}`,
    stop: () => {
      model.closeAllConnections();
      model.close();
    },
  };
}

export async function withModel<T>(statusFor: (asked: number) => number, run: (url: string) => Promise<T>): Promise<T> {
  const model = await startModel(statusFor);
  try {
    return await run(model.url);
  } finally {
    model.stop();
  }
}
