// @vitest-environment happy-dom
// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / A key belongs to one account for ever and never works again once it is removed"
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import { nextPage } from "../src/cloud/leave.ts";
import { StandIn } from "./stand-in.ts";

const ORIGIN = "https://cloud.example";
const PROOF = `00${"ab".repeat(31)}`;
const ADDRESS = `/mac/${PROOF}?port=4290&state=a-random-state`;

interface AddressBar {
  readonly happyDOM: { readonly setURL: (address: string) => void };
}

let standIn: StandIn;
let root: Root | undefined;
let container: HTMLElement;
let left: string[] = [];

async function open(address: string): Promise<void> {
  (window as unknown as AddressBar).happyDOM.setURL(`${ORIGIN}${address}`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<App />));
  await vi.waitFor(async () => {
    await act(() => Promise.resolve());
    expect(container.querySelector("h1")).not.toBeNull();
    expect(container.textContent).not.toContain("Loading");
  });
}

const yes = () => Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Yes, this is my Mac");

describe("Is this your Mac?", () => {
  beforeAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await import("../src/cloud/MacPage.tsx");
  });

  beforeEach(() => {
    standIn = new StandIn(ORIGIN);
    left = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input instanceof Request ? input : new URL(input, ORIGIN), init);
      return (await standIn.answer(request)) ?? new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } });
    });
    vi.spyOn(window.location, "assign").mockImplementation((address) => {
      left.push(String(address));
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  test("a signed-in person sees the word of their Mac, says yes once, and goes back to their own Mac with a code that the page never shows", async () => {
    standIn.enter("rose@example.com");
    await open(ADDRESS);
    expect(container.querySelector("h1")?.textContent).toBe("Is this your Mac?");
    expect(container.textContent).toContain("RIVER");
    expect(container.textContent).toContain("rose@example.com");
    expect(standIn.seen).not.toContain("POST /api/cloud/keys/code");
    act(() => yes()?.click());
    await vi.waitFor(async () => {
      await act(() => Promise.resolve());
      expect(left).toHaveLength(1);
    });
    const back = new URL(left[0] ?? "");
    expect([back.origin, back.pathname]).toEqual(["http://127.0.0.1:4290", "/api/console/signed-in"]);
    expect(Object.fromEntries(back.searchParams)).toEqual({ code: "BLUE2-MAC22", state: "a-random-state" });
    expect(container.textContent).not.toContain("BLUE2");
    expect(container.querySelector('[data-quint="makeKey"]')?.getAttribute("data-story")).toBe('spec/cloud/access.md, "Story: Open an account and keep my keys to myself"');
  });

  test("somebody who is not signed in comes back here after signing in, and an address that Bluebox did not make asks nothing", async () => {
    await open(ADDRESS);
    const signIn = Array.from(container.querySelectorAll("a")).find((link) => link.textContent?.trim() === "Sign in" && link.href.includes("next="));
    expect(nextPage(new URL(signIn?.href ?? ORIGIN).searchParams.get("next"))).toBe(ADDRESS);
    act(() => root?.unmount());
    container.remove();
    standIn.enter("rose@example.com");
    for (const wrong of ["/mac", `/mac/${PROOF}`, `/mac/${PROOF}?port=evil.example&state=a-random-state`, `/mac/${PROOF}?port=70000&state=a-random-state`, "/mac/xyz?port=4290&state=a-random-state"]) {
      await open(wrong);
      expect(container.querySelector("h1")?.textContent, wrong).toBe("Open this page from Bluebox");
      expect(yes(), wrong).toBeUndefined();
      act(() => root?.unmount());
      container.remove();
    }
  });
});
