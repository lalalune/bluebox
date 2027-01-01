// spec/core/plans.md, "Story: See what hosting costs"
import { afterEach, describe, expect, test, vi } from "vitest";
import { CLOUD_ITEMS, CLOUD_METERS, Plans } from "@bluebox/core";
import { invokeCli } from "./harness.ts";

describe("The prices a person sees on their own computer", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("come from the one price list, say what this program costs, and ask nobody", async () => {
    const calls = vi.spyOn(globalThis, "fetch");
    const { code, stdout } = await invokeCli(["billing"]);
    expect(code).toBe(0);
    expect(stdout).toContain("Your first call is free. Then from $9 a month (planned).");
    expect(stdout).toContain("This program costs nothing. The voice, the ears and the brain it uses are the hosted ones. After the first call they are paid from your plan.");
    expect(stdout).toContain("What hosted Bluebox costs, once it is open:");
    expect(stdout).toContain("Link: $5.00 a month, 1 link\n");
    expect(stdout).toContain("Starter: $9.00 a month, 1 copied voice, $9.00 to spend, about 90 minutes of speech\n");
    expect(stdout).toContain("Creator: $19.00 a month, 3 copied voices, $19.00 to spend, about 190 minutes of speech\n");
    expect(stdout).toContain("Studio: $39.00 a month, 10 copied voices, 1 link, $39.00 to spend, about 390 minutes of speech\n");
    expect(stdout).toContain("Top-up: $25.00 once, $25.00 to spend, about 250 minutes of speech\n");
    expect(stdout).toContain("Top-up: $100.00 once, $100.00 to spend, about 1000 minutes of speech (not for sale yet)");
    expect(stdout).toContain("$0.10 for 1,000 letters");
    expect(stdout).toContain("$0.0108 a minute");
    expect(stdout).toContain("Thinking: $0.002 for 1,000 tokens in or out, about 750 words\n");

    const json = JSON.parse((await invokeCli(["billing", "plans", "--json"])).stdout) as {
      readonly data: {
        readonly items: readonly { readonly item: Plans.Item; readonly priceCents: number }[];
        readonly prices: readonly { readonly meter: Plans.Meter; readonly unitPriceMicros: number }[];
      };
    };
    expect(json.data.items.map(({ item, priceCents }) => [item, priceCents])).toEqual(
      CLOUD_ITEMS.map((item) => [item, Plans.priceCents(item)]),
    );
    expect(json.data.prices).toEqual(CLOUD_METERS.map((meter) => ({ meter, unitPriceMicros: Plans.unitPriceMicros(meter) })));
    expect(calls).not.toHaveBeenCalled();
  });

  test("never print a Stripe secret, and offer no hosted mode to check", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "cli_hosted_secret_must_never_print");
    vi.stubEnv("BLUEBOX_MODE", "hosted");
    for (const wanted of ["plans", "status", "check"]) {
      const { code, stdout, stderr } = await invokeCli(["billing", wanted, "--json"]);
      expect(code).toBe(wanted === "plans" ? 0 : 2);
      expect(stdout + stderr).not.toContain("cli_hosted_secret_must_never_print");
    }
  });
});
