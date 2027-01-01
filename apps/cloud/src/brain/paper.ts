import { CLOUD_BRAIN_MODEL } from "@bluebox/core";
import type { Message, Piece } from "./brain-service.ts";

const TEXT = new TextEncoder();

export interface Heard {
  words: string;
  reason: string | undefined;
  tokens: Piece["tokens"];
  forOwner?: string;
  wasAsked?: boolean;
  isWrong?: boolean;
}

export interface Paper {
  /** @throws {never} */
  readonly word: (words: string, isFirst: boolean) => Uint8Array;
  /** @throws {never} */
  readonly end: (heard: Heard) => Uint8Array;
}

/** @throws {never} */
export function bytesOf(messages: readonly Message[]): number {
  return TEXT.encode(JSON.stringify(messages)).byteLength;
}

/** @throws {never} */
export function countOf({ tokens }: Heard): number {
  return (tokens?.asked ?? 0) + (tokens?.answered ?? 0);
}

/** @throws {never} */
function usageOf(heard: Heard) {
  return { prompt_tokens: heard.tokens?.asked, completion_tokens: heard.tokens?.answered, total_tokens: countOf(heard) };
}

/** @throws {never} */
export function wholePaper(id: string, created: number): Paper {
  return {
    word: () => new Uint8Array(0),
    end: (heard) =>
      TEXT.encode(
        JSON.stringify({
          id,
          object: "chat.completion",
          created,
          model: CLOUD_BRAIN_MODEL,
          choices: [{ index: 0, message: { role: "assistant", content: heard.words }, finish_reason: heard.reason }],
          usage: usageOf(heard),
        }),
      ),
  };
}

/** @throws {never} */
export function streamedPaper(id: string, created: number, counts: boolean): Paper {
  const line = (rest: object) =>
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model: CLOUD_BRAIN_MODEL, ...rest })}\n\n`;
  const choice = (delta: object, reason: string | null) => line({ choices: [{ index: 0, delta, finish_reason: reason }] });
  return {
    word: (content, isFirst) => TEXT.encode(choice({ ...(isFirst ? { role: "assistant" } : {}), content }, null)),
    end: (heard) =>
      TEXT.encode(
        `${choice({}, heard.reason ?? null)}${counts ? line({ choices: [], usage: usageOf(heard) }) : ""}data: [DONE]\n\n`,
      ),
  };
}
