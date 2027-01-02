// @vitest-environment happy-dom
// spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"; spec/core/home.md, "Story: Pick who speaks for me and see what I have left"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"
import { withBlueboxStore } from "@bluebox/cli";
import { BLUEBOX_VERSION, type ConsoleSnapshot } from "@bluebox/core";
import { Effect } from "effect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import { GOOD_KEY, HomeStandIn } from "./home-stand-in.ts";
import { startRealServer, type RealServer } from "./real-server.ts";

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll("button"));
  const found = buttons.find((button) => button.textContent?.includes(label));
  if (!found) {
    throw new Error(`Button not found: ${label}`);
  }
  return found;
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Reflect.set(proto, "value", value, input);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Bluebox Console UI (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', () => {
  const cleanups: (() => void)[] = [];

  beforeAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await Promise.all([
      import("../src/ConsolePage.tsx"),
      import("../src/components/CallStagePanel.tsx"),
      import("../src/components/VoicePanel.tsx"),
      import("../src/components/PairingPanel.tsx"),
      import("../src/components/SetupPanel.tsx"),
    ]);
  });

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
      act(() => {
        root.unmount();
      });
      container.remove();
    };
    cleanups.push(unmount);
    return { container, root, unmount };
  }

  function stubDisconnectedEndpoint() {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ mode: "disconnected" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }

  test("the page for developers has nine agent launchers, how calls stay safe, and commands to copy", async () => {
    stubDisconnectedEndpoint();
    const { container, root } = mountRoot();
    await act(async () => {
      root.render(<App initialPath="/developers" />);
      await flushMicrotasks();
    });
    await vi.waitFor(async () => {
      await act(() => flushMicrotasks());
      expect(container.querySelector("h1")?.textContent).toBe("For developers");
    });

    expect(container.querySelector('a[aria-label="bluebox Home"]')?.getAttribute("href")).toBe("/");
    expect(container.textContent).toContain(`Bluebox ${BLUEBOX_VERSION}, MIT license. Its rules are written down and proved.`);
    const launchers = Array.from(container.querySelectorAll('a[aria-label*="with bluebox skill"]'));
    expect(launchers).toHaveLength(9);
    const hrefs = launchers.map((el) => el.getAttribute("href") ?? "");
    for (const start of ["antigravity://", "codex://", "claude://", "grokbot://", "https://chatgpt.com/", "cursor://", "openclaw://", "hermes://"]) {
      expect(hrefs.some((href) => href.startsWith(start)), start).toBe(true);
    }
    expect(container.textContent).toContain("no number has to be allowed first");
    expect(container.textContent).toContain("A switch for people who want it, off from the start.");

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    for (const [name, text] of [
      ["Copy SKILL.md prompt", `Read ${window.location.origin}/SKILL.md and follow it.`],
      [
        "Copy: Install and start",
        "curl -fsSL https://raw.githubusercontent.com/NubsCarson/bluebox/main/scripts/install.sh | sh\n~/.local/bin/bluebox serve",
      ],
    ] as const) {
      await act(async () => {
        (container.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement).click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenLastCalledWith(text);
    }
    expect(container.querySelector('pre[role="region"]')?.getAttribute("tabindex")).toBe("0");
  });

  test("the first page of a running Bluebox is for calls and sells nothing, and its help leads to the Control Panel", async () => {
    const home = new HomeStandIn();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input instanceof Request ? input : new URL(input, "http://127.0.0.1:4290"), init);
      return (await home.answer(request)) ?? new Response("", { status: 404 });
    });
    home.key = GOOD_KEY;
    for (const [path, title, ways] of [
      ["/", "Who should Bluebox call, and what for?", 0],
      ["/call/help", "What to try", 1],
    ] as const) {
      const { container, root, unmount } = mountRoot();
      await act(async () => {
        root.render(<App initialPath={path} />);
        await flushMicrotasks();
      });
      await vi.waitFor(async () => {
        await act(() => flushMicrotasks());
        expect(container.querySelector("h1")?.textContent).toBe(title);
      });
      expect(Array.from(container.querySelectorAll('nav[aria-label="Main"] a'), (each) => each.textContent)).toEqual(["More"]);
      expect(container.querySelectorAll('a[href="/console"]')).toHaveLength(ways);
      expect(container.querySelectorAll('a[href="/voice"], a[href^="/billing"], a[href="/plans"]')).toHaveLength(0);
      unmount();
    }
  });

  test("renders /console offline connection card without fake static data when daemon is disconnected", async () => {
    stubDisconnectedEndpoint();
    const { container, root } = mountRoot();

    await act(async () => {
      root.render(<App initialPath="/console" />);
      await flushMicrotasks();
    });

    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toContain("Offline");
    });
    expect(container.textContent).toContain("No Local Bluebox Daemon Connected");
    expect(container.querySelector('a[href="/"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Sandbox Mode");
  });
});

const SETUP_REPORT = {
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

describe('the Control Panel on a real Bluebox server (spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens")', () => {
  type Sent = { readonly path: string; readonly key: string | null; readonly body: string };
  type Answer = (path: string, init: RequestInit) => Promise<Response> | undefined;
  let server: RealServer;
  let sent: Sent[] = [];
  let unmount: () => void = () => undefined;

  beforeAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
    server = await startRealServer();
  }, 60_000);

  afterAll(async () => {
    await server.stop();
  });

  beforeEach(() => {
    sent = [];
    window.localStorage.clear();
  });

  afterEach(() => {
    unmount();
    vi.restoreAllMocks();
  });

  function openConsole(key: string, answer: Answer = () => undefined): HTMLElement {
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init = {}) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!target.startsWith("/")) return Promise.reject(new Error("offline"));
      sent.push({
        path: target,
        key: new Headers(init.headers).get("X-Bluebox-Console"),
        body: typeof init.body === "string" ? init.body : "",
      });
      return answer(target, init) ?? server.fetch(target, init);
    });
    window.location.hash = key === "" ? "" : `#key=${key}`;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    root.render(<App initialPath="/console" />);
    unmount = () => {
      root.unmount();
      container.remove();
    };
    return container;
  }

  async function sees(container: HTMLElement, text: string): Promise<void> {
    await vi.waitFor(() => expect(container.textContent).toContain(text), { timeout: 8000 });
  }

  async function press(container: HTMLElement, label: string): Promise<void> {
    await vi.waitFor(() => expect(findButton(container, label).disabled).toBe(false), { timeout: 8000 });
    findButton(container, label).click();
  }

  async function type(container: HTMLElement, label: string, value: string): Promise<void> {
    const field = await vi.waitFor(() => {
      const found = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
      if (!found) throw new Error(`Field not found: ${label}`);
      return found;
    });
    setInputValue(field, value);
  }

  function tick(container: HTMLElement, id: string): void {
    (container.querySelector(id) as HTMLButtonElement).click();
  }

  async function asksFirst(container: HTMLElement, expected: boolean): Promise<void> {
    await vi.waitFor(() => expect(container.querySelector("#bluebox-asks-first")?.getAttribute("aria-checked")).toBe(String(expected)));
  }

  async function serverSnapshot(): Promise<ConsoleSnapshot> {
    const response = await server.fetch("/api/console/snapshot", { headers: { "X-Bluebox-Console": server.key } });
    return (await response.json()) as ConsoleSnapshot;
  }

  test("tells a person how to unlock /console when this browser has no key", async () => {
    const container = openConsole("");
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Locked");
    });
    expect(container.textContent).toContain("Open the Control Panel From Your Terminal");
    expect(container.querySelector("pre")?.textContent).toBe("~/.local/bin/bluebox console");
  });

  test('every tab changes the real server and shows what it answers (spec/voice/index.md, "Story: Track daemon readiness and register or clone voices with consent"; spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease")', async () => {
    const container = openConsole(server.key, (path) => {
      if (path === "/api/console/setup") return Promise.resolve(Response.json(SETUP_REPORT));
      if (path === "/api/console/setup/open") {
        return Promise.resolve(
          Response.json({ opened: { detail: "Opened Accessibility settings." }, report: { ...SETUP_REPORT, accessibilityTrusted: true } }),
        );
      }
      return undefined;
    });
    await sees(container, "Live Daemon");
    expect(window.location.hash).toBe("");
    expect(sent[0]).toMatchObject({ path: "/api/console/snapshot", key: server.key });
    expect(container.textContent).toContain(server.dir);
    const fresh = await serverSnapshot();
    expect(fresh.policy).toMatchObject({ asksFirst: false, requireDisclosure: true, addressBook: [], neverAgain: [] });
    expect(fresh.voice.voices).toHaveLength(8);

    await asksFirst(container, false);
    tick(container, "#bluebox-asks-first");
    await asksFirst(container, true);
    expect(sent.find((request) => request.path === "/api/console/action")).toMatchObject({
      key: server.key,
      body: '{"action":"setAsksFirst","payload":{"asks":true}}',
    });
    tick(container, "#bluebox-asks-first");
    await asksFirst(container, false);
    await type(container, "Phone number to save", "(415) 555-0123");
    await press(container, "Save");
    await sees(container, "Saved +1 (415) 555-0123");
    tick(container, "#bluebox-require-disclosure");
    await sees(container, "AI sentence in practice calls disabled");
    await press(container, "Stop everything");
    await sees(container, "Stop pressed; 0 call(s) ended");
    expect((await serverSnapshot()).policy).toMatchObject({ asksFirst: false, requireDisclosure: false, addressBook: ["+14155550123"] });
    await press(container, "Remove");
    await sees(container, "Nobody is saved yet");

    await press(container, "Call Stage & Relay");
    await sees(container, "Prepare Session");
    expect(
      Array.from(container.querySelectorAll("button")).filter((button) => button.textContent?.trim() === "Prepare Rehearsal"),
    ).toHaveLength(1);
    await press(container, "Prepare Rehearsal");
    await press(container, "Start Rehearsal");
    await type(container, "Simulate caller utterance", "Can we book a table at 7pm?");
    await press(container, "Caller Says");
    await sees(container, "Can we book a table at 7pm?");
    await type(container, "Agent relay reply", "Yes, 7pm is confirmed with sk_car_1234567890abcdef.");
    await press(container, "Send Agent Reply");
    await sees(container, "Yes, 7pm is confirmed with [REDACTED:CARTESIA_KEY].");
    expect((await serverSnapshot()).call).toMatchObject({
      audioLeaseOwner: "",
      calls: [{ status: "CallLive", mode: "Rehearsal", audioRouteLeased: false, turnCount: 3 }],
    });

    expect((container.querySelector('select[aria-label="Call voice"]') as HTMLSelectElement).value).toBe("af_heart");
    expect(Array.from(container.querySelectorAll('select[aria-label="Call voice"] option'), (option) => option.textContent)).toContain("Heart (af_heart)");

    expect(() => findButton(container, "Local Voice Lab")).toThrow();
    await press(container, "Voice");
    await sees(container, "Your voices");
    await sees(container, "Connect this Mac with your account first.");
    expect(sent.find((request) => request.path === "/api/console/voices")).toMatchObject({ key: server.key });
    const fold = container.querySelector<HTMLDetailsElement>('details[data-story=\'spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"\'][data-quint="engineSource"]');
    expect(fold?.querySelector("summary")?.textContent).toBe("Use a voice on this computer instead");
    expect(fold?.open).toBe(false);
    const outside = container.cloneNode(true) as HTMLElement;
    outside.querySelector("details")?.remove();
    expect(outside.textContent).not.toMatch(/local|Paradee|Kokoro|Pocket|Qwen|Cartesia|Clone Voice|Audition/i);
    for (const tool of ["Audition Voice", "Clone Voice"]) expect(findButton(container, tool).closest("details")).toBe(fold);
    (fold as HTMLDetailsElement).open = true;
    expect(fold?.textContent).toContain("Bluebox runs with the engines on this computer right now");
    expect(fold?.textContent).toContain("Engine Readiness");
    for (const engine of ["Paradee-8M", "Kokoro-82M", "Phonon-2 MLX", "FluidAudio"]) {
      expect(fold?.textContent).toContain(engine);
    }
    await press(container, "Audition Voice");
    await vi.waitFor(() => expect(container.textContent).toMatch(/(Playing af_heart|Received) .*bytes/));
    const speech = sent.find((request) => request.path === "/tts/bytes");
    expect(speech?.key).toBeNull();
    expect(speech?.body).toContain('"af_heart"');

    await type(container, "Cloned voice name", "Studio Host");
    (container.querySelector("#bluebox-speaker-consent") as HTMLButtonElement).click();
    expect(findButton(container, "Clone Voice").disabled).toBe(true);
    const picker = container.querySelector('input[aria-label="Voice sample audio file"]') as HTMLInputElement;
    Object.defineProperty(picker, "files", {
      configurable: true,
      value: [new File(["RIFF".padEnd(200, "x")], "me.wav", { type: "audio/wav" })],
    });
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    await press(container, "Clone Voice");
    await vi.waitFor(async () => {
      const response = await server.fetch("/voices");
      const { data } = (await response.json()) as { readonly data: readonly Record<string, unknown>[] };
      expect(data).toContainEqual(expect.objectContaining({ name: "Studio Host", access: "private", consent_recorded: true }));
    });

    await press(container, "Agent Pairing");
    await type(container, "Agent client name", "claude-code-mcp");
    await press(container, "Request Code");
    await sees(container, "If you connect it, it may: see your list of voices;");
    await sees(container, "read all your calls and what was said in them.");
    await press(container, "Connect");
    await press(container, "Issue Token");
    await sees(container, "shown once.");
    const token = /bbx_[\w-]{43}/.exec(container.textContent ?? "")?.[0] ?? "";
    expect(token).not.toBe("");
    expect(container.textContent).toContain("sha256:");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    (container.querySelector('button[aria-label="Copy bearer token"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(token));
    await press(container, "Done");
    await vi.waitFor(() => expect(container.textContent).not.toContain("bbx_"));
    const paired = await serverSnapshot();
    expect(paired.pairing.tokens[0]?.status).toBe("TokenActive");
    expect(JSON.stringify(paired)).not.toContain(token);
    expect(container.textContent).toContain("@elizaos/plugin-bluebox");
    await press(container, "Revoke");
    await vi.waitFor(async () => expect((await serverSnapshot()).pairing.tokens[0]?.status).toBe("TokenRevoked"));

    await press(container, "Setup");
    await sees(container, "BlueboxHelper Accessibility");
    await press(container, "Enable…");
    await press(container, "1. Open Accessibility");
    await sees(container, "Opened Accessibility settings.");
    expect(sent.find((request) => request.path === "/api/console/setup/open")).toMatchObject({
      key: server.key,
      body: expect.stringContaining('"accessibility"') as string,
    });
  }, 60_000);

  const actionOf = (init: RequestInit) => (JSON.parse(init.body as string) as { readonly action: string }).action;
  const actions = () => sent.filter((request) => request.path === "/api/console/action").map((request) => request.body);

  test("sends one action at a time in the order of the clicks, and shows why the server refused one", async () => {
    let release: () => void = () => undefined;
    const container = openConsole(server.key, (path, init) => {
      if (path !== "/api/console/action") return undefined;
      if (actions().length === 1) {
        return new Promise<void>((resolve) => {
          release = resolve;
        }).then(() => server.fetch(path, init));
      }
      return actionOf(init) === "stopEverything"
        ? server.fetch(path, { ...init, headers: { ...init.headers, "X-Bluebox-Console": "an-old-key" } })
        : undefined;
    });
    await sees(container, "Live Daemon");
    tick(container, "#bluebox-asks-first");
    tick(container, "#bluebox-require-disclosure");
    expect(actions()).toHaveLength(1);
    release();
    await sees(container, "AI sentence in practice calls disabled");
    await asksFirst(container, true);
    expect(actions().map((body) => /"action":"(\w+)/.exec(body)?.[1])).toEqual(["setAsksFirst", "setRequireDisclosure"]);

    await press(container, "Stop everything");
    await vi.waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        'The Control Panel is locked. Run "pnpm bluebox console" on this computer to open it.',
      ),
    );
    expect((await serverSnapshot()).metadata.lastNotice).not.toContain("Stop pressed");
  });

  test("stop does not wait for an action that hangs, and a snapshot with an unsafe address is not trusted", async () => {
    let aborted = false;
    const container = openConsole(server.key, (path, init) => {
      if (path !== "/api/console/action" || actionOf(init) !== "setAsksFirst") return undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    await sees(container, "Live Daemon");
    tick(container, "#bluebox-asks-first");
    await vi.waitFor(() => expect(actions()).toHaveLength(1));
    await press(container, "Stop everything");
    await sees(container, "Stop pressed; 0 call(s) ended");
    expect(aborted).toBe(true);
    unmount();

    const unsafe = openConsole(server.key, () =>
      serverSnapshot().then((snapshot) => Response.json({ ...snapshot, baseUrl: "javascript:alert(1)" })),
    );
    await vi.waitFor(() => {
      expect(unsafe.querySelector('[aria-label="Console connection mode"]')?.textContent).toBe("Offline");
    });
  });

  test('a call that an agent prepared shows its task and the whole command that Copy copies, and an unsafe stored one shows none (spec/call/index.md, "Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call")', async () => {
    await withBlueboxStore(server.dir, async (store) => {
      for (const [callId, objective] of [["from-an-agent", "Book a table for two"], ["x'; touch owned; '", "Unsafe id"]] as const) {
        await Effect.runPromise(
          store.callMachine.send({ type: "prepareCall", callId, idempotencyKey: callId, destination: "+14155550123", voiceId: "af_heart; touch owned", mode: "MacContinuity", recordRequested: false }),
        );
        const now = Date.now();
        await Effect.runPromise(
          store.upsertCallRecord({
            callId, idempotencyKey: callId, destination: "+14155550123", voiceId: "af_heart", mode: "MacContinuity", status: "CallPrepared", objective, systemPrompt: "", transport: "mac-continuity",
            remoteCallId: "", recordRequested: false, recordingConsent: "ConsentNone", recordingSaved: false, recordingPath: "", audioRouteLeased: false, needsHangup: false, turnCount: 0, outcome: "", metadataJson: "{}", createdAt: now, updatedAt: now, endedAt: undefined,
          }),
        );
      }
    });
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
    });
    const container = openConsole(server.key);
    await sees(container, "Live Daemon");
    await press(container, "Call Stage & Relay");
    await sees(container, "Task: Book a table for two");
    const buttons = container.querySelectorAll<HTMLButtonElement>('button[aria-label="Copy call command"]');
    expect(buttons).toHaveLength(1);
    buttons[0]?.click();
    await vi.waitFor(() => expect(copied).toHaveLength(1));
    expect(copied[0]).toBe(`pnpm bluebox call live --id from-an-agent --auto-ui --data-dir ${server.dir}`);
    expect(container.querySelector("code")?.textContent).toBe(copied[0]);

    await press(container, "Mac Continuity");
    await type(container, "Call destination", "(415) 555-0123");
    await type(container, "Call task", "Ask when the shop opens");
    await press(container, "Prepare MacContinuity");
    await sees(container, "Task: Ask when the shop opens");
  });
});
