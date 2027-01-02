// @vitest-environment happy-dom
// spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"; spec/cloud/money.md, "Story: Pay first, then use"
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { App } from "../src/App.tsx";
import { DAY_LIMITS } from "../src/cloud/words.ts";

const HOSTED = "https://cloud.blueboxphone.com";
const PAGES = ["/", "/voice", "/create", "/dashboard", "/calls", "/call", "/set-up", "/plans", "/prices", "/developers", "/keys", "/run", "/sign-in", "/account", "/billing", "/approve/ask_1", "/desk", "/terms", "/privacy"];

interface AddressBar {
  readonly happyDOM: { readonly setURL: (address: string) => void };
}

async function look(address: string): Promise<{ readonly text: string; readonly links: readonly string[]; readonly asked: readonly string[] }> {
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    asked.push(new URL(input instanceof Request ? input.url : input, address).href);
    return Promise.resolve(new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } }));
  });
  (window as unknown as AddressBar).happyDOM.setURL(address);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<App />));
  await vi.waitFor(async () => {
    await act(() => Promise.resolve());
    expect(asked.some((href) => href.endsWith("/api/cloud/offer"))).toBe(true);
    expect(container.textContent).not.toContain("Loading…");
  });
  const seen = {
    text: container.textContent ?? "",
    links: Array.from(container.querySelectorAll("a"), (anchor) => anchor.href),
    asked,
  };
  act(() => root.unmount());
  container.remove();
  return seen;
}

describe("Where the pages are", () => {
  beforeAll(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await Promise.all(Object.values(import.meta.glob("../src/{cloud,calls}/*Page.tsx")).map((load) => load()));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("the public site links to the hosted service once, and only when it was told the address", async () => {
    for (const page of ["/", "/plans"]) {
      const without = await look(`https://blueboxphone.com${page}`);
      expect(without.text).toContain("This is not open yet.");
      expect(without.links.filter((href) => href.startsWith(HOSTED))).toHaveLength(0);
    }

    vi.stubEnv("VITE_BLUEBOX_HOSTED_URL", `${HOSTED}/`);
    for (const page of ["/", "/plans", "/voice"]) {
      const told = await look(`https://blueboxphone.com${page}`);
      expect(told.links.filter((href) => href.startsWith(HOSTED)), page).toHaveLength(1);
      expect(told.links.filter((href) => href.includes("/billing")), page).toHaveLength(0);
      expect(told.asked.filter((href) => href.startsWith(HOSTED)), page).toHaveLength(0);
    }

    vi.stubEnv("VITE_BLUEBOX_HOSTED_URL", "http://not-safe.example");
    expect((await look("https://blueboxphone.com/plans")).text).toContain("This is not open yet.");
  });

  test("a copy on a person's own computer or an unknown address sells nothing and links to no service", async () => {
    vi.stubEnv("VITE_BLUEBOX_HOSTED_URL", HOSTED);
    for (const origin of ["http://127.0.0.1:4290", "http://192.168.1.20:4290", "https://my-tunnel.example"]) {
      for (const page of PAGES) {
        const { links, asked } = await look(`${origin}${page}`);
        expect(links.filter((href) => href.startsWith(HOSTED) || href.includes("/billing")), page).toEqual([]);
        expect(asked.every((href) => href === `${origin}/health` || href.startsWith(`${origin}/api/`)), page).toBe(true);
      }
    }
  });

  test("the published pages load scripts and send data only to their own address, may use the microphone there, and no site can frame them", () => {
    const headers = fs.readFileSync(path.resolve(import.meta.dirname, "../public/_headers"), "utf8");
    for (const rule of ["script-src 'self';", "connect-src 'self';", "form-action 'self';", "frame-ancestors 'none'", "media-src 'self' blob:;", "microphone=(self)"]) {
      expect(headers).toContain(rule);
    }
  });

  test("the daily limits in the words of the billing, pricing and terms pages are the ones the wallet is proved with", () => {
    const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8");
    const rules = read("../../../spec/cloud/money.md");
    expect(rules).toContain("pure val highestDayLimit = 25000000");
    expect(rules).toContain("pure val firstWeekDayLimit = 10000000");
    expect(rules).toContain("(w.payments.length() == 0 or day < w.firstDay + 7) and w.dayLimit > firstWeekDayLimit");
    expect(DAY_LIMITS).toBe("The highest limit is $25 a day, and $10 a day until seven days after your first payment.");
    for (const page of ["BillingPage", "PlansPage", "TermsPage"]) {
      expect(read(`../src/cloud/${page}.tsx`), page).toContain("{DAY_LIMITS}");
    }
  });
});
