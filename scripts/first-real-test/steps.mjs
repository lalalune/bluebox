import fs from "node:fs";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";
import { pretendCall } from "./pretend-call.mjs";
import { whoseKeyIsThis } from "./providers.mjs";
import { CALLER, LIMITS, READY_VOICES, TASK, TRIES, createReport, inMs, middleOf } from "./report.mjs";
import { SENTENCES, quiet, quietBefore, readFilmVoice, wordsOf, wrongWords } from "./sound.mjs";
import { Problem } from "./terminal.mjs";

const COPY_NAME = "Bluebox first test, delete me";
const MOST_ANSWER_TOKENS = 600;
const MOST_COPY_MS = 30_000;
const SHORTEST_CLIP_MS = 8_000;
const LONGEST_CLIP_MS = 90_000;
const THREE_TIMES = 3;
const BEFORE_ANOTHER_LOOK_MS = 2_000;
const SAID = [
  "Hi, it is me. How is your day going?",
  "One moment, please. I will write that down.",
  "Yes, Tuesday at nine forty works. Thank you.",
  "I do not know that. I will ask and call back.",
  "That was all. Have a good day, and goodbye.",
];
const LAST_WORDS = [
  "Nobody wants Monday. Let me look.",
  "I have Tuesday at nine forty.",
  "Is this for a new patient?",
  "Hold on. Which day did you say?",
  "Okay. Can you give me a phone number?",
];

export function createSteps({ terminal, program, providers, meter, room, result }) {
  const { say, ask, askHidden, askYes } = terminal;
  const report = createReport({ terminal, program, room, result });
  const { note, check, leaveOut, guarded, many, checkTimes, checkSound, keepSound } = report;

  const askKey = async (who, question, isOptional = false) => {
    for (let tries = 0; tries < THREE_TIMES; tries += 1) {
      const key = await askHidden(question);
      if (key === "" && isOptional) return "";
      const whose = whoseKeyIsThis(key);
      if (whose.id !== "" && whose.id !== who) say(`  That is a key of ${whose.name}. It was sent nowhere.`);
      else if (providers.isTaken(key)) say("  That is the key from before. Copy the new one first. It was sent nowhere.");
      else if (!/^[\x21-\x7e]{20,300}$/.test(key) || (who === "cartesia" && whose.id !== who)) say(`  That is not a whole key${who === "cartesia" ? ". A Cartesia key starts with sk_car_" : ""}. It was sent nowhere.`);
      else {
        terminal.keep(key);
        providers.useKey(who, key);
        return key;
      }
    }
    throw new Problem("No key came that fits. Nothing was sent. Start again when you have it.");
  };
  const readClip = async () => {
    for (let tries = 0; tries < THREE_TIMES; tries += 1) {
      const given = await ask("  Drag the file of your voice into this window and press Return. Only Return leaves this out:");
      if (given === "") return undefined;
      const file = given.replace(/^(['"])(.*)\1$/, "$2").replace(/\\(.)/g, "$1").replace(/^~(?=\/)/, os.homedir());
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        say("  There is no such file.");
        continue;
      }
      const clip = new Uint8Array(fs.readFileSync(file));
      const sound = clip.byteLength > program.core.CLOUD_LIMITS.speechFileBytes ? undefined : program.wav.readWav(clip);
      const ms = sound === undefined ? 0 : program.wav.millisOf(sound);
      if (sound === undefined) say(`  This is not a WAV file that fits. Make one with: afconvert -f WAVE -d LEI16@24000 -c 1 "${file}" ~/Desktop/voice.wav`);
      else if (ms < SHORTEST_CLIP_MS || ms > LONGEST_CLIP_MS) say(`  It lasts ${String(Math.round(ms / 1_000))} seconds. It should last 8 to 90.`);
      else return clip;
    }
    return undefined;
  };

  const sweep = async () => (await providers.deleteVoicesNamed(COPY_NAME)) === 0 || (await providers.deleteVoicesNamed(COPY_NAME)) === 0;

  const copyAndDelete = async () => {
    say("\n  Now a copy of a voice. It is deleted again right after.");
    const clip = await readClip();
    if (clip === undefined) {
      note("No voice was copied. Do that before the first customer copies one.");
      return;
    }
    if (!(await askYes("  Is this your own voice, and are you 18 or older?"))) {
      note("No voice was copied, because only your own voice may be copied.");
      return;
    }
    if (!(await askYes("  Is training on your data switched off at Cartesia (play.cartesia.ai/privacy/data-controls)?"))) {
      throw new Problem("Switch it off first, because it works only for what comes after. Then start again. Nothing of your voice was sent.");
    }
    const startedAt = performance.now();
    let id = "";
    let isGone = false;
    try {
      const copy = await guarded("cartesia", "Copying the voice", () => providers.copyVoice(clip, COPY_NAME));
      id = copy.replace(/^cartesia:/, "");
      const tookMs = performance.now() - startedAt;
      check("Voice", "Time to copy your voice", inMs(tookMs), inMs(MOST_COPY_MS), tookMs <= MOST_COPY_MS);
      const text = program.core.VOICE_PREVIEW;
      const { pcm } = await guarded("cartesia", "Speaking with the copy", () => providers.speak(copy, text));
      keepSound("The copy of your voice", text, pcm);
    } finally {
      for (let tries = 0; tries < THREE_TIMES && !isGone; tries += 1) {
        if (tries > 0) await wait(BEFORE_ANOTHER_LOOK_MS);
        isGone = await sweep().catch(() => false);
      }
      if (!isGone) result.leftBehind = COPY_NAME;
    }
    if (!isGone) throw new Problem(`The copy could not be deleted. Delete it by hand on play.cartesia.ai under Voices. Its name is "${COPY_NAME}".`);
    const still = await guarded("cartesia", "Looking if the copy is gone", () => providers.findVoice(id));
    check("Voice", "The copy is deleted at Cartesia", still === undefined ? "yes" : "no", "yes", still === undefined);
  };

  const voice = async () => {
    say("\n1. The voice (Cartesia)");
    await askKey("cartesia", "  Paste your Cartesia key and press Return");
    const count = await guarded("cartesia", "Listing the voices", providers.countVoices);
    check("Voice", "Cartesia takes the key and lists its voices", String(count), "at least 1", count > 0);
    if (!(await guarded("cartesia", "Looking for a copy that an earlier test left behind", sweep))) throw new Problem(`An earlier test left a copy behind that cannot be deleted. Delete it by hand on play.cartesia.ai under Voices. Its name is "${COPY_NAME}".`);
    for (const ready of READY_VOICES) {
      const found = await guarded("cartesia", `Looking for ${ready.name}`, () => providers.findVoice(ready.id));
      if (found === undefined || found.status === "archived") throw new Problem(`The ready voice ${ready.name} is not there any more. Tell the builder to pick another one.`);
      const text = `${program.core.aiSentence(CALLER)} Could ${CALLER} get a cleaning next week?`;
      const { pcm } = await guarded("cartesia", `Speaking as ${ready.name}`, () => providers.speak(`cartesia:${ready.id}`, text));
      keepSound(`${ready.name} (${ready.about})`, text, pcm);
    }
    check("Voice", "Three ready voices are there and speak", READY_VOICES.map(({ name }) => name).join(", "), "three", true);

    const spoken = await many("cartesia", "One sentence", (at) => providers.speak(`cartesia:${READY_VOICES[0].id}`, SAID[at % SAID.length]));
    for (const [at, { pcm }] of spoken.entries()) checkSound(SAID[at % SAID.length], pcm);
    checkTimes("Voice", "Time to the first sound", spoken.map(({ firstMs }) => firstMs), LIMITS.voice);
    const rate = program.core.CLOUD_LIMITS.speechSampleRate;
    note(`Silence at the start of its sound: ${inMs(middleOf(spoken.map(({ pcm }) => quietBefore(room.samplesOf(pcm), rate))).middle)}. The other side waits that much longer.`);
    await copyAndDelete();
  };

  const tryBrain = async (kind, name) => {
    const first = program.words.openWith(CALLER, `Could ${CALLER} get a cleaning next week, not on Monday?`);
    const system = { role: "system", content: program.words.callPrompt(first, TASK) };
    const { bytesOf } = program.paper;
    const { tokensCharged, tokensSetAside } = program.rules;
    const thoughts = await many(kind, `One answer from ${name}`, async (at) => {
      const messages = [system, { role: "user", content: "Dentist's office." }, { role: "assistant", content: first.words }, { role: "user", content: LAST_WORDS[at % LAST_WORDS.length] }];
      const said = await providers.think(kind, { messages, answerTokens: MOST_ANSWER_TOKENS, wishes: { temperature: 0.7 } });
      const count = (said.tokens?.asked ?? 0) + (said.tokens?.answered ?? 0);
      const isWhole = said.words !== "" && said.reason !== undefined;
      return { ...said, isWhole, count, setAside: tokensSetAside(bytesOf(messages), MOST_ANSWER_TOKENS), paid: tokensCharged(isWhole ? "WholeAnswer" : "WordsBrokeOff", true, count, 0, tokensSetAside(bytesOf(messages), MOST_ANSWER_TOKENS)) };
    });
    const paid = thoughts.filter((said) => said.paid > 0).length;
    const whole = thoughts.filter((said) => said.isWhole).length;
    check(name, "Whole answers, with an end", `${String(whole)} of ${String(TRIES)}`, "all of them", whole === TRIES);
    check(name, "Answers that say at the end how many tokens they used, so that we are paid", `${String(paid)} of ${String(TRIES)}`, "all of them", paid === TRIES);
    const over = thoughts.filter((said) => said.count > said.setAside).length;
    check(name, "Answers that used more than Bluebox had set aside", String(over), "none", over === 0);
    checkTimes(name, "Time to the first word", thoughts.map(({ firstMs }) => firstMs), LIMITS.brain);
    note(`${name}, for example: "${thoughts.find(({ words }) => words !== "")?.words ?? ""}"`);
    return { kind, name, canBeUsed: whole === TRIES && paid === TRIES && over === 0 };
  };

  const askAccount = async () => {
    for (let tries = 0; tries < THREE_TIMES; tries += 1) {
      const account = await ask("  Your Cloudflare account ID (Workers AI, Use REST API). It may be seen:");
      if (/^[0-9a-f]{32}$/i.test(account)) {
        providers.useAccount(account.toLowerCase());
        return;
      }
      const whose = whoseKeyIsThis(account);
      if (whose.id !== "") {
        terminal.keep(account);
        throw new Problem(`That was a key of ${whose.name}, and it stood here for everybody to see. It was sent nowhere. If somebody saw your screen, make a new one. Then start again.`);
      }
      say("  It has 32 signs, only 0 to 9 and a to f.");
    }
    throw new Problem("No account ID came that fits. Start again when you have it.");
  };

  const tryCerebras = async () => {
    const key = await askKey("cerebras", "  Paste your Cerebras key and press Return. Only Return leaves it out", true);
    if (key === "") {
      note("Cerebras was left out. Then the brain is the spare one at Cloudflare, which is slower.");
      return undefined;
    }
    try {
      return await tryBrain("cerebras", "Cerebras");
    } catch (cause) {
      say(`  ${cause.message}`);
      if (!(await askYes("  Go on with the spare brain at Cloudflare alone?"))) throw cause;
      leaveOut("Cerebras");
      note(`Cerebras is left out. ${cause.message}`);
      return undefined;
    }
  };

  const brain = async () => {
    say("\n2. The brain (Cerebras, and Cloudflare as the spare)");
    const main = await tryCerebras();
    await askAccount();
    await askKey("cloudflare", "  Paste your Cloudflare token for Workers AI and press Return");
    const brains = [...(main === undefined ? [] : [main]), await tryBrain("cloudflare", "Cloudflare")];
    const picked = brains.find(({ canBeUsed }) => canBeUsed);
    if (picked === undefined) {
      throw new Problem(`${brains.map(({ name }) => name).join(" and ")} did not give a whole answer with its number of tokens each time. Without that number Bluebox charges nothing, and you would pay for every call yourself. Do not open. Tell the builder.`);
    }
    for (const other of brains) if (other !== picked) leaveOut(other.name);
    result.brain = picked;
    say(`  Bluebox uses ${picked.name} from here on. Publish with --brain ${picked.kind}.`);
  };

  const ears = async () => {
    say("\n3. The ears (at Cloudflare), with the voices of our films on a telephone line");
    const times = [];
    let [wrong, all, missed] = [0, 0, 0];
    for (const { file, says, must } of SENTENCES) {
      const wav = room.forTheEars(readFilmVoice(file));
      const startedAt = performance.now();
      const heard = await guarded("cloudflare", `Listening to "${says}"`, () => providers.hear(wav));
      times.push(performance.now() - startedAt);
      const words = wordsOf(heard);
      const mistakes = wrongWords(says, heard);
      const lacks = must.filter((word) => !words.includes(word));
      wrong += mistakes;
      all += wordsOf(says).length;
      missed += lacks.length;
      result.heard.push({ says, heard, isRight: mistakes === 0, isBadLine: file.startsWith("bad-line") });
      say(`  ${mistakes === 0 && lacks.length === 0 ? "ok  " : "hm  "} said "${says}", heard "${heard}"`);
    }
    const right = Math.round((100 * (all - wrong)) / all);
    check("Ears", "Words heard right", `${String(right)} of 100`, `${String(LIMITS.rightWords)} of 100`, right >= LIMITS.rightWords);
    check("Ears", "Important words and numbers that were missed", String(missed), "none", missed === 0);
    checkTimes("Ears", "Time for one sentence", times, LIMITS.ears);
    const nothing = await guarded("cloudflare", "Listening to a quiet line", () => providers.hear(room.forTheEars(quiet(1_500))));
    note(nothing === "" ? "On a quiet line the ears write nothing. Good." : `On a quiet line the ears write "${nothing}", although nobody spoke. Bluebox must never answer that.`);
  };

  return { voice, brain, ears, call: (door) => pretendCall({ say, report, program, meter, room, result, door }) };
}
