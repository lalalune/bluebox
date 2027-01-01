// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { generateBrainReply } from "../src/index.ts";

const SAYS = "Yes, seven thirty works. Please book it for Rose.";
const THOUGHT = "They offer seven thirty. That fits, so I say yes. ";

interface Asked {
  readonly max_tokens?: number;
  readonly max_completion_tokens?: number;
  readonly temperature?: number;
  readonly stream?: boolean;
}

interface OwnBrain {
  readonly baseUrl: string;
  readonly asked: readonly Asked[];
  readonly sent: () => number;
}

type Way = "thinks apart" | "thinks out loud" | "only thinks" | "rambles" | "answers whole" | "takes only newer names" | "breaks";

const event = (delta: object, reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`;

function pieces(way: Way, most: number): Iterable<string> {
  const thought = Array.from({ length: 40 }, () => THOUGHT);
  const words = SAYS.match(/\S+\s*/g) ?? [];
  if (way === "breaks") return [event({ content: "Yes, " }), `data: ${JSON.stringify({ error: { message: "out of memory" } })}\n\n`];
  if (way === "rambles") return Array.from({ length: most }, (_, at) => event({ content: at % 6 === 5 ? "again. " : "more " }));
  const hidden = way === "thinks out loud" ? ["<thi", "nk>", ...thought, "</think>\n\n"].map((content) => event({ content })) : thought.map((reasoning) => event({ reasoning }));
  const room = most - hidden.length;
  const said = way === "only thinks" || room <= 0 ? [] : words.map((content) => event({ content }));
  return [...hidden.slice(0, most), ...said, event({}, said.length === 0 ? "length" : "stop"), "data: [DONE]\n\n"];
}

async function withOwnBrain(way: Way, run: (brain: OwnBrain) => Promise<void>): Promise<void> {
  const asked: Asked[] = [];
  let sent = 0;
  async function* spokenBy(most: number): AsyncGenerator<string> {
    for (const piece of pieces(way, most)) {
      if (way === "rambles") await Effect.runPromise(Effect.sleep("1 millis"));
      sent += 1;
      yield piece;
    }
  }
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString("utf8")));
    request.on("end", () => {
      const asks = JSON.parse(body) as Asked;
      asked.push(asks);
      if (way === "takes only newer names" && asks.max_tokens !== undefined) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }));
        return;
      }
      if (way === "answers whole") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: `<think>${THOUGHT}</think>${SAYS}` } }] }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      const spoken = Readable.from(spokenBy(asks.max_completion_tokens ?? asks.max_tokens ?? 0));
      response.on("close", () => spoken.destroy());
      spoken.pipe(response);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    await run({ baseUrl: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`, asked, sent: () => sent });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const reply = ({ baseUrl }: OwnBrain, most?: number) =>
  generateBrainReply({ kind: "custom", label: "My own brain", baseUrl, model: "mine" }, "You book tables.", [{ role: "user", content: "I have seven thirty." }], most);

describe('a person\'s own brain, with --local (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', () => {
  test('one that thinks first has room for it, and nobody hears what it thought (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    for (const way of ["thinks apart", "thinks out loud", "answers whole", "takes only newer names"] as const) {
      await withOwnBrain(way, async (brain) => {
        expect(await reply(brain, 42), way).toMatchObject({ spoken: SAYS, endCall: false });
      });
    }
    await withOwnBrain("takes only newer names", async (brain) => {
      await reply(brain, 42);
      expect(brain.asked.map((asks) => [asks.max_tokens, asks.max_completion_tokens, asks.temperature])).toEqual([
        [2_042, undefined, 0.72],
        [undefined, 2_042, undefined],
      ]);
    });
  });

  test('one that rambles is stopped after a whole sentence, and does not go on for nobody (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    await withOwnBrain("rambles", async (brain) => {
      const { spoken } = await reply(brain, 42);
      expect(spoken).toMatch(/again\.$/);
      expect(spoken.length).toBeLessThanOrEqual(42 * 5);
      expect(brain.sent()).toBeLessThan(1_000);
    });
  });

  test('one that says nothing or breaks is an error in words, never a silence that counts as an answer (spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key")', async () => {
    await withOwnBrain("only thinks", async (brain) => {
      await expect(reply(brain)).rejects.toThrow("My own brain gave an empty answer.");
    });
    await withOwnBrain("breaks", async (brain) => {
      await expect(reply(brain)).rejects.toThrow("out of memory");
    });
  });
});
