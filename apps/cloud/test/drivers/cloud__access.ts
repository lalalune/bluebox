// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import { CLOUD_WORDS_VERSION, sha256Hex } from "@bluebox/core";
import type { Driver, Options } from "../../gen/cloud__access.conformance.ts";
import type { KeyKind } from "../../gen/cloud__access.ts";
import { addKey, claimKey, newKeyCode, removeOwn } from "../../src/access/account.vibe";
import { getInLine, invite, leaveLine } from "../../src/access/line.vibe";
import { addPasskey, newChallenge } from "../../src/access/passkeys.vibe";
import { askCode, tryCode } from "../../src/access/sign-in.vibe";
import type { Asked } from "../../src/http.vibe";
import { linkOpenCalls } from "../../src/links/calls.vibe";
import { addLink, dropLink } from "../../src/links/links.vibe";
import { OWNER_EMAIL, PUBLIC_URL, codeOf, run, signIn, startCloud } from "../cloud.ts";
import { newDevice } from "../device.ts";
import { startMail } from "../fake-mail.ts";

const mail = await startMail();
const cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" });
const db = cloud.env.DB;

interface Made {
  readonly id: string;
  readonly kind: KeyKind;
  readonly accountId: string;
}

let clock = 1;
let session = 0;
const codes = new Map<string, { readonly id: string; readonly code: string }>();
const keys = new Map<string, Made>();

function asking(body: unknown = {}, headers: Readonly<Record<string, string>> = {}): Asked & { readonly settled: () => Promise<void> } {
  const work: Promise<unknown>[] = [];
  return {
    request: new Request(PUBLIC_URL, { method: "POST", headers: { ...headers }, body: JSON.stringify(body) }),
    url: new URL(PUBLIC_URL),
    env: cloud.env,
    params: {},
    now: clock,
    later: (promise) => work.push(promise),
    settled: async () => {
      await Promise.all(work);
    },
  };
}

async function accountOf(email: string) {
  return db
    .prepare("SELECT accounts.id, projects.id AS project FROM accounts JOIN projects ON projects.account_id = accounts.id WHERE email = ?")
    .bind(email)
    .first<{ readonly id: string; readonly project: string }>();
}

async function newestKey(): Promise<string> {
  return (await db.prepare("SELECT id FROM api_keys ORDER BY rowid DESC").first<{ readonly id: string }>())?.id ?? "";
}

async function makeKey(kind: KeyKind, accountId: string, project: string): Promise<string> {
  switch (kind) {
    case "ApiKey": {
      await run(addKey(db, project, "key", clock));
      return newestKey();
    }
    case "MacKey": {
      const secret = `secret-${String(keys.size)}`;
      const { code } = await run(newKeyCode(db, accountId, undefined, "My Mac", sha256Hex(secret), clock));
      await run(claimKey(db, code, secret, clock));
      return newestKey();
    }
    case "Passkey": {
      const device = newDevice();
      session += 1;
      const signedIn = await signIn(cloud.env, accountId, `session-${String(session)}`);
      const { challenge } = await run(newChallenge(asking({}, signedIn)));
      const person = { accountId, email: "", owner: false, sessionHash: "", signedInAt: clock };
      await run(addPasskey(asking(device.add(challenge)), person));
      return device.id;
    }
    case "BoxKey": {
      const others = "UPDATE links SET removed_at = ? WHERE removed_at IS ?";
      await db.prepare(others).bind(-1, null).run();
      const code = await run(addLink(cloud.env, accountId, project, "link", clock));
      const { linkId } = (await run(linkOpenCalls["POST /api/cloud/links/claim"](asking({ code })))).gives;
      await db.prepare(others).bind(null, -1).run();
      return linkId;
    }
  }
}

async function isLive({ id, kind }: Made): Promise<boolean> {
  const live = {
    ApiKey: "SELECT 1 FROM api_keys WHERE id = ? AND removed_at IS NULL",
    MacKey: "SELECT 1 FROM api_keys WHERE id = ? AND removed_at IS NULL",
    Passkey: "SELECT 1 FROM passkeys WHERE id = ? AND removed_at IS NULL",
    BoxKey: "SELECT 1 FROM links WHERE id = ? AND key_hash IS NOT NULL AND removed_at IS NULL",
  }[kind];
  return (await db.prepare(live).bind(id).first()) !== null;
}

async function kindOf({ id, kind }: Made): Promise<KeyKind> {
  const row = await db.prepare("SELECT own_mac AS ownMac FROM api_keys WHERE id = ?").bind(id).first<{ readonly ownMac: number }>();
  if (row === null) return kind;
  return row.ownMac === 1 ? "MacKey" : "ApiKey";
}

export const driver: Driver = {
  async reset() {
    clock = 1;
    codes.clear();
    keys.clear();
    await db.batch(
      ["sessions", "key_codes", "api_keys", "links", "passkeys", "passkey_challenges", "projects", "plans", "accounts", "sign_in_codes", "tries", "line", "desk"]
        .map((table) => db.prepare(`DELETE FROM ${table}`))
        .concat(db.prepare("INSERT INTO desk (id, links_open) VALUES (1, 1)")),
    );
  },
  async dispatch(_key, event) {
    await db.prepare("DELETE FROM tries").run();
    switch (event.type) {
      case "setSignups": {
        const changed = await db
          .prepare("UPDATE desk SET signups_open = ?1 WHERE signups_open <> ?1")
          .bind(event.signupsOpen ? 1 : 0)
          .run();
        return changed.meta.changes === 1 ? "accepted" : "refused";
      }
      case "advanceClock":
        if (event.nextClock <= clock) return "refused";
        clock = event.nextClock;
        return "accepted";
      case "askCode": {
        if (event.codeId === "" || codes.has(event.codeId)) return "refused";
        const asked = asking();
        const sent = mail.letters.length;
        if ((await codeOf(askCode(asked, event.email))) !== "done") return "refused";
        await asked.settled();
        if (mail.letters.length === sent) return "refused";
        const row = await db.prepare("SELECT id FROM sign_in_codes ORDER BY rowid DESC").first<{ readonly id: string }>();
        codes.set(event.codeId, { id: row?.id ?? "", code: await mail.codeFor(event.email) });
        return "accepted";
      }
      case "tryCode": {
        const known = codes.get(event.codeId) ?? { id: event.codeId, code: "" };
        const tries = async () =>
          (await db.prepare("SELECT tries FROM sign_in_codes WHERE id = ?").bind(known.id).first<{ readonly tries: number }>())?.tries;
        const before = await tries();
        const wrong = known.code === "AAAA-AAAA" ? "BBBB-BBBB" : "AAAA-AAAA";
        const answer = await codeOf(tryCode(asking(), known.id, event.right ? known.code : wrong, event.agreed ? CLOUD_WORDS_VERSION : undefined));
        return answer === "done" || (await tries()) !== before ? "accepted" : "refused";
      }
      case "getInLine": {
        const count = async () => (await db.prepare("SELECT COUNT(*) AS count FROM line").first<{ readonly count: number }>())?.count;
        const before = await count();
        return (await codeOf(getInLine(asking(), event.email))) === "done" && (await count()) !== before ? "accepted" : "refused";
      }
      case "letIn": {
        const asked = asking();
        const answer = await codeOf(invite(asked, event.email));
        await asked.settled();
        return answer === "done" ? "accepted" : "refused";
      }
      case "leaveLine": {
        await db.prepare("UPDATE line SET leave_hash = ? WHERE email = ?").bind(sha256Hex("the link"), event.email).run();
        return (await codeOf(leaveLine(asking(), "the link"))) === "done" ? "accepted" : "refused";
      }
      case "makeKey": {
        const account = await accountOf(event.account);
        if (event.keyId === "" || keys.has(event.keyId) || account === null) return "refused";
        await db
          .prepare("INSERT INTO plans (account_id, item, subscription_id, paid_until, as_of) VALUES (?1, 'Studio', ?1, 4000000000, 1) ON CONFLICT DO NOTHING")
          .bind(account.id)
          .run();
        const id = await makeKey(event.kind, account.id, account.project);
        keys.set(event.keyId, { id, kind: event.kind, accountId: account.id });
        return "accepted";
      }
      case "removeKey": {
        const made = keys.get(event.keyId);
        if (made === undefined || !(await isLive(made))) return "refused";
        if (made.kind === "BoxKey") {
          await run(dropLink(cloud.env, made.id, clock));
          return "accepted";
        }
        const table = made.kind === "Passkey" ? "passkeys" : "api_keys";
        return (await codeOf(removeOwn(db, table, made.id, made.accountId, clock))) === "done" ? "accepted" : "refused";
      }
    }
  },
  async observe() {
    const desk = await db.prepare("SELECT signups_open AS open FROM desk").first<{ readonly open: number }>();
    const { results: accounts } = await db.prepare("SELECT id, email FROM accounts").all<{ readonly id: string; readonly email: string }>();
    const { results: rows } = await db
      .prepare("SELECT id, email, tries, used_at AS usedAt, expires_at AS expiresAt FROM sign_in_codes")
      .all<{ readonly id: string; readonly email: string; readonly tries: number; readonly usedAt: number | null; readonly expiresAt: number }>();
    const { results: line } = await db
      .prepare("SELECT email, let_in_at AS letInAt FROM line")
      .all<{ readonly email: string; readonly letInAt: number | null }>();
    const seenCodes = [...codes].flatMap(([name, { id }]) => {
      const row = rows.find((each) => each.id === id);
      if (row === undefined) return [];
      const status = row.usedAt !== null ? ("CodeUsed" as const) : row.tries >= 5 ? ("CodeDead" as const) : ("CodeOpen" as const);
      return [[name, { email: row.email, tries: row.tries, status, expiresAt: row.expiresAt }] as const];
    });
    const seenKeys = await Promise.all(
      [...keys].map(async ([name, made]) => {
        const account = accounts.find((each) => each.id === made.accountId)?.email ?? "";
        return [name, { kind: await kindOf(made), account, live: await isLive(made) }] as const;
      }),
    );
    return {
      clock,
      signupsOpen: desk?.open === 1,
      accounts: accounts.map((account) => account.email),
      codeIds: seenCodes.map(([name]) => name),
      codes: Object.fromEntries(seenCodes),
      keyIds: seenKeys.map(([name]) => name),
      keys: Object.fromEntries(seenKeys),
      inLine: line.filter(({ letInAt }) => letInAt === null).map(({ email }) => email),
      invited: line.filter(({ letInAt }) => letInAt !== null).map(({ email }) => email),
    };
  },
};

export const options: Options = { keys: [OWNER_EMAIL], walks: 4, steps: 15 };
