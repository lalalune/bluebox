// spec/cloud/never.md, "Story: Be left alone by every Bluebox / A number that said never is called by nobody, and the service keeps no number"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { writeBackup } from "../src/watch/backup.ts";
import { OWNER_EMAIL, startCloud, type RunningCloud } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { Visitor } from "./people.ts";

const SECRET = "test-only-secret-for-the-never-list-0123456789";
const SHOP = "+14155550123";

let cloud: RunningCloud;
let mail: FakeMail;
let owner: Visitor;
const keys: string[] = [];

beforeAll(async () => {
  mail = await startMail();
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", CLOUD_NEVER_KEY: SECRET });
  await cloud.env.DB.prepare("UPDATE desk SET signups_open = 1").run();
  owner = new Visitor(cloud);
  for (const [who, email] of [[owner, OWNER_EMAIL], [new Visitor(cloud, "203.0.113.2"), "ann@example.com"]] as const) {
    const account = await who.enter(mail, email);
    keys.push((await who.ask("POST /api/cloud/projects/:id/keys", { name: "Mac" }, { id: account.projects[0]?.id ?? "" })).body.key);
  }
}, 60_000);

beforeEach(() => cloud.env.DB.batch([cloud.env.DB.prepare("DELETE FROM tries"), cloud.env.DB.prepare("DELETE FROM never_call")]).then(() => undefined));

afterAll(async () => {
  await cloud.close();
  await mail.close();
});

async function send(route: "ask" | "never", number: string, key = keys[1] ?? "") {
  const answer = await cloud.fetch(`/v1/numbers/${route}`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ number }) });
  return { status: answer.status, ...((await answer.json()) as { readonly never?: boolean; readonly error?: string }) };
}

describe("The list of numbers that nobody calls again", () => {
  test("counts for everybody once one Bluebox heard it, however the number is written", async () => {
    expect(await send("ask", SHOP)).toEqual({ status: 200, never: false });
    expect(await send("never", "(415) 555-0123")).toEqual({ status: 200, never: true });
    expect(await send("ask", SHOP, keys[0])).toEqual({ status: 200, never: true });
    expect(await send("ask", "+14155550124", keys[0])).toEqual({ status: 200, never: false });
  });

  test("works without a plan, on hold and while everything is stopped, and only with a key", async () => {
    await owner.ask("POST /api/cloud/desk/freeze", { email: "ann@example.com", frozen: true });
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 1").run();
    expect(await send("never", SHOP)).toEqual({ status: 200, never: true });
    expect(await send("ask", SHOP)).toEqual({ status: 200, never: true });
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 0").run();
    await owner.ask("POST /api/cloud/desk/freeze", { email: "ann@example.com", frozen: false });
    for (const route of ["ask", "never"] as const) {
      expect((await send(route, SHOP, "bbx_key_wrong")).error).toBe("SIGN_IN");
      expect((await send(route, "call me")).error).toBe("BAD_REQUEST");
    }
  });

  test("keeps no number, only a keyed fingerprint and the day, also in the daily copy", async () => {
    await send("never", SHOP);
    const pieces: string[] = [];
    const store = { put: (_: string, text: string) => Promise.resolve(void pieces.push(text)), get: () => Promise.resolve(null) };
    await writeBackup(cloud.env.DB, store as never, Math.floor(Date.now() / 1000));
    const rows = JSON.stringify((await cloud.env.DB.prepare("SELECT * FROM never_call").all()).results);
    expect(rows).toMatch(/"number_hash":"[0-9a-f]{64}"/);
    expect(Object.keys((await cloud.env.DB.prepare("SELECT * FROM never_call").first()) ?? {})).toEqual(["number_hash", "added_at", "by_owner"]);
    for (const seen of [rows, pieces.join("\n"), JSON.stringify(cloud.server.getLogs())]) {
      for (const words of ["4155550123", "555-0123", SECRET]) expect(seen).not.toContain(words);
    }
    expect(pieces.join("\n")).toContain('INSERT INTO "never_call"');
  });

  test("the owner puts a number on it and takes one off again, and nobody else does", async () => {
    const set = (number: string, on: boolean) => owner.ask("POST /api/cloud/desk/never", { number, on });
    expect((await set("+1 415 555 0123", true)).body.neverCalled).toEqual({ works: true, numbers: 1 });
    expect((await send("ask", SHOP)).never).toBe(true);
    expect((await set(SHOP, false)).body.neverCalled.numbers).toBe(0);
    expect((await send("ask", SHOP)).never).toBe(false);
    expect((await set(SHOP, false)).body).toMatchObject({ error: "NOT_FOUND", message: "This number is not on the list." });
    expect((await set("nothing", true)).body).toMatchObject({ error: "BAD_REQUEST", message: "This is no phone number. Write it like +1 415 555 0101." });
  });

  test("one account adds at most twenty numbers a day and asks five hundred times", async () => {
    const added = [];
    for (let turn = 0; turn < 21; turn += 1) added.push((await send("never", `+1415555${String(1_000 + turn)}`)).status);
    expect(added).toEqual([...Array.from({ length: 20 }, () => 200), 429]);
    await cloud.env.DB.prepare("UPDATE tries SET count = 500 WHERE what LIKE 'never-ask:%'").run();
    await send("ask", SHOP);
    await cloud.env.DB.prepare("UPDATE tries SET count = 500 WHERE what LIKE 'never-ask:%'").run();
    expect((await send("ask", SHOP)).error).toBe("TOO_OFTEN");
    expect((await send("ask", SHOP, keys[0])).status).toBe(200);
  });
});

test("Without its secret the list is closed and the owner page says so", async () => {
  const bare = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" });
  try {
    const boss = new Visitor(bare);
    await boss.enter(mail, OWNER_EMAIL);
    const { neverCalled, health } = (await boss.ask("GET /api/cloud/desk")).body;
    expect([neverCalled, health.missing.find(({ door }) => door === "Never call again")?.names]).toEqual([{ works: false, numbers: 0 }, ["CLOUD_NEVER_KEY"]]);
    expect((await boss.ask("POST /api/cloud/desk/never", { number: SHOP, on: true })).error).toBe("NOT_OPEN");
  } finally {
    await bare.close();
  }
}, 60_000);
