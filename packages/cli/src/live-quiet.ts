// spec/call/quick.md, "Story: Answer at once, and only when they are done / Nobody waits in silence for long, and on hold nothing is said"
import { QuickRules } from "@bluebox/core";
import type { TheirTurn } from "./live-words.ts";

const GOODBYE_TAIL_MS = 700;
const LONGEST_AFTER_GOODBYE_MS = 5000;
const LAST_WORDS_MS = 15_000;

export interface Quiet {
  readonly theyAreDone: (turn: TheirTurn) => void;
  readonly weAreDone: () => void;
  readonly answerBegins: () => void;
  readonly somebodyNew: () => void;
  readonly wasNotSaid: () => void;
  readonly saidGoodbye: () => void;
  readonly takesGoodbyeBack: () => void;
  readonly leaves: () => void;
  readonly hasSaidGoodbye: () => boolean;
  readonly isLeaving: () => boolean;
  readonly sinceOurs: () => number;
  readonly next: (isOnHold: boolean, theyTalk: boolean, owes: boolean, theirQuietMs: number) => ReturnType<typeof QuickRules.quietMove>;
  readonly isTimeToHangUp: (theyTalk: boolean) => boolean;
}

export function createQuiet(now: () => number): Quiet {
  let owesSince = now();
  let quietSince = now();
  let mustWait = false;
  let wasSaid = false;
  let byeAt: number | undefined;
  let leavingSince: number | undefined;
  return {
    theyAreDone: (turn) => {
      owesSince = now();
      mustWait = turn === "TheyAskToWait";
      wasSaid = false;
    },
    weAreDone: () => {
      quietSince = now();
    },
    answerBegins: () => {
      wasSaid = false;
    },
    somebodyNew: () => {
      quietSince = now();
      mustWait = false;
    },
    wasNotSaid: () => {
      wasSaid = false;
    },
    saidGoodbye: () => {
      byeAt = now();
    },
    takesGoodbyeBack: () => {
      byeAt = undefined;
    },
    leaves: () => {
      leavingSince = now();
    },
    hasSaidGoodbye: () => byeAt !== undefined,
    isLeaving: () => leavingSince !== undefined,
    sinceOurs: () => now() - quietSince,
    next: (isOnHold, theyTalk, owes, theirQuietMs) => {
      const oursMs = now() - quietSince;
      const quietMs = owes ? Math.min(oursMs, now() - owesSince) : Math.min(oursMs, theirQuietMs);
      const next = QuickRules.quietMove(isOnHold || (mustWait && !owes), theyTalk, owes, wasSaid, Math.floor(quietMs));
      wasSaid ||= next !== "KeepQuiet";
      return next;
    },
    isTimeToHangUp: (theyTalk) => {
      if (leavingSince !== undefined && now() - leavingSince >= LAST_WORDS_MS) return true;
      const theyGoOn = theyTalk && leavingSince === undefined;
      return byeAt !== undefined && now() - byeAt >= (theyGoOn ? LONGEST_AFTER_GOODBYE_MS : GOODBYE_TAIL_MS);
    },
  };
}
