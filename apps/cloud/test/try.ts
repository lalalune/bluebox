import { once } from "node:events";
import { openOutside } from "./outside.ts";
import { OWNER, SEEN_OUTSIDE, SEEN_SERVICE, openTown } from "./town.ts";

const { CLOUD_VOICE_API: voices, CLOUD_BRAIN_API: brain } = process.env;

process.stdout.write("Starting. This takes up to a minute.\n");
const town = await openTown();
const outside = await openOutside(town);
process.stdout.write(
  [
    "",
    `The service:       ${SEEN_SERVICE}`,
    `The world outside: ${SEEN_OUTSIDE} (letters with codes, payments, a pretend computer, agent and call)`,
    `The owner is ${OWNER}. Sign in as the owner first, and open the switches on the owner page.`,
    "The ears are pretend: they believe every read sentence.",
    voices === undefined ? "The voice is pretend: a short tone." : `The voices come from ${voices}.`,
    brain === undefined ? "The brain is pretend: it always gives the same answer." : `The answers come from ${brain}.`,
    "Places to find are pretend, too: try Luigi's in Harborview, or hotels near Lantern Square, Harborview.",
    "Everything else is pretend and is deleted when you press Ctrl-C.",
    "",
  ].join("\n"),
);
await Promise.race([once(process, "SIGINT"), once(process, "SIGTERM")]);
await outside.close();
await town.close();
