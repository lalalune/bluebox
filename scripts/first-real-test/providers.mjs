import { Buffer } from "node:buffer";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { URL, URLSearchParams, pathToFileURL } from "node:url";
import { Problem } from "./terminal.mjs";

const CARTESIA_VERSION = "2026-08-14";
const { AbortSignal } = globalThis;
const LANGUAGE = "en";
const ANSWER_MS = 20_000;
const MOST_PAGES = 50;
const MICROS_A_DOLLAR = 1_000_000;
export const PRICES = {
  letter: 45,
  askedToken: 0.35,
  answeredToken: 0.75,
  earsMinute: { "@cf/openai/whisper-large-v3-turbo": 513 },
};
export const PRICES_READ_ON = "December 30 and 31, 2026";
export const PLACES = { cartesia: "https://api.cartesia.ai", cloudflare: "https://api.cloudflare.com", cerebras: "https://api.cerebras.ai" };

const NAMES = { cartesia: "Cartesia", cloudflare: "Cloudflare", cerebras: "Cerebras" };
const KEY_LOOKS = [
  [/^sk_car_/, "cartesia", "Cartesia"],
  [/^csk-/, "cerebras", "Cerebras"],
  [/^(?:sk|rk|pk|whsec)_/, "stripe", "Stripe"],
  [/^sk-/, "another", "another service"],
  [/^bbx_/, "bluebox", "Bluebox"],
];
const WHY = {
  cartesia: {
    401: "Cartesia does not take this key. Copy the whole key again, or make a new one on play.cartesia.ai under API Keys.",
    402: "Cartesia wants a paid plan or more credits for this. Look on play.cartesia.ai under Billing.",
    403: "Cartesia does not allow this with your plan. Copying a voice needs a paid plan, from $5 a month.",
    404: "Cartesia does not know this voice.",
    429: "The letters of your Cartesia plan are used up. Switch on extra use on play.cartesia.ai under Billing, then start again.",
  },
  cloudflare: {
    401: "Cloudflare does not take this token. Make one in the dashboard: Workers AI, Use REST API, Create a Workers AI API Token.",
    402: "Cloudflare wants the Workers Paid plan for this, $5 a month.",
    403: "Cloudflare does not let this token use Workers AI in this account. Check the account ID, and make the token under Workers AI, Use REST API.",
    404: "Cloudflare does not know this account ID or this model. Copy the account ID again: Workers AI, Use REST API.",
    429: "Cloudflare is full right now, or the free amount of today is used up. With the Workers Paid plan it goes on.",
  },
  cerebras: {
    401: "Cerebras does not take this key. Make a new one on cloud.cerebras.ai under API Keys.",
    402: "Cerebras wants credits for this. Buy some on cloud.cerebras.ai under Billing.",
    403: "Cerebras does not allow this with your account.",
    404: "Cerebras does not offer this model to your account.",
    429: "Cerebras stopped us, because the free trial allows only 5 questions a minute. That is not enough for one call. Buy credits on cloud.cerebras.ai, or use Cloudflare.",
  },
};

class Trouble extends Error {
  constructor(status) {
    super(`answered ${String(status)}`);
    this.status = status;
  }
}

export function whoseKeyIsThis(key) {
  const [, id, name] = KEY_LOOKS.find(([look]) => look.test(key)) ?? [undefined, "", ""];
  return { id, name };
}

export function inPlainWords(who, cause) {
  if (cause instanceof AggregateError) return inPlainWords(who, cause.errors.find(({ status }) => status !== undefined) ?? cause.errors[0]);
  if (cause instanceof Problem) return cause.message;
  const name = NAMES[who];
  const said = cause instanceof Error ? cause.message : "";
  if (cause?.constructor?.name === "VoiceServiceIsFull") return "Cartesia has too many texts at the same moment. Is another program using this account? Wait a minute, then start again.";
  const status = Number(cause?.status ?? /answered (\d{3})$/.exec(said)?.[1] ?? 0);
  if (WHY[who][status] !== undefined) return WHY[who][status];
  if (status >= 500) return `${name} has trouble right now (${String(status)}). Nothing is wrong on your side. Try again later.`;
  if (status > 0) return `${name} did not understand what Bluebox asked (${String(status)}). This is ours to repair: tell the builder "${name}, ${String(status)}".`;
  if (cause?.name === "TimeoutError" || cause?.name === "AbortError") return `${name} did not answer in time. Check your internet and your VPN, then start again.`;
  if (/gave no answer/.test(said)) return `${name} answered in a way that Bluebox does not know. This is ours to repair: tell the builder "${name}, no answer".`;
  if (/broke off/.test(said)) return `${name} broke off in the middle of an answer. Start again. If it happens twice, tell the builder.`;
  return `${name} could not be reached. Check your internet and your VPN, then start again.`;
}

export async function loadProgram(root) {
  const cloud = (name) => import(pathToFileURL(path.join(root, "apps/cloud/dist", name)).href);
  const home = (name) => import(pathToFileURL(path.join(root, "packages/cli/src", name)).href);
  try {
    const [voice, brain, ears, model, paper, wav, rules, hosted, call, words, line, queue, core, sound] = await Promise.all([
      cloud("src/speech/voice-service.js"),
      cloud("src/brain/brain-service.js"),
      cloud("src/speech/ears.js"),
      cloud("src/speech/model.js"),
      cloud("src/brain/paper.js"),
      cloud("src/speech/wav.js"),
      cloud("gen/cloud__brain.js"),
      home("hosted.ts"),
      home("hosted-call.ts"),
      home("first-words.ts"),
      home("hold/line-sound.ts"),
      home("speech-queue.ts"),
      import(pathToFileURL(path.join(root, "packages/core/dist/src/index.js")).href),
      import(pathToFileURL(path.join(root, "packages/voice/dist/src/index.js")).href),
    ]);
    return { voice, brain, ears, model, paper, wav, rules, hosted, call, words, line, queue, core, sound };
  } catch (cause) {
    throw new Problem(`Bluebox is not built in this folder yet. Run "pnpm install" and "pnpm build" here, then start again.\n(${String(cause?.message).split("\n")[0]})`);
  }
}

export function createMeter({ Plans }) {
  const used = { letters: 0, heardSeconds: 0, earsMicros: 0, askedTokens: 0, answeredTokens: 0 };
  let most = MICROS_A_DOLLAR;
  const partsOf = (part) => [
    { name: "Voice", cost: part.letters * PRICES.letter, price: Plans.chargeMicros("SpokenLetters", part.letters) },
    {
      name: "Brain",
      cost: part.askedTokens * PRICES.askedToken + part.answeredTokens * PRICES.answeredToken,
      price: Plans.chargeMicros("ThoughtTokens", part.askedTokens + part.answeredTokens),
    },
    { name: "Ears", cost: part.earsMicros, price: Plans.chargeMicros("HeardSeconds", part.heardSeconds) },
  ];
  const costOf = (part) => partsOf(part).reduce((sum, { cost }) => sum + cost, 0);
  const add = (part) => {
    for (const [name, count] of Object.entries(part)) used[name] += count;
    if (costOf(used) > most) throw new Problem(`This already cost ${(costOf(used) / MICROS_A_DOLLAR).toFixed(2)} dollars, more than planned. Bluebox stopped, so that nothing runs away.`);
  };
  return {
    costOf,
    partsOf,
    allow: (dollars) => {
      most = costOf(used) + dollars * MICROS_A_DOLLAR;
    },
    letters: (text) => add({ letters: Array.from(text).length }),
    heard: (startedSeconds) => add({ heardSeconds: startedSeconds }),
    listened: (name, seconds) => add({ earsMicros: (seconds * (PRICES.earsMinute[name] ?? 0)) / 60 }),
    tokens: ({ asked, answered }) => add({ askedTokens: asked, answeredTokens: answered }),
    now: () => ({ ...used }),
    since: (before) => Object.fromEntries(Object.entries(used).map(([name, count]) => [name, count - before[name]])),
  };
}

export function createProviders({ program, places, meter, stopped }) {
  const { voice, brain, ears, wav } = program;
  const keys = new Map();
  let account = "";
  const within = (ms) => AbortSignal.any([stopped, AbortSignal.timeout(ms)]);
  const send = globalThis.fetch;
  globalThis.fetch = (address, options = {}) => {
    const { origin } = new URL(String(address));
    const key = keys.get(origin);
    if (key === undefined || new globalThis.Headers(options.headers).get("authorization") !== `Bearer ${key}`) {
      return Promise.reject(new Problem(`Bluebox wanted to send something to ${origin} without the key for it. That was stopped. Tell the builder.`));
    }
    return send(address, { ...options, redirect: "manual" });
  };

  const askCartesia = async (route, signal = within(ANSWER_MS)) => {
    const answer = await globalThis.fetch(`${places.cartesia}${route}`, {
      headers: { authorization: `Bearer ${keys.get(places.cartesia)}`, "cartesia-version": CARTESIA_VERSION },
      signal,
    });
    if (!answer.ok) throw new Trouble(answer.status);
    return answer.json();
  };
  const run = async (name, input, options) => {
    const { audio, ...wishes } = input;
    const isRaw = typeof audio === "object";
    const sound = isRaw ? new Uint8Array(await new globalThis.Response(audio.body).arrayBuffer()) : new Uint8Array(Buffer.from(audio ?? "", "base64"));
    const asked = isRaw ? `?${new URLSearchParams(Object.entries(wishes).map(([wish, value]) => [wish, String(value)])).toString()}` : "";
    const answer = await globalThis.fetch(`${places.cloudflare}/client/v4/accounts/${account}/ai/run/${name}${asked}`, {
      method: "POST",
      headers: { authorization: `Bearer ${keys.get(places.cloudflare)}`, "content-type": isRaw ? audio.contentType : "application/json" },
      body: isRaw ? sound : JSON.stringify(input),
      signal: options?.signal ?? within(ANSWER_MS),
    });
    if (!answer.ok) throw new Trouble(answer.status);
    if (sound.byteLength > 0) meter.listened(name, wav.millisOf(wav.readWav(sound)) / 1_000);
    return (answer.headers.get("content-type") ?? "").includes("application/json") ? (await answer.json()).result : answer.body;
  };
  const env = (kind) => ({
    CLOUD_VOICE_KIND: "cartesia",
    CLOUD_VOICE_API: places.cartesia,
    CLOUD_VOICE_KEY: keys.get(places.cartesia),
    CLOUD_SPEECH_API: "",
    CLOUD_EARS_KIND: "",
    CLOUD_BRAIN_KIND: kind,
    CLOUD_BRAIN_API: `${places.cerebras}/v1`,
    CLOUD_BRAIN_KEY: keys.get(places.cerebras),
    AI: { run },
  });

  return {
    useKey: (who, key) => keys.set(places[who], key),
    isTaken: (key) => [...keys.values()].includes(key),
    useAccount: (id) => {
      account = id;
    },
    findVoice: async (id) => (await askCartesia(`/voices?limit=10&q=${encodeURIComponent(id)}`)).data.find((one) => one.id === id),
    countVoices: async () => {
      let count = 0;
      let after = "";
      for (let pages = 0; pages < MOST_PAGES; pages += 1) {
        const page = await askCartesia(`/voices?limit=100${after === "" ? "" : `&starting_after=${encodeURIComponent(after)}`}`);
        count += page.data.length;
        after = page.next_page ?? page.data.at(-1)?.id ?? "";
        if (!page.has_more || after === "") break;
      }
      return count;
    },
    copyVoice: (clip, name) => voice.makeCopy(env(""), { planned: voice.planCopy(env(""), name), clip, name, language: LANGUAGE }, within(60_000)),
    deleteVoicesNamed: async (name) => {
      const { data } = await askCartesia(`/voices?limit=100&is_owner=true&q=${encodeURIComponent(name)}`, AbortSignal.timeout(ANSWER_MS));
      const copies = data.filter((one) => one.is_owner === true && one.name === name);
      for (const { id } of copies) await voice.deleteCopy(env(""), `cartesia:${id}`);
      return copies.length;
    },
    speak: async (copy, text, onSound = () => undefined) => {
      const startedAt = performance.now();
      const parts = [];
      let firstMs;
      const sound = await voice.startSound(env(""), { voice: copy, text, language: LANGUAGE }, within(ANSWER_MS));
      try {
        for (let part = await sound.next(); part !== undefined; part = await sound.next()) {
          if (part.byteLength === 0) continue;
          firstMs ??= performance.now() - startedAt;
          parts.push(part);
          onSound(part);
        }
      } finally {
        sound.stop();
      }
      meter.letters(text);
      return { pcm: new Uint8Array(Buffer.concat(parts)), firstMs: firstMs ?? Infinity, wholeMs: performance.now() - startedAt };
    },
    think: async (kind, question, onWords = () => undefined) => {
      const startedAt = performance.now();
      const said = { words: "", reason: undefined, tokens: undefined, firstMs: Infinity };
      const thought = await brain.startThought(env(kind), question, within(ANSWER_MS));
      try {
        for (let piece = await thought.next(); piece !== undefined; piece = await thought.next()) {
          if (piece.words !== "") {
            if (said.words === "") said.firstMs = performance.now() - startedAt;
            onWords(piece.words, said.words === "");
          }
          said.words += piece.words;
          said.reason = piece.reason ?? said.reason;
          said.tokens = piece.tokens ?? said.tokens;
        }
      } finally {
        thought.stop();
      }
      if (said.tokens !== undefined) meter.tokens(said.tokens);
      return said;
    },
    hear: async (file, language = LANGUAGE) => {
      const sound = wav.readWav(file);
      if (sound === undefined) throw new Problem("Bluebox made a sound file that it cannot read itself. Tell the builder.");
      const words = await ears.hearPiece(env(""), sound, language, within(ANSWER_MS));
      meter.heard(wav.secondsOf(sound));
      return words;
    },
  };
}
