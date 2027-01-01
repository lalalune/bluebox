// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
export interface SpeechPlace {
  readonly sound: (pcm: Uint8Array) => Promise<void> | void;
  readonly end: (isWhole: boolean) => Promise<void> | void;
}

type Fetch = (onSound: (pcm: Uint8Array) => void) => Promise<void>;

function collectParts() {
  let parts: Uint8Array[] = [];
  let over = false;
  let trouble: { readonly cause: unknown } | undefined;
  let wake: () => void = () => undefined;
  let more = Promise.resolve();
  const sleep = () => {
    more = new Promise((resolve) => {
      wake = resolve;
    });
  };
  const stir = () => {
    wake();
    sleep();
  };
  sleep();
  return {
    put: (part: Uint8Array) => {
      parts.push(part);
      stir();
    },
    finish: () => {
      over = true;
      stir();
    },
    fail: (cause: unknown) => {
      trouble = { cause };
      over = true;
      stir();
    },
    pourInto: async (sound: SpeechPlace["sound"]) => {
      for (;;) {
        const next = more;
        const ready = parts;
        parts = [];
        for (const part of ready) await sound(part);
        if (ready.length > 0) continue;
        if (over) break;
        await next;
      }
      if (trouble !== undefined) throw trouble.cause;
    },
  };
}

export function createSpeechQueue(): (fetch: Fetch, open: () => SpeechPlace) => Promise<void> {
  let before: Promise<void> = Promise.resolve();
  return (fetch, open) => {
    const parts = collectParts();
    void fetch(parts.put).then(parts.finish, parts.fail);
    const said = before.then(async () => {
      const place = open();
      try {
        await parts.pourInto(place.sound);
      } catch (cause: unknown) {
        await place.end(false);
        throw cause;
      }
      await place.end(true);
    });
    before = said.catch(() => undefined);
    return said;
  };
}
