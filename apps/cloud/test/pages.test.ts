// spec/console/calls.md, "Story: See at once what Bluebox does for me / Calls come first, the own voice second, and the button is there only when a call could work"
import { describe, expect, test } from "vitest";
import type { Env } from "../src/env.vibe";
import { pageFor } from "../src/pages.ts";

const HOST = "https://bluebox.example";

function pagesWith(files: Readonly<Record<string, string>>): Env {
  const fetch = (address: string) => {
    const text = files[new URL(address).pathname];
    return Promise.resolve(new Response(text ?? "", { status: text === undefined ? 404 : 200, headers: { "content-type": "text/html" } }));
  };
  return { ASSETS: { fetch } } as unknown as Env;
}

const open = async (path: string, env: Env, method = "GET") => pageFor(new Request(`${HOST}${path}`, { method }), new URL(`${HOST}${path}`), env);

describe("An address without a page of its own", () => {
  test("The website answers with its wrong number and says 404", async () => {
    const answer = await open("/nobody", pagesWith({ "/": "front", "/404": "wrong number" }));
    expect([answer?.status, await answer?.text()]).toEqual([404, "wrong number"]);
  });

  test("The program alone, without the website, opens its first page", async () => {
    const answer = await open("/nobody", pagesWith({ "/": "front" }));
    expect([answer?.status, await answer?.text()]).toEqual([200, "front"]);
  });

  test("A missing file and an address for programs never get a page", async () => {
    const env = pagesWith({ "/": "front", "/404": "wrong number" });
    const file = await open("/assets/not-there.js", env);
    expect([file?.status, file?.headers.get("content-type")]).toEqual([404, "text/plain; charset=utf-8"]);
    expect(await open("/v1/nobody", env)).toBeUndefined();
    expect(await open("/nobody", env, "POST")).toBeUndefined();
  });
});
