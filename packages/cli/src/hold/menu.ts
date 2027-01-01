// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { NOT_THE_TRUTH, NO_MENU, TOO_LONG_FOR_A_MACHINE, UNKNOWN_NUMBER, isShortEnoughForAMachine, keysNamed, readMenuAnswer, saysAnUnknownNumber, whyNotPressed } from "./keys.ts";
import { menuPrompt } from "./prompts.ts";

const ASKS_FOR_ONE_MENU = 3;
const TRIES = 2;
const MOST_PRESSED_TOLD = 6;

export type MenuStep =
  | { readonly kind: "person" }
  | { readonly kind: "wait" }
  | { readonly kind: "say"; readonly words: string }
  | { readonly kind: "press"; readonly keys: string };

export interface Asked {
  readonly said: string;
  readonly mayBeAMenu: boolean;
  readonly isOver: boolean;
}

export function createMenuDesk(options: {
  readonly errand: string;
  readonly isTrue: (words: string) => boolean;
  readonly think: (prompt: string, said: string) => Promise<string>;
}) {
  const { errand } = options;
  const answered = new Map<string, number>();
  let pressed: readonly { readonly keys: string; readonly said: string }[] = [];
  let asks = 0;

  const read = (text: string, { said, mayBeAMenu }: Asked, named: readonly string[]): MenuStep | { readonly kind: "not-allowed"; readonly why: string } => {
    const answer = readMenuAnswer(text);
    if (!mayBeAMenu && (answer.kind === "keys" || answer.kind === "words")) return { kind: "not-allowed", why: NO_MENU };
    if (answer.kind === "keys") {
      const why = whyNotPressed(answer.keys, { waits: true, errand, said });
      return why === "" ? { kind: "press", keys: answer.keys } : { kind: "not-allowed", why };
    }
    if (answer.kind === "person" && named.length > 0) return { kind: "wait" };
    if (answer.kind !== "words") return answer;
    const { words } = answer;
    if (!isShortEnoughForAMachine(words)) return { kind: "not-allowed", why: TOO_LONG_FOR_A_MACHINE };
    if (!options.isTrue(words)) return { kind: "not-allowed", why: NOT_THE_TRUTH };
    return saysAnUnknownNumber(words, errand, said) ? { kind: "not-allowed", why: UNKNOWN_NUMBER } : { kind: "say", words };
  };

  return {
    isWornOut: (said: string) => (answered.get(said) ?? 0) >= ASKS_FOR_ONE_MENU,
    ask: async (asked: Asked): Promise<MenuStep> => {
      const { said, mayBeAMenu, isOver } = asked;
      answered.set(said, (answered.get(said) ?? 0) + 1);
      const named = [...keysNamed(said)];
      let why = "";
      for (let tries = 0; tries < TRIES; tries += 1) {
        asks += 1;
        const step = read(await options.think(menuPrompt({ errand, pressed, why, mayBeAMenu, isOver, named }), said), asked, named);
        if (step.kind !== "not-allowed") return step;
        ({ why } = step);
      }
      return { kind: "wait" };
    },
    neverAgain: (said: string) => answered.set(said, ASKS_FOR_ONE_MENU),
    wasPressed: (keys: string, said: string) => {
      pressed = [...pressed, { keys, said }].slice(-MOST_PRESSED_TOLD);
    },
    asks: () => asks,
  };
}
