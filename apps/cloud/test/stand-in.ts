import http from "node:http";
import type { AddressInfo } from "node:net";

export interface StandIn {
  readonly url: string;
  readonly close: () => Promise<void>;
}

export interface Heard {
  readonly method: string;
  readonly path: string;
  readonly body: Buffer;
  readonly bearer: string;
  readonly headers: http.IncomingHttpHeaders;
}

export interface Said {
  readonly status?: number;
  readonly type?: string;
  readonly location?: string;
  readonly body?: string | Uint8Array | AsyncIterable<Uint8Array>;
}

export async function standIn(answer: (heard: Heard) => Said | Promise<Said>, port = 0): Promise<StandIn> {
  const server = http.createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      void (async () => {
        const bearer = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
        const { method = "GET", url: path = "/", headers } = request;
        const said = await answer({ method, path, body: Buffer.concat(parts), bearer, headers });
        response.writeHead(said.status ?? 200, {
          "content-type": said.type ?? "application/json",
          ...(said.location === undefined ? {} : { location: said.location }),
        });
        if (typeof said.body !== "object" || said.body instanceof Uint8Array) {
          response.end(said.body ?? "{}");
          return;
        }
        try {
          for await (const part of said.body) response.write(part);
          response.end();
        } catch {
          response.destroy();
        }
      })();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
