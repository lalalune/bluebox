import { afterEach, describe, expect, test, vi } from "vitest";

const ADDRESS = "ann@example.com";

interface Asked {
  readonly url: string;
  readonly init: { readonly method: string; readonly headers: Readonly<Record<string, string>>; readonly body: string };
}

async function doorWith(answer: () => Response) {
  vi.resetModules();
  const asked: Asked[] = [];
  vi.stubGlobal("fetch", (url: string, init: Asked["init"]) => {
    asked.push({ url, init });
    return Promise.resolve(answer());
  });
  return { asked, ...(await import("../src/line.ts")) };
}

const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("Getting in line", () => {
  test("The address goes to the waiting list of the service, and nothing else goes along", async () => {
    const { asked, getInLine, myPlace } = await doorWith(json(200, null));
    expect(await getInLine(` ${ADDRESS} `)).toBe("");
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe("/api/cloud/line");
    expect(asked[0]?.init.method).toBe("POST");
    expect(new Headers(asked[0]?.init.headers).get("x-bluebox")).toBe("1");
    expect(JSON.parse(asked[0]?.init.body ?? "")).toEqual({ email: ADDRESS });
    expect(myPlace()).toBe(ADDRESS);
  });

  test("What is no address never leaves the page", async () => {
    const { asked, getInLine, myPlace } = await doorWith(json(200, null));
    expect(await getInLine("  ")).toBe("Your email goes first.");
    expect(await getInLine("dave")).toBe("That's not an email, Dave.");
    expect(asked).toHaveLength(0);
    expect(myPlace()).toBe("");
  });

  test("A no of the service is shown in its own words, and nobody is told that they are in line", async () => {
    const { getInLine, myPlace } = await doorWith(json(429, { error: "TOO_OFTEN", message: "Too many tries. Wait a few minutes." }));
    expect(await getInLine(ADDRESS)).toBe("Too many tries. Wait a few minutes.");
    expect(myPlace()).toBe("");
  });

  test.each([
    ["a page instead of an answer", () => new Response("<!doctype html>", { status: 200 })],
    ["another answer than the one that was agreed", json(200, { ok: true })],
    ["an error without words", json(500, null)],
  ])("%s does not count as a yes", async (_, answer) => {
    const { getInLine, myPlace } = await doorWith(answer);
    expect(await getInLine(ADDRESS)).toBe("Nobody picked up. Try again in a minute.");
    expect(myPlace()).toBe("");
  });
});
