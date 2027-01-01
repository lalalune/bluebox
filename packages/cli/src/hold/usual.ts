// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import type { SoundStep } from "./sound.ts";

const LOOK = 25;
const NEXT_LOOK = 12;
const NOT_YET_SURE = 75;
const MOST_KNOWN = 400;
const HARDLY_DIFFERENT = 1;
const NEW = 5;
const FAINTEST = 1e-7;

type Look = readonly number[];

function difference(one: Look, other: Look): number {
  return Math.sqrt(one.reduce((sum, value, band) => sum + (value - (other[band] ?? 0)) ** 2, 0) / one.length);
}

export function createUsualSound() {
  let known: readonly Look[] = [];
  let waiting: readonly { readonly look: Look; readonly at: number }[] = [];
  let latest: readonly Look[] = [];
  let count = 0;
  let newAt = -NEXT_LOOK;
  let wordsUntil = -LOOK * 2;

  const howNew = (look: Look): number => known.reduce((least, one) => Math.min(least, difference(look, one)), Number.POSITIVE_INFINITY);

  const learn = () => {
    for (const { look } of waiting.filter(({ at }) => count - at >= NOT_YET_SURE)) {
      if (howNew(look) >= HARDLY_DIFFERENT) known = [...known, look].slice(-MOST_KNOWN);
    }
    waiting = waiting.filter(({ at }) => count - at < NOT_YET_SURE);
  };

  return {
    take: ({ shape }: SoundStep) => {
      count += 1;
      latest = [...latest, Array.from(shape, (power) => 10 * Math.log10(Math.exp(power) + FAINTEST))].slice(-LOOK);
      if (count % NEXT_LOOK !== 0 || latest.length < LOOK) return;
      const look = Array.from(shape, (_, band) => latest.reduce((sum, one) => sum + (one[band] ?? 0), 0) / LOOK);
      if (howNew(look) >= NEW) newAt = count;
      if (count >= wordsUntil + LOOK * 2) waiting = [...waiting, { look, at: count }];
      learn();
    },
    areWords: () => {
      waiting = [];
      wordsUntil = count;
    },
    isNew: () => count - newAt < NEXT_LOOK,
  };
}
