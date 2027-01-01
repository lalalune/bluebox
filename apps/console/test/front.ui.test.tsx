// @vitest-environment happy-dom
// spec/console/calls.md, "Story: See at once what Bluebox does for me"; spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { FrontPage, HOLD_MINUTES } from "../src/FrontPage.tsx";

const HOSTED = "https://cloud.blueboxphone.com";

interface AddressBar {
  readonly happyDOM: { readonly setURL: (address: string) => void };
}

async function look(address: string): Promise<{ readonly text: string; readonly links: readonly string[] }> {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
  (window as unknown as AddressBar).happyDOM.setURL(address);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<FrontPage />));
  await vi.waitFor(async () => {
    await act(() => Promise.resolve());
    expect(container.textContent).toMatch(/not open yet|Get Bluebox/);
  });
  const seen = { text: container.textContent ?? "", links: Array.from(container.querySelectorAll("a"), (anchor) => anchor.href) };
  act(() => root.unmount());
  return seen;
}

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("the public site leads to the hosted service once, and only when it was told the address", async () => {
  const without = await look("https://blueboxphone.com/");
  expect(without.text).toContain("This is not open yet.");
  expect(without.links.filter((href) => href.startsWith(HOSTED))).toEqual([]);

  vi.stubEnv("VITE_BLUEBOX_HOSTED_URL", `${HOSTED}/`);
  const told = await look("https://blueboxphone.com/");
  expect(told.links.filter((href) => href.startsWith(HOSTED))).toEqual([`${HOSTED}/calls?to=start`]);
  expect((await look("https://my-tunnel.example/")).links.filter((href) => href.startsWith(HOSTED))).toEqual([]);
});

test("the example waits on hold no longer than a real call does", () => {
  const rules = fs.readFileSync(path.resolve(import.meta.dirname, "../../../spec/call/hold.md"), "utf8");
  const [, usual] = /pure val usualHoldMinutes = (\d+)/.exec(rules) ?? [];
  expect(HOLD_MINUTES).toBeLessThanOrEqual(Number(usual));
});
