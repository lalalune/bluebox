import { randomOpaqueToken } from "@bluebox/mcp";

const EASY_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CONNECT_CODE = /^([A-Z2-9]{5})([A-Z2-9]{5})$/;
const BETWEEN_LETTERS = /[\s\p{Dash}]/gu;
const SIGN_IN_CODE = /^([A-Z2-9]{4})-?([A-Z2-9]{4})$/;

/** @throws {never} */
function drawLetters(count: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(count)), (byte) => EASY_LETTERS.charAt(byte % 32)).join("");
}

/** @throws {never} */
export function newId(start: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `${start}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** @throws {never} */
export function newSecret(start = ""): string {
  return `${start}${randomOpaqueToken(32)}`;
}

/** @throws {never} */
export function newSignInCode(): string {
  return `${drawLetters(4)}-${drawLetters(4)}`;
}

/** @throws {never} */
export function readSignInCode(raw: string): string {
  const found = SIGN_IN_CODE.exec(raw.replace(/\s/g, "").toUpperCase());
  return found === null ? "" : `${found[1] ?? ""}-${found[2] ?? ""}`;
}

/** @throws {never} */
export function newConnectCode(): string {
  return `${drawLetters(5)}-${drawLetters(5)}`;
}

/** @throws {never} */
export function readConnectCode(raw: string): string | undefined {
  const found = CONNECT_CODE.exec(raw.replace(BETWEEN_LETTERS, "").toUpperCase());
  return found === null ? undefined : `${found[1] ?? ""}-${found[2] ?? ""}`;
}
