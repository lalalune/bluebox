// spec/call/errand.md, "Story: Say who, what and go, and read one answer"
import http from "node:http";
import { CLOUD_REFUSALS, type FindAsk, type FindView, type FoundPlace, type RefusalCode } from "@bluebox/core";
import { saveHostedKey } from "../src/hosted.ts";
import { withDataDir, withServer } from "./call-rig.ts";
import { KEY } from "./cloud-rig.ts";

export type Lines = Partial<Readonly<Record<"CALL" | "KIND" | "TOWN" | "TASK" | "FIRST" | "PRIVATE" | "DAY", string>>>;

const NOTHING: Required<Lines> = { CALL: "-", KIND: "business", TOWN: "-", TASK: "-", FIRST: "-", PRIVATE: "-", DAY: "-" };
export const READ_IT = "Put the wish in order now.";

export function inOrder(lines: Lines): string {
  return Object.entries({ ...NOTHING, ...lines })
    .map(([name, words]) => `${name}: ${words}`)
    .join("\n");
}

export interface WishService {
  readonly prompts: string[];
  readonly finds: FindAsk[];
  brain: (prompt: string, asked: string) => string;
  find: (asks: FindAsk) => FindView | RefusalCode;
}

export function found(...places: readonly Partial<FoundPlace>[]): FindView {
  return {
    answer: places.length === 0 ? "NothingFound" : "PlacesFound",
    near: "Harborview, Ohio",
    which: [],
    places: places.map((place, at) => ({
      name: "Luigi's",
      phone: `+1937555011${String(at + 1)}`,
      street: `${String(at + 1)} Main Street`,
      town: "Harborview, OH",
      openNow: null,
      sameName: false,
      from: "Overture Maps",
      ...place,
    })),
  };
}

function isRefusal(answer: unknown): answer is RefusalCode {
  return typeof answer === "string" && Object.hasOwn(CLOUD_REFUSALS, answer);
}

export async function withWishes(run: (service: WishService, dir: string) => Promise<void>): Promise<void> {
  const service: WishService = { prompts: [], finds: [], brain: () => inOrder({}), find: () => "NOT_OPEN" };
  const server = http.createServer((request, response) => {
    void (async () => {
      let sent = "";
      for await (const part of request as AsyncIterable<Buffer>) sent += part.toString("utf8");
      const refuse = (code: RefusalCode) => {
        response.writeHead(CLOUD_REFUSALS[code].status, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: code, message: CLOUD_REFUSALS[code].message }));
      };
      if (request.headers.authorization !== `Bearer ${KEY}`) {
        refuse("SIGN_IN");
        return;
      }
      const isFind = request.url === "/v1/find";
      let answer: FindView | string;
      if (isFind) {
        const asks = JSON.parse(sent) as FindAsk;
        service.finds.push(asks);
        answer = service.find(asks);
      } else {
        const { messages } = JSON.parse(sent) as { readonly messages: readonly { readonly content: string }[] };
        const [prompt = "", asked = ""] = messages.map(({ content }) => content);
        service.prompts.push(prompt);
        answer = service.brain(prompt, asked);
      }
      if (isRefusal(answer)) {
        refuse(answer);
        return;
      }
      response.writeHead(200, { "content-type": isFind ? "application/json" : "text/event-stream" });
      response.end(isFind ? JSON.stringify(answer) : `data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    })();
  });
  await withServer(server, (port) =>
    withDataDir(async (dir) => {
      saveHostedKey(dir, { address: `http://127.0.0.1:${String(port)}`, key: KEY });
      await run(service, dir);
    }),
  );
}
