// spec/cloud/free.md, "Story: Try one real call before I pay / One free call belongs to one email address and one Mac, and only a call that reached somebody uses it up"
import { createHmac } from "node:crypto";
import path from "node:path";
import { randomOpaqueToken } from "@bluebox/mcp";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";

const THIS_MAC_FILE = "this-mac";
const ID_SHAPE = /^[A-Za-z0-9_-]{40,}$/;
const USED_FOR = "bluebox free call";

function numberOfThisMac(dataDir: string): string {
  const file = path.join(dataDir, THIS_MAC_FILE);
  const kept = (readTextIfExists(file) ?? "").trim();
  if (ID_SHAPE.test(kept)) return kept;
  const made = randomOpaqueToken(32);
  writePrivateFile(file, `${made}\n`);
  return made;
}

export function fingerprintOfThisMac(dataDir: string): string {
  return createHmac("sha256", numberOfThisMac(dataDir)).update(USED_FOR).digest("hex");
}
