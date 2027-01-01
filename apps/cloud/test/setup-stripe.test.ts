// spec/core/plans.md, "Story: See what hosting costs"; spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { Plans } from "@bluebox/core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { FAKE_WEBHOOK_SECRET, FakeStripe } from "./fake-stripe.ts";

const SCRIPT = path.resolve(import.meta.dirname, "../../../scripts/setup-stripe.mjs");
const TEST_KEY = "sk_test_1234567890abcdef";
const WEBHOOK = ["--webhook", "https://cloud.example.com"];
const PERSON_AT_A_TERMINAL = `
import os, pty, sys
key, *command = sys.argv[1:]
pid, line = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
seen, typed = b"", False
while True:
    try:
        piece = os.read(line, 4096)
    except OSError:
        break
    if not piece:
        break
    seen += piece
    if not typed and b"nothing is shown" in seen and seen.endswith(b": "):
        typed = True
        os.write(line, key.encode() + b"\\r")
sys.stdout.write(seen.decode())
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
`;

describe("Setting up the shop in Stripe", () => {
  let stripe: FakeStripe;
  let folder = "";

  beforeEach(async () => {
    stripe = new FakeStripe();
    stripe.key = TEST_KEY;
    await stripe.start();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-stripe-"));
    fs.writeFileSync(path.join(folder, "wrangler.jsonc"), "{}");
    fs.mkdirSync(path.join(folder, "node_modules/wrangler/bin"), { recursive: true });
    fs.writeFileSync(
      path.join(folder, "node_modules/wrangler/bin/wrangler.js"),
      'require("fs").appendFileSync("handed-over.txt", process.argv.slice(2).join(" ") + " <- " + require("fs").readFileSync(0, "utf8") + "\\n");',
    );
  });

  afterEach(async () => {
    await stripe.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const run = (command: string, args: readonly string[]) =>
    new Promise<{ readonly worked: boolean; readonly shown: string }>((resolve) => {
      const env = { ...process.env, CLOUD_STRIPE_API: stripe.address };
      execFile(command, args, { env }, (error, stdout, stderr) => resolve({ worked: error === null, shown: stdout + stderr })).stdin?.end();
    });
  const setUp = (key: string, ...args: readonly string[]) =>
    run("python3", ["-c", PERSON_AT_A_TERMINAL, key, process.execPath, SCRIPT, "--folder", folder, ...args]);

  test("makes each thing once with the price of the list, and never shows the key", async () => {
    const settings = path.join(folder, ".dev.vars");
    fs.writeFileSync(settings, "KEEP=1\nSTRIPE_PRICE_TOPUP_10=price_old\n", { mode: 0o644 });
    const first = await setUp(TEST_KEY, "--local", ...WEBHOOK);
    expect(first.worked, first.shown).toBe(true);
    const saved = parseEnv(fs.readFileSync(settings, "utf8"));
    expect(saved).toMatchObject({ KEEP: "1", STRIPE_SECRET_KEY: TEST_KEY, STRIPE_WEBHOOK_SECRET: FAKE_WEBHOOK_SECRET });
    expect(fs.statSync(settings).mode & 0o777).toBe(0o600);
    for (const [setting, item] of [
      ["STRIPE_PRICE_LINK_MONTHLY", "Link"],
      ["STRIPE_PRICE_STARTER_MONTHLY", "Starter"],
      ["STRIPE_PRICE_CREATOR_MONTHLY", "Creator"],
      ["STRIPE_PRICE_STUDIO_MONTHLY", "Studio"],
      ["STRIPE_PRICE_TOPUP_10", "TopUp10"],
      ["STRIPE_PRICE_TOPUP_25", "TopUp25"],
    ] as const) {
      const price = stripe.get(saved[setting] ?? "");
      expect(price, setting).toMatchObject({ currency: "usd", unit_amount: Plans.priceCents(item) });
      expect(price.recurring !== null, setting).toBe(Plans.isMonthly(item));
      expect(first.shown).toContain(`${setting}=${price.id}`);
    }
    expect(stripe.all("webhook_endpoint")).toMatchObject([{ url: "https://cloud.example.com/stripe/webhook" }]);

    const made = stripe.calls.filter((call) => call.startsWith("POST")).length;
    const second = await setUp(TEST_KEY, "--put", ...WEBHOOK);
    expect(second.worked, second.shown).toBe(true);
    expect(stripe.calls.filter((call) => call.startsWith("POST"))).toHaveLength(made);
    expect(fs.readFileSync(path.join(folder, "handed-over.txt"), "utf8")).toBe(
      `secret put STRIPE_SECRET_KEY --name bluebox-cloud <- ${TEST_KEY}\n`,
    );
    for (const secret of [TEST_KEY, FAKE_WEBHOOK_SECRET]) expect(first.shown + second.shown).not.toContain(secret);
  }, 30_000);

  test("takes only a test key from a person, and makes nothing when something is wrong", async () => {
    for (const [key, args, why] of [
      ["sk_live_1234567890abcdef", ["--local"], "That is not a test key."],
      ["sk_test_wrong1234567890", ["--local"], "Stripe said no (401)"],
      [TEST_KEY, ["--live", "--local"], "A live key never goes into a local file."],
      [TEST_KEY, WEBHOOK, "--webhook needs --put or --local"],
      [TEST_KEY, ["--local", "--webhook", "http://cloud.example.com"], "--webhook needs an https address"],
    ] as const) {
      const { worked, shown } = await setUp(key, ...args);
      expect(worked, why).toBe(false);
      expect(shown).toContain(why);
      expect(shown).not.toContain(key);
    }
    const piped = await run(process.execPath, [SCRIPT, "--folder", folder, "--local"]);
    expect(piped).toMatchObject({ worked: false, shown: expect.stringContaining("Run this in a terminal") as string });
    expect(stripe.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    expect(fs.existsSync(path.join(folder, ".dev.vars"))).toBe(false);
  }, 30_000);
});
