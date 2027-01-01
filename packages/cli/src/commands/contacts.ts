import type { ContactsSearchExecutor, ContactsSearchResult } from "@bluebox/mcp";
import { defineCommand, parseNumericFlag, type RegisteredCommand } from "../runner.ts";

function formatContactsLines(result: ContactsSearchResult): readonly string[] {
  if (!result.supported) {
    const reasonLabel = result.reason ?? "unsupported";
    const hintSuffix = result.hint ? ` ${result.hint}` : "";
    return [`Contacts search unavailable (${reasonLabel}, platform=${result.platform}).${hintSuffix}`];
  }
  if (result.contacts.length === 0) {
    return [`No contacts matched "${result.query}".`];
  }
  const lines: string[] = [
    `Matched ${String(result.contacts.length)} contact(s) for "${result.query}" (read-only, nobody is called):`,
  ];
  for (const contact of result.contacts) {
    const heading = contact.organization ? `${contact.name} (${contact.organization})` : contact.name;
    lines.push(`  ${heading}`);
    if (contact.phones.length === 0) {
      lines.push("    (no phone numbers)");
      continue;
    }
    for (const phone of contact.phones) {
      const display = phone.e164 ? `${phone.e164} [raw: ${phone.raw}]` : `${phone.raw} [unnormalized]`;
      lines.push(`    ${phone.label}: ${display}`);
    }
  }
  if (result.truncated) {
    lines.push("  (more matches exist; refine query or increase --limit up to 25)");
  }
  return lines;
}

export function createContactsCommand(searchProvider?: ContactsSearchExecutor): RegisteredCommand {
  return defineCommand({
    name: "contacts",
    summary: "Search local macOS Contacts (read-only) and normalize matched phone numbers to E.164",
    usage: "bluebox contacts search <query> [--limit <n>] [--json]",
    flags: {
      limit: {
        kind: "string",
        short: "l",
        description: "Maximum matching contacts to return (1-25, default 10)",
      },
    },
    run: async ({ flags, positionals }) => {
      const sub = positionals[0];
      if (sub !== "search") {
        return {
          ok: false,
          exitCode: 2,
          message: 'Usage: pnpm bluebox contacts search <query> [--limit <n>] [--json]',
        };
      }

      const query = positionals.slice(1).join(" ").trim();
      if (query.length === 0 || query.length > 120) {
        return {
          ok: false,
          exitCode: 2,
          message: "Contacts search query must be between 1 and 120 characters.",
        };
      }

      const { DEFAULT_CONTACTS_LIMIT, MAX_CONTACTS_LIMIT, searchContacts } = await import("@bluebox/mcp");
      const limitRes = parseNumericFlag(flags.limit, DEFAULT_CONTACTS_LIMIT, {
        flagName: "--limit",
        min: 1,
        max: MAX_CONTACTS_LIMIT,
        integer: true,
      });
      if (!limitRes.ok) {
        return { ok: false, exitCode: 2, message: limitRes.message };
      }

      const result = await (searchProvider?.(query, limitRes.value) ?? searchContacts(query, { limit: limitRes.value }));

      return {
        ok: true,
        data: result,
        lines: formatContactsLines(result),
      };
    },
  });
}

export const contactsCommand = createContactsCommand();
