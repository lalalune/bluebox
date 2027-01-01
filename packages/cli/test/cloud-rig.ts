// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CLOUD_LIMITS, CLOUD_REFUSALS, FREE_CALL_HEADER, VOICE_SCRIPT, type RefusalCode } from "@bluebox/core";
import { encodePcm16ToWav } from "@bluebox/voice";
import { saveHostedKey } from "../src/hosted.ts";
import { pause } from "./harness.ts";

export const KEY = "bbx_key_test_only_0123456789abcdef";
export const MY_VOICE = "voice_newest";
const BYTES_A_LETTER = 1_200;
const CLOUD_VOICES = "/api/cloud/voices";
export const ONLY_SPEAKS = "This key can speak with your voices, but not make or change them. Do that on the website, or connect your Mac again.";
export const SENTENCE = "My name is my own, this is my voice, and I agree that Bluebox makes a copy of it. My words are apple, river, garden.";
export const READY_VOICES: readonly FakeVoice[] = [
  { id: "ready_skylar", name: "Skylar", created_at: 0, kind: "ready", line: "Warm and friendly, an American woman" },
  { id: "ready_daniel", name: "Daniel", created_at: 0, kind: "ready", line: "Calm and steady, an American man" },
  { id: "ready_jacqueline", name: "Jacqueline", created_at: 0, kind: "ready", line: "Pleasant and clear, an American woman" },
  { id: "ready_gemma", name: "Gemma", created_at: 0, kind: "ready", line: "Pleasant and calm, a British woman" },
  { id: "ready_archie", name: "Archie", created_at: 0, kind: "ready", line: "Calm and steady, a British man" },
];

export interface FakeVoice {
  readonly id: string;
  readonly name: string;
  readonly created_at: number;
  readonly kind?: "ready" | "own";
  readonly line?: string;
}

export interface CloudAsk {
  readonly route: string;
  readonly at: number;
  readonly line: number;
  readonly text: string;
  readonly method: string;
  readonly mac: string;
  readonly fields: Readonly<Record<string, string>>;
}

export interface Delays {
  readonly ears: number;
  readonly brain: number;
  readonly brainWord: number;
  readonly voice: number;
}

type Refusal = RefusalCode | "BREAK" | "SILENT";

export interface FakeCloud {
  readonly url: string;
  readonly asks: CloudAsk[];
  readonly of: (route: string) => readonly CloudAsk[];
  readonly give: (dataDir: string) => void;
  hearing?: (file: Buffer) => string;
  reply: (heard: string, asked: number) => string;
  question: string;
  note: (talk: string) => string;
  left: number;
  plan: string | null;
  freeCall: { readonly answer: string; readonly tries_left: number } | null;
  readonly reports: boolean[];
  paidUntil: number;
  isEnding: boolean;
  email: string;
  isOwnMac: boolean;
  voicesAllowed: number;
  readonly prompts: string[];
  refuse: (route: string, text: string) => Refusal | undefined;
  delays: Delays;
  voices: readonly FakeVoice[];
  mostAtOnce: () => number;
}

export function toneFor(text: string): Buffer {
  const samples = (text.length * BYTES_A_LETTER) / 2;
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) pcm.writeInt16LE(Math.round(Math.sin(i / 9) * 6_000), i * 2);
  return pcm;
}

async function fieldsOf(body: Buffer, type: string): Promise<Readonly<Record<string, string>>> {
  if (!type.startsWith("multipart/form-data")) return {};
  const form = await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData();
  return Object.fromEntries([...form].flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : [])));
}

function fileOf(body: Buffer): Buffer {
  const start = body.indexOf("\r\n\r\n", body.indexOf('name="file"')) + 4;
  return body.subarray(start, body.indexOf("\r\n--", start));
}

export async function withCloud<A>(run: (cloud: FakeCloud) => Promise<A>): Promise<A> {
  const asks: CloudAsk[] = [];
  const lines = new Map<object, number>();
  let working = 0;
  let mostAtOnce = 0;
  let replies = 0;
  let made = 0;
  const sentences = new Set<string>();

  const answer = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const parts: Buffer[] = [];
    for await (const part of req as AsyncIterable<Buffer>) parts.push(part);
    const body = Buffer.concat(parts);
    const route = req.url ?? "";
    if (!lines.has(req.socket)) lines.set(req.socket, lines.size + 1);
    const method = req.method ?? "GET";
    const isSound = route === "/v1/audio/transcriptions";
    const fields = await fieldsOf(body, req.headers["content-type"] ?? "");
    const isRecording = method === "POST" && route === CLOUD_VOICES;
    const asked = isSound || isRecording || body.length === 0 ? {} : (JSON.parse(body.toString("utf8")) as Record<string, unknown>);
    const messages = (asked.messages ?? []) as readonly { readonly role: string; readonly content: string }[];
    const file = isSound ? fileOf(body) : Buffer.alloc(0);
    const said = cloud.hearing?.(file) ?? (file.subarray(0, 4).toString("latin1") === "RIFF" ? "Hello, who is this?" : file.toString("utf8"));
    const text = isSound ? said : typeof asked.transcript === "string" ? asked.transcript : (messages.at(-1)?.content ?? "");
    const speaker = (asked.voice as { readonly id: string } | undefined)?.id;
    asks.push({ route, at: performance.now(), line: lines.get(req.socket) ?? 0, text, method, mac: String(req.headers[FREE_CALL_HEADER] ?? ""), fields: { ...fields, ...(speaker === undefined ? {} : { voice: speaker }) } });

    const refuse = (code: RefusalCode, message: string = CLOUD_REFUSALS[code].message) => {
      const { status } = CLOUD_REFUSALS[code];
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: code, message }));
    };
    const refusal = req.headers.authorization === `Bearer ${KEY}` ? cloud.refuse(route, text) : "SIGN_IN";
    if (refusal === "SILENT") return;
    if (refusal !== undefined && refusal !== "BREAK") {
      refuse(refusal);
      return;
    }
    const give = (gives: unknown) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(gives));
    };
    if (route === "/v1/voices") {
      give({ data: cloud.voices.map((voice) => ({ kind: "own", ...voice, language: "en", ...(cloud.plan === null && (voice.kind ?? "own") === "own" ? { needs_plan: true } : {}) })) });
      return;
    }
    if (route === "/v1/left") {
      const paid = cloud.plan === null ? { paid_until: null, ending: false } : { paid_until: cloud.paidUntil, ending: cloud.isEnding };
      give({ left_micros: cloud.left, plan: cloud.plan, ...paid, email: cloud.isOwnMac ? cloud.email : null, free_call: cloud.plan === null ? cloud.freeCall : null });
      return;
    }
    if (route === "/v1/free-call/over") {
      cloud.reports.push(asked.reached === true);
      const triesLeft = asked.reached === true ? 0 : (cloud.freeCall?.tries_left ?? 0) - 1;
      cloud.freeCall = { answer: triesLeft > 0 ? "ItIsThere" : "ItIsUsedUp", tries_left: triesLeft };
      give({ used: asked.reached === true, tries_left: triesLeft });
      return;
    }
    if (route.startsWith(CLOUD_VOICES)) {
      const own = cloud.voices.filter(({ kind = "own" }) => kind === "own");
      const [id = "", what = ""] = route.slice(CLOUD_VOICES.length + 1).split("/");
      const isThere = own.some((voice) => voice.id === id);
      const change = (next: readonly FakeVoice[]) => {
        cloud.voices = next;
        const mine = next.filter(({ kind = "own" }) => kind === "own").sort((a, b) => b.created_at - a.created_at);
        give({
          voices: mine.map(({ id: voiceId, name, created_at: createdAt }) => ({ id: voiceId, name, createdAt })),
          allowed: cloud.voicesAllowed,
          mayAdd: mine.length < cloud.voicesAllowed,
          maySpeak: cloud.plan !== null,
        });
      };
      if (!cloud.isOwnMac) refuse("NOT_ALLOWED", ONLY_SPEAKS);
      else if (method === "GET") change(cloud.voices);
      else if (id === "sentence") {
        sentences.add(`sen_${String(sentences.size + 1)}`);
        give({ sentenceId: [...sentences].at(-1), sentence: SENTENCE, page: VOICE_SCRIPT });
      } else if (isRecording) {
        const isSwap = own.some((voice) => voice.id === fields.replaces);
        if (fields.agree !== "yes" || fileOf(body).subarray(0, 4).toString("latin1") !== "RIFF") refuse("BAD_REQUEST");
        else if (!sentences.has(fields.sentenceId ?? "")) refuse("NOT_FOUND");
        else if (!isSwap && own.length >= cloud.voicesAllowed) refuse("NO_PLAN");
        else {
          sentences.delete(fields.sentenceId ?? "");
          made += 1;
          const voice = { id: `voice_made_${String(made)}`, name: fields.name ?? "", created_at: 1_000 + made };
          change([...cloud.voices.filter((one) => one.id !== fields.replaces), voice]);
        }
      } else if (!isThere && !(what === "preview" && cloud.voices.some((voice) => voice.id === id))) refuse("NOT_FOUND");
      else if (method === "DELETE") change(cloud.voices.filter((voice) => voice.id !== id));
      else if (what === "name") change(cloud.voices.map((voice) => (voice.id === id ? { ...voice, name: String(asked.name) } : voice)));
      else {
        res.writeHead(200, { "content-type": "audio/wav" });
        res.end(encodePcm16ToWav(new Int16Array(new Uint8Array(toneFor(id)).buffer), CLOUD_LIMITS.speechSampleRate, 1));
      }
      return;
    }
    if (isSound) {
      await pause(cloud.delays.ears);
      if (refusal === "BREAK") res.destroy();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ text: said }));
      return;
    }
    if (route === "/tts/bytes") {
      await pause(cloud.delays.voice);
      const pcm = toneFor(text);
      res.writeHead(200, { "content-type": "audio/pcm", "x-sample-rate": "24000" });
      for (let at = 0; at < pcm.length && !res.destroyed; at += 7_201) {
        res.write(pcm.subarray(at, at + 7_201));
        await pause(1);
        if (refusal === "BREAK") {
          res.destroy();
          return;
        }
      }
      res.end();
      return;
    }
    if (route !== "/v1/chat/completions") {
      refuse("NOT_FOUND");
      return;
    }
    await pause(cloud.delays.brain);
    const prompt = messages.find(({ role }) => role === "system")?.content ?? "";
    cloud.prompts.push(prompt);
    const isCheck = text.startsWith("Say only");
    const isQuestion = text === "Write the question now.";
    const isNote = prompt.startsWith("You read what was said");
    const isJudge = [prompt, text].some((words) => words.startsWith("An AI phones for a person"));
    if (!isCheck && !isQuestion && !isNote && !isJudge) replies += 1;
    const answered = isCheck ? "ready" : isQuestion ? cloud.question : isNote ? cloud.note(text) : cloud.reply(text, replies);
    const words = answered.split(/(?<=\s)/);
    const chunk = (delta: object, reason: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    for (const word of words) {
      if (res.destroyed) return;
      res.write(chunk({ content: word }, null));
      if (refusal === "BREAK") {
        res.destroy();
        return;
      }
      await pause(cloud.delays.brainWord);
    }
    res.end(`${chunk({}, "stop")}data: [DONE]\n\n`);
  };

  const server = http.createServer((req, res) => {
    working += 1;
    mostAtOnce = Math.max(mostAtOnce, working);
    res.once("close", () => {
      working -= 1;
    });
    void answer(req, res).catch(() => res.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const cloud: FakeCloud = {
    url,
    asks,
    of: (route) => asks.filter((ask) => ask.route === route),
    give: (dataDir) => saveHostedKey(dataDir, { address: url, key: KEY }),
    reply: (_heard, asked) => `Reply ${String(asked)} is here.`,
    question: "Do you have a free table?",
    note: () => "ENDING: nobody could say\nSENTENCE: They did not know.\nPROOF:",
    left: 9_000_000,
    plan: "Starter",
    freeCall: null,
    reports: [],
    paidUntil: 1_900_000_000,
    isEnding: false,
    email: "rose@example.com",
    isOwnMac: true,
    voicesAllowed: 3,
    prompts: [],
    refuse: () => undefined,
    delays: { ears: 0, brain: 0, brainWord: 0, voice: 0 },
    voices: [
      { id: "voice_older", name: "Older me", created_at: 1 },
      { id: MY_VOICE, name: "Me", created_at: 2 },
    ],
    mostAtOnce: () => mostAtOnce,
  };
  try {
    return await run(cloud);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
