// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import { isLoopbackUrl } from "@bluebox/core";

export function isSafeCloudAddress(address: string): boolean {
  return URL.canParse(address) && (/^(?:https|wss):$/.test(new URL(address).protocol) || isLoopbackUrl(address));
}
