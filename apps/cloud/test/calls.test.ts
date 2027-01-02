// spec/core/plans.md, "Story: Call as myself with three minutes free"
import { CLOUD_CALL_OPENING, CLOUD_VOICE_CONSENT, Plans, type CallsView, type DemoAnswerView, type DemoView } from "@bluebox/core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { left } from "../gen/cloud__money.ts";
import { marksOf } from "../src/access/marks.vibe";
import { readWallet, recordPayment } from "../src/money/wallet.vibe";
import { READY_VOICES } from "../src/voices/ready.ts";
import { OWNER_EMAIL, run } from "./cloud.ts";
import { CARTESIA_BYTES, cartesiaVars, startCartesia, type FakeCartesia } from "./fake-cartesia.ts";
import { startMail, type FakeMail } from "./fake-mail.ts";
import { Line, RECORDED_SOUND, recordingOf, startPhone, until, type FakePhone } from "./fake-phone.ts";
import { startOpenCloud, type OpenCloud } from "./home.ts";
import { Visitor } from "./people.ts";
import { whileOnAPlan } from "./shop.ts";
import { makeVoice } from "./voice.ts";

const READY = READY_VOICES.map(({ id, name }) => ({ id, name, own: false, needsPlan: false }));
const PRESET = READY[0]?.id ?? "";
const PRESET_THERE = READY_VOICES[0]?.at.cartesia ?? "";
const PHARMACY = "(415) 555-0134";
const TASK = "Ask whether they have amoxicillin 500 mg in stock.";

let cloud: OpenCloud;
let mail: FakeMail;
let phone: FakePhone;
let cartesia: FakeCartesia;
let owner: Visitor;
let ownerId = "";

beforeAll(async () => {
  [mail, phone, cartesia] = await Promise.all([startMail(), startPhone(), startCartesia()]);
  cloud = await startOpenCloud({ ...phone.vars, ...cartesiaVars(cartesia), CLOUD_MAIL_API: mail.url, CLOUD_MAIL_FROM: "codes@example.com", CLOUD_NEVER_KEY: "a-secret-for-the-never-list-of-this-test" });
  await cloud.env.DB.prepare("UPDATE desk SET stopped = 0, signups_open = 1, speaking_open = 1, listening_open = 1").run();
  owner = new Visitor(cloud, "203.0.113.1", cloud.address);
  ownerId = (await owner.enter(mail, OWNER_EMAIL)).id;
}, 60_000);

afterAll(async () => {
  await cloud.close();
  await Promise.all([mail.close(), phone.close(), cartesia.close()]);
});

const view = async (who = owner): Promise<CallsView> => (await who.ask("GET /api/cloud/calls")).body;
const start = (to: string, voice: string = PRESET, who = owner) => who.ask("POST /api/cloud/calls", { to, task: TASK, voice });
const lastPlaced = () => phone.placed.at(-1) ?? Promise.reject(new Error("No call was placed"));
const spoken = () => cartesia.spoken.map((asked) => ({ voice: (asked.voice as { readonly id: string }).id, words: asked.transcript }));
const copies = () => [...cartesia.voices.keys()];
const moneyLeft = async (accountId: string) => left(await run(readWallet(cloud.env.DB, accountId)));

describe("Hosted calls", () => {
  // spec/cloud/desk.md, "Story: Stop everything with one switch / Hosted calls have a switch of their own, and need speaking and listening"
  test("stay closed until the owner opens them, and go only to ordinary numbers in the United States and Canada", async () => {
    expect(await view()).toMatchObject({ open: false, freeSeconds: Plans.freeCallSeconds, paidSeconds: 0, voices: READY, calls: [] });
    expect((await start(PHARMACY)).error).toBe("NOT_OPEN");
    expect((await owner.ask("POST /api/cloud/desk/switch", { name: "callsOpen", on: true })).body.callsOpen).toBe(true);
    await owner.ask("POST /api/cloud/desk/switch", { name: "listeningOpen", on: false });
    expect([(await view()).open, (await start(PHARMACY)).error]).toEqual([false, "NOT_OPEN"]);
    await owner.ask("POST /api/cloud/desk/switch", { name: "listeningOpen", on: true });
    expect((await owner.ask("GET /api/cloud/offer")).body.prices).toContainEqual({ meter: "CallSeconds", unitPriceMicros: 1500, open: true });
    expect((await view()).open).toBe(true);
    for (const refused of ["911", "+1 900 555 0134", "415-976-0134", "+44 20 7946 0958", "+1 876 555 0134", "the pharmacy", "555-0134"]) {
      expect((await start(refused)).error, refused).toBe("NUMBER_REFUSED");
    }
    expect((await start(PHARMACY, "somebody-else")).error).toBe("NOT_FOUND");
    expect((await owner.ask("POST /api/cloud/desk/never", { number: PHARMACY, on: true })).body.neverCalled.numbers).toBe(1);
    expect(await start("+1 415 555 0134")).toMatchObject({ status: 400, error: "NUMBER_REFUSED" });
    expect((await owner.ask("POST /api/cloud/desk/never", { number: PHARMACY, on: false })).body.neverCalled.numbers).toBe(0);
    expect(phone.placed).toHaveLength(0);
    expect((await view()).calls).toHaveLength(0);
  });

  test("a free call says first that an AI is calling, does the task, reports back and costs nothing, once", async () => {
    const begun = await start(PHARMACY);
    expect(begun.body.calls[0]).toMatchObject({ number: "+14155550134", status: "ringing", voice: PRESET, voiceName: "Skylar", task: TASK });
    expect(begun.body.freeSeconds).toBe(0);
    const placed = await lastPlaced();
    expect(placed).toMatchObject({ to: "+14155550134", from: "+14155550100", timeLimit: Plans.freeCallSeconds });
    expect(placed.statusCallback).toBe(`${cloud.address}/carrier/status/${begun.body.calls[0]?.id ?? ""}`);
    expect(placed).toMatchObject({ recorded: true, recordingCallback: `${cloud.address}/carrier/recording/${begun.body.calls[0]?.id ?? ""}` });
    expect((await start(PHARMACY)).error).toBe("CALL_RUNNING");
    expect(phone.placed).toHaveLength(1);

    const stranger = new Line(placed);
    await stranger.answer("not-the-secret");
    await until(() => (stranger.closed ? true : undefined), "A line with the wrong secret being closed");
    expect(phone.asked).toHaveLength(0);

    phone.moves.push(
      { say: "Do you have amoxicillin 500 milligrams in stock?", done: false, result: "" },
      { say: "Thank you. Goodbye.", done: true, result: "They have it in stock until 6 pm." },
    );
    const line = new Line(placed);
    await line.answer();
    await until(() => (line.sound.length > 0 ? true : undefined), "The first words");
    expect(spoken()[0]).toEqual({ voice: PRESET_THERE, words: `${CLOUD_CALL_OPENING} Do you have amoxicillin 500 milligrams in stock?` });
    expect((await view()).calls[0]?.status).toBe("talking");

    line.hum();
    expect(phone.heard).toHaveLength(0);
    phone.lineSays.push("Yes, we have it until six.");
    line.talk();
    await until(() => (phone.heard.length === 1 ? true : undefined), "The sound reaching the listener");
    expect(phone.heard[0]?.bytes).toBeGreaterThan(25 * 160 * 2);
    await until(() => (line.marks.includes("bye") ? true : undefined), "The goodbye");
    expect(phone.asked[1]).toContain("They: Yes, we have it until six.");
    expect(phone.asked[1]).toContain(TASK);
    await until(() => (phone.ended.includes(placed.sid) ? true : undefined), "Bluebox hanging up");

    expect(await line.end("completed", 95, "a-forged-token")).toBe(403);
    expect((await view()).calls[0]?.status).toBe("talking");
    expect(await line.end("completed", 95)).toBe(204);
    const after = await view();
    expect(after.calls[0]).toMatchObject({ status: "done", seconds: 95, freeSeconds: 95, charged: 0, result: "They have it in stock until 6 pm." });
    expect(after.calls[0]?.turns).toEqual([
      { who: "bluebox", words: `${CLOUD_CALL_OPENING} Do you have amoxicillin 500 milligrams in stock?` },
      { who: "them", words: "Yes, we have it until six." },
      { who: "bluebox", words: "Thank you. Goodbye." },
    ]);
    expect(after.freeSeconds).toBe(Plans.freeCallSeconds - 95);
    expect(await line.end("completed", 500)).toBe(204);
    expect(await view()).toEqual(after);

    const listen = (who: Visitor) => fetch(`${cloud.address}/api/cloud/calls/${after.calls[0]?.id ?? ""}/recording`, { headers: { cookie: who.cookie } });
    expect(after.calls[0]?.recorded).toBe(false);
    expect((await listen(owner)).status).toBe(404);
    expect(await line.recording("a-forged-token")).toBe(403);
    expect((await view()).calls[0]?.recorded).toBe(false);
    expect(await line.recording()).toBe(204);
    expect((await view()).calls[0]?.recorded).toBe(true);
    const sound = await listen(owner);
    expect([sound.status, sound.headers.get("content-type")]).toEqual([200, "audio/mpeg"]);
    expect(new Uint8Array(await sound.arrayBuffer())).toEqual(RECORDED_SOUND);
    const stranger2 = new Visitor(cloud, "203.0.113.7", cloud.address);
    await stranger2.enter(mail, "eve@example.com");
    expect((await listen(stranger2)).status).toBe(404);
    expect(phone.unrecorded).toEqual([]);
  });

  test("a call nobody answers, one the carrier refuses and one the person ends cost nothing", async () => {
    const free = (await view()).freeSeconds;
    await start(PHARMACY);
    const silent = new Line(await lastPlaced());
    expect(await silent.end("no-answer", 0)).toBe(204);
    expect((await view()).calls[0]).toMatchObject({ status: "failed", seconds: 0, charged: 0, result: "Nobody answered. It cost nothing." });
    expect(await silent.recording()).toBe(204);
    expect((await view()).calls[0]?.recorded).toBe(false);
    expect(phone.unrecorded).toEqual([recordingOf((await lastPlaced()).sid)]);

    phone.carrierWorks = false;
    expect((await start(PHARMACY)).error).toBe("PROVIDER_FAILED");
    phone.carrierWorks = true;
    expect((await view()).calls[0]).toMatchObject({ status: "failed", charged: 0 });

    const begun = await start(PHARMACY);
    const ending = await owner.ask("POST /api/cloud/calls/:id/end", undefined, { id: begun.body.calls[0]?.id ?? "" });
    expect(ending.status).toBe(200);
    expect(phone.ended).toContain((await lastPlaced()).sid);
    expect(await new Line(await lastPlaced()).end("completed", 0)).toBe(204);
    expect((await view()).calls[0]).toMatchObject({ status: "done", charged: 0, result: "You ended the call." });
    expect((await view()).freeSeconds).toBe(free);
  });

  test("free seconds are used first, the rest is paid by the second, and a call needs a minute covered", async () => {
    await cloud.env.DB.prepare("UPDATE call_time SET free_left = 30 WHERE account_id = ?").bind(ownerId).run();
    expect((await start(PHARMACY)).error).toBe("NO_CALL_TIME");
    await run(
      recordPayment(cloud.env.DB, ownerId, { id: "pi_1", item: "TopUp10", charged: 1000, returned: 0, disputed: false, readAt: 1 }, Math.floor(Date.now() / 1000)),
    );
    const paid = await moneyLeft(ownerId);
    expect(await view()).toMatchObject({ freeSeconds: 30, paidSeconds: 0 });
    expect((await start(PHARMACY)).error).toBe("NO_CALL_TIME");
    const placed = await whileOnAPlan(cloud, ownerId, "TopUp10", async () => {
      expect((await view()).paidSeconds).toBe(Math.floor(paid / 1500));
      await start(PHARMACY);
      return lastPlaced();
    });
    expect(placed.timeLimit).toBe(Plans.longestCallSeconds);
    expect(await moneyLeft(ownerId)).toBe(paid - Plans.chargeMicros("CallSeconds", Plans.longestCallSeconds - 30));
    expect(await new Line(placed).end("completed", 100)).toBe(204);
    const after = await view();
    expect(after.calls[0]).toMatchObject({ status: "done", seconds: 100, freeSeconds: 30, charged: Plans.callChargeMicros(100, 30) });
    expect(after.calls[0]?.charged).toBe(70 * 1500);
    expect(after.freeSeconds).toBe(0);
    expect(await moneyLeft(ownerId)).toBe(paid - 70 * 1500);
    const cal = new Visitor(cloud, "203.0.113.8", cloud.address);
    const { id: calId } = await cal.enter(mail, "cal@example.com");
    expect(await view(cal)).toMatchObject({ freeSeconds: Plans.freeCallSeconds, paidSeconds: 0 });
    await whileOnAPlan(cloud, calId, "TopUp10", async () => {
      expect(await view(cal)).toMatchObject({ freeSeconds: 0, paidSeconds: 0 });
      expect((await start(PHARMACY, PRESET, cal)).error).toBe("NO_CALL_TIME");
    });
    expect(await view(cal)).toMatchObject({ freeSeconds: Plans.freeCallSeconds, paidSeconds: 0 });
    const { mailMark } = await run(marksOf(cloud.env.DB, calId, undefined));
    await cloud.env.DB.prepare(
      "INSERT INTO free_calls (id, account_id, mail_mark, mac_mark, day, ready_at, line_at, words_at, settled_at, reached) VALUES ('free_cal', ?, ?, 'a-mac', 1, 1, 2, 3, 4, 1)",
    )
      .bind(calId, mailMark)
      .run();
    expect([(await view(cal)).freeSeconds, (await start(PHARMACY, PRESET, cal)).error]).toEqual([0, "NO_CALL_TIME"]);
  });

  // spec/core/plans.md, "Story: Call as myself with three minutes free / A hosted call speaks with one of the account's voices, and a voice is copied in one way only"
  test("a call speaks in the person's own copy only while a plan pays and only for its account, a removed copy says nothing, and the account takes all of it along", async () => {
    expect((await fetch(`${cloud.address}/api/cloud/voice`, { method: "POST", headers: { origin: cloud.address, "x-bluebox": "1", cookie: owner.cookie } })).status).toBe(404);
    const mine = await makeVoice(owner, phone);
    expect(copies()).toHaveLength(1);
    const [there = ""] = copies();
    await cloud.env.DB.prepare("UPDATE call_time SET free_left = 60 WHERE account_id = ?").bind(ownerId).run();
    expect((await view()).voices).toEqual([{ id: mine, name: "Me", own: true, needsPlan: true }, ...READY]);
    expect(await start(PHARMACY, mine)).toMatchObject({ status: 402, error: "NO_PLAN" });

    const ann = new Visitor(cloud, "203.0.113.9", cloud.address);
    await ann.enter(mail, "ann@example.com");
    expect((await view(ann)).voices).toEqual(READY);
    expect((await start(PHARMACY, mine, ann)).error).toBe("NOT_FOUND");
    const placedBefore = phone.placed.length;

    const sounds = await whileOnAPlan(cloud, ownerId, "TopUp10", async () => {
      expect((await view()).voices[0]).toEqual({ id: mine, name: "Me", own: true, needsPlan: false });
      phone.moves.push({ say: "Is the pharmacy open?", done: true, result: "It is open." });
      const begun = await start(PHARMACY, mine);
      expect([begun.error, phone.placed.length]).toEqual(["", placedBefore + 1]);
      expect(begun.body.calls[0]).toMatchObject({ voice: mine, voiceName: "Me" });
      const line = new Line(await lastPlaced());
      await line.answer();
      await until(() => (line.marks.includes("bye") ? true : undefined), "The call in the copied voice");
      expect(spoken().at(-1)).toEqual({ voice: there, words: `${CLOUD_CALL_OPENING} Is the pharmacy open?` });
      expect(await line.end("completed", 20)).toBe(204);
      expect(await line.recording()).toBe(204);

      expect((await start(PHARMACY, mine)).error).toBe("");
      const said = spoken().length;
      expect((await owner.ask("DELETE /api/cloud/voices/:id", undefined, { id: mine })).body.voices).toEqual([]);
      const silent = new Line(await lastPlaced());
      await silent.answer();
      await until(() => (silent.closed ? true : undefined), "The line of a removed voice being closed");
      expect(spoken()).toHaveLength(said);
      expect(await silent.end("completed", 0)).toBe(204);
      expect((await view()).calls[0]).toMatchObject({ voice: mine, voiceName: "Me", seconds: 0, charged: 0 });
      expect((await view()).voices).toEqual(READY);
      expect((await start(PHARMACY, mine)).error).toBe("NOT_FOUND");
      return (await cloud.env.DB.prepare("SELECT recording_id AS id FROM calls WHERE account_id = ? AND recording_id IS NOT NULL").bind(ownerId).all<{ readonly id: string }>()).results.map(({ id }) => id);
    });
    expect(sounds).toContain(recordingOf(phone.placed.at(-2)?.sid ?? ""));
    await until(() => (cartesia.deleted.includes(there) ? true : undefined), "The removed copy being deleted at the voice service");

    expect((await owner.ask("DELETE /api/cloud/account")).status).toBe(200);
    expect(cartesia.deleted).toEqual([there]);
    expect(phone.unrecorded).toEqual(expect.arrayContaining(sounds));
    expect((await cloud.env.DB.prepare("SELECT COUNT(*) AS kept FROM calls WHERE recording_id IS NOT NULL").first())).toEqual({ kept: 0 });
    const rows = await cloud.env.DB.prepare("SELECT (SELECT COUNT(*) FROM voices WHERE removed_at IS NULL) AS voices, (SELECT COUNT(*) FROM call_turns) AS turns, (SELECT COUNT(*) FROM calls WHERE account_id = ? AND (task <> '' OR number <> '' OR voice_name <> '')) AS told").bind(ownerId).first();
    expect(rows).toEqual({ voices: 0, turns: 0, told: 0 });

    const again = new Visitor(cloud, "203.0.113.1", cloud.address);
    await again.enter(mail, OWNER_EMAIL);
    expect((await view(again)).freeSeconds).toBe(0);
    expect((await view(ann)).freeSeconds).toBe(Plans.freeCallSeconds);
  });

  // spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"
  test("a visitor without an account talks with a copy of their own voice for two minutes, and the copy is then deleted", async () => {
    const send = async (path: string, address: string, headers: Readonly<Record<string, string>> = { origin: cloud.address, "x-bluebox": "1" }) => {
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(2_000).fill(3)]), "me.webm");
      const response = await fetch(`${cloud.address}${path}`, { method: "POST", headers: { ...headers, "cf-connecting-ip": address }, body: form });
      return { status: response.status, body: (await response.json()) as Partial<DemoView & DemoAnswerView> & { readonly error?: string } };
    };
    const before = copies();
    const drops = cartesia.deleted.length;
    phone.clipSays = "Hello, this is my voice.";
    expect((await send("/api/cloud/demo", "198.51.100.1", {})).status).toBe(403);
    expect((await send("/api/cloud/demo", "198.51.100.1")).body.error).toBe("NO_CONSENT");
    expect(copies()).toEqual(before);

    phone.clipSays = CLOUD_VOICE_CONSENT;
    const made = await send("/api/cloud/demo", "198.51.100.1");
    expect(made.status).toBe(200);
    expect(made.body.secondsLeft).toBe(Plans.demoSeconds);
    expect(made.body.said).toBe("Hey, what's up? Does this sound alright?");
    expect(Buffer.from(made.body.sound ?? "", "base64").subarray(0, 4).toString("latin1")).toBe("RIFF");
    expect(copies()).toHaveLength(before.length + 1);
    const id = made.body.id ?? "";
    const trialVoice = copies().find((copy) => !before.includes(copy)) ?? "";

    phone.clipSays = "Do I really sound like this?";
    phone.copySays.push("You do. This is a copy of your voice.");
    const first = await send(`/api/cloud/demo/${id}/say`, "198.51.100.1");
    expect(first.body).toMatchObject({ heard: "Do I really sound like this?", said: "You do. This is a copy of your voice." });
    expect(spoken().at(-1)).toEqual({ voice: trialVoice, words: "You do. This is a copy of your voice." });
    const sound = Buffer.from(first.body.sound ?? "", "base64");
    expect([sound.subarray(0, 4).toString("latin1"), sound.byteLength > CARTESIA_BYTES]).toEqual(["RIFF", true]);
    expect(first.body.secondsLeft).toBeGreaterThan(Plans.demoSeconds - 30);
    phone.clipSays = "Say it again.";
    await send(`/api/cloud/demo/${id}/say`, "198.51.100.1");
    expect(phone.asked.at(-1)).toBe("Do I really sound like this? | You do. This is a copy of your voice. | Say it again.");
    expect((await send("/api/cloud/demo/demo_unknown/say", "198.51.100.1")).body.error).toBe("DEMO_OVER");
    const bea = new Visitor(cloud, "203.0.113.20", cloud.address);
    await bea.enter(mail, "bea@example.com");
    expect((await start(PHARMACY, trialVoice, bea)).error).toBe("NOT_FOUND");
    expect((await view(bea)).voices).toEqual(READY);

    await cloud.env.DB.prepare("UPDATE voice_demos SET made_at = made_at - ? WHERE id = ?").bind(Plans.demoSeconds, id).run();
    const late = await send(`/api/cloud/demo/${id}/say`, "198.51.100.1");
    expect([late.status, late.body.error]).toEqual([410, "DEMO_OVER"]);
    expect(cartesia.deleted.slice(drops)).toEqual([trialVoice]);
    expect(await cloud.env.DB.prepare("SELECT COUNT(*) AS held FROM voice_demos").first()).toEqual({ held: 0 });

    phone.clipSays = CLOUD_VOICE_CONSENT;
    for (let more = 1; more < Plans.demosPerVisitorEachDay; more += 1) expect((await send("/api/cloud/demo", "198.51.100.1")).status).toBe(200);
    expect((await send("/api/cloud/demo", "198.51.100.1")).body.error).toBe("TOO_OFTEN");
    expect((await send("/api/cloud/demo", "198.51.100.2")).status).toBe(200);
    await cloud.env.DB.prepare("UPDATE desk SET calls_open = 0").run();
    expect((await send("/api/cloud/demo", "198.51.100.3")).body.error).toBe("NOT_OPEN");
  });
});
