import { Effect } from "effect";
import { createResource } from "../resource.ts";

export const longWait = createResource(false, async (signal) => {
  await Effect.runPromiseExit(Effect.sleep("8 seconds"), { signal });
  return true;
});
