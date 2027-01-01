// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / A key belongs to one account for ever and never works again once it is removed"
import { CLOUD_LIMITS, isLocalRequest, macWord, sha256Hex, timingSafeEqualStrings, tryParseJsonRecord } from "@bluebox/core";
import { randomOpaqueToken, type HttpResponseSpec, type RawHttpRequest } from "@bluebox/mcp";
import { isSafeCloudAddress } from "./cloud-address.ts";
import type { HomeAnswer, HomeCalls } from "./home-calls.ts";
import { hostedAddress } from "./hosted.ts";

export const SIGNED_IN_ROUTE = "/api/console/signed-in";
const CLAIM_MS = 10_000;
const TRY_AGAIN = "Go back to Bluebox and press the button once more.";

interface Waiting {
  readonly address: string;
  readonly secret: string;
  readonly state: string;
  readonly until: number;
}

function page(status: number, title: string, words: string): HttpResponseSpec {
  const plain = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${String(sign.charCodeAt(0))};`);
  return {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    },
    body: `<!doctype html>
<html lang="en">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${plain(title)}</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:520px;margin:48px auto;padding:0 20px;line-height:1.5;font-size:18px}</style>
<h1>${plain(title)}</h1>
<p>${plain(words)}</p>
</html>`,
  };
}

async function claim({ address, secret }: Waiting, code: string): Promise<{ readonly key: string; readonly email: string } | undefined> {
  try {
    const answer = await fetch(new URL("/api/cloud/keys/claim", address), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, secret }),
      redirect: "error",
      signal: AbortSignal.timeout(CLAIM_MS),
    });
    const body = answer.ok ? tryParseJsonRecord(await answer.text()) : undefined;
    return typeof body?.key === "string" && typeof body.email === "string" ? { key: body.key, email: body.email } : undefined;
  } catch {
    return undefined;
  }
}

export function createMacSignIn(home: Pick<HomeCalls, "saveKey">, now: () => number = () => Date.now()) {
  let waiting: Waiting | undefined;
  return {
    start: (host: string): { readonly address: string; readonly word: string } => {
      const secret = randomOpaqueToken(32);
      const proof = sha256Hex(secret);
      waiting = { address: hostedAddress(), secret, state: randomOpaqueToken(16), until: now() + CLOUD_LIMITS.connectCodeSeconds * 1000 };
      const query = new URLSearchParams({ port: new URL(`http://${host}`).port || "80", state: waiting.state });
      return { address: `${waiting.address}/mac/${proof}?${query.toString()}`, word: macWord(proof) };
    },
    finish: async (request: RawHttpRequest): Promise<HttpResponseSpec> => {
      const { code = "", state = "" } = request.searchParams;
      const mine = waiting;
      if (!isLocalRequest(request.headers) || mine === undefined || now() >= mine.until || !timingSafeEqualStrings(state, mine.state)) {
        return page(403, "This did not come from Bluebox", TRY_AGAIN);
      }
      waiting = undefined;
      const given = isSafeCloudAddress(mine.address) ? await claim(mine, code) : undefined;
      const saved: HomeAnswer<unknown> | undefined = given === undefined ? undefined : await home.saveKey(given.key);
      return given === undefined || saved?.ok !== true
        ? page(409, "That did not work", TRY_AGAIN)
        : page(200, "This is your Mac now", `Bluebox on this Mac uses the account ${given.email}. You can close this page and go back to Bluebox.`);
    },
  };
}
