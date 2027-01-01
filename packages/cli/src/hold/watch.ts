// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { MS_A_STEP, createSoundSteps, type SoundStep } from "./sound.ts";

export type Heard = "quiet" | "music" | "voice" | "ringing" | "gone";

export interface Piece {
  readonly fromStep: number;
  readonly toStep: number;
  readonly isMusic: boolean;
}

export interface LineWatch {
  readonly push: (sound: Int16Array) => void;
  readonly forget: () => void;
  readonly loudnessOf: (fromStep: number, toStep: number) => number | undefined;
  readonly hasWordsAsLoudAs: (loudness: number, fromStep: number, toStep: number) => boolean;
  readonly withoutThemMs: (loudness: number) => number;
  readonly theyTalkedOver: (fromStep: number, toStep: number) => void;
  readonly forgetTheVoice: () => void;
  readonly heard: () => Heard;
  readonly steps: () => number;
  readonly quietMs: () => number;
  readonly silentMs: () => number;
  readonly hasBeat: () => boolean;
  readonly beepedAtStep: () => number;
  readonly withoutMusicMs: () => number;
  readonly voiceSince: () => number | undefined;
}

const steps = (ms: number) => Math.round(ms / MS_A_STEP);

const LOWEST_FLOOR = -80;
const FLOOR_RISE = 0.03;
const SOFTEST_VOICE = -60;
const SOFTEST_MUSIC = -58;
const VOICE_OVER_FLOOR = 5;
const VOICED = 0.5;
const HELD_IN_A_VOICE = 0.15;
const HELD_IN_MUSIC = 0.2;
const VOICE_STEPS_TO_START = 5;
const START_WITHIN = steps(200);
const BEFORE_THE_VOICE = steps(200);
const GAP = steps(380);
const LONGEST_PIECE = steps(8000);
const MUSIC_LOOK = steps(2000);
const MUSIC_SHARE = 0.2;
const MUSIC_IS_OVER = steps(700);
const VOICE_AFTER_MUSIC = steps(300);
const SURELY_A_VOICE = steps(400);
const VOICES_BEHIND_MUSIC = 8;
const STEPS_BEFORE_THE_CUT = 4;
const LAST_OF_THE_MUSIC = steps(2500);
const HELD_SHARE_OF_A_VOICE = 0.1;
const BEDS_DISTANCE = 10;
const BED_UNDER_A_VOICE = 12;
const LEAST_BED_UNDER_A_VOICE = 2;
const BED_IS_GONE = 8;
const NOTHING_BEHIND = 99;
const LAST_SOUNDS_OF_A_WORD = 7;
const LEAST_CALM = steps(200);
const A_SECOND = steps(1000);
const A_MOMENT = steps(300);
const WORDS_IN_A_MOMENT = steps(120);
const LOUD_WORD_IN_A_SECOND = steps(200);
const LOUD_SHARE_OF_A_SHORT_WORD = 0.4;
const FARTHEST_BED = 17;
const MOST_BED_UNDER_A_VOICE = 11;
const LOUD_WORD = 5;
const MUSIC_RISES = 6;
const LOUD_OVER_MUSIC = 7;
const HELD_SHARE_OVER_MUSIC = 0.42;
const WORDS_OVER_MUSIC = steps(400);
const LOUD_RUN = steps(200);
const SOUND_RUN = steps(60);
const VOICE_KEPT = steps(20_000);
const VOICE_KEPT_OVER_MUSIC = steps(120_000);
const SOFT_PART_OF_A_VOICE = 16;
const LOUDNESS_RISES = 0.2;
const LOUDNESS_FADES = 0.05;
const BEAT_LOOK = steps(6000);
const BEAT_IS_CLEAR = 0.45;
const SHORTEST_BEAT = steps(240);
const LONGEST_BEAT = steps(2500);
const KEPT_STEPS = steps(12_000);
const LEAST_AROUND = steps(500);
const SOFTER_THAN_A_PERSON = 6;
const LOUD_PART_OF_A_VOICE = 8;
const LOUD_VOICE_IS_OVER = steps(800);
const TONE_SHARE = 0.75;
const LOWEST_LINE_TONE = 330;
const HIGHEST_LINE_TONE = 640;
const MOST_LINE_TONES = 3;
const RING_ON = [steps(320), steps(2600)] as const;
const RING_PAUSE = steps(1500);
const BUSY_ON = [steps(120), steps(700)] as const;
const BUSY_TIMES = 5;
const DIAL_TONE = steps(5000);
const DIAL_TONE_MOVES = 3;
const DIAL_TONE_AFTER_MUSIC = steps(10_000);
const SAME_PITCH = 12;
const BEATS_DIFFER = 0.2;
const RING_KEPT = steps(6500);
const LOWEST_BEEP = 380;
const HIGHEST_BEEP = 2600;
const MOST_BEEP_TONES = 2;
const BEEP_SEEN = [steps(40), steps(2500)] as const;

function strikeOf(now: Float64Array, before: Float64Array): number {
  let rise = 0;
  for (let band = 0; band < now.length; band += 1) rise += Math.max(0, Math.min(3, (now[band] ?? 0) - (before[band] ?? 0)));
  return rise;
}

export function beatOf(strikes: readonly number[]): number {
  if (strikes.length < BEAT_LOOK) return 0;
  const recent = strikes.slice(-BEAT_LOOK);
  const mean = recent.reduce((sum, strike) => sum + strike, 0) / recent.length;
  const around = recent.map((strike) => strike - mean);
  const whole = around.reduce((sum, strike) => sum + strike * strike, 1e-9);
  let best = 0;
  for (let lag = SHORTEST_BEAT; lag <= LONGEST_BEAT; lag += 1) {
    let both = 0;
    for (let i = lag; i < around.length; i += 1) both += (around[i] ?? 0) * (around[i - lag] ?? 0);
    best = Math.max(best, ((both / whole) * around.length) / (around.length - lag));
  }
  return best;
}

interface Beat {
  readonly hertz: number;
  readonly on: number;
  readonly off: number;
}

function isSameBeat(now: Beat, before: Beat): boolean {
  const isNear = (one: number, other: number) => Math.abs(one - other) <= Math.max(3, other * BEATS_DIFFER);
  return Math.abs(now.hertz - before.hertz) < SAME_PITCH && isNear(now.on, before.on) && isNear(now.off, before.off);
}

function createToneWatch() {
  let on = 0;
  let off = 0;
  let quick = 0;
  let ringUntil = 0;
  let isGone = false;
  let hertz = 0;
  let isOnePitch = true;
  let softest = 0;
  let loudest = 0;
  let last: Beat | undefined;
  let pauseBefore = 0;

  const startTone = (step: SoundStep) => {
    if (off > steps(900)) quick = 0;
    pauseBefore = off;
    hertz = step.tones[0] ?? 0;
    isOnePitch = true;
    softest = step.loudness;
    loudest = step.loudness;
  };

  const endTone = (now: number) => {
    const beat = { hertz, on, off: pauseBefore };
    const isQuick = isOnePitch && on >= BUSY_ON[0] && on <= BUSY_ON[1];
    quick = !isQuick ? 0 : quick > 1 && last !== undefined && !isSameBeat(beat, last) ? 1 : quick + 1;
    last = beat;
    if (on >= RING_ON[0] && on <= RING_ON[1]) ringUntil = now + RING_KEPT;
    if (quick >= BUSY_TIMES) isGone = true;
    on = 0;
  };

  return {
    take: (step: SoundStep, now: number, lastMusic: number) => {
      if (isLineTone(step)) {
        if (on === 0) startTone(step);
        isOnePitch &&= Math.abs((step.tones[0] ?? 0) - hertz) < SAME_PITCH;
        softest = Math.min(softest, step.loudness);
        loudest = Math.max(loudest, step.loudness);
        on += 1;
        off = 0;
        const isSteady = isOnePitch && loudest - softest < DIAL_TONE_MOVES;
        if (on >= DIAL_TONE && isSteady && now - lastMusic >= DIAL_TONE_AFTER_MUSIC) isGone = true;
        if (on >= RING_ON[1]) ringUntil = 0;
        return;
      }
      if (on > 0) endTone(now);
      off += 1;
      if (off === RING_PAUSE) quick = 0;
    },
    isRinging: (now: number) => now < ringUntil && quick < BUSY_TIMES - 1,
    isGone: () => isGone,
    voiceCame: () => {
      ringUntil = 0;
      quick = 0;
      isGone = false;
    },
  };
}

export function createLineWatch(on: {
  readonly piece: (piece: Piece) => void;
  readonly step: (step: SoundStep) => void;
}): LineWatch {
  const kept: SoundStep[] = [];
  const strikes: number[] = [];
  const ofAPiece: (number | undefined)[] = [];
  const line = createToneWatch();
  let count = 0;
  let floor = -60;
  let musicLoudness: number | undefined;
  let lastHeld = -MUSIC_LOOK;
  let isMusic = false;
  let voiceSteps: number[] = [];
  let lastVoice = -GAP;
  let piece: { readonly from: number; readonly began: number; voices: number; sinceMusic: number; loudness: number; lastLoud: number } | undefined;
  let voiceLoudness: { readonly loudness: number; readonly at: number } | undefined;
  let bedUnder = BED_UNDER_A_VOICE;
  let bedIsPeople = false;
  let state: Heard = "quiet";
  let quietSince = 0;
  let loudRun = 0;
  let silentSince = 0;
  let soundRun = 0;
  let lastMusic = -DIAL_TONE_AFTER_MUSIC;
  let beeping = 0;
  let beepedAt = 0;

  const between = (from: number, to: number) => kept.slice(Math.max(0, kept.length - (count - from)), Math.max(0, kept.length - (count - to)));
  const isHeldMusic = (step: SoundStep) => step.held > HELD_IN_MUSIC && step.loudness > SOFTEST_MUSIC && !isLineTone(step);
  const meanLoudness = (some: readonly SoundStep[]) => some.reduce((sum, step) => sum + step.loudness, 0) / Math.max(1, some.length);

  const loudHalf = (some: readonly SoundStep[]) => {
    const all = some.map((step) => step.loudness).sort((a, b) => b - a);
    return all.slice(0, Math.max(1, Math.ceil(all.length / 2))).reduce((sum, one, _, half) => sum + one / half.length, 0);
  };
  const isHeld = (step: SoundStep) => isHeldMusic(step) || isLineTone(step);
  const restAround = (from: number, said: readonly SoundStep[], after: readonly SoundStep[], loudness: number) => {
    const isAround = (at: number) => (ofAPiece[at] ?? SOFTEST_VOICE) < loudness - SOFTER_THAN_A_PERSON;
    const before = kept.slice(0, Math.max(0, kept.length - (count - from))).filter((_, at) => isAround(at));
    const around = [...before, ...after];
    const isEnough = around.length >= LEAST_AROUND;
    const rest = (isEnough ? around : said).map(({ loudness }) => loudness).sort((a, b) => a - b);
    const at = (share: number) => rest[Math.floor((rest.length - 1) * share)] ?? SOFTEST_VOICE;
    return isEnough ? { usual: at(0.5), peak: at(0.95) } : { usual: at(0.2), peak: at(0.35) };
  };
  const isBed = (step: SoundStep, voice: number) =>
    step.loudness < voice - bedUnder && (musicLoudness === undefined || musicLoudness < voice - bedUnder || step.loudness < musicLoudness - BEDS_DISTANCE);

  const endOfACutPiece = (loudness: number): readonly SoundStep[] => {
    const last = between(count - LOUD_VOICE_IS_OVER * 2, count);
    return meanLoudness(last) < loudness - SOFTER_THAN_A_PERSON ? last : [];
  };

  const close = (isCut: boolean) => {
    if (piece === undefined) return;
    const { began, sinceMusic, voices } = piece;
    let { from } = piece;
    const end = Math.min(count, lastVoice + steps(140));
    const said = between(began - 1, lastVoice + 1);
    const after = between(lastVoice + 6, count);
    const loudness = loudHalf(said);
    const heldAfter = after.filter((step) => isHeld(step) && !isBed(step, loudness)).length;
    const held = said.filter((step) => isHeld(step) && !isBed(step, loudness)).length + heldAfter;
    const heldShare = held / Math.max(1, said.length + after.length);
    let isMusicToo = heldShare >= HELD_SHARE_OF_A_VOICE;
    const mayBeOver = isMusicToo && !isCut && heldAfter === 0;
    if (mayBeOver) {
      isMusicToo = false;
      from = Math.max(from, sinceMusic >= VOICES_BEHIND_MUSIC ? lastHeld - STEPS_BEFORE_THE_CUT : end - LAST_OF_THE_MUSIC);
    }
    if (!isMusicToo) line.voiceCame();
    const isSomebodyBehind = voiceLoudness !== undefined && bedUnder < BED_UNDER_A_VOICE && loudness < voiceLoudness.loudness - bedUnder;
    const behind = isCut ? endOfACutPiece(loudness) : after;
    const rest = restAround(from, said, behind, loudness);
    const isOverMusic = isMusicToo && loudness - rest.usual >= LOUD_OVER_MUSIC && heldShare < HELD_SHARE_OVER_MUSIC && voices >= WORDS_OVER_MUSIC;
    ofAPiece.fill(loudness, Math.max(0, kept.length - (count - from)), Math.max(0, kept.length - (count - end)));
    piece = undefined;
    voiceSteps = [];
    if (isSomebodyBehind) return;
    on.piece({
      fromStep: from,
      toStep: isCut ? count : end,
      isMusic: isMusicToo && !isOverMusic,
    });
  };

  const noteQuiet = (step: SoundStep, isVoice: boolean, isMusicNow: boolean) => {
    const loudEnough = Math.max(SOFTEST_VOICE, floor + VOICE_OVER_FLOOR, (voiceLoudness?.loudness ?? SOFTEST_VOICE) - bedUnder);
    loudRun = step.loudness > loudEnough ? loudRun + 1 : 0;
    if (isVoice || isMusicNow || isLineTone(step) || loudRun >= LOUD_RUN) quietSince = count;
    soundRun = step.loudness > Math.max(SOFTEST_VOICE, floor + VOICE_OVER_FLOOR) ? soundRun + 1 : 0;
    if (soundRun >= SOUND_RUN) silentSince = count;
  };

  const settle = () => {
    state = line.isGone()
      ? "gone"
      : isMusic && !(piece !== undefined && piece.voices >= VOICE_AFTER_MUSIC && count - lastHeld >= VOICE_AFTER_MUSIC)
        ? "music"
        : piece !== undefined
          ? "voice"
          : line.isRinging(count)
            ? "ringing"
            : "quiet";
  };

  const take = (step: SoundStep) => {
    count += 1;
    strikes.push(strikeOf(step.shape, kept.at(-2)?.shape ?? step.shape));
    kept.push(step);
    ofAPiece.push(undefined);
    if (kept.length > KEPT_STEPS) {
      kept.shift();
      ofAPiece.shift();
      strikes.shift();
    }
    floor = step.loudness < floor ? Math.max(LOWEST_FLOOR, step.loudness) : floor + FLOOR_RISE;
    line.take(step, count, lastMusic);
    if (isBeep(step)) {
      beeping += 1;
    } else {
      if (beeping >= BEEP_SEEN[0] && beeping <= BEEP_SEEN[1]) beepedAt = count;
      beeping = 0;
    }

    const voiceKept = bedUnder < BED_UNDER_A_VOICE ? VOICE_KEPT_OVER_MUSIC : VOICE_KEPT;
    const voice = voiceLoudness !== undefined && count - voiceLoudness.at < voiceKept ? voiceLoudness.loudness : undefined;
    const isMusicNow = (each: SoundStep) => isHeldMusic(each) && (voice === undefined || !isBed(each, voice));
    if (isMusicNow(step)) lastHeld = count;
    const heldNow = kept.slice(-MUSIC_LOOK).filter(isMusicNow);
    if (heldNow.length >= MUSIC_LOOK * MUSIC_SHARE && count - lastHeld < MUSIC_IS_OVER) {
      isMusic = true;
      lastMusic = count;
      musicLoudness = meanLoudness(heldNow);
    } else if (count - lastHeld >= MUSIC_IS_OVER) {
      isMusic = false;
    }

    const usual = Math.max(piece?.loudness ?? SOFTEST_VOICE, voice ?? SOFTEST_VOICE);
    const softPart = voice !== undefined && bedIsPeople ? bedUnder : SOFT_PART_OF_A_VOICE;
    const isVoice =
      step.voiced > VOICED &&
      step.held < HELD_IN_A_VOICE &&
      step.loudness > Math.max(SOFTEST_VOICE, floor + VOICE_OVER_FLOOR, usual - softPart);
    if (isVoice) {
      lastVoice = count;
      voiceSteps = [...voiceSteps.filter((at) => at > count - START_WITHIN), count];
    }
    if (piece === undefined && voiceSteps.length >= VOICE_STEPS_TO_START && isVoice) {
      const began = voiceSteps[0] ?? count;
      piece = { began, from: Math.max(0, count - kept.length, began - BEFORE_THE_VOICE), voices: 0, sinceMusic: 0, loudness: step.loudness, lastLoud: count };
    }
    if (piece !== undefined) {
      piece.sinceMusic = isMusicNow(step) ? 0 : piece.sinceMusic + (isVoice ? 1 : 0);
      if (isVoice) {
        piece.voices += 1;
        piece.loudness = Math.max(piece.loudness - LOUDNESS_FADES, piece.loudness + (step.loudness - piece.loudness) * LOUDNESS_RISES);
        if (step.loudness > piece.loudness - LOUD_PART_OF_A_VOICE) piece.lastLoud = count;
      }
      if (count - piece.lastLoud >= LOUD_VOICE_IS_OVER) lastVoice = Math.min(lastVoice, piece.lastLoud);
      if (piece.voices === SURELY_A_VOICE) line.voiceCame();
      if (count - lastVoice >= GAP) close(false);
      else if (count - piece.from >= LONGEST_PIECE) close(true);
    }
    noteQuiet(step, isVoice, isMusicNow(step));
    settle();
    on.step(step);
  };

  const push = createSoundSteps(take);

  const whatIsBehind = (fromStep: number, toStep: number, loudness: number) => {
    const span = between(fromStep, toStep);
    const last = span.findLastIndex((step) => step.loudness > loudness - SOFTER_THAN_A_PERSON);
    const after = between(fromStep + last + LAST_SOUNDS_OF_A_WORD, count);
    const goesOn = after.findIndex((_, at) => after.slice(at, at + LOUD_WORD).filter((step) => step.loudness > loudness - SOFTER_THAN_A_PERSON).length === LOUD_WORD);
    const calm = goesOn < 0 ? after : after.slice(0, goesOn);
    const behind = calm.length < LEAST_CALM ? [] : calm;
    const rest = restAround(fromStep, span.slice(0, last + 1), behind, loudness);
    const isMusicBehind = behind.filter((step) => step.held > HELD_IN_MUSIC).length >= behind.length * MUSIC_SHARE;
    return {
      overTheRest: loudness - rest.usual,
      overItsPeaks: behind.length > 0 && meanLoudness(behind) > rest.usual - BED_IS_GONE ? loudness - rest.peak : NOTHING_BEHIND,
      isOverMusic: behind.length > 0 && isMusicBehind,
      isBeforePeople: behind.length > 0 && !isMusicBehind,
    };
  };

  const lookBack = (loudness: number) => {
    voiceLoudness = { loudness, at: count };
    const first = count - kept.length + 1;
    const loudMusic = kept.findLastIndex((step) => isHeldMusic(step) && !isBed(step, loudness));
    const isLoud = (at: number) => (kept[at]?.loudness ?? SOFTEST_VOICE) > loudness - bedUnder;
    const hasSomethingBehind = bedUnder < BED_UNDER_A_VOICE;
    const loudSound = kept.findLastIndex((_, at) => isLoud(at) && (!hasSomethingBehind || Array.from({ length: LOUD_WORD }, (__, back) => at - back).every(isLoud)));
    lastHeld = Math.min(lastHeld, loudMusic < 0 ? 0 : first + loudMusic);
    quietSince = Math.min(quietSince, Math.max(hasSomethingBehind ? 0 : lastVoice, lastHeld, loudSound < 0 ? 0 : first + loudSound));
    if (count - lastHeld >= MUSIC_IS_OVER) isMusic = false;
    settle();
  };

  return {
    push,
    forget: () => {
      piece = undefined;
      voiceSteps = [];
    },
    loudnessOf: (fromStep, toStep) => {
      const spoken = between(fromStep, toStep).filter(isSpoken);
      return spoken.length < VOICE_STEPS_TO_START ? undefined : loudHalf(spoken);
    },
    hasWordsAsLoudAs: (loudness, fromStep, toStep) => {
      const span = between(fromStep, toStep);
      const isLoud = span.map((step) => isSpoken(step) && step.loudness > loudness);
      const enough = Math.min(LOUD_WORD_IN_A_SECOND, span.filter(isSpoken).length * LOUD_SHARE_OF_A_SHORT_WORD);
      return isLoud.some((_, at) => isLoud.slice(at, at + A_SECOND).filter(Boolean).length >= enough);
    },
    withoutThemMs: (loudness) => {
      const isTheirs = (at: number) => {
        const step = kept[at];
        return step !== undefined && isSpoken(step) && step.loudness > loudness;
      };
      let last = kept.length - 1;
      while (last >= 0 && !(isTheirs(last) && Array.from({ length: A_MOMENT }, (_, back) => last - back).filter(isTheirs).length >= WORDS_IN_A_MOMENT)) last -= 1;
      return (kept.length - 1 - last) * MS_A_STEP;
    },
    theyTalkedOver: (fromStep, toStep) => {
      const spoken = between(fromStep, toStep).filter(isSpoken);
      if (spoken.length < VOICE_STEPS_TO_START) return;
      const loudness = loudHalf(spoken);
      const { overTheRest, overItsPeaks, isOverMusic, isBeforePeople } = whatIsBehind(fromStep, toStep, loudness);
      const underPeaks = isOverMusic ? Math.min(overItsPeaks, overTheRest - MUSIC_RISES) : overItsPeaks;
      bedUnder = underPeaks > FARTHEST_BED ? BED_UNDER_A_VOICE : Math.max(LEAST_BED_UNDER_A_VOICE, Math.min(MOST_BED_UNDER_A_VOICE, underPeaks));
      bedIsPeople = isBeforePeople && bedUnder < BED_UNDER_A_VOICE;
      if (bedUnder < BED_UNDER_A_VOICE && piece !== undefined && piece.loudness < loudness - bedUnder) piece = undefined;
      musicLoudness = loudness - overTheRest;
      lookBack(loudness);
    },
    forgetTheVoice: () => {
      voiceLoudness = undefined;
      bedUnder = BED_UNDER_A_VOICE;
      bedIsPeople = false;
    },
    heard: () => state,
    steps: () => count,
    quietMs: () => (count - quietSince) * MS_A_STEP,
    silentMs: () => (count - silentSince) * MS_A_STEP,
    hasBeat: () => beatOf(strikes) >= BEAT_IS_CLEAR,
    beepedAtStep: () => beepedAt,
    withoutMusicMs: () => (count - lastHeld) * MS_A_STEP,
    voiceSince: () => piece?.began,
  };
}

function isSpoken({ voiced, held }: SoundStep): boolean {
  return voiced > VOICED && held < HELD_IN_A_VOICE;
}

function isBeep({ held, loudness, tones }: SoundStep): boolean {
  const isPure = held >= TONE_SHARE && loudness > SOFTEST_MUSIC && tones.length > 0 && tones.length <= MOST_BEEP_TONES;
  return isPure && tones.every((hertz) => hertz >= LOWEST_BEEP && hertz <= HIGHEST_BEEP);
}

function isLineTone(step: SoundStep): boolean {
  return (
    step.held >= TONE_SHARE &&
    step.loudness > SOFTEST_MUSIC &&
    step.tones.length > 0 &&
    step.tones.length <= MOST_LINE_TONES &&
    step.tones.every((hertz) => hertz >= LOWEST_LINE_TONE && hertz <= HIGHEST_LINE_TONE)
  );
}
