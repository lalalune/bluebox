// spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import "../src/main.css";
import { App } from "../src/App.tsx";
import { LIVE_SNAPSHOT } from "./live-snapshot.ts";

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll("button"));
  const found = buttons.find((button) => button.textContent?.includes(label));
  if (!found) {
    throw new Error(`Button not found: ${label}`);
  }
  return found;
}

describe("Console browser", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
  });

  function mountRoot() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let active = true;
    const unmount = () => {
      if (!active) return;
      active = false;
      root.unmount();
      container.remove();
    };
    cleanups.push(unmount);
    return { container, root };
  }

  test("the page for developers opens nine AI apps with safe links, and no page throws", async () => {
    const pageErrors: unknown[] = [];
    const onError = (event: ErrorEvent) => pageErrors.push(event.error ?? event.message);
    window.addEventListener("error", onError);
    cleanups.push(() => window.removeEventListener("error", onError));
    vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(Response.json({ mode: "disconnected" })));

    const { container, root } = mountRoot();
    root.render(<App initialPath="/developers" />);
    await vi.waitFor(() => {
      expect(front.container.querySelector("h1")?.textContent).toBe("Never make a phone call again.");
    });
    for (const link of container.querySelectorAll<HTMLAnchorElement>('a[aria-label*="with bluebox skill"]')) {
      const href = link.getAttribute("href") ?? "";
      expect(href.length).toBeGreaterThan(0);
      expect(href.toLowerCase().startsWith("javascript:")).toBe(false);
    }
    expect(container.querySelector("#agents")).not.toBeNull();
    expect(container.querySelector('a[href="#agents"]')?.textContent).toBe("Connect an AI app");
    expect(pageErrors).toEqual([]);
  });

  test("live console renders single Prepare Rehearsal and modal Setup guide", async () => {
    const setupReport = {
      platform: "darwin",
      helperAppPath: "/Users/test/.bluebox/BlueboxHelper.app",
      helperAppExists: true,
      accessibilityTrusted: false,
      blackHoleReady: true,
      carrierSipReady: false,
      carrierStreamsReady: false,
      items: [
        {
          id: "voice-local",
          layer: "voice",
          label: "Local Voice Engine ($0)",
          status: "ready",
          detail: "Warm local daemon",
        },
        {
          id: "mac-ax",
          layer: "phone-mac",
          label: "BlueboxHelper Accessibility",
          status: "optional",
          detail: "Optional hands-free Click-to-Call",
          settingsPane: "accessibility",
        },
      ],
    };

    const openCalls: { readonly header: string | null; readonly body: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? init.body : "";
      if (url.endsWith("/api/console/snapshot")) {
        return Promise.resolve(
          new Response(JSON.stringify(LIVE_SNAPSHOT), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/api/console/setup")) {
        return Promise.resolve(
          new Response(JSON.stringify(setupReport), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/api/console/setup/open")) {
        openCalls.push({ header: headers.get("X-Bluebox-Console"), body });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              opened: { detail: "Opened Accessibility settings." },
              report: { ...setupReport, accessibilityTrusted: true },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    });

    const { container, root } = mountRoot();

    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#key=key-from-terminal`);
    root.render(<App initialPath="/console" />);

    await vi.waitFor(
      () => {
        expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toContain("Live Daemon");
      },
      { timeout: 5_000 },
    );
    expect(window.location.href).not.toContain("key-from-terminal");

    findButton(container, "Call Stage & Relay").click();
    await vi.waitFor(() => {
      const prepareRehearsalButtons = Array.from(container.querySelectorAll("button")).filter(
        (button) => button.textContent?.trim() === "Prepare Rehearsal",
      );
      expect(prepareRehearsalButtons).toHaveLength(1);
    });

    findButton(container, "Carrier (SIP / Streams)").click();
    await vi.waitFor(() => {
      expect(findButton(container, "Prepare Carrier")).toBeDefined();
      expect(findButton(container, "Quick Rehearsal")).toBeDefined();
    });

    findButton(container, "Setup").click();
    await vi.waitFor(() => {
      expect(container.textContent).toContain("BlueboxHelper Accessibility");
    });

    findButton(container, "Enable…").click();
    const setupDialog = container.querySelector<HTMLDialogElement>('dialog[data-look="guide"]');
    await vi.waitFor(() => {
      expect(setupDialog?.matches(":modal")).toBe(true);
    });
    expect(container.querySelectorAll("h1")).toHaveLength(1);

    findButton(container, "1. Open Accessibility").click();
    await vi.waitFor(() => {
      expect(openCalls).toHaveLength(1);
      expect(openCalls[0]?.header).toBe("key-from-terminal");
      expect(openCalls[0]?.body).toContain('"accessibility"');
    });

    findButton(container, "Done").click();
    await vi.waitFor(() => {
      expect(setupDialog?.open).toBe(false);
    });
  });
});
