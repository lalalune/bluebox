import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connectStdioServer } from "../src/index.vibe";

export interface HttpTestResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

export function makeTempBlueboxDir(prefix = "bluebox-mcp-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempBlueboxDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

export async function httpRequest(
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly redirect?: "follow" | "manual";
  },
): Promise<HttpTestResponse> {
  const response = await fetch(url, {
    method: init?.method ?? "GET",
    ...(init?.headers !== undefined ? { headers: init.headers } : {}),
    ...(init?.body !== undefined ? { body: init.body } : {}),
    redirect: init?.redirect ?? "manual",
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const text = await response.text();
  return { status: response.status, headers, text };
}

export async function httpRequestWithCustomHost(
  port: number,
  pathname: string,
  hostHeader: string,
): Promise<HttpTestResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method: "GET",
        path: pathname,
        headers: { host: hostHeader },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : (v ?? "");
          }
          resolve({
            status: res.statusCode ?? 0,
            headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export function parseJsonObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Expected JSON object");
  }
  return parsed as Record<string, unknown>;
}

/** @throws {never} */
export function extractConsentCsrfToken(html: string): string {
  const match = /name="csrf_token"\s+value="([^"]+)"/i.exec(html);
  return match?.[1] ?? "";
}

export function inspectPersistedFile(
  dir: string,
  fileName: string,
): { readonly exists: boolean; readonly mode: number; readonly text: string } {
  const fullPath = path.join(dir, fileName);
  if (!fs.existsSync(fullPath)) {
    return { exists: false, mode: 0, text: "" };
  }
  const stat = fs.statSync(fullPath);
  return {
    exists: true,
    mode: stat.mode & 0o777,
    text: fs.readFileSync(fullPath, "utf8"),
  };
}

export interface StdioWireRoundtripResult {
  readonly serverName: string;
  readonly toolCount: number;
  readonly asksFirst: unknown;
  readonly voiceCount: number;
  readonly rehearsalStatus: string;
  readonly nonJsonLines: readonly string[];
}

export async function runStdioWireRoundtrip(server: Server): Promise<StdioWireRoundtripResult> {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  const transport = new StdioServerTransport(clientToServer, serverToClient);
  await server.connect(transport);

  const nonJsonLines: string[] = [];
  const waiters = new Map<number, (msg: Record<string, unknown>) => void>();
  let lineBuffer = "";

  serverToClient.on("data", (chunk: Buffer | string) => {
    lineBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let nlIdx = lineBuffer.indexOf("\n");
    while (nlIdx >= 0) {
      const line = lineBuffer.slice(0, nlIdx).trim();
      lineBuffer = lineBuffer.slice(nlIdx + 1);
      if (line.length > 0) {
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const id = typeof parsed.id === "number" ? parsed.id : undefined;
          if (id !== undefined) {
            const resolve = waiters.get(id);
            if (resolve) {
              waiters.delete(id);
              resolve(parsed);
            }
          }
        } catch {
          nonJsonLines.push(line);
        }
      }
      nlIdx = lineBuffer.indexOf("\n");
    }
  });

  const sendRequest = (id: number, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const signal = AbortSignal.timeout(10_000);
      const onAbort = () => {
        waiters.delete(id);
        reject(new Error(`Timed out waiting for stdio JSON-RPC response id=${String(id)} (${method})`));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      waiters.set(id, (msg) => {
        signal.removeEventListener("abort", onAbort);
        resolve(msg);
      });
      clientToServer.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  try {
    const initResp = await sendRequest(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "bluebox-stdio-wire-test", version: "1.0.0" },
    });
    clientToServer.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const listResp = await sendRequest(2, "tools/list", {});
    const policyResp = await sendRequest(3, "tools/call", { name: "policy_status", arguments: {} });
    const voiceResp = await sendRequest(4, "tools/call", { name: "voice_list", arguments: {} });
    const rehearseResp = await sendRequest(5, "tools/call", {
      name: "call_rehearse",
      arguments: {
        destination: "+15550100100",
        objective: "Stdio wire rehearsal check",
        callerTurns: ["Hello there"],
      },
    });

    const initResult = (initResp.result ?? {}) as { readonly serverInfo?: { readonly name?: string } };
    const listResult = (listResp.result ?? {}) as { readonly tools?: readonly unknown[] };
    const extractToolPayload = (resp: Record<string, unknown>): Record<string, unknown> => {
      const res = (resp.result ?? {}) as { readonly content?: readonly { readonly text?: string }[] };
      return parseJsonObject(res.content?.[0]?.text ?? "{}");
    };
    const policyJson = extractToolPayload(policyResp);
    const voiceJson = extractToolPayload(voiceResp);
    const rehearseJson = extractToolPayload(rehearseResp);
    const rehearseCall = (rehearseJson.call ?? {}) as { readonly status?: string };

    clientToServer.end();
    return {
      serverName: initResult.serverInfo?.name ?? "",
      toolCount: listResult.tools?.length ?? 0,
      asksFirst: policyJson.asksFirst,
      voiceCount: Array.isArray(voiceJson.voices) ? voiceJson.voices.length : 0,
      rehearsalStatus: typeof rehearseCall.status === "string" ? rehearseCall.status : "",
      nonJsonLines,
    };
  } finally {
    await transport.close();
    await server.close();
  }
}

export interface StdioEofDrainResult {
  readonly responseIds: readonly number[];
  readonly voiceByteLength: number;
  readonly rehearsalStatus: string;
  readonly nonJsonRpcLines: readonly string[];
}

export async function runStdioEofDrainRoundtrip(server: Server): Promise<StdioEofDrainResult> {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  const chunks: Buffer[] = [];
  serverToClient.on("data", (chunk: Buffer | string) => {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
  });

  const stdio = await connectStdioServer(server, {
    stdin: clientToServer,
    stdout: serverToClient,
  });

  const eofSeen = new Promise<void>((resolve) => {
    clientToServer.once("end", resolve);
  });

  const payload = [
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "bluebox-stdio-eof-drain-test", version: "1.0.0" },
      },
    }),
    JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "voice_speak",
        arguments: { text: "Draining async voice_speak response on immediate EOF." },
      },
    }),
    JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "call_rehearse",
        arguments: {
          destination: "+15550100101",
          objective: "Drain rehearsal response before stdio teardown",
          callerTurns: ["Hello"],
        },
      },
    }),
  ].join("\n");

  clientToServer.end(`${payload}\n`);
  await eofSeen;
  await stdio.close();

  const rawLines = Buffer.concat(chunks)
    .toString("utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const responseIds: number[] = [];
  const nonJsonRpcLines: string[] = [];
  let voiceByteLength = 0;
  let rehearsalStatus = "";

  for (const line of rawLines) {
    try {
      const parsed = parseJsonObject(line);
      if (parsed.jsonrpc !== "2.0" || typeof parsed.id !== "number") {
        nonJsonRpcLines.push(line);
        continue;
      }
      responseIds.push(parsed.id);
      if (parsed.id === 2 || parsed.id === 3) {
        const result = (parsed.result ?? {}) as { readonly content?: readonly { readonly text?: string }[] };
        const toolPayload = parseJsonObject(result.content?.[0]?.text ?? "{}");
        if (parsed.id === 2 && typeof toolPayload.byteLength === "number") {
          voiceByteLength = toolPayload.byteLength;
        }
        if (parsed.id === 3) {
          const callObj = (toolPayload.call ?? {}) as { readonly status?: string };
          rehearsalStatus = typeof callObj.status === "string" ? callObj.status : "";
        }
      }
    } catch {
      nonJsonRpcLines.push(line);
    }
  }

  return {
    responseIds: [...responseIds].sort((a, b) => a - b),
    voiceByteLength,
    rehearsalStatus,
    nonJsonRpcLines,
  };
}
