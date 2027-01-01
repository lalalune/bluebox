// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { createEars, type Hear, type Listen, type Turn } from "./ears.ts";
import { createUsualSound } from "./usual.ts";
import { createLineWatch } from "./watch.ts";

const SOFTER_THAN_THE_PERSON = 7;
const STEPS_BEHIND_A_TURN = 20;
const STEPS_UNTIL_A_DRAFT_COUNTS = 40;
const SURELY_QUIET_MS = 300;
const WORDS_FADE_MS = 200;
const EARS_NOTICE_MS = 600;

type Span = Omit<Turn, "words">;

export function createListener(options: {
  readonly rate: number;
  readonly listen: Listen | undefined;
  readonly hear: Hear;
  readonly personIsThere: () => boolean;
  readonly onTurn: (turn: Turn) => void;
  readonly onTrouble: (cause: unknown) => void;
}) {
  const usual = createUsualSound();
  let theirLoudness: number | undefined;
  let hasWordsInTheNoise = false;
  let lookAgainAt: Span | undefined;

  const watch = createLineWatch({
    piece: (piece) => ears.take(piece),
    step: usual.take,
  });

  const ears = createEars({
    rate: options.rate,
    listen: options.listen,
    hear: options.hear,
    steps: watch.steps,
    voiceSince: watch.voiceSince,
    onTurn: options.onTurn,
    onTrouble: options.onTrouble,
  });

  const isSomebodyElse = ({ fromStep, toStep }: Span): boolean => {
    if (theirLoudness === undefined || watch.loudnessOf(fromStep, toStep) === undefined) return false;
    return !watch.hasWordsAsLoudAs(theirLoudness - SOFTER_THAN_THE_PERSON, fromStep, toStep);
  };

  const isAnybodyTalking = (): boolean => {
    if (!ears.isBusy()) return false;
    const fromStep = ears.openSince();
    if (fromStep === undefined) return true;
    const isSilentSinceTheirWords = ears.hasTakenWords() && watch.loudnessOf(fromStep, watch.steps()) === undefined;
    return !isSilentSinceTheirWords && !isSomebodyElse({ fromStep, toStep: watch.steps() });
  };

  const noteLoudness = ({ fromStep, toStep }: Span) => {
    theirLoudness = watch.loudnessOf(fromStep, toStep) ?? theirLoudness;
    hasWordsInTheNoise = theirLoudness === undefined;
  };

  const forgetLoudness = () => {
    theirLoudness = undefined;
    hasWordsInTheNoise = false;
  };

  const endTheirTurn = () => {
    const draft = ears.draft();
    const since = ears.openSince();
    if (draft === undefined || since === undefined || watch.steps() - draft.atStep < STEPS_UNTIL_A_DRAFT_COUNTS) return;
    const loud = watch.loudnessOf(since, draft.atStep) ?? Number.NEGATIVE_INFINITY;
    const now = watch.loudnessOf(draft.atStep, watch.steps()) ?? Number.NEGATIVE_INFINITY;
    if (now < loud - SOFTER_THAN_THE_PERSON) ears.takeTheDraft();
  };

  const lookBehindThem = () => {
    if (lookAgainAt === undefined || watch.steps() - lookAgainAt.toStep < STEPS_BEHIND_A_TURN) return;
    watch.theyTalkedOver(lookAgainAt.fromStep, lookAgainAt.toStep);
    lookAgainAt = undefined;
  };

  return {
    watch,
    ears,
    isSomebodyElse,
    isAnybodyTalking,
    noteLoudness,
    noteTheirVoice: (span: Span) => {
      watch.theyTalkedOver(span.fromStep, span.toStep);
      noteLoudness(span);
      lookAgainAt = span;
    },
    forgetTheirLoudness: forgetLoudness,
    forgetTheirVoice: () => {
      forgetLoudness();
      watch.forgetTheVoice();
    },
    quietMs: (): number => {
      if (isAnybodyTalking()) return 0;
      const quiet = watch.quietMs();
      if (quiet >= SURELY_QUIET_MS) return quiet;
      if (theirLoudness === undefined) return hasWordsInTheNoise ? Math.max(quiet, ears.quietMs() - EARS_NOTICE_MS) : quiet;
      return Math.max(quiet, watch.withoutThemMs(theirLoudness - SOFTER_THAN_THE_PERSON) - WORDS_FADE_MS);
    },
    goOn: () => {
      endTheirTurn();
      lookBehindThem();
    },
    hear: (sound: Int16Array, forTheWatch: Int16Array) => {
      ears.keep(sound);
      watch.push(forTheWatch);
      if (ears.isBusy()) usual.areWords();
      ears.follow(options.personIsThere(), usual.isNew());
    },
  };
}
