// spec/cloud/voices.md, "Story: Speak with my own copied voice"
import type { Driver, Options } from "../../gen/cloud__voices.conformance.ts";
import type { Event } from "../../gen/cloud__voices.ts";
import { askSentence, copyVoice, deleteLostCopies, deleteRemovedVoices, deleteVoicesOfHeld, endOldVoices, removeVoice } from "../../src/voices/voices.vibe";
import { setWallet } from "../../src/money/wallet.vibe";
import { addAccount, codeOf, run, startCloud } from "../cloud.ts";
import { startSpeech, voiceVars } from "../fake-speech.ts";
import { givePlan, recording } from "../voice.ts";

const START = 1_800_000_000;
const ALWAYS = START * 2;

const speech = await startSpeech();
const cloud = await startCloud(voiceVars(speech));
const db = cloud.env.DB;
await db.prepare("UPDATE desk SET speaking_open = 1").run();

const accounts = new Set<string>();
const sentences = new Map<string, { readonly id: string; readonly sentence: string }>();
const voices = new Map<string, string>();
const lost = new Map<string, string>();
let round = 0;
let clock = 1;

async function accountOf(name: string): Promise<string> {
  const id = `acc_${String(round)}_${name}`;
  if (!accounts.has(id)) {
    accounts.add(id);
    await addAccount(cloud.env, id, `${id}@example.com`);
  }
  return id;
}

async function onlyFor(voiceId: string, work: () => Promise<void>): Promise<void> {
  const others = "UPDATE voices SET removed_at = ? WHERE id <> ? AND removed_at IS ?";
  await db.prepare(others).bind(-1, voiceId, null).run();
  await work();
  await db.prepare(others).bind(null, voiceId, -1).run();
}

async function askForCopy(event: Extract<Event, { readonly type: "copyVoice" | "loseCopy" }>, now: number): Promise<string> {
  const accountId = await accountOf(event.account);
  const { id, sentence } = sentences.get(event.sentenceId) ?? { id: event.sentenceId, sentence: "" };
  await db.prepare("DELETE FROM tries").run();
  await givePlan(cloud, accountId, event.allowed === 1 ? "Starter" : "Creator", ALWAYS);
  speech.hear(event.heard ? sentence : "nothing");
  speech.feel(event.type === "loseCopy" ? "loses the answer" : "well");
  const replaces = voices.get(event.replacedId) ?? "";
  const answer = await codeOf(
    copyVoice({ env: cloud.env, now, later: () => undefined }, accountId, {
      file: recording(12, 6_000, 8_000),
      fields: { sentenceId: id, name: event.voiceId, agree: event.agreed ? "yes" : "no", replaces },
    }),
  );
  speech.feel("well");
  return answer;
}

async function newestIn(table: "voices" | "voice_copies"): Promise<string> {
  return (await db.prepare(`SELECT id FROM ${table} ORDER BY rowid DESC`).first<{ readonly id: string }>())?.id ?? "";
}

async function stateOf(voiceId: string): Promise<"VoiceLive" | "VoiceRemoved" | "VoiceGone" | undefined> {
  const row = await db
    .prepare("SELECT removed_at AS removedAt, provider_gone_at AS goneAt FROM voices WHERE id = ?")
    .bind(voiceId)
    .first<{ readonly removedAt: number | null; readonly goneAt: number | null }>();
  if (row === null) return undefined;
  if (row.removedAt === null) return "VoiceLive";
  return row.goneAt === null ? "VoiceRemoved" : "VoiceGone";
}

export const driver: Driver = {
  reset() {
    round += 1;
    clock = 1;
    sentences.clear();
    voices.clear();
    lost.clear();
  },
  async dispatch(_key, event) {
    const now = START + clock;
    switch (event.type) {
      case "advanceClock":
        if (event.nextClock <= clock) return "refused";
        clock = event.nextClock;
        return "accepted";
      case "askSentence": {
        if (event.sentenceId === "" || event.account === "" || sentences.has(event.sentenceId)) return "refused";
        const { sentenceId, sentence, page } = await run(askSentence(db, await accountOf(event.account), now));
        sentences.set(event.sentenceId, { id: sentenceId, sentence: [sentence, ...page].join(" ") });
        return "accepted";
      }
      case "copyVoice": {
        if (event.voiceId === "" || voices.has(event.voiceId) || lost.has(event.voiceId)) return "refused";
        if ((await askForCopy(event, now)) !== "done") return "refused";
        voices.set(event.voiceId, await newestIn("voices"));
        return "accepted";
      }
      case "loseCopy": {
        if (event.voiceId === "" || voices.has(event.voiceId) || lost.has(event.voiceId)) return "refused";
        if ((await askForCopy(event, now)) !== "PROVIDER_FAILED") return "refused";
        lost.set(event.voiceId, await newestIn("voice_copies"));
        return "accepted";
      }
      case "forgetLostCopy": {
        const id = lost.get(event.voiceId);
        if (id === undefined) return "refused";
        const others = "UPDATE voice_copies SET asked_at = asked_at + ? WHERE id <> ?";
        await db.prepare(others).bind(ALWAYS, id).run();
        await run(deleteLostCopies(cloud.env, now + 3_600));
        await db.prepare(others).bind(-ALWAYS, id).run();
        const left = await db.prepare("SELECT 1 FROM voice_copies WHERE id = ?").bind(id).first();
        if (left !== null) return "refused";
        lost.delete(event.voiceId);
        return "accepted";
      }
      case "removeVoice": {
        const voiceId = voices.get(event.voiceId) ?? "voi_none";
        return (await codeOf(removeVoice(db, await accountOf(event.account), voiceId, now))) === "done" ? "accepted" : "refused";
      }
      case "deleteForOwner": {
        const voiceId = voices.get(event.voiceId) ?? "voi_none";
        const row = await db.prepare("SELECT account_id AS accountId FROM voices WHERE id = ?").bind(voiceId).first<{ readonly accountId: string }>();
        if (row === null) return "refused";
        const live = (await stateOf(voiceId)) === "VoiceLive";
        await run(setWallet(db, row.accountId, { type: event.isHeld ? "freeze" : "unfreeze" }, now));
        await onlyFor(voiceId, async () => {
          await codeOf(deleteVoicesOfHeld(db, `${row.accountId}@example.com`, now));
        });
        await run(setWallet(db, row.accountId, { type: "unfreeze" }, now));
        return live && (await stateOf(voiceId)) === "VoiceRemoved" ? "accepted" : "refused";
      }
      case "confirmGone": {
        const voiceId = voices.get(event.voiceId) ?? "voi_none";
        const waiting = (await stateOf(voiceId)) === "VoiceRemoved";
        const others = "UPDATE voices SET provider_gone_at = ? WHERE id <> ? AND removed_at IS NOT NULL AND provider_gone_at IS ?";
        await db.prepare(others).bind(-1, voiceId, null).run();
        await run(deleteRemovedVoices(cloud.env, now));
        await db.prepare(others).bind(null, voiceId, -1).run();
        return waiting && (await stateOf(voiceId)) === "VoiceGone" ? "accepted" : "refused";
      }
      case "expireVoice": {
        const voiceId = voices.get(event.voiceId) ?? "voi_none";
        const row = await db.prepare("SELECT account_id AS accountId FROM voices WHERE id = ?").bind(voiceId).first<{ readonly accountId: string }>();
        if (row !== null) await givePlan(cloud, row.accountId, "Starter", event.paidUntil === 0 ? 0 : START + event.paidUntil);
        const live = (await stateOf(voiceId)) === "VoiceLive";
        await onlyFor(voiceId, () => run(endOldVoices(db, now)));
        return live && (await stateOf(voiceId)) === "VoiceRemoved" ? "accepted" : "refused";
      }
    }
  },
  async observe() {
    const nameOf = (accountId: string) => accountId.split("_")[2] ?? "";
    const { results: asked } = await db
      .prepare("SELECT id, account_id AS accountId, expires_at AS expiresAt, used_at AS usedAt FROM voice_sentences ORDER BY rowid")
      .all<{ readonly id: string; readonly accountId: string; readonly expiresAt: number; readonly usedAt: number | null }>();
    const { results: waiting } = await db.prepare("SELECT id FROM voice_copies").all<{ readonly id: string }>();
    const { results: made } = await db
      .prepare("SELECT id, account_id AS accountId, sentence_id AS sentenceId, created_at AS createdAt FROM voices")
      .all<{ readonly id: string; readonly accountId: string; readonly sentenceId: string; readonly createdAt: number }>();
    const seenSentences = [...sentences].flatMap(([name, { id }]) =>
      asked
        .filter((row) => row.id === id)
        .map((row) => [name, { account: nameOf(row.accountId), expiresAt: row.expiresAt - START, used: row.usedAt !== null }] as const),
    );
    const seenVoices = await Promise.all(
      [...voices].map(async ([name, id]) => {
        const row = made.find((each) => each.id === id);
        const sentenceId = [...sentences].find(([, sentence]) => sentence.id === row?.sentenceId)?.[0] ?? "";
        const status = (await stateOf(id)) ?? "VoiceGone";
        return [name, { account: nameOf(row?.accountId ?? ""), sentenceId, createdAt: (row?.createdAt ?? 0) - START, status }] as const;
      }),
    );
    return {
      clock,
      sentenceIds: seenSentences.map(([name]) => name),
      sentences: Object.fromEntries(seenSentences),
      newest: Object.fromEntries(
        asked.flatMap(({ id, accountId }) => {
          const name = [...sentences].find(([, sentence]) => sentence.id === id)?.[0];
          return name === undefined ? [] : [[nameOf(accountId), name] as const];
        }),
      ),
      voiceIds: seenVoices.map(([name]) => name),
      voices: Object.fromEntries(seenVoices),
      lost: [...lost].filter(([, id]) => waiting.some((row) => row.id === id)).map(([name]) => name),
    };
  },
};

export const options: Options = { keys: ["ann"], walks: 6, steps: 20 };
