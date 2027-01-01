// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import { CLOUD_WORDS_VERSION, sha256Hex } from "@bluebox/core";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { tidyAccess } from "../src/access/calls.vibe";
import { OWNER_EMAIL, PUBLIC_URL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { Visitor } from "./people.ts";

const YEAR = 31_536_000;
const PATIENT = { timeout: 15_000 };

let cloud: RunningCloud;
let mail: FakeMail;
let owner: Visitor;
let visitors = 0;

beforeAll(async () => {
  mail = await startMail();
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" });
  owner = stranger();
  await owner.enter(mail, OWNER_EMAIL);
}, 60_000);

beforeEach(async () => {
  mail.refuse(false);
  await cloud.env.DB.batch(["DELETE FROM tries", "DELETE FROM line", "UPDATE desk SET signups_open = 0, stopped = 0"].map((text) => cloud.env.DB.prepare(text)));
});

afterAll(async () => {
  await cloud.close();
  await mail.close();
});

function stranger(): Visitor {
  visitors += 1;
  return new Visitor(cloud, `198.51.100.${String(visitors)}`);
}

const now = () => Math.floor(Date.now() / 1000);
const lettersTo = (email: string) => mail.letters.filter((letter) => letter.to === email);
const line = async () => (await cloud.env.DB.prepare("SELECT email, let_in_at IS NOT NULL AS isIn FROM line ORDER BY rowid").all<{ readonly email: string; readonly isIn: number }>()).results;
const linkIn = (email: string) => /#leave=([\w-]+)/.exec(lettersTo(email).at(-1)?.text ?? "")?.[1] ?? "";
const getInLine = async (email: string) => (await stranger().ask("POST /api/cloud/line", { email })).status;
const fill = (what: "letters-new-day" | "letters-day", count: number) =>
  cloud.env.DB.prepare("INSERT INTO tries (what, window, count) VALUES (?, ?, ?)")
    .bind(`${what}:${sha256Hex("everybody")}`, Math.floor(Date.now() / 86_400_000) * 86_400, count)
    .run();

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An address stands in line once, and only the owner lets somebody in while sign-ups are closed"
describe("The line", () => {
  test("keeps an address once, gives everybody the same answer, and writes no mail to anybody", async () => {
    const sent = mail.letters.length;
    const answers = [];
    for (const email of ["Ann@Example.com", "ann@example.com", "ben@example.com", OWNER_EMAIL]) {
      const { status, body } = await stranger().ask("POST /api/cloud/line", { email });
      answers.push([status, body]);
    }
    expect(answers).toEqual(Array.from({ length: 4 }, () => [200, null]));
    expect(await line()).toEqual([{ email: "ann@example.com", isIn: 0 }, { email: "ben@example.com", isIn: 0 }]);
    expect(mail.letters.length).toBe(sent);
    expect((await stranger().ask("POST /api/cloud/line", { email: "no-at-sign" })).error).toBe("BAD_REQUEST");
    expect((await stranger().ask("POST /api/cloud/line", { email: "eve@example.com" }, {}, { origin: "https://evil.example" })).error).toBe("NOT_ALLOWED");
    const flood = stranger();
    const many = [];
    for (let turn = 0; turn < 12; turn += 1) many.push((await flood.ask("POST /api/cloud/line", { email: `flood${String(turn)}@example.com` })).status);
    expect(many).toEqual([...Array.from({ length: 10 }, () => 200), 429, 429]);
  });

  test("lets the ten in who waited longest, with one mail each and never a second one, and an account opens while sign-ups are closed", async () => {
    for (let turn = 0; turn < 12; turn += 1) expect(await getInLine(`wait${String(turn)}@example.com`)).toBe(200);
    expect((await owner.ask("GET /api/cloud/desk")).body.line).toEqual({ waiting: 12, invited: 0, notMailedYet: 0 });
    const { body } = await owner.ask("POST /api/cloud/desk/let-in");
    expect(body.line).toMatchObject({ waiting: 2, invited: 10 });
    await expect.poll(async () => (await owner.ask("GET /api/cloud/desk")).body.line.notMailedYet, PATIENT).toBe(0);
    expect((await line()).filter(({ isIn }) => isIn === 0).map(({ email }) => email)).toEqual(["wait10@example.com", "wait11@example.com"]);
    await run(tidyAccess(cloud.env, now()));
    expect(Array.from({ length: 12 }, (_, turn) => lettersTo(`wait${String(turn)}@example.com`).length)).toEqual([...Array.from({ length: 10 }, () => 1), 0, 0]);
    const [letter] = lettersTo("wait0@example.com");
    expect(letter?.text).toContain(`${PUBLIC_URL}/sign-in`);
    expect(letter?.text).toMatch(/\/line#leave=[\w-]{20,}/);

    const first = stranger();
    expect(await first.enter(mail, "wait0@example.com")).toMatchObject({ email: "wait0@example.com", agreed: { version: CLOUD_WORDS_VERSION } });
    expect((await line()).some(({ email }) => email === "wait0@example.com")).toBe(false);
    const late = stranger();
    const { codeId } = (await late.ask("POST /api/cloud/codes", { email: "wait11@example.com" })).body;
    expect((await late.ask("POST /api/cloud/sessions", { codeId, code: "ABCD-2345", agreed: CLOUD_WORDS_VERSION })).error).toBe("NOT_ALLOWED");
    expect(lettersTo("wait11@example.com")).toHaveLength(0);
  });

  test("lets the owner invite one address, tries its mail again until it went out, and nobody else can", async () => {
    mail.refuse(true);
    expect((await owner.ask("POST /api/cloud/desk/invite", { email: " Friend@Example.com " })).body.line).toMatchObject({ waiting: 0, invited: 1 });
    await expect.poll(async () => (await cloud.env.DB.prepare("SELECT 1 FROM tries WHERE what = 'mail:broken'").first()) !== null).toBe(true);
    expect((await owner.ask("GET /api/cloud/desk")).body.line.notMailedYet).toBe(1);
    mail.refuse(false);
    await run(tidyAccess(cloud.env, now()));
    await run(tidyAccess(cloud.env, now()));
    expect(lettersTo("friend@example.com")).toHaveLength(1);
    expect((await owner.ask("POST /api/cloud/desk/invite", { email: "friend@example.com" })).body).toMatchObject({ error: "NOT_ALLOWED", message: "This address was let in already." });
    const friend = stranger();
    await friend.enter(mail, "friend@example.com");
    expect((await owner.ask("POST /api/cloud/desk/invite", { email: "friend@example.com" })).body).toMatchObject({ message: "This address has an account already." });
    for (const call of ["POST /api/cloud/desk/invite", "POST /api/cloud/desk/let-in"] as const) {
      expect((await friend.ask(call, call.endsWith("invite") ? { email: "other@example.com" } : undefined)).error).toBe("NOT_FOUND");
    }
  });

  test("waits while everything is stopped, and an address that was let in opens nothing then", async () => {
    await getInLine("stop@example.com");
    await owner.ask("POST /api/cloud/desk/let-in");
    await expect.poll(() => lettersTo("stop@example.com").length).toBe(1);
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 1").run();
    expect((await owner.ask("POST /api/cloud/desk/let-in")).error).toBe("STOPPED");
    const asked = stranger();
    await asked.ask("POST /api/cloud/codes", { email: "stop@example.com" });
    await owner.ask("POST /api/cloud/codes", { email: OWNER_EMAIL });
    await mail.codeFor(OWNER_EMAIL);
    expect(lettersTo("stop@example.com")).toHaveLength(1);
  });

  test("forgets an address by the link in its own mailbox, at once and only with the newest link, and after a year by itself", async () => {
    await getInLine("gone@example.com");
    const asks = stranger();
    for (const email of ["gone@example.com", "nobody@example.com"]) {
      expect([(await asks.ask("POST /api/cloud/line/link", { email })).status, email]).toEqual([200, email]);
    }
    await expect.poll(() => lettersTo("gone@example.com").length).toBe(1);
    expect(lettersTo("nobody@example.com")).toHaveLength(0);
    const old = linkIn("gone@example.com");
    await asks.ask("POST /api/cloud/line/link", { email: "gone@example.com" });
    await expect.poll(() => lettersTo("gone@example.com").length).toBe(2);
    const leave = (token: string) => stranger().ask("POST /api/cloud/line/leave", { token });
    expect((await leave(old)).body).toMatchObject({ error: "NOT_FOUND", message: "This link does not work any more. Ask for a new one below." });
    expect(await line()).toHaveLength(1);
    expect((await leave(linkIn("gone@example.com"))).status).toBe(200);
    expect(await line()).toEqual([]);
    expect((await leave(linkIn("gone@example.com"))).error).toBe("NOT_FOUND");

    await getInLine("old@example.com");
    await run(tidyAccess(cloud.env, now() + YEAR - 60));
    expect(await line()).toHaveLength(1);
    await run(tidyAccess(cloud.env, now() + YEAR + 60));
    expect(await line()).toEqual([]);
  });

  test("keeps the link out of its database, as a fingerprint only", async () => {
    await getInLine("hash@example.com");
    await stranger().ask("POST /api/cloud/line/link", { email: "hash@example.com" });
    await expect.poll(() => lettersTo("hash@example.com").length).toBe(1);
    const row = JSON.stringify(await cloud.env.DB.prepare("SELECT * FROM line").first());
    expect(row).toContain(sha256Hex(linkIn("hash@example.com")));
    expect(row).not.toContain(linkIn("hash@example.com"));
  });
});

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / An account opens only after one yes to being 18 and to the terms"
describe("The one yes", () => {
  test("is asked after the right code, opens nothing without it, and leaves the code as it was", async () => {
    await cloud.env.DB.prepare("UPDATE desk SET signups_open = 1").run();
    const una = stranger();
    const { codeId } = (await una.ask("POST /api/cloud/codes", { email: "una@example.com" })).body;
    const code = await mail.codeFor("una@example.com");
    const enter = (more: Readonly<Record<string, number>>) => una.ask("POST /api/cloud/sessions", { codeId, code, ...more });
    for (let turn = 0; turn < 6; turn += 1) expect((await enter({})).error).toBe("MUST_AGREE");
    expect((await enter({ agreed: CLOUD_WORDS_VERSION + 1 })).error).toBe("MUST_AGREE");
    expect(await cloud.env.DB.prepare("SELECT 1 FROM accounts WHERE email = 'una@example.com'").first()).toBeNull();
    expect((await una.ask("POST /api/cloud/sessions", { codeId, code: "AAAA-2222", agreed: CLOUD_WORDS_VERSION })).error).toBe("NOT_ALLOWED");
    const { body, cookie } = await enter({ agreed: CLOUD_WORDS_VERSION });
    expect(body.agreed).toEqual({ version: CLOUD_WORDS_VERSION, at: expect.any(Number) as number });
    una.keep(cookie);
    expect((await una.ask("GET /api/cloud/account")).body.agreed).toEqual(body.agreed);

    const again = stranger();
    const second = (await again.ask("POST /api/cloud/codes", { email: "una@example.com" })).body.codeId;
    await expect.poll(() => lettersTo("una@example.com").length).toBe(2);
    expect((await again.ask("POST /api/cloud/sessions", { codeId: second, code: await mail.codeFor("una@example.com") })).status).toBe(200);
  });

  test("is asked again only when the words changed, and an account that said yes before goes on working", async () => {
    await cloud.env.DB.prepare("UPDATE desk SET signups_open = 1").run();
    const vera = stranger();
    const account = await vera.enter(mail, "vera@example.com");
    const { key } = (await vera.ask("POST /api/cloud/projects/:id/keys", { name: "Mac" }, { id: account.projects[0]?.id ?? "" })).body;
    await cloud.env.DB.prepare("UPDATE accounts SET agreed_version = 99, agreed_at = 5 WHERE id = ?").bind(account.id).run();
    expect((await vera.ask("GET /api/cloud/account")).status).toBe(200);
    expect((await cloud.fetch("/v1/left", { headers: { authorization: `Bearer ${key}` } })).status).toBe(200);
    const back = stranger();
    const { codeId } = (await back.ask("POST /api/cloud/codes", { email: "vera@example.com" })).body;
    await expect.poll(() => lettersTo("vera@example.com").length).toBe(2);
    const code = await mail.codeFor("vera@example.com");
    expect((await back.ask("POST /api/cloud/sessions", { codeId, code })).error).toBe("MUST_AGREE");
    const { body } = await back.ask("POST /api/cloud/sessions", { codeId, code, agreed: CLOUD_WORDS_VERSION });
    expect([body.id, body.agreed?.version, (body.agreed?.at ?? 0) > 5]).toEqual([account.id, CLOUD_WORDS_VERSION, true]);
  });
});

// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / When no more sign-in mails go out, the page says so and shows the line"
describe("When no more mails go out", () => {
  const saysTo = async (email: string) => (await stranger().ask("POST /api/cloud/codes", { email })).body.mailGoesTo;
  const offered = async () => (await stranger().ask("GET /api/cloud/offer")).body.mailGoesTo;

  test("the page says who still gets one, before and after, and the same to everybody", async () => {
    await cloud.env.DB.prepare("UPDATE desk SET signups_open = 1").run();
    expect([await offered(), await saysTo("new1@example.com"), await saysTo(OWNER_EMAIL)]).toEqual(["Everybody", "Everybody", "Everybody"]);
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    await fill("letters-new-day", 200);
    expect([await offered(), await saysTo("new2@example.com"), await saysTo(OWNER_EMAIL)]).toEqual(Array.from({ length: 3 }, () => "PeopleWithAnAccount"));
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    await fill("letters-day", 1_000);
    expect([await offered(), await saysTo("new3@example.com"), await saysTo(OWNER_EMAIL)]).toEqual(Array.from({ length: 3 }, () => "Nobody"));
    expect(await getInLine("new3@example.com")).toBe(200);
  });

  test("a company that takes no mail counts as nobody for a quarter of an hour, or until a mail goes out again", async () => {
    mail.refuse(true);
    await owner.ask("POST /api/cloud/codes", { email: OWNER_EMAIL });
    await expect.poll(offered).toBe("Nobody");
    await cloud.env.DB.prepare("UPDATE tries SET window = window - 901 WHERE what = 'mail:broken'").run();
    expect(await offered()).toBe("Everybody");
    await owner.ask("POST /api/cloud/codes", { email: OWNER_EMAIL });
    await expect.poll(offered).toBe("Nobody");
    mail.refuse(false);
    await owner.ask("POST /api/cloud/codes", { email: OWNER_EMAIL });
    await expect.poll(offered).toBe("Everybody");
  });

  test("somebody who was let in is no stranger and still gets the code", async () => {
    await owner.enter(mail, OWNER_EMAIL);
    await fill("letters-new-day", 200);
    expect((await owner.ask("POST /api/cloud/desk/invite", { email: "guest@example.com" })).body.line).toMatchObject({ invited: 1 });
    await expect.poll(() => lettersTo("guest@example.com").length, PATIENT).toBe(1);
    await stranger().enter(mail, "guest@example.com");
    expect(lettersTo("guest@example.com")).toHaveLength(2);
  });
});
