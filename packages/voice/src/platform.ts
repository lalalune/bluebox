import * as childProcess from "node:child_process"
import * as crypto from "node:crypto"
import * as fs from "node:fs"
import * as http from "node:http"
import * as https from "node:https"
import * as os from "node:os"
import * as path from "node:path"
import type { Duplex } from "node:stream"
import { fileURLToPath } from "node:url"
import { isLocalRequest, isLoopbackUrl } from "@bluebox/core"
import WebSocket, { WebSocketServer } from "ws"

const VOICES_NOT_RUNNING = "The voices are not running. Start Bluebox with: pnpm bluebox serve --local --spawn-voice"

export interface HttpRequestOptions {
  readonly url: string
  readonly method: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: Uint8Array | string
  readonly timeoutMs?: number
  readonly maxResponseBytes?: number
}

export interface HttpRawResponse {
  readonly statusCode: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
}

export interface MultipartField {
  readonly name: string
  readonly filename?: string
  readonly contentType?: string
  readonly data: Uint8Array
}

export interface SpawnedProcess {
  readonly pid: number
  /** @throws {never} */
  exitCode(): number | null
  /** @throws {never} */
  isAlive(): boolean
  /** @throws {never} */
  signal(sig: NodeJS.Signals): boolean
  /** @throws {never} */
  recentLogs(): readonly string[]
}

/** @throws {never} */
export function nowMs(): number {
  return Date.now()
}

/** @throws {never} */
export function randomHex(byteCount: number): string {
  return crypto.randomBytes(byteCount).toString("hex")
}

/** @throws {never} */
export function readEnv(name: string): string | undefined {
  const value = process.env[name]
  return value !== undefined && value.trim().length > 0 ? value.trim() : undefined
}

/** @throws {never} */
export function currentPlatform(): { readonly os: string; readonly arch: string } {
  return { os: process.platform, arch: process.arch }
}

/** @throws {never} */
export function resolveDataDir(input?: string, cwd = process.cwd()): string {
  const raw = input?.trim() || process.env.BLUEBOX_DATA_DIR?.trim() || "~/.bluebox"
  return path.resolve(cwd, raw.replace(/^~(?=$|\/)/, () => os.homedir()))
}

export function readTextIfExists(filePath: string): string | undefined {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : undefined
}

export function writePrivateFile(filePath: string, data: Uint8Array | string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`
  fs.writeFileSync(tmpPath, data, { flag: "wx", mode: 0o600 })
  fs.renameSync(tmpPath, filePath)
}

/** @throws {never} */
export function resolveHomePath(...segments: readonly string[]): string {
  return path.join(os.homedir(), ...segments)
}

/** @throws {never} */
export function joinPath(...segments: readonly string[]): string {
  return path.join(...segments)
}

/** @throws {never} */
export function resolveNativeFile(filename: string): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(currentDir, "../native", filename),
    path.resolve(currentDir, "../../native", filename),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return candidates[0] ?? path.resolve(currentDir, "../native", filename)
}

/** @throws {never} */
export function pathExists(targetPath: string): boolean {
  try {
    return fs.existsSync(targetPath)
  } catch {
    return false
  }
}

/** @throws {never} */
export function isExecutableFile(targetPath: string): boolean {
  try {
    const resolved = fs.realpathSync(targetPath)
    fs.accessSync(resolved, fs.constants.X_OK)
    return fs.statSync(resolved).isFile()
  } catch {
    return false
  }
}

/** @throws {never} */
export function probeCommandOnPath(command: string): string | undefined {
  const pathEnv = process.env.PATH ?? ""
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, command)
    if (isExecutableFile(candidate)) {
      return candidate
    }
  }
  return undefined
}

export function listSubdirectories(dirPath: string): readonly string[] {
  if (!fs.existsSync(dirPath)) {
    return []
  }
  return fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

export function removeDirectory(dirPath: string): void {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true })
  }
}

const DEFAULT_MAX_HTTP_RESPONSE_BYTES = 50 * 1024 * 1024

function sanitizeMultipartHeaderValue(raw: string, stripQuotes: boolean): string {
  const withoutCrlf = raw.replace(/[\r\n]+/g, "")
  return stripQuotes ? withoutCrlf.replace(/"/g, "") : withoutCrlf
}

function sanitizeWsCloseCode(code: number): number {
  if ((code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) || (code >= 3000 && code <= 4999)) {
    return code
  }
  return 1000
}

export function httpRequest(options: HttpRequestOptions): Promise<HttpRawResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(options.url)
    const isHttps = parsed.protocol === "https:"
    const transport = isHttps ? https : http
    const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_HTTP_RESPONSE_BYTES
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    const bodyBuffer =
      options.body === undefined
        ? undefined
        : typeof options.body === "string"
          ? Buffer.from(options.body, "utf8")
          : Buffer.from(options.body)
    if (bodyBuffer !== undefined && headers["content-length"] === undefined && headers["Content-Length"] === undefined) {
      headers["Content-Length"] = String(bodyBuffer.byteLength)
    }

    let settled = false
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      reject(err)
    }

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method,
        headers,
        timeout: options.timeoutMs !== undefined && options.timeoutMs > 0 ? options.timeoutMs : undefined,
      },
      (res) => {
        const chunks: Buffer[] = []
        let total = 0
        res.on("data", (chunk: Buffer | string) => {
          if (settled) return
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk
          total += buf.byteLength
          if (total > maxResponseBytes) {
            req.destroy()
            res.destroy()
            fail(new Error(`HTTP response exceeded ${maxResponseBytes} bytes`))
            return
          }
          chunks.push(buf)
        })
        res.on("error", (err) => fail(err))
        res.on("end", () => {
          if (settled) return
          settled = true
          const merged = Buffer.concat(chunks)
          const normalizedHeaders: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") {
              normalizedHeaders[k.toLowerCase()] = v
            } else if (Array.isArray(v)) {
              normalizedHeaders[k.toLowerCase()] = v.join(", ")
            }
          }
          resolve({
            statusCode: res.statusCode ?? 500,
            headers: normalizedHeaders,
            body: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
          })
        })
      },
    )

    req.on("timeout", () => {
      req.destroy(new Error(`HTTP request timed out after ${options.timeoutMs ?? 0}ms`))
    })

    req.on("error", (err: NodeJS.ErrnoException) =>
      fail(err.code === "ECONNREFUSED" && isLoopbackUrl(options.url) ? new Error(VOICES_NOT_RUNNING) : err),
    )
    if (bodyBuffer !== undefined) {
      req.write(bodyBuffer)
    }
    req.end()
  })
}

export function buildMultipartBody(
  parts: readonly {
    readonly name: string
    readonly value?: string
    readonly filename?: string
    readonly contentType?: string
    readonly bytes?: Uint8Array
  }[],
): { readonly contentType: string; readonly body: Uint8Array } {
  const boundary = `----BlueboxBoundary${crypto.randomBytes(12).toString("hex")}`
  const chunks: Buffer[] = []
  for (const part of parts) {
    const safeName = sanitizeMultipartHeaderValue(part.name, true)
    chunks.push(Buffer.from(`--${boundary}\r\n`, "utf8"))
    if (part.bytes !== undefined) {
      const fname = sanitizeMultipartHeaderValue(part.filename ?? "audio.wav", true)
      const ctype = sanitizeMultipartHeaderValue(part.contentType ?? "application/octet-stream", false)
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${safeName}"; filename="${fname}"\r\nContent-Type: ${ctype}\r\n\r\n`,
          "utf8",
        ),
      )
      chunks.push(Buffer.from(part.bytes))
      chunks.push(Buffer.from("\r\n", "utf8"))
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${safeName}"\r\n\r\n`, "utf8"))
      chunks.push(Buffer.from(part.value ?? "", "utf8"))
      chunks.push(Buffer.from("\r\n", "utf8"))
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, "utf8"))
  const merged = Buffer.concat(chunks)
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
  }
}

/** @throws {never} */
export function parseMultipartFormData(body: Uint8Array, contentType: string): readonly MultipartField[] {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  const boundaryToken = match?.[1] ?? match?.[2]
  if (!boundaryToken) {
    return []
  }
  const buf = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  const delimiter = Buffer.from(`--${boundaryToken}`, "utf8")
  const fields: MultipartField[] = []
  let pos = buf.indexOf(delimiter)
  while (pos >= 0) {
    pos += delimiter.length
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) {
      break
    }
    if (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) {
      pos += 2
    }
    const nextPos = buf.indexOf(delimiter, pos)
    if (nextPos < 0) {
      break
    }
    let partEnd = nextPos
    if (buf[partEnd - 2] === 0x0d && buf[partEnd - 1] === 0x0a) {
      partEnd -= 2
    }
    const headerSep = buf.indexOf(Buffer.from("\r\n\r\n", "utf8"), pos)
    if (headerSep < 0 || headerSep >= partEnd) {
      pos = nextPos
      continue
    }
    const headerText = buf.subarray(pos, headerSep).toString("utf8")
    const dataBuf = buf.subarray(headerSep + 4, partEnd)
    const nameMatch = /name="([^"]+)"/i.exec(headerText)
    if (nameMatch?.[1]) {
      const filenameMatch = /filename="([^"]*)"/i.exec(headerText)
      const ctypeMatch = /content-type:\s*([^\r\n]+)/i.exec(headerText)
      fields.push({
        name: nameMatch[1],
        filename: filenameMatch?.[1],
        contentType: ctypeMatch?.[1]?.trim(),
        data: new Uint8Array(dataBuf.buffer, dataBuf.byteOffset, dataBuf.byteLength),
      })
    }
    pos = nextPos
  }
  return fields
}

export class BodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Request body exceeds ${String(maxBytes)} byte limit`)
  }
}

export function readRequestBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const refuse = () => {
      req.resume()
      reject(new BodyTooLargeError(maxBytes))
    }
    if (Number(req.headers["content-length"]) > maxBytes) {
      refuse()
      return
    }
    let chunks: Uint8Array[] = []
    let total = 0
    req.on("data", (chunk: Uint8Array | string) => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk
      total += bytes.byteLength
      if (total > maxBytes) {
        chunks = []
        refuse()
      } else {
        chunks.push(bytes)
      }
    })
    req.once("end", () => resolve(Buffer.concat(chunks)))
    req.once("error", reject)
    req.once("close", () => {
      if (!req.complete) reject(new Error("Request stream closed before the body was complete"))
    })
  })
}

/** @throws {never} */
export function writeNodeResponse(
  res: http.ServerResponse,
  statusCode: number,
  headers: Readonly<Record<string, string>>,
  body?: Uint8Array | string,
): void {
  res.writeHead(statusCode, headers)
  if (body === undefined) {
    res.end()
    return
  }
  res.end(typeof body === "string" ? body : Buffer.from(body))
}

/** @throws {never} */
export function readHeader(req: http.IncomingMessage, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()]
  if (typeof value === "string") {
    return value
  }
  if (Array.isArray(value)) {
    return value[0]
  }
  return undefined
}

const LOOPBACK_ADDRESS = /^(?:::ffff:)?127\.|^::1$/
const RUNS_IN_CONTAINER = ["/.dockerenv", "/run/.containerenv"].some((marker) => fs.existsSync(marker))

/** @throws {never} */
export function isFromThisComputer(req: http.IncomingMessage): boolean {
  return (
    isLocalRequest(req.headers) &&
    (req.headers.origin === undefined || isLoopbackUrl(req.headers.origin)) &&
    (RUNS_IN_CONTAINER || LOOPBACK_ADDRESS.test(req.socket.remoteAddress ?? ""))
  )
}

export function spawnDaemonProcess(
  command: string,
  args: readonly string[],
  envOverrides: Readonly<Record<string, string>>,
): SpawnedProcess {
  const child = childProcess.spawn(command, [...args], {
    env: { ...process.env, ...envOverrides },
    stdio: ["ignore", "pipe", "pipe"],
  })
  const logs: string[] = []
  let exited = false
  let errored = false
  const pushLine = (chunk: Buffer | string) => {
    const lines = chunk.toString("utf8").split(/\r?\n/)
    for (const line of lines) {
      if (!line.trim()) continue
      logs.push(line)
      if (logs.length > 80) {
        logs.shift()
      }
    }
  }
  child.stdout?.on("data", pushLine)
  child.stderr?.on("data", pushLine)
  child.once("exit", () => {
    exited = true
  })
  child.once("close", () => {
    exited = true
  })
  child.once("error", (err) => {
    errored = true
    exited = true
    pushLine(err.message)
  })

  return {
    pid: child.pid ?? -1,
    exitCode: () => (errored ? -1 : child.exitCode),
    isAlive: () => !exited && !errored && child.exitCode === null && child.signalCode === null,
    signal: (sig) => {
      if (exited || errored || child.exitCode !== null) {
        return false
      }
      try {
        return child.kill(sig)
      } catch {
        return false
      }
    },
    recentLogs: () => [...logs],
  }
}

const MAX_WS_PAYLOAD_BYTES = 10 * 1024 * 1024
const MAX_WS_PENDING_FRAMES = 256
const MAX_WS_PENDING_BYTES = 4 * 1024 * 1024

function isOpenOrOpening(ws: WebSocket): boolean {
  return ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING
}

function rawDataSize(raw: WebSocket.RawData): number {
  return Array.isArray(raw) ? raw.reduce((total, part) => total + part.byteLength, 0) : raw.byteLength
}

export function createWebSocketUpgradeHandler(
  onConnection: (client: WebSocket, req: http.IncomingMessage) => void,
): (req: http.IncomingMessage, socket: Duplex, head: Buffer) => void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES })
  return (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (client) => onConnection(client, req))
  }
}

export function proxyWebSocket(
  client: WebSocket,
  upstreamUrl: string,
  headers: Readonly<Record<string, string>>,
): void {
  const upstream = new WebSocket(upstreamUrl, { headers: { ...headers }, maxPayload: MAX_WS_PAYLOAD_BYTES })
  let pending: { readonly data: WebSocket.RawData; readonly binary: boolean }[] = []
  let pendingBytes = 0

  const forgetPending = () => {
    pending = []
    pendingBytes = 0
  }
  const closeClient = (code: number, reason?: string) => {
    if (isOpenOrOpening(client)) client.close(sanitizeWsCloseCode(code), reason)
  }
  const closeUpstream = (code: number) => {
    forgetPending()
    if (isOpenOrOpening(upstream)) upstream.close(code)
  }

  client.on("message", (data, binary) => {
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data, { binary })
    } else if (upstream.readyState === WebSocket.CONNECTING) {
      pendingBytes += rawDataSize(data)
      if (pending.length >= MAX_WS_PENDING_FRAMES || pendingBytes > MAX_WS_PENDING_BYTES) {
        closeClient(1009, "Upstream WebSocket queue overflow")
        closeUpstream(1009)
        return
      }
      pending.push({ data, binary })
    }
  })
  client.on("close", () => closeUpstream(1000))
  client.on("error", () => closeUpstream(1011))

  upstream.on("open", () => {
    for (const { data, binary } of pending) {
      upstream.send(data, { binary })
    }
    forgetPending()
  })
  upstream.on("message", (data, binary) => {
    if (client.readyState === WebSocket.OPEN) client.send(data, { binary })
  })
  upstream.on("close", (code) => closeClient(code))
  upstream.on("error", () => closeClient(1011, "Upstream voice daemon WebSocket error"))
}
