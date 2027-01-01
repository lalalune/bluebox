// spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import type { Links } from "@bluebox/core";
import { defineCommand, type CommandResult } from "../runner.ts";

const CHOICES: Readonly<Record<string, Links.Permission>> = {
  calls: "CallPrepare",
  relay: "CallRelay",
  safety: "PolicyRead",
};

function readChoices(raw: string | undefined): readonly Links.Permission[] | undefined {
  const names = (raw ?? "").split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== "" && name !== "none");
  return names.every((name) => Object.hasOwn(CHOICES, name)) ? names.flatMap((name) => CHOICES[name] ?? []) : undefined;
}

function failed(message: string, exitCode = 1): CommandResult {
  return { ok: false, exitCode, message };
}

export const connectCommand = defineCommand({
  name: "connect",
  summary: "Let an online agent reach this Bluebox through one web address (off until you connect it)",
  usage: "bluebox connect <code|status|off> [--allow calls,relay,safety|none] [--cloud <address>] [--data-dir <dir>] [--json]",
  flags: {
    allow: {
      kind: "string",
      description: "Also allow: calls (prepare a call), relay (hear, answer and end a live call), safety (read safety settings and their numbers), or none",
    },
    cloud: { kind: "string", description: "Address of the hosted service, when it is not the one that runs at blueboxphone.com" },
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory (default ~/.bluebox)" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const [{ CLOUD_ADDRESS, Links, PERMISSION_WORDS }, { askCloud: ask, describeSwitchOff, readLink, saveLink, switchOffLink }, { isSafeCloudAddress }, { resolveDataDir }] =
      await Promise.all([import("@bluebox/core"), import("../link-client.ts"), import("../cloud-address.ts"), import("../context.ts")]);
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const [what] = positionals;
    const extra = readChoices(flags.allow);
    if (positionals.length > 1 || extra === undefined || (what === undefined && flags.allow === undefined)) {
      return failed("Use: pnpm bluebox connect <code|status|off> [--allow calls,relay,safety|none]", 2);
    }
    const allowed = [...Links.initial.allowed, ...new Set(extra)];
    const link = readLink(dataDir);

    const describe = (address: string, permissions: readonly Links.Permission[]) => [
      `Address for your agent: ${address}`,
      `Allowed: ${permissions.map((permission) => PERMISSION_WORDS[permission].toLowerCase()).join("; ")}.`,
      "Never allowed through a link: dial a call; copy a voice; read your contacts.",
    ];

    if (what === "off") {
      const told = await switchOffLink(dataDir);
      return {
        ok: true,
        data: { connected: false, ...(told === undefined ? {} : { keyRevoked: told.ok }) },
        lines: describeSwitchOff(told),
      };
    }

    if (what === undefined || what === "status") {
      if (link === undefined) {
        return what === undefined
          ? failed("No link is set up. Get a code on your account page, then run: pnpm bluebox connect <code>")
          : { ok: true, data: { connected: false }, lines: ["No link is set up. This computer connects to nothing."] };
      }
      const address = `${link.cloud}/mcp/${link.linkId}`;
      if (what === undefined) {
        saveLink(dataDir, { ...link, allowed });
        return { ok: true, data: { address, allowed }, lines: ["Saved.", ...describe(address, allowed)] };
      }
      const now = await ask(`${link.cloud}/link/${link.linkId}`, { headers: { authorization: `Bearer ${link.key}` } });
      const connected = now.ok && now.body?.status === "LinkOnline";
      return {
        ok: true,
        data: { connected, address, allowed: link.allowed, ...(now.ok ? now.body : { why: now.why }) },
        lines: [
          connected
            ? "Connected."
            : now.ok
              ? "Not connected. A link works while bluebox serve runs on this computer."
              : `Not connected. ${now.why}`,
          ...describe(address, link.allowed),
          ...(now.ok
            ? [
                `This month: ${String(now.body?.requestsThisMonth)} of ${String(Links.requestsPerMonth)} requests and ${String(now.body?.minutesThisMonth)} of ${String(Links.minutesPerMonth)} minutes in use.`,
              ]
            : []),
        ],
      };
    }

    const cloud = (flags.cloud ?? CLOUD_ADDRESS).replace(/\/+$/, "");
    if (!isSafeCloudAddress(cloud) || new URL(cloud).pathname !== "/") {
      return failed("The address of the hosted service must start with https://", 2);
    }
    const claimed = await ask(`${cloud}/api/cloud/links/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: what }),
    });
    const { linkId, key, socket } = claimed.body ?? {};
    if (!claimed.ok) {
      return failed(
        claimed.code === "NOT_ALLOWED"
          ? "This code does not work. A code works once, for ten minutes. Make a new one on your account page."
          : claimed.why,
      );
    }
    if (
      typeof linkId !== "string" ||
      typeof key !== "string" ||
      typeof socket !== "string" ||
      !isSafeCloudAddress(socket) ||
      new URL(socket).host !== new URL(cloud).host
    ) {
      return failed("The hosted service gave an answer Bluebox does not understand. Nothing was connected.");
    }
    saveLink(dataDir, { cloud, linkId, key, socket, allowed });
    const address = `${cloud}/mcp/${linkId}`;
    return {
      ok: true,
      data: { address, allowed },
      lines: [
        "This Bluebox is linked. The link works while bluebox serve runs on this computer.",
        ...describe(address, allowed),
        "You approve each agent on the website the first time it connects.",
      ],
    };
  },
});
