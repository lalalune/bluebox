// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import { base64Decode, base64UrlEncode, utf8Encode, type AccountView } from "@bluebox/core";
import { callCloud, type Reply } from "./client.ts";

const CANCELLED = "No passkey was used. You can try again, or use a code from your email.";
const NOT_ACCEPTED = "This passkey was not accepted. Use a code from your email.";

export function passkeysWork(): boolean {
  return typeof window.PublicKeyCredential === "function" && window.isSecureContext;
}

function asBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function asText(buffer: ArrayBuffer): string {
  return base64UrlEncode(new Uint8Array(buffer));
}

async function askDevice(open: () => Promise<Credential | null>): Promise<PublicKeyCredential | null> {
  try {
    const made = await open();
    return made instanceof PublicKeyCredential ? made : null;
  } catch {
    return null;
  }
}

function refused(message: string): Reply<never> {
  return { ok: false, refusal: { error: "NO_ANSWER", message } };
}

export async function addPasskey(person: AccountView, name: string): Promise<Reply<AccountView>> {
  const asked = await callCloud("POST /api/cloud/passkeys/challenge", {});
  if (!asked.ok) return asked;
  const made = await askDevice(() =>
    navigator.credentials.create({
      publicKey: {
        challenge: asBuffer(base64Decode(asked.gives.challenge)),
        rp: { id: asked.gives.rpId, name: "Bluebox" },
        user: { id: asBuffer(utf8Encode(person.id)), name: person.email, displayName: person.email },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: person.passkeys.map(({ id }) => ({ type: "public-key", id: asBuffer(base64Decode(id)) })),
      },
    }),
  );
  const answer = made?.response;
  if (made === null || !(answer instanceof AuthenticatorAttestationResponse)) {
    return refused("No passkey was added. This device may already have one for this account.");
  }
  const publicKey = answer.getPublicKey();
  if (publicKey === null) {
    return refused("This device made a passkey that we cannot read. Nothing was added.");
  }
  return await callCloud("POST /api/cloud/passkeys", {
    asks: {
      id: asText(made.rawId),
      name,
      clientData: asText(answer.clientDataJSON),
      authenticatorData: asText(answer.getAuthenticatorData()),
      publicKey: asText(publicKey),
    },
  });
}

export async function signInWithPasskey(agreed?: number): Promise<Reply<AccountView>> {
  const asked = await callCloud("POST /api/cloud/passkeys/challenge", {});
  if (!asked.ok) return asked;
  const used = await askDevice(() =>
    navigator.credentials.get({
      publicKey: {
        challenge: asBuffer(base64Decode(asked.gives.challenge)),
        rpId: asked.gives.rpId,
        userVerification: "required",
      },
    }),
  );
  const answer = used?.response;
  if (used === null || !(answer instanceof AuthenticatorAssertionResponse)) {
    return refused(CANCELLED);
  }
  const reply = await callCloud("POST /api/cloud/passkeys/sign-in", {
    asks: {
      id: asText(used.rawId),
      clientData: asText(answer.clientDataJSON),
      authenticatorData: asText(answer.authenticatorData),
      signature: asText(answer.signature),
      ...(agreed === undefined ? {} : { agreed }),
    },
  });
  return !reply.ok && reply.refusal.error === "NOT_ALLOWED" ? refused(NOT_ACCEPTED) : reply;
}
