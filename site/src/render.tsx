import { text } from "node:stream/consumers";
import { prerenderToNodeStream } from "react-dom/static";
import House from "./House.tsx";
import { standAt } from "./place.ts";

export async function draw(address: string): Promise<string> {
  standAt(address);
  const failed: unknown[] = [];
  const { prelude } = await prerenderToNodeStream(<House />, {
    progressiveChunkSize: Number.MAX_SAFE_INTEGER,
    onError: (error) => void failed.push(error),
  });
  const html = await text(prelude);
  if (failed.length > 0) throw new Error(`${address} could not be drawn`, { cause: failed[0] });
  return html;
}
