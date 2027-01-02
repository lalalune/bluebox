import type { Plans, RefusalBody, VoicesView } from "@bluebox/core";
import { recordPayment } from "../src/money/wallet.vibe";
import { say, type Format } from "../src/speech/speak.vibe";
import { writeWav } from "../src/speech/wav.vibe";
import { ownVoice } from "../src/voices/voices.vibe";
import { PUBLIC_URL, run, type RunningCloud } from "./cloud.ts";
import type { FakeSpeech } from "./fake-speech.ts";
import type { Visitor } from "./people.ts";

const EDGE = "----edge";

export const TALK = "And so my fellow citizens I would like to talk about the new roads that we will build in this part of the country next year.";

export function formOf(file: Uint8Array | undefined, fields: Readonly<Record<string, string>>): Uint8Array {
  const field = (name: string, extra: string) => `--${EDGE}\r\nContent-Disposition: form-data; name="${name}"${extra}\r\n\r\n`;
  return Buffer.concat([
    ...Object.entries(fields).map(([name, value]) => Buffer.from(`${field(name, "")}${value}\r\n`)),
    ...(file === undefined ? [] : [Buffer.from(field("file", '; filename="a.wav"')), file, Buffer.from("\r\n")]),
    Buffer.from(`--${EDGE}--\r\n`),
  ]);
}

export const FORM = { "content-type": `multipart/form-data; boundary=${EDGE}` } as const;

export function recording(seconds: number, loud = 6_000, rate = 16_000): Uint8Array<ArrayBuffer> {
  const wave = Int16Array.from({ length: seconds * rate }, (_, at) => Math.round(loud * Math.sin(at / 9)));
  return writeWav({ rate, channels: 1, samples: new Uint8Array(wave.buffer) });
}

const waveOf = (frames: number, at: (frame: number) => number) => Int16Array.from({ length: frames }, (_, frame) => Math.round(at(frame)));

export function twoChannels(seconds: number, rate = 16_000): Uint8Array<ArrayBuffer> {
  const wave = waveOf(seconds * rate * 2, (at) => (at % 2 === 0 ? 6_000 : 1_000) * Math.sin((at >> 1) / 9 + ((at >> 1) / rate) ** 2));
  return writeWav({ rate, channels: 2, samples: new Uint8Array(wave.buffer) });
}

export function loudThenQuiet(loud: number, quiet: number, rate = 16_000): Uint8Array<ArrayBuffer> {
  const wave = waveOf((loud + quiet) * rate, (at) => (at < loud * rate ? 6_000 : 10) * Math.sin(at / 9));
  return writeWav({ rate, channels: 1, samples: new Uint8Array(wave.buffer) });
}

export interface CopyAnswer {
  readonly status: number;
  readonly view: VoicesView;
  readonly refused: Partial<RefusalBody>;
}

export async function sendCopy(
  who: Visitor,
  fields: Readonly<Record<string, string>>,
  file: Uint8Array | undefined = recording(12),
): Promise<CopyAnswer> {
  const response = await who.send("/api/cloud/voices", formOf(file, { name: "Me", agree: "yes", ...fields }), FORM);
  const body = await response.json();
  return { status: response.status, view: body as VoicesView, refused: body as Partial<RefusalBody> };
}

export async function wasted(cloud: RunningCloud, accountId: string): Promise<number> {
  const row = await cloud.env.DB.prepare("SELECT today FROM waste WHERE account_id = ?").bind(accountId).first<{ readonly today: number }>();
  return row?.today ?? 0;
}

export async function makeVoice(who: Visitor, speech: Pick<FakeSpeech, "hear">, name = "Me"): Promise<string> {
  const { sentenceId, sentence, page } = (await who.ask("POST /api/cloud/voices/sentence")).body;
  speech.hear([sentence, ...page].join(" "));
  const { view, refused } = await sendCopy(who, { sentenceId, name });
  speech.hear("Hello from the file.");
  const made = view.voices?.find((voice) => voice.name === name);
  if (made === undefined) throw new Error(`No voice was made: ${JSON.stringify(refused)}`);
  return made.id;
}

export async function sayDirectly(
  cloud: RunningCloud,
  accountId: string,
  voiceId: string,
  format: Format,
  text = "Hello",
  leaves = new AbortController().signal,
): Promise<Response> {
  const voice = await run(ownVoice(cloud.env.DB, accountId, voiceId));
  if (voice === null) throw new Error("There is no such voice");
  const request = new Request(PUBLIC_URL, { signal: leaves });
  const asked = { request, env: cloud.env, now: Math.floor(Date.now() / 1000), later: (work: Promise<unknown>) => void work };
  return run(say(asked, { accountId, projectId: null }, [voice], text, format));
}

export async function givePlan(cloud: RunningCloud, accountId: string, item: Plans.Item, paidUntil = 4_000_000_000): Promise<void> {
  await cloud.env.DB.prepare(
    `INSERT INTO plans (account_id, item, subscription_id, paid_until, as_of) VALUES (?1, ?2, 'sub_' || ?1, ?3, 1)
     ON CONFLICT (account_id) DO UPDATE SET item = excluded.item, paid_until = excluded.paid_until`,
  )
    .bind(accountId, item, paidUntil)
    .run();
}

export async function giveMoney(cloud: RunningCloud, accountId: string): Promise<void> {
  const facts = { id: `pi_${accountId}`, item: "TopUp10", charged: 1_000, returned: 0, disputed: false, readAt: 1 } as const;
  await run(recordPayment(cloud.env.DB, accountId, facts, Math.floor(Date.now() / 1000)));
}
