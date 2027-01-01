// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key / Everything that speaks, listens or thinks is hosted, and nothing local steps in for it"
import { defineCommand, type CliContext, type CommandResult } from "../runner.ts";

const PROMPT = "Paste your Bluebox key and press Enter (it does not show): ";
const MOST_LETTERS = 400;
const ENTER = /[\r\n]/;
const GIVE_UP = "\u0003";
const ERASE = /[\u007f\b]/;

function typeHidden(ctx: CliContext): Promise<string> {
  const { stdin } = process;
  return new Promise((resolve, reject) => {
    let typed = "";
    const finish = (done: () => void) => {
      stdin.off("data", read);
      stdin.setRawMode(false);
      stdin.pause();
      ctx.io.writeErr("\n");
      done();
    };
    const read = (chunk: Buffer) => {
      for (const letter of chunk.toString("utf8")) {
        if (letter === GIVE_UP) {
          finish(() => reject(new Error("Nothing was saved.")));
          return;
        }
        if (ENTER.test(letter)) {
          finish(() => resolve(typed));
          return;
        }
        if (ERASE.test(letter)) typed = typed.slice(0, -1);
        else if (typed.length < MOST_LETTERS) typed += letter;
      }
    };
    stdin.setRawMode(true);
    ctx.io.writeErr(PROMPT);
    stdin.on("data", read);
    stdin.resume();
  });
}

async function readPiped(): Promise<string> {
  let given = "";
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    given += chunk.toString("utf8");
    if (ENTER.test(given) || given.length > MOST_LETTERS) break;
  }
  return given.split(ENTER)[0] ?? "";
}

function failed(message: string, exitCode = 1): CommandResult {
  return { ok: false, exitCode, message };
}

export const keyCommand = defineCommand({
  name: "key",
  summary: "Enter your Bluebox key once, so that this computer can use the hosted voice, ears and brain",
  usage: "bluebox key <add|status|remove> [--cloud <address>] [--data-dir <dir>] [--json]",
  flags: {
    cloud: { kind: "string", description: "Address of the hosted service, when it is not the one that runs at blueboxphone.com" },
    "data-dir": { kind: "string", short: "d", description: "Bluebox data directory (default ~/.bluebox)" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const [
      { CLOUD_ADDRESS, toErrorMessage },
      { HostedTrouble, NO_KEY_MESSAGE, connectHosted, forgetHostedKey, isBlueboxKey, readHostedAccess, saveHostedKey },
      { isSafeCloudAddress },
      { forgetFetchedLines },
      { resolveDataDir },
    ] = await Promise.all([
      import("@bluebox/core"),
      import("../hosted.ts"),
      import("../cloud-address.ts"),
      import("../hosted-call.ts"),
      import("../context.ts"),
    ]);
    const dataDir = resolveDataDir(flags["data-dir"], ctx.cwd);
    const [what = "status"] = positionals;
    if (positionals.length > 1) {
      return failed("Never put the key into the command, because your terminal remembers it. Run only: pnpm bluebox key add", 2);
    }

    if (what === "remove") {
      const had = forgetHostedKey(dataDir);
      forgetFetchedLines(dataDir);
      return {
        ok: true,
        data: { removed: had },
        lines: [had ? "The key is gone from this computer. To switch it off everywhere, delete it on your account page too." : "No key was saved here."],
      };
    }

    const check = async (access: { readonly address: string; readonly key: string }) => {
      const service = connectHosted(access);
      try {
        const voices = await service.voices();
        return { works: true, isRefused: false, why: "", voices: voices.map(({ id, name }) => ({ id, name })) };
      } catch (cause: unknown) {
        return { works: false, isRefused: cause instanceof HostedTrouble && cause.code === "SIGN_IN", why: toErrorMessage(cause), voices: [] };
      } finally {
        service.close();
      }
    };
    const describeVoices = (voices: readonly { readonly id: string; readonly name: string }[]) =>
      voices.length === 0
        ? [`You have no voice yet. Make one on ${CLOUD_ADDRESS}/voice before you call.`]
        : [`Your voices: ${voices.map(({ id, name }) => `${name} (${id})`).join(", ")}. The newest one speaks when you pick none.`];

    if (what === "status") {
      const access = readHostedAccess(dataDir);
      if (access === undefined) return failed(NO_KEY_MESSAGE);
      const { works, why, voices } = await check(access);
      return works
        ? { ok: true, data: { works, address: access.address, voices }, lines: [`Your key works at ${access.address}.`, ...describeVoices(voices)] }
        : failed(why);
    }

    if (what !== "add") return failed('Use: pnpm bluebox key <add|status|remove>', 2);
    const address = (flags.cloud ?? CLOUD_ADDRESS).replace(/\/+$/, "");
    if (!isSafeCloudAddress(address) || new URL(address).pathname !== "/") {
      return failed("The address of the hosted service must start with https://", 2);
    }
    const key = (process.stdin.isTTY ? await typeHidden(ctx) : await readPiped()).trim();
    if (!isBlueboxKey(key)) {
      return failed(`This is not a Bluebox key. Make one on ${CLOUD_ADDRESS}/account and copy all of it. Nothing was saved.`);
    }
    const { works, isRefused, why, voices } = await check({ address, key });
    if (isRefused) return failed("This key does not work. Nothing was saved.");
    saveHostedKey(dataDir, { address, key });
    return {
      ok: true,
      data: { saved: true, works, address, voices },
      lines: works
        ? ["Your key works and is saved on this computer. Only you can read it.", ...describeVoices(voices)]
        : [`Your key is saved, but it could not be tried yet. ${why}`],
    };
  },
});
