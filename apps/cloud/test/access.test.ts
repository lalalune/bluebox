// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import { CLOUD_WORDS_VERSION, sha256Hex } from "@bluebox/core";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { tidyAccess } from "../src/access/calls.vibe";
import { closeAccess } from "../src/access/account.vibe";
import { homeOf } from "../src/access/tries.vibe";
import { OWNER_EMAIL, run, startCloud, type RunningCloud } from "./cloud.ts";
import { newDevice } from "./device.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { Visitor } from "./people.ts";

const agreed = CLOUD_WORDS_VERSION;

let cloud: RunningCloud;
let mail: FakeMail;

beforeAll(async () => {
  mail = await startMail();
  cloud = await startCloud({ CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com" });
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await mail.close();
});

function wrong(code: string): string {
  return `${code.startsWith("A") ? "B" : "A"}${code.slice(1)}`;
}

async function setDesk(signupsOpen: 0 | 1): Promise<void> {
  await cloud.env.DB.prepare("UPDATE desk SET signups_open = ?").bind(signupsOpen).run();
}

describe("A sign-in code", () => {
  test("lets the owner in while sign-ups are closed, works once, and tells a stranger nothing", async () => {
    await setDesk(0);
    const owner = new Visitor(cloud, "203.0.113.10");
    const view = await owner.enter(mail, OWNER_EMAIL);
    expect(view).toMatchObject({ email: OWNER_EMAIL, owner: true, passkeys: [] });
    expect(view.projects).toHaveLength(1);
    expect(owner.cookie).not.toBe("");

    const stranger = new Visitor(cloud, "203.0.113.11");
    const asked = await stranger.ask("POST /api/cloud/codes", { email: "stranger@example.com" });
    expect(asked.status).toBe(200);
    expect(asked.body).toEqual({ codeId: expect.any(String) as string, mailGoesTo: "Everybody" });
    const guess = await stranger.ask("POST /api/cloud/sessions", { codeId: asked.body.codeId, code: "ABCD-2345" });

    const known = await stranger.ask("POST /api/cloud/codes", { email: OWNER_EMAIL.toUpperCase() });
    const code = await mail.codeFor(OWNER_EMAIL);
    const wrongGuess = await stranger.ask("POST /api/cloud/sessions", { codeId: known.body.codeId, code: wrong(code) });
    expect([guess.status, guess.body]).toEqual([wrongGuess.status, wrongGuess.body]);
    expect(guess.error).toBe("NOT_ALLOWED");
    expect(mail.letters.some((letter) => letter.to === "stranger@example.com")).toBe(false);
    expect(await cloud.env.DB.prepare("SELECT 1 FROM sign_in_codes WHERE email = 'stranger@example.com'").first()).toBeNull();
  });

  test("dies after five wrong tries, after ten minutes, and after it was used", async () => {
    await setDesk(1);
    const ann = new Visitor(cloud, "203.0.113.12");
    const { codeId } = (await ann.ask("POST /api/cloud/codes", { email: "ann@example.com" })).body;
    const code = await mail.codeFor("ann@example.com");
    const atOnce = await Promise.all(
      Array.from({ length: 12 }, () => ann.ask("POST /api/cloud/sessions", { codeId, code: wrong(code), agreed })),
    );
    expect(new Set(atOnce.map((answer) => answer.error))).toEqual(new Set(["NOT_ALLOWED"]));
    const row = await cloud.env.DB.prepare("SELECT tries FROM sign_in_codes WHERE id = ?").bind(codeId).first<{ tries: number }>();
    expect(row?.tries).toBe(5);
    expect((await ann.ask("POST /api/cloud/sessions", { codeId, code, agreed })).error).toBe("NOT_ALLOWED");

    const second = (await ann.ask("POST /api/cloud/codes", { email: "ann@example.com" })).body.codeId;
    await expect.poll(() => mail.letters.filter((letter) => letter.to === "ann@example.com").length).toBe(2);
    const fresh = await mail.codeFor("ann@example.com");
    await cloud.env.DB.prepare("UPDATE sign_in_codes SET expires_at = expires_at - 600 WHERE id = ?").bind(second).run();
    expect((await ann.ask("POST /api/cloud/sessions", { codeId: second, code: fresh, agreed })).error).toBe("NOT_ALLOWED");
    await cloud.env.DB.prepare("UPDATE sign_in_codes SET expires_at = expires_at + 600 WHERE id = ?").bind(second).run();
    const bothAtOnce = await Promise.all([1, 2].map(() => ann.ask("POST /api/cloud/sessions", { codeId: second, code: fresh, agreed })));
    expect(bothAtOnce.map((answer) => answer.status).sort()).toEqual([200, 403]);
    expect((await ann.ask("POST /api/cloud/sessions", { codeId: second, code: fresh, agreed })).error).toBe("NOT_ALLOWED");
  });

  test("closes the door again for new people, but not for people who have an account", async () => {
    await setDesk(1);
    const ben = new Visitor(cloud, "203.0.113.13");
    const late = new Visitor(cloud, "203.0.113.14");
    await ben.enter(mail, "ben@example.com");
    const { codeId } = (await late.ask("POST /api/cloud/codes", { email: "late@example.com" })).body;
    const code = await mail.codeFor("late@example.com");
    await setDesk(0);
    expect((await late.ask("POST /api/cloud/sessions", { codeId, code, agreed })).error).toBe("NOT_ALLOWED");
    expect(await cloud.env.DB.prepare("SELECT 1 FROM accounts WHERE email = 'late@example.com'").first()).toBeNull();
    const sent = mail.letters.length;
    const again = (await ben.ask("POST /api/cloud/codes", { email: "ben@example.com" })).body.codeId;
    await expect.poll(() => mail.letters.length).toBe(sent + 1);
    const back = await ben.ask("POST /api/cloud/sessions", { codeId: again, code: await mail.codeFor("ben@example.com") });
    expect(back.status).toBe(200);
  });

  test("has a limit on asking, the same for people with and without an account", async () => {
    await setDesk(0);
    for (const email of [OWNER_EMAIL.replace("owner", "nobody"), "ben@example.com"]) {
      await cloud.env.DB.prepare("DELETE FROM tries").run();
      const answers = [];
      for (let i = 0; i < 7; i += 1) {
        answers.push((await new Visitor(cloud, `203.0.113.${String(20 + i)}`).ask("POST /api/cloud/codes", { email })).status);
      }
      expect(answers, email).toEqual([200, 200, 200, 200, 200, 429, 429]);
    }
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const one = new Visitor(cloud, "203.0.113.40");
    const many = [];
    for (let i = 0; i < 21; i += 1) {
      many.push((await one.ask("POST /api/cloud/codes", { email: `person${String(i)}@example.com` })).status);
    }
    expect(many.filter((status) => status === 200)).toHaveLength(20);
    expect(many.at(-1)).toBe(429);
    await cloud.env.DB.prepare("DELETE FROM tries").run();
  });

  test("counts one mailbox once, whatever stands behind a plus sign or between its dots", async () => {
    await setDesk(1);
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const ask = async (email: string, i: number) =>
      (await new Visitor(cloud, `203.0.113.${String(20 + i)}`).ask("POST /api/cloud/codes", { email })).status;
    const answers = [];
    for (const [i, name] of ["vic.tim", "vic.tim+a", "victim+b", "v.i.c.t.i.m", "victim+c.d", "victim+e", "vict.im"].entries()) {
      answers.push(await ask(`${name}@mail.example`, i));
    }
    expect(answers).toEqual([200, 200, 200, 200, 200, 429, 429]);
    expect([await ask("victor@mail.example", 1), await ask("victim@other.example", 2)]).toEqual([200, 200]);
    const typed = await new Visitor(cloud, "203.0.113.30").enter(mail, "Jo.Ann+bluebox@mail.example".toLowerCase());
    expect(typed.email).toBe("jo.ann+bluebox@mail.example");
    await cloud.env.DB.prepare("DELETE FROM tries").run();
  });

  test("refuses other websites and bad addresses, and tells the owner when email fails", async () => {
    const visitor = new Visitor(cloud, "203.0.113.50");
    const other = await visitor.ask("POST /api/cloud/codes", { email: OWNER_EMAIL }, {}, { origin: "https://evil.example" });
    expect(other.error).toBe("NOT_ALLOWED");
    for (const email of ["", "no-at-sign", "two@@example.com", "a@b", "x@example.com\nbcc: y@example.com", "<x>@example.com"]) {
      expect((await visitor.ask("POST /api/cloud/codes", { email })).error, email).toBe("BAD_REQUEST");
    }
    mail.refuse(true);
    expect((await visitor.ask("POST /api/cloud/codes", { email: OWNER_EMAIL })).status).toBe(200);
    await expect
      .poll(async () => (await cloud.env.DB.prepare("SELECT what FROM attention").first<{ what: string }>())?.what)
      .toContain("could not be sent");
    mail.refuse(false);
  });
});

describe("Letters with codes", () => {
  const count = (email: string) => mail.letters.filter((letter) => letter.to === email).length;
  const askFor = async (email: string, address: string) =>
    (await new Visitor(cloud, address).ask("POST /api/cloud/codes", { email })).status;
  const fill = (what: "letters-new-day" | "letters-day", count: number) =>
    cloud.env.DB.prepare("INSERT INTO tries (what, window, count) VALUES (?, ?, ?)")
      .bind(`${what}:${sha256Hex("everybody")}`, Math.floor(Date.now() / 86_400_000) * 86_400, count)
      .run();

  beforeEach(async () => {
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    await setDesk(1);
  });

  test("are counted for a whole home network, not for each of its addresses", async () => {
    expect(homeOf("2001:db8:1:1::7")).toBe(homeOf("2001:0DB8:0001:0001:ffff:1:2:3"));
    expect(homeOf("2001:db8:1:1::7")).not.toBe(homeOf("2001:db8:1:2::7"));
    expect(homeOf("::1")).toBe("0:0:0:0::/64");
    expect([homeOf("203.0.113.7"), homeOf("::ffff:203.0.113.7")]).toEqual(["203.0.113.7", "::ffff:203.0.113.7"]);

    const answers = [];
    for (let i = 0; i < 24; i += 1) answers.push(await askFor(`home${String(i)}@example.com`, `2001:db8:1:1::${i.toString(16)}`));
    expect(answers).toEqual([...Array.from({ length: 20 }, () => 200), 429, 429, 429, 429]);
    expect(await askFor("neighbour@example.com", "2001:db8:1:2::1")).toBe(200);
    await expect.poll(() => count("neighbour@example.com")).toBe(1);
    expect(mail.letters.filter((letter) => letter.to.startsWith("home"))).toHaveLength(20);
  });

  test("end for new people after 200 in a day, the owner is told, and people with an account still get theirs", async () => {
    await new Visitor(cloud, "203.0.113.90").enter(mail, "member@example.com");
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    await fill("letters-new-day", 199);
    const before = count("member@example.com");
    expect([await askFor("last@example.com", "203.0.113.91"), await askFor("late@example.org", "203.0.113.92")]).toEqual([200, 200]);
    await expect.poll(() => count("last@example.com")).toBe(1);
    await expect
      .poll(async () => (await cloud.env.DB.prepare("SELECT what FROM attention WHERE id LIKE 'letters-%'").first<{ what: string }>())?.what)
      .toContain("You can close sign-ups.");
    await askFor("member@example.com", "203.0.113.93");
    await expect.poll(() => count("member@example.com")).toBe(before + 1);
    expect(count("late@example.org")).toBe(0);
  });

  test("end for everybody but the owner after 1,000 in a day", async () => {
    await fill("letters-day", 1_000);
    const [owner, member] = [count(OWNER_EMAIL), count("member@example.com")];
    expect(await askFor("member@example.com", "203.0.113.94")).toBe(200);
    await askFor(OWNER_EMAIL, "203.0.113.95");
    await expect.poll(() => count(OWNER_EMAIL)).toBe(owner + 1);
    expect(count("member@example.com")).toBe(member);
  });

  // spec/cloud/desk.md, "Story: Stop everything with one switch"
  test("go to nobody new while everything is stopped, and to people with an account as before", async () => {
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 1").run();
    const before = count("member@example.com");
    expect((await new Visitor(cloud).ask("GET /api/cloud/offer")).body).toMatchObject({ signupsOpen: false, stopped: true });
    for (let i = 0; i < 5; i += 1) expect(await askFor(`stopped${String(i)}@example.com`, `203.0.113.${String(100 + i)}`)).toBe(200);
    await askFor("member@example.com", "203.0.113.96");
    await expect.poll(() => count("member@example.com")).toBe(before + 1);
    expect(mail.letters.filter((letter) => letter.to.startsWith("stopped"))).toHaveLength(0);
    await cloud.env.DB.prepare("UPDATE desk SET stopped = 0").run();
    expect(await askFor("stopped0@example.com", "203.0.113.97")).toBe(200);
    await expect.poll(() => count("stopped0@example.com")).toBe(1);
  });

  test("write nothing more once a visitor is over the limit", async () => {
    for (let i = 0; i < 25; i += 1) await askFor(`many${String(i)}@example.com`, "203.0.113.98");
    const { results } = await cloud.env.DB.prepare("SELECT count FROM tries WHERE what LIKE 'code-visitor:%'").all();
    expect(results).toEqual([{ count: 20 }]);
  });
});

describe("A sign-in on another device", () => {
  test("makes no key and adds no passkey after an hour, and the person can end all of them at once", async () => {
    await setDesk(1);
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const [mine, thief] = [new Visitor(cloud, "203.0.113.110"), new Visitor(cloud, "203.0.113.111")];
    const account = await mine.enter(mail, "sam@example.com");
    const project = { id: account.projects[0]?.id ?? "" };
    thief.keep(mine.cookie);
    expect(account.mayAddKeys).toBe(true);
    expect((await thief.ask("POST /api/cloud/projects/:id/keys", { name: "Early" }, project)).status).toBe(200);

    await cloud.env.DB.prepare("UPDATE sessions SET created_at = created_at - 3600 WHERE account_id = ?").bind(account.id).run();
    expect((await thief.ask("GET /api/cloud/account")).body.mayAddKeys).toBe(false);
    const { challenge } = (await thief.ask("POST /api/cloud/passkeys/challenge")).body;
    expect((await thief.ask("POST /api/cloud/passkeys", newDevice().add(challenge) as never)).error).toBe("SIGN_IN_AGAIN");
    expect((await thief.ask("POST /api/cloud/projects/:id/keys", { name: "Late" }, project)).error).toBe("SIGN_IN_AGAIN");

    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const again = new Visitor(cloud, "203.0.113.112");
    const sent = mail.letters.length;
    const { codeId } = (await again.ask("POST /api/cloud/codes", { email: "sam@example.com" })).body;
    await expect.poll(() => mail.letters.length).toBe(sent + 1);
    again.keep((await again.ask("POST /api/cloud/sessions", { codeId, code: await mail.codeFor("sam@example.com") })).cookie);
    expect((await again.ask("POST /api/cloud/projects/:id/keys", { name: "Fresh" }, project)).status).toBe(200);
    expect((await again.ask("DELETE /api/cloud/sessions/all")).cookie).toContain("Max-Age=0");
    for (const each of [mine, thief, again]) expect((await each.ask("GET /api/cloud/account")).error).toBe("SIGN_IN");
    expect((await new Visitor(cloud, "203.0.113.113").enter(mail, "sam@example.com")).id).toBe(account.id);
  });
});

describe("A person's keys", () => {
  test("are shown once, kept as hashes, and belong to one account", async () => {
    await setDesk(1);
    const cat = new Visitor(cloud, "203.0.113.60");
    const dan = new Visitor(cloud, "203.0.113.61");
    const mine = (await cat.enter(mail, "cat@example.com")).projects[0]?.id ?? "";
    await dan.enter(mail, "dan@example.com");

    const made = await cat.ask("POST /api/cloud/projects/:id/keys", { name: "My agent" }, { id: mine });
    expect(made.body.key).toMatch(/^bbx_key_[A-Za-z0-9_-]{43}$/);
    const shown = made.body.account.projects[0]?.keys[0];
    expect(shown).toMatchObject({ name: "My agent", lastFour: made.body.key.slice(-4), usedAt: null });
    expect(JSON.stringify((await cat.ask("GET /api/cloud/account")).body)).not.toContain(made.body.key);
    const stored = await cloud.env.DB.prepare("SELECT * FROM api_keys").all();
    expect(JSON.stringify(stored.results)).not.toContain(made.body.key);
    expect(JSON.stringify(stored.results)).toContain(sha256Hex(made.body.key));

    const keyId = shown?.id ?? "";
    expect((await dan.ask("POST /api/cloud/projects/:id/keys", { name: "Theft" }, { id: mine })).error).toBe("NOT_FOUND");
    expect((await dan.ask("DELETE /api/cloud/keys/:id", undefined, { id: keyId })).error).toBe("NOT_FOUND");
    expect(JSON.stringify((await dan.ask("GET /api/cloud/account")).body)).not.toContain(mine);

    expect((await cat.ask("DELETE /api/cloud/keys/:id", undefined, { id: keyId })).body.projects[0]?.keys).toEqual([]);
    expect((await cat.ask("DELETE /api/cloud/keys/:id", undefined, { id: keyId })).error).toBe("NOT_FOUND");
  });

  test("reach a program on the person's computer through a code that works once, for ten minutes", async () => {
    const db = cloud.env.DB;
    await db.prepare("DELETE FROM tries").run();
    const gus = new Visitor(cloud, "203.0.113.67");
    const hal = new Visitor(cloud, "203.0.113.68");
    const account = await gus.enter(mail, "gus@example.com");
    const project = account.projects[0]?.id ?? "";
    const other = (await hal.enter(mail, "hal@example.com")).projects[0]?.id ?? "";
    const secret = "a secret that never leaves this Mac";
    const proof = sha256Hex(secret);
    const claim = async (code: string, from = "203.0.113.69", own = secret) => {
      const response = await cloud.fetch("/api/cloud/keys/claim", {
        method: "POST",
        headers: { "cf-connecting-ip": from },
        body: JSON.stringify({ code, secret: own }),
      });
      return (await response.json()) as { readonly key?: string; readonly email?: string; readonly error?: string };
    };

    const asked = await gus.ask("POST /api/cloud/keys/code", { proof });
    expect(asked.body.code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(asked.body.expiresAt - Math.floor(Date.now() / 1000)).toBeGreaterThan(590);
    expect(asked.body.expiresAt - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600);
    expect(JSON.stringify((await db.prepare("SELECT * FROM key_codes").all()).results)).not.toContain(asked.body.code);
    expect((await claim("AAAAA-AAAAA")).error).toBe("NOT_ALLOWED");
    expect((await claim("")).error).toBe("BAD_REQUEST");
    expect((await claim(asked.body.code, "203.0.113.71", "the secret of a thief who read the code")).error).toBe("NOT_ALLOWED");
    expect((await claim(asked.body.code, "203.0.113.71", proof)).error).toBe("NOT_ALLOWED");
    expect((await gus.ask("POST /api/cloud/keys/code", { proof: "short" })).error).toBe("BAD_REQUEST");
    const both = await Promise.all([claim(asked.body.code), claim(asked.body.code.toLowerCase().replace("-", " \u2013 "))]);
    const [key = ""] = both.flatMap((answer) => answer.key ?? []);
    expect(both.map((answer) => answer.error ?? "").sort()).toEqual(["", "NOT_ALLOWED"]);
    expect(both.flatMap((answer) => answer.email ?? [])).toEqual(["gus@example.com"]);
    expect(key).toMatch(/^bbx_key_[A-Za-z0-9_-]{43}$/);
    expect((await claim(asked.body.code)).error).toBe("NOT_ALLOWED");

    const listed = (await gus.ask("GET /api/cloud/account")).body.projects[0]?.keys ?? [];
    expect(listed).toMatchObject([{ name: "My Mac", lastFour: key.slice(-4), usedAt: null }]);
    const stored = JSON.stringify((await db.prepare("SELECT * FROM api_keys").all()).results);
    expect(stored).toContain(sha256Hex(key));
    expect(stored).not.toContain(key);
    expect(JSON.stringify((await hal.ask("GET /api/cloud/account")).body)).not.toContain(key.slice(-4));
    expect((await gus.ask("DELETE /api/cloud/keys/:id", undefined, { id: listed[0]?.id ?? "" })).body.projects[0]?.keys).toEqual([]);

    const late = (await gus.ask("POST /api/cloud/keys/code", { proof, name: "My Mac" })).body.code;
    await db.prepare("UPDATE key_codes SET expires_at = 1").run();
    expect((await claim(late)).error).toBe("NOT_ALLOWED");
    const first = (await gus.ask("POST /api/cloud/keys/code", { proof, name: "My Mac", projectId: project })).body.code;
    const second = (await gus.ask("POST /api/cloud/keys/code", { proof, name: "My Mac" })).body.code;
    expect((await claim(first)).error).toBe("NOT_ALLOWED");
    expect((await claim(second)).key).toMatch(/^bbx_key_/);
    expect((await gus.ask("GET /api/cloud/account")).body.projects[0]?.keys).toMatchObject([{ name: "My Mac" }]);

    expect((await gus.ask("POST /api/cloud/keys/code", { proof, projectId: other })).error).toBe("NOT_FOUND");
    expect((await gus.ask("POST /api/cloud/keys/code", { proof, name: "\u202e " })).error).toBe("BAD_REQUEST");
    expect((await new Visitor(cloud, "203.0.113.67", "https://evil.example").ask("POST /api/cloud/keys/code", { proof })).error).toBe("SIGN_IN");
    const elsewhere = new Visitor(cloud, "203.0.113.67", "https://evil.example");
    elsewhere.keep(gus.cookie);
    expect((await elsewhere.ask("POST /api/cloud/keys/code", { proof })).error).toBe("NOT_ALLOWED");

    const left = (await gus.ask("POST /api/cloud/keys/code", { proof })).body.code;
    await gus.ask("DELETE /api/cloud/sessions/all");
    expect((await claim(left)).error).toBe("NOT_ALLOWED");
    await gus.enter(mail, "gus@example.com");

    const waiting = (await hal.ask("POST /api/cloud/keys/code", { proof })).body.code;
    await run(closeAccess(cloud.env, (await hal.ask("GET /api/cloud/account")).body.id, 1));
    expect((await claim(waiting)).error).toBe("NOT_ALLOWED");

    await db.prepare("UPDATE sessions SET created_at = created_at - 3600 WHERE account_id = ?").bind(account.id).run();
    expect((await gus.ask("POST /api/cloud/keys/code", { proof })).error).toBe("SIGN_IN_AGAIN");

    const guesses = [];
    for (let turn = 0; turn < 31; turn += 1) guesses.push((await claim("AAAAA-AAAAA", "203.0.113.70")).error);
    expect(guesses).toEqual([...Array.from({ length: 30 }, () => "NOT_ALLOWED"), "TOO_OFTEN"]);
  });

  test("and projects have a fixed number, also when many are made at once", async () => {
    const eve = new Visitor(cloud, "203.0.113.62");
    const project = (await eve.enter(mail, "eve@example.com")).projects[0]?.id ?? "";
    const keys = await Promise.all(
      Array.from({ length: 25 }, (_, i) => eve.ask("POST /api/cloud/projects/:id/keys", { name: `Key ${String(i)}` }, { id: project })),
    );
    expect(keys.filter((answer) => answer.status === 200)).toHaveLength(20);
    const projects = await Promise.all(
      Array.from({ length: 12 }, (_, i) => eve.ask("POST /api/cloud/projects", { name: `Project ${String(i)}` })),
    );
    expect(projects.filter((answer) => answer.status === 200)).toHaveLength(9);
    expect((await eve.ask("POST /api/cloud/projects", { name: "\u202e " })).error).toBe("BAD_REQUEST");
  });

  test("cannot be made and removed without end", async () => {
    const mel = new Visitor(cloud, "203.0.113.66");
    const project = { id: (await mel.enter(mail, "mel@example.com")).projects[0]?.id ?? "" };
    const answers = [];
    for (let turn = 0; turn < 61; turn += 1) {
      const made = await mel.ask("POST /api/cloud/projects/:id/keys", { name: "Again" }, project);
      answers.push(made.error);
      const id = made.body.account?.projects[0]?.keys[0]?.id;
      if (id !== undefined) await mel.ask("DELETE /api/cloud/keys/:id", undefined, { id });
    }
    expect(answers).toEqual([...Array.from({ length: 60 }, () => ""), "TOO_OFTEN"]);
  }, 30_000);

  test("a session ends when the person signs out, and a closed account keeps nothing that opens it", async () => {
    const fay = new Visitor(cloud, "203.0.113.63");
    const second = new Visitor(cloud, "203.0.113.64");
    const account = await fay.enter(mail, "fay@example.com");
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const sent = mail.letters.length;
    const { codeId } = (await second.ask("POST /api/cloud/codes", { email: "fay@example.com" })).body;
    await expect.poll(() => mail.letters.length).toBe(sent + 1);
    second.keep((await second.ask("POST /api/cloud/sessions", { codeId, code: await mail.codeFor("fay@example.com") })).cookie);

    const out = await second.ask("DELETE /api/cloud/sessions");
    expect(out.cookie).toContain("Max-Age=0");
    expect((await second.ask("GET /api/cloud/account")).error).toBe("SIGN_IN");
    expect((await fay.ask("GET /api/cloud/account")).status).toBe(200);

    const project = account.projects[0]?.id ?? "";
    await fay.ask("POST /api/cloud/projects/:id/keys", { name: "Fay's agent" }, { id: project });
    await run(closeAccess(cloud.env, account.id, 1));
    expect((await fay.ask("GET /api/cloud/account")).error).toBe("SIGN_IN");
    const left = await cloud.env.DB.prepare(
      `SELECT accounts.email, projects.name AS project, api_keys.name AS key, api_keys.removed_at AS removed
       FROM accounts JOIN projects ON projects.account_id = accounts.id JOIN api_keys ON api_keys.project_id = projects.id
       WHERE accounts.id = ?`,
    )
      .bind(account.id)
      .first();
    expect(left).toEqual({ email: null, project: "", key: "", removed: 1 });
    expect((await new Visitor(cloud, "203.0.113.65").enter(mail, "fay@example.com")).id).not.toBe(account.id);
  });
});

describe("A passkey", () => {
  test("is added, opens the account, and never works again once it is removed", async () => {
    await setDesk(1);
    await cloud.env.DB.prepare("DELETE FROM tries").run();
    const gil = new Visitor(cloud, "203.0.113.70");
    const account = await gil.enter(mail, "gil@example.com");
    const device = newDevice();
    const challenge = async (visitor: Visitor) => (await visitor.ask("POST /api/cloud/passkeys/challenge")).body.challenge;
    const add = async (visitor: Visitor, body: Readonly<Record<string, string>>) =>
      visitor.ask("POST /api/cloud/passkeys", body as never);
    const use = async (body: Readonly<Record<string, string>>) =>
      new Visitor(cloud, "203.0.113.71").ask("POST /api/cloud/passkeys/sign-in", body as never);

    expect((await gil.ask("POST /api/cloud/passkeys/challenge")).body.rpId).toBe("localhost");
    for (const change of [
      { origin: "https://evil.example" },
      { type: "webauthn.get" },
      { rpId: "evil.example" },
      { flags: 0x41 },
      { flags: 0x05 },
    ]) {
      expect((await add(gil, device.add(await challenge(gil), change))).error, JSON.stringify(change)).toBe("NOT_ALLOWED");
    }
    expect((await add(gil, device.add(await challenge(new Visitor(cloud))))).error).toBe("NOT_ALLOWED");
    const right = device.add(await challenge(gil));
    expect((await add(gil, { ...right, publicKey: Buffer.from("not a key").toString("base64url") })).error).toBe("NOT_ALLOWED");
    expect((await add(gil, right)).error).toBe("NOT_ALLOWED");
    const added = await add(gil, device.add(await challenge(gil)));
    expect(added.body.passkeys).toMatchObject([{ id: device.id, name: "My laptop" }]);

    const nobody = new Visitor(cloud);
    const first = device.sign(await challenge(nobody), 1);
    const entered = await use(first);
    expect(entered.body.id).toBe(account.id);
    expect(entered.cookie).toMatch(/^__Host-bluebox=\S+; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax$/);
    expect((await use(first)).error).toBe("NOT_ALLOWED");
    expect((await use(device.sign(await challenge(nobody), 1))).error).toBe("NOT_ALLOWED");
    expect((await use(device.sign("made-up-challenge", 2))).error).toBe("NOT_ALLOWED");
    expect((await use(device.sign(await challenge(nobody), 3, { flags: 0x01 }))).error).toBe("NOT_ALLOWED");
    expect((await use(device.sign(await challenge(nobody), 3, { origin: "https://evil.example" }))).error).toBe("NOT_ALLOWED");
    const thief = newDevice();
    expect((await use({ ...thief.sign(await challenge(nobody), 9), id: device.id })).error).toBe("NOT_ALLOWED");
    expect((await use(device.sign(await challenge(nobody), 4))).status).toBe(200);

    const hal = new Visitor(cloud, "203.0.113.72");
    await hal.enter(mail, "hal@example.com");
    expect((await hal.ask("DELETE /api/cloud/passkeys/:id", undefined, { id: device.id })).error).toBe("NOT_FOUND");
    expect((await gil.ask("DELETE /api/cloud/passkeys/:id", undefined, { id: device.id })).body.passkeys).toEqual([]);
    expect((await use(device.sign(await challenge(nobody), 5))).error).toBe("NOT_ALLOWED");
    expect((await add(gil, device.add(await challenge(gil)))).error).toBe("BAD_REQUEST");
  });
});

test("A deleted account is gone at once, with its name, email, keys and passkeys, and the same person can start again", async () => {
  await setDesk(1);
  const ivy = new Visitor(cloud, "203.0.113.80");
  const before = await ivy.enter(mail, "ivy@example.com");
  const { key } = (await ivy.ask("POST /api/cloud/projects/:id/keys", { name: "Ivy's robot" }, { id: before.projects[0]?.id ?? "" })).body;
  const { challenge } = (await ivy.ask("POST /api/cloud/passkeys/challenge")).body;
  const added = { ...newDevice().add(challenge), name: "Ivy's laptop" };
  const { passkeys } = (await ivy.ask("POST /api/cloud/passkeys", added as never)).body;
  expect(passkeys).toMatchObject([{ name: "Ivy's laptop" }]);
  const [{ publicKey } = { publicKey: "" }] = (
    await cloud.env.DB.prepare("SELECT public_key AS publicKey FROM passkeys WHERE account_id = ?").bind(before.id).all<{ publicKey: string }>()
  ).results;
  expect(publicKey).not.toBe("");

  const deleted = await ivy.ask("DELETE /api/cloud/account");
  expect(deleted).toMatchObject({ status: 200, body: null });
  expect((await ivy.ask("GET /api/cloud/account")).error).toBe("SIGN_IN");
  for (const table of ["accounts", "sessions", "passkeys", "api_keys", "projects"]) {
    const kept = JSON.stringify((await cloud.env.DB.prepare(`SELECT * FROM ${table}`).all()).results);
    for (const secret of ["ivy@example.com", "Ivy's", publicKey, key]) {
      expect(kept, table).not.toContain(secret);
    }
  }
  const after = await new Visitor(cloud, "203.0.113.80").enter(mail, "ivy@example.com");
  expect(after.id).not.toBe(before.id);
  expect(after).toMatchObject({ passkeys: [], projects: [{ keys: [], links: [] }] });
});

test("Old codes, sessions, challenges and counts are cleared away, and nothing else", async () => {
  const db = cloud.env.DB;
  const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;
  const accounts = await count("accounts");
  await db
    .prepare("INSERT INTO key_codes (code_hash, project_id, name, proof_hash, expires_at) SELECT 'old', id, 'App', 'proof', 1 FROM projects LIMIT 1")
    .run();
  await run(tidyAccess(cloud.env, Math.floor(Date.now() / 1000)));
  expect(await count("key_codes")).toBe(0);
  expect(await count("sessions")).toBeGreaterThan(0);
  await run(tidyAccess(cloud.env, 9_999_999_999));
  for (const table of ["sign_in_codes", "sessions", "passkey_challenges", "tries"]) {
    expect(await count(table), table).toBe(0);
  }
  expect(await count("accounts")).toBe(accounts);
});
