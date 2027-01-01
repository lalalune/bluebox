import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { PRICES } from "./providers.mjs";
import { CALLER, LIMITS, READY_VOICES, TASK, inCents, inMs } from "./report.mjs";
import { PHONE_RATE, SENTENCES, join, quiet, readFilmVoice, wordsOf } from "./sound.mjs";
import { Problem } from "./terminal.mjs";

const LEAST_ANSWERS = 2;
const PAUSE_BEFORE_ANSWER_MS = 380;
const CALL = ["dentist-office", "dentist-monday", "dentist-nine-forty", "dentist-floss", "dentist-never"];

export async function pretendCall({ say, report, program, meter, room, result, door }) {
  const { note, check, checkTimes } = report;
  say("\n4. One whole call, without a phone: our film dentist talks, Bluebox answers");
  const { askInOneBreath, GENERAL_QUESTION, openHostedCall } = program.call;
  const { answerWhetherItIsAnAi, callPrompt } = program.words;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-first-test-"));
  const before = meter.now();
  const line = [];
  const gaps = [];
  const history = [];
  const rate = program.core.CLOUD_LIMITS.speechSampleRate;
  const theySay = (samples, words) => {
    line.push(samples);
    result.talk.push({ who: "Dentist", words });
  };
  const itSays = (pcm, words, gapMs) => {
    line.push(quiet(PAUSE_BEFORE_ANSWER_MS + (gapMs ?? 0)), room.overThePhone(pcm, rate));
    result.talk.push({ who: "Bluebox", words, ...(gapMs === undefined ? {} : { gapMs }) });
    history.push({ role: "assistant", content: words });
    say(`  Bluebox${gapMs === undefined ? "" : ` (after ${inMs(gapMs)})`}: ${words}`);
  };
  const { BLUEBOX_CLOUD: cloudBefore, BLUEBOX_KEY: keyBefore } = process.env;
  let hosted;
  try {
    Object.assign(process.env, { BLUEBOX_CLOUD: door.address, BLUEBOX_KEY: door.pass });
    hosted = await openHostedCall({ dataDir: folder, voiceId: READY_VOICES[0].id, callerName: CALLER, begin: (service) => askInOneBreath(service, CALLER, TASK), goodbyes: [] });
    const { first } = hosted;
    const opened = meter.since(before);
    const onceOnly = opened.letters - Array.from(first.words).length;
    let opening;
    for (const [turn, name] of CALL.entries()) {
      const samples = readFilmVoice(name);
      const wav = room.forTheEars(samples);
      const startedAt = performance.now();
      const heard = await hosted.hear(wav);
      theySay(samples, SENTENCES.find(({ file }) => file === name).says);
      say(`  Dentist: ${heard}`);
      history.push({ role: "user", content: heard });
      const parts = [];
      let firstAt;
      const queue = program.queue.createSpeechQueue();
      const speak = (text) =>
        queue(
          (onSound) => hosted.say(text, onSound),
          () => ({
            sound: (pcm) => {
              firstAt ??= performance.now();
              parts.push(pcm);
            },
            end: () => undefined,
          }),
        );
      if (turn === 0) {
        await speak(first.words);
        opening = new Uint8Array(Buffer.concat(parts));
        itSays(opening, first.words);
        continue;
      }
      const itIsAnAi = answerWhetherItIsAnAi(first, heard);
      const speaking = itIsAnAi === "" ? [] : [speak(itIsAnAi)];
      const reply = await hosted.answer(callPrompt(first, TASK), history.slice(-12), (sentence) => speaking.push(speak(sentence)));
      await Promise.all(speaking);
      if (firstAt !== undefined) {
        gaps.push(firstAt - startedAt);
        itSays(new Uint8Array(Buffer.concat(parts)), `${itIsAnAi} ${reply.spoken}`.trim(), firstAt - startedAt);
      }
      if (reply.endCall) break;
    }
    const talked = meter.since(before);
    if (gaps.length < LEAST_ANSWERS) throw new Problem(`Bluebox answered only ${String(gaps.length)} times and then stopped talking. Read the talk above and tell the builder.`);

    check("Call", "Its first words say that it is an AI and for whom it calls", `"${first.words}"`, `"${program.core.aiSentence(CALLER)} ..."`, first.words.startsWith(program.core.aiSentence(CALLER)));
    check("Call", "It wrote a real question for this task", first.asks && !first.words.endsWith(GENERAL_QUESTION) ? "yes" : "no, only a general one", "yes", first.asks && !first.words.endsWith(GENERAL_QUESTION));
    const across = await hosted.hear(room.forTheEars(room.overThePhone(opening, rate)));
    const understood = wordsOf(across);
    check("Call", "The AI sentence can be understood on a telephone line", `"${across}"`, `with the words AI and ${CALLER}`, understood.includes("ai") && understood.includes(CALLER.toLowerCase()));
    checkTimes("Call", "Time from their last word to its first sound", gaps, LIMITS.gap);
    note(`On the Mac ${String(PAUSE_BEFORE_ANSWER_MS)} ms come on top, until it is sure that they have finished.`);

    const samples = join(...line);
    const seconds = samples.length / PHONE_RATE;
    const seen = { ...talked, letters: talked.letters - onceOnly };
    const parts = meter.partsOf(seen);
    const sumOf = (name) => parts.reduce((sum, part) => sum + part[name], 0);
    const [cost, price] = [sumOf("cost"), sumOf("price")];
    result.money = { seconds, cost, price, parts, costAMinute: (cost * 60) / seconds, priceAMinute: (price * 60) / seconds, once: onceOnly * PRICES.letter, used: seen };
    for (const { name, cost: costs, price: takes } of [{ name: "The whole call", cost, price }, ...parts]) {
      check("Money", `${name}: what it costs us, and what we take`, `${inCents(costs)}, ${inCents(takes)}`, `we take at least ${inCents(costs * LIMITS.priceOverCost)}`, takes >= costs * LIMITS.priceOverCost);
    }
    note(`For one minute: it costs us ${inCents(result.money.costAMinute)}, we take ${inCents(result.money.priceAMinute)}. Fixed lines of a voice cost ${inCents(result.money.once)} once and are kept.`);
    result.call = room.toFile(samples, PHONE_RATE);
  } catch (cause) {
    throw cause instanceof Problem ? cause : new Problem(`The call broke off. ${door.trouble() || String(cause?.message ?? "")}`.trim());
  } finally {
    for (const [name, value] of Object.entries({ BLUEBOX_CLOUD: cloudBefore, BLUEBOX_KEY: keyBefore })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    hosted?.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
