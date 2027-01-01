// @vitest-environment happy-dom
// spec/cloud/watch.md, "Story: Know when something is wrong without looking"
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import { OWNER, StandIn } from "./stand-in.ts";

const ORIGIN = "https://cloud.example";

interface AddressBar {
  readonly happyDOM: { readonly setURL: (address: string) => void };
}

let standIn: StandIn;
let root: Root | undefined;
let container: HTMLElement;

async function openDesk(): Promise<string> {
  (window as unknown as AddressBar).happyDOM.setURL(`${ORIGIN}/desk`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<App />));
  await vi.waitFor(async () => {
    await act(() => Promise.resolve());
    expect(container.textContent).toContain("How it runs");
  });
  return container.querySelector(`[data-story^="spec/cloud/watch.md"]`)?.textContent ?? "";
}

describe("How the service runs, on the owner page", () => {
  beforeAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await import("../src/cloud/DeskPage.tsx");
  });

  beforeEach(() => {
    standIn = new StandIn(ORIGIN);
    standIn.enter(OWNER);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input instanceof Request ? input : new URL(input, ORIGIN), init);
      return (await standIn.answer(request)) ?? new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } });
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  test("shows what worked and failed, and nothing alarming while all is well", async () => {
    const seen = await openDesk();
    expect(seen).toContain("1,204 worked, 3 failed");
    expect(seen).toContain("Last backup");
    expect(seen).not.toContain("none yet");
    expect(seen).not.toContain("has not looked at itself");
    expect(seen).not.toContain("Not set up yet");
  });

  test("says when the timer stands still, when there is no copy yet, and what is missing, by name", async () => {
    const { health } = standIn.desk;
    standIn.desk = {
      ...standIn.desk,
      health: { ...health, awake: false, lookedAt: 0, backupAt: 0, missing: [{ door: "Selling", names: ["STRIPE_WEBHOOK_SECRET"] }] },
    };
    const seen = await openDesk();
    expect(seen).toContain("has not looked at itself for a while");
    expect(seen).toContain("not yet");
    expect(seen).toContain("none yet");
    expect(seen).toContain("Selling: STRIPE_WEBHOOK_SECRET");
  });
});
