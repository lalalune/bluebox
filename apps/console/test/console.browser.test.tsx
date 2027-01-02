// spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"; spec/core/home.md, "Story: Pick who speaks for me and see what I have left"; spec/cloud/voices.md, "Story: Speak with my own copied voice"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import type {} from "@vitest/browser-playwright";
import { page } from "vitest/browser";
import "../src/main.css";
import { App } from "../src/App.tsx";
import { DANIEL, HomeStandIn, NOT_HEARD, NO_YES, OWN_VOICE, READ_ALOUD, SKYLAR } from "./home-stand-in.ts";
import { LIVE_SNAPSHOT } from "./live-snapshot.ts";
import { testRecording } from "./stand-in.ts";

const PICK_STORY = 'spec/core/home.md, "Story: Pick who speaks for me and see what I have left"';
const COPY_STORY = 'spec/cloud/voices.md, "Story: Speak with my own copied voice"';
const ENGINE_STORY = 'spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"';
const LOCAL_WORDS = /local|on this computer|Paradee|Kokoro|Pocket|Qwen|Cartesia|Clone Voice|Audition/i;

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
      expect(container.querySelectorAll('a[aria-label*="with bluebox skill"]')).toHaveLength(9);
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

  // spec/core/home.md, "Story: Pick who speaks for me and see what I have left"; spec/cloud/voices.md, "Story: Speak with my own copied voice"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
  test("the Voice tab shows the voices of the account, and the engines on this computer stay behind one fold", async () => {
    const home = new HomeStandIn().ready();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input instanceof Request ? input : new URL(input, window.location.origin), init);
      return (await home.answer(request)) ?? new Response("{}", { status: 404 });
    });
    const { container, root } = mountRoot();
    root.render(<App initialPath="/console" />);
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
    const voice = (name: string) => page.getByRole("listitem", { name, exact: true });
    const speaking = () => Array.from(container.querySelectorAll('ul[aria-label="Your voices"] > li')).filter((row) => row.textContent.includes("Speaks in your calls")).map((row) => row.getAttribute("aria-label"));
    const tried = (path: string) => home.seen.filter((name) => name === path).length;

    await button("Voice").click();
    await expect.element(voice("Skylar").getByText("Warm and friendly, an American woman")).toBeVisible();
    expect(Array.from(container.querySelectorAll('ul[aria-label="Your voices"] > li'), (row) => row.getAttribute("aria-label"))).toEqual(["Skylar", "Daniel", "Me"]);
    expect(speaking()).toEqual(["Me"]);
    expect(container.textContent).toContain("1 of 3 own voices");
    expect(container.querySelector(`[data-story='${PICK_STORY}']`)).not.toBeNull();

    const fold = container.querySelector<HTMLDetailsElement>(`details[data-story='${ENGINE_STORY}'][data-quint="engineSource"]`);
    expect(fold?.open).toBe(false);
    const outside = container.cloneNode(true) as HTMLElement;
    outside.querySelector("details")?.remove();
    expect(outside.textContent).not.toMatch(LOCAL_WORDS);
    await page.getByText("Use a voice on this computer instead", { exact: true }).click();
    expect(fold?.open).toBe(true);
    await expect.element(page.getByRole("region", { name: "Start Bluebox with the engines on this computer", exact: true }).getByText("~/.local/bin/bluebox serve --local --spawn-voice")).toBeVisible();
    expect(fold?.textContent).toContain("a separate download of about 4 GB");
    expect(Array.from(fold?.querySelectorAll("button, input, select") ?? [], (control) => control.getAttribute("aria-label"))).toEqual(["Copy the command"]);
    expect(tried("POST /api/console/action")).toBe(0);

    await expect.element(voice("Skylar").getByRole("button", { name: "Rename", exact: true })).not.toBeInTheDocument();
    await expect.element(voice("Skylar").getByRole("button", { name: "Delete Skylar", exact: true })).not.toBeInTheDocument();
    const use = voice("Daniel").getByRole("button", { name: "Use this voice", exact: true });
    expect(use.element().getAttribute("data-story")).toBe(PICK_STORY);
    expect(use.element().getAttribute("data-quint")).toBe("whoSpeaks");
    await use.click();
    await vi.waitFor(() => expect(speaking()).toEqual(["Daniel"]));
    expect(home.pickedVoice).toBe(DANIEL);
    await voice("Skylar").getByRole("button", { name: "Listen", exact: true }).click();
    await expect.element(voice("Skylar").getByText("It says: “Hi, this is Skylar.”")).toBeVisible();
    expect(tried("POST /api/console/voices/try")).toBe(1);

    await button("Call Stage & Relay").click();
    const picker = page.getByLabelText("Call voice", { exact: true });
    await expect.element(picker).toHaveValue(DANIEL);
    expect(picker.element().getAttribute("data-story")).toBe(PICK_STORY);
    expect(Array.from(picker.element().querySelectorAll("option"), (option) => option.textContent)).toEqual(["Skylar", "Daniel (speaks in your calls)", "Me"]);
    await button("Prepare Rehearsal").click();
    await expect.element(page.getByText("(voice Daniel)", { exact: true })).toBeVisible();
    expect(home.asked.at(-1)).toMatchObject({ action: "prepareCall", payload: { voiceId: DANIEL } });
    await picker.selectOptions(SKYLAR);
    await button("Prepare Rehearsal").click();
    await expect.element(page.getByText("(voice Skylar)", { exact: true })).toBeVisible();
    expect(home.asked.at(-1)).toMatchObject({ action: "prepareCall", payload: { voiceId: SKYLAR } });
    expect(home.pickedVoice).toBe(DANIEL);

    await button(/^Voice/).click();
    await button("Add another voice").click();
    await expect.element(page.getByRole("region", { name: "Read this out loud", exact: true }).getByText(READ_ALOUD)).toBeVisible();
    expect(container.querySelector(`[data-story='${COPY_STORY}']`)).not.toBeNull();
    await page.getByText("I want to record with another app", { exact: true }).click();
    await page.getByLabelText(/^Read the same text out loud/).upload(testRecording(9));
    await expect.element(page.getByText("Does this sound like you?", { exact: true })).toBeVisible();
    const name = page.getByLabelText("Name of this voice", { exact: true });
    await expect.element(name).toHaveValue("My voice 2");
    const make = button("Make my voice");
    expect([make.element().getAttribute("data-story"), make.element().getAttribute("data-quint")]).toEqual([COPY_STORY, "mayMakeVoice"]);
    await name.fill(" ");
    await expect.element(make).toBeDisabled();
    await name.fill("Sunday me");

    home.personSays = () => false;
    await make.click();
    await expect.element(page.getByText(NO_YES)).toBeVisible();
    expect(home.recordings).toEqual([]);
    home.personSays = () => true;
    home.hearsTheSentence = false;
    await make.click();
    await expect.element(page.getByText(NOT_HEARD)).toBeVisible();
    expect(home.voices.map(({ name: each }) => each)).toEqual(["Skylar", "Daniel", "Me"]);
    home.hearsTheSentence = true;
    await make.click();
    await expect.element(page.getByText("Sunday me is ready, and it speaks in your calls from now on.", { exact: true })).toBeVisible();
    expect(home.recordings.at(-1)).toEqual({ sentenceId: "sen_1", name: "Sunday me", replaces: "", seconds: 9 });
    expect(tried("POST /api/console/voices/sentence")).toBe(1);
    await vi.waitFor(() => expect(speaking()).toEqual(["Sunday me"]));
    expect(container.textContent).toContain("2 of 3 own voices");

    await voice("Sunday me").getByRole("button", { name: "Rename", exact: true }).click();
    await page.getByLabelText("New name for Sunday me", { exact: true }).fill("Phone me");
    await button("Save name").click();
    await expect.element(voice("Phone me").getByText("Speaks in your calls")).toBeVisible();
    await voice("Me").getByRole("button", { name: "Delete Me", exact: true }).click();
    const sure = page.getByRole("group", { name: "Delete Me? You can't use it any more, and we can't bring it back.", exact: true });
    expect(home.voices.some(({ voiceId }) => voiceId === OWN_VOICE)).toBe(true);
    await sure.getByRole("button", { name: "Yes, delete it", exact: true }).click();
    await expect.element(voice("Me")).not.toBeInTheDocument();
    expect(home.voices.map(({ name: each }) => each)).toEqual(["Skylar", "Daniel", "Phone me"]);

    await button("Call Stage & Relay").click();
    await expect.element(page.getByLabelText("Call voice", { exact: true })).toHaveValue("voice_made_2");

    home.key = null;
    await button(/^Voice/).click();
    await expect.element(page.getByText("Connect this Mac with your account first.")).toBeVisible();
    await expect.element(button("Add another voice")).not.toBeInTheDocument();
    await expect.element(page.getByText("Use a voice on this computer instead", { exact: true })).toBeVisible();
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
