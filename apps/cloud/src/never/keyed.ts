const HASH = { name: "HMAC", hash: "SHA-256" } as const;

export async function keyedPrint(secret: string, text: string): Promise<string> {
  const words = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", words.encode(secret), HASH, false, ["sign"]);
  const print = await crypto.subtle.sign("HMAC", key, words.encode(text));
  return Array.from(new Uint8Array(print), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
