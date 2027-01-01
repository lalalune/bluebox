import type { Env } from "./env.vibe";
import { rawResponse } from "./reply.ts";

const FOR_PROGRAMS = /^\/(?:api|link|mcp|oauth|stripe|tts|v1|\.well-known)(?:\/|$)/;
const A_FILE = /\.[^/]*$/;
const READS: readonly string[] = ["GET", "HEAD"];

export async function pageFor(request: Request, { pathname, origin }: URL, { ASSETS: pages }: Env): Promise<Response | undefined> {
  if (pages === undefined || !READS.includes(request.method) || FOR_PROGRAMS.test(pathname)) return undefined;
  if (A_FILE.test(pathname)) return rawResponse(404, "There is nothing here.", { "content-type": "text/plain; charset=utf-8" });
  const { method } = request;
  const nobodyThere = (await pages.fetch(`${origin}/404`, { method })) as unknown as Response;
  if (nobodyThere.ok) return new Response(nobodyThere.body, { status: 404, headers: nobodyThere.headers });
  return (await pages.fetch(`${origin}/`, { method })) as unknown as Response;
}
