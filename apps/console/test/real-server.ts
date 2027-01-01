import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { commands, runCliAsTestPerson } from "@bluebox/cli";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

export interface RealServer {
  readonly dir: string;
  readonly key: string;
  readonly fetch: (target: string, init?: RequestInit) => Promise<Response>;
  readonly stop: () => Promise<void>;
}

async function send(url: URL, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  const encoded = init.body === undefined || init.body === null ? undefined : new Response(init.body);
  const contentType = encoded?.headers.get("content-type");
  if (contentType && !headers.has("content-type")) headers.set("content-type", contentType);
  if (encoded) headers.set("origin", url.origin);
  const body = encoded ? Buffer.from(await encoded.arrayBuffer()) : undefined;
  if (body) headers.set("content-length", String(body.byteLength));
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: init.method, headers: Object.fromEntries(headers) }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve(
          new Response(Buffer.concat(chunks), {
            status: res.statusCode,
            headers: { "content-type": res.headers["content-type"] ?? "" },
          }),
        ),
      );
    });
    req.on("error", reject);
    init.signal?.addEventListener("abort", () => req.destroy(new Error("aborted")));
    req.end(body);
  });
}

export async function startRealServer(): Promise<RealServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-console-test-"));
  let output = "";
  const listening = Promise.withResolvers<string>();
  const read = (text: string) => {
    output += text;
    const url = /listening on (http:\S+)[\s\S]*Telephony/.exec(output)?.[1];
    if (url) listening.resolve(url);
  };
  const stopped = runCliAsTestPerson(
    {
      argv: ["serve", "--port", "0", "--data-dir", dir, "--test-voice"],
      commands,
      rootDir: REPO_ROOT,
      cwd: REPO_ROOT,
      io: { writeOut: read, writeErr: read },
    },
    () => Promise.resolve({ approved: true, detail: "test person" }),
  );
  void stopped.then(() => listening.reject(new Error(`bluebox serve stopped: ${output}`)));
  const url = await listening.promise;
  return {
    dir,
    key: fs.readFileSync(path.join(dir, "console-key"), "utf8").trim(),
    fetch: (target, init = {}) => send(new URL(target, url), init),
    stop: async () => {
      process.emit("SIGINT");
      await stopped;
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
