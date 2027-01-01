// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { Effect } from "effect";
import { expect, test } from "vitest";
import { openWith, sayOnlyWhoItIs } from "../src/first-words.ts";
import type { HostedCall } from "../src/hosted-call.ts";
import { HostedTrouble } from "../src/hosted.ts";
import type { LiveNews } from "../src/live-ears.ts";
import { holdLiveConversation, type LiveConversation, type LiveLineEvent } from "../src/live-mac.ts";
import { pause } from "./harness.ts";
import { TALKERS, holdTune, madeSpeech } from "./hold-sounds.ts";

const LINE_RATE = 8000;
const PIECE = 800;
const SOUND_RATE = 24_000;
const FIRST = openWith("Rose", "Do you have a table for four on Friday at seven?");
const HELLO = "Hello, this is Anna. How can I help you?";
const OFFER = "I could do seven thirty.";
const LONG = "That works for Rose, and she would like a table by the window for all of them.";
const TIME = 90_000;

interface Order {
  readonly type: string;
  readonly id?: string;
  readonly text?: string;
  readonly pcm?: string;
}

function pretendMacCall(answer: (heard: string, asked: number) => readonly string[]) {
  const orders: (Order & { readonly at: number })[] = [];
  const shown: string[] = [];
  const asks: { readonly heard: string; readonly at: number }[] = [];
  const pieces: string[] = [];
  let news: LiveNews | undefined;
  let heardSamples = 0;
  let restCount = 0;
  let isOver = false;
  let hungUp = 0;
  let unspoken = 0;
  let isSaid = false;
  let onTheLine: Int16Array = new Int16Array(0);
  let playing: { readonly id: string; isWhole: boolean; ms: number }[] = [];

  const hosted: HostedCall = {
    address: "http://127.0.0.1",
    voiceId: "voice",
    first: FIRST,
    say: async (text, onSound) => {
      await pause(20);
      onSound(new Uint8Array(Math.round(text.length * 0.045 * SOUND_RATE) * 2).fill(30));
    },
    hear: () => Promise.resolve(pieces.shift() ?? ""),
    hearLive: (_, tell) => {
      news = tell;
      return {
        hear: (sound) => {
          heardSamples += sound.length;
        },
        rest: () => {
          restCount += 1;
        },
        close: () => undefined,
      };
    },
    think: (_, __, onText) => {
      onText("[WAIT]");
      return Promise.resolve();
    },
    answer: async (_, history, onSentence) => {
      const heard = history.at(-1)?.content ?? "";
      asks.push({ heard, at: performance.now() });
      await pause(60);
      const spoken = answer(heard, asks.length);
      for (const sentence of spoken) onSentence(sentence);
      return { spoken: spoken.join(" "), endCall: false, latencyMs: 60 };
    },
    close: () => undefined,
  };

  const take = (event: LiveLineEvent) => call.take(event);
  const play = async () => {
    while (!isOver) {
      const [speech] = playing;
      if (speech === undefined || speech.ms === 0) {
        await pause(5);
        continue;
      }
      take({ type: "sounding", id: speech.id });
      const until = performance.now() + speech.ms;
      while (playing[0] === speech && (performance.now() < until || !speech.isWhole)) await pause(5);
      if (playing[0] !== speech) continue;
      playing = playing.slice(1);
      take({ type: "spoke", id: speech.id });
    }
  };

  const send = (message: Readonly<Record<string, unknown>>) => {
    const order = message as unknown as Order;
    orders.push({ ...order, at: performance.now() });
    const { type, id = "", pcm = "" } = order;
    const speech = playing.find((one) => one.id === id);
    if (type === "speak") playing.push({ id, isWhole: false, ms: 0 });
    if (type === "sound" && speech !== undefined) speech.ms += (Buffer.from(pcm, "base64").length / 2 / SOUND_RATE) * 1000;
    if (type === "said" && speech !== undefined) speech.isWhole = true;
    if (type !== "hush") return;
    const gone = playing;
    playing = [];
    void pause(5).then(() => {
      for (const one of gone) take({ type: "unsaid", id: one.id });
    });
  };

  const nothing = () => Effect.void;
  const call = holdLiveConversation({
    store: { recordCallTurn: nothing, noteOnCall: nothing } as unknown as LiveConversation["store"],
    options: { objective: "Book a table for four on Friday at seven.", outputDevice: "none" },
    ctx: { json: false, io: { writeOut: (text: string) => shown.push(text.trim()), writeErr: (text: string) => shown.push(text.trim()) } } as unknown as LiveConversation["ctx"],
    callId: "call-1",
    brain: { kind: "hosted", label: "Bluebox", baseUrl: "", model: "" },
    hosted,
    relayHub: { activeAgentCount: () => Effect.succeed(0) } as unknown as LiveConversation["relayHub"],
    first: FIRST,
    speech: {
      goodbye: {
        isSaid: () => isSaid,
        say: () => {
          isSaid = true;
          hungUp += 1;
        },
        spoken: () => {
          unspoken -= 1;
        },
      },
      recordTurn: () => undefined,
      speak: (text) => {
        unspoken += 1;
        return call.bridge.speak(text);
      },
    },
    isOver: () => isOver,
    send,
    onEnding: (outcome) => shown.push(`ENDING ${outcome}`),
    stopNow: () => undefined,
  });

  const feed = async () => {
    let sentUntil = performance.now();
    while (!isOver) {
      while (performance.now() >= sentUntil) {
        const sound = Float32Array.from({ length: PIECE }, (_, i) => ((onTheLine[i] ?? 0) + (i % 5) - 2) / 32_768);
        onTheLine = onTheLine.slice(PIECE);
        take({ type: "line", rate: LINE_RATE, sound: Buffer.from(sound.buffer).toString("base64") });
        sentUntil += 100;
      }
      await pause(5);
    }
  };

  const until = async (isTrue: () => boolean, ms = 8000) => {
    const end = performance.now() + ms;
    while (!isTrue() && performance.now() < end) await pause(10);
    expect(isTrue(), shown.join("\n")).toBe(true);
  };

  const makeSound = async (sound: Int16Array) => {
    onTheLine = sound;
    await pause((sound.length / LINE_RATE) * 1000);
  };

  const talk = async (words: string, hasLiveEars = true) => {
    const sound = madeSpeech(words, TALKERS.desk.made);
    onTheLine = sound;
    await pause(300);
    if (hasLiveEars) news?.onBegan();
    await pause((sound.length / LINE_RATE) * 1000 - 100);
    if (hasLiveEars) news?.onDraft(words);
    await pause(150);
    const saidAt = performance.now();
    if (hasLiveEars) news?.onSaid(words);
    return saidAt;
  };

  call.pickedUp();
  void feed();
  void play();
  return {
    call,
    shown,
    asks,
    orders,
    pieces,
    talk,
    makeSound,
    until,
    news: () => news,
    spoken: () => orders.filter(({ type }) => type === "speak").map(({ text }) => text),
    speaks: (text: string) => orders.find((order) => order.type === "speak" && order.text === text),
    heardSamples: () => heardSamples,
    restCount: () => restCount,
    isPlaying: () => playing.some(({ ms }) => ms > 0),
    hungUp: () => hungUp,
    unspoken: () => unspoken,
    end: () => {
      isOver = true;
    },
  };
}

async function opened(answer: Parameters<typeof pretendMacCall>[0]) {
  const mac = pretendMacCall(answer);
  await mac.talk(HELLO);
  await mac.until(() => mac.call.hasBegun());
  return mac;
}

test('on the Mac line the brain starts on the draft, the answer is said when they are done, and what the keeper brings later is not answered again (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
  const mac = await opened(() => ["Seven thirty works.", "Could you book it?"]);
  try {
    expect(mac.spoken()).toEqual([FIRST.words]);
    const saidAt = await mac.talk(OFFER);
    await mac.until(() => mac.spoken().length === 3);
    expect(mac.asks).toHaveLength(1);
    expect(mac.asks[0]?.at).toBeLessThan(saidAt);
    expect(mac.speaks("Seven thirty works.")?.at).toBeGreaterThanOrEqual(saidAt);
    await mac.until(() => !mac.isPlaying());
    await pause(1800);
    expect(mac.asks).toHaveLength(1);
    expect(mac.shown.filter((line) => line.startsWith("[CALLER]"))).toEqual([`[CALLER] ${HELLO}`, `[CALLER] ${OFFER}`]);
  } finally {
    mac.end();
  }
}, TIME);

test('the ears hear them while Bluebox speaks, so they get through (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
  const mac = await opened((heard) => (heard.endsWith(OFFER) ? [LONG] : ["For four people."]));
  try {
    await mac.talk(OFFER);
    await mac.until(() => mac.isPlaying());
    await pause(1300);
    const before = mac.heardSamples();
    await mac.talk("Sorry, for how many people was that again?");
    expect(mac.heardSamples() - before).toBeGreaterThan(16_000);
    expect(mac.orders.some(({ type }) => type === "hush")).toBe(true);
    await mac.until(() => mac.spoken().at(-1) === "For four people.");
    expect(mac.shown.some((line) => /^\[AI\] That works.*…$/.test(line))).toBe(true);
  } finally {
    mac.end();
  }
}, TIME);

test('when the live ears are gone the keeper hears pieces, and they are answered by the same rules (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
  const mac = await opened(() => ["Seven thirty works."]);
  try {
    mac.news()?.onGone(new HostedTrouble("NO_ANSWER", "The live ears do not answer."), new Int16Array(0));
    mac.pieces.push(OFFER);
    await mac.talk(OFFER, false);
    await mac.until(() => mac.spoken().includes("Seven thirty works."));
    expect(mac.asks.map(({ heard }) => heard)).toEqual([OFFER]);
    expect(mac.hungUp()).toBe(0);
  } finally {
    mac.end();
  }
}, TIME);

test('on hold it is silent, and whoever comes back hears the AI sentence first (spec/call/quick.md, "Story: Answer at once, and only when they are done")', async () => {
  const mac = await opened((heard) => (heard.endsWith("One moment, please.") ? ["Sure, I'll wait."] : ["Do you have the table?"]));
  try {
    await mac.talk("One moment, please.");
    await mac.until(() => mac.spoken().includes("Sure, I'll wait."));
    await mac.until(() => !mac.isPlaying());
    await mac.makeSound(holdTune(12));
    expect(mac.shown).toContain("[LINE] On hold");
    expect(mac.spoken()).toHaveLength(2);
    await pause(1200);
    await mac.talk("Hello, this is Marco. How can I help you?");
    await mac.until(() => mac.spoken().includes("Do you have the table?"));
    expect(mac.spoken().slice(2)).toEqual([sayOnlyWhoItIs("Rose").words, "Do you have the table?"]);
  } finally {
    mac.end();
  }
}, TIME);
