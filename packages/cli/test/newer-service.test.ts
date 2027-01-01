// spec/mac/updates.md, "Story: Stay fresh without thinking about it / An older Bluebox keeps working with a newer service"
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { connectHosted } from "../src/hosted.ts";
import { KEY } from "./cloud-rig.ts";

const WORDS = "This Bluebox is too old. Open Bluebox and press Look for a newer one.";

test("a service that has moved on is heard in its own words, with a code that this program never saw", async () => {
  const service = http.createServer((_request, answer) => {
    answer.writeHead(410, { "content-type": "application/json" }).end(JSON.stringify({ error: "TOO_OLD", message: WORDS }));
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  onTestFinished(() => {
    service.close();
  });
  const engines = connectHosted({ address: `http://127.0.0.1:${String((service.address() as AddressInfo).port)}`, key: KEY });
  onTestFinished(engines.close);
  const asks = [
    () => engines.voices(),
    () => engines.money(),
    () => engines.hear(new Uint8Array(44)),
    () => engines.speak("Hello", "voice", () => undefined),
    () => engines.think([{ role: "user", content: "Hello" }], 10, () => undefined),
    () => engines.find({ words: "Luigi's in Dayton" }),
  ];
  for (const ask of asks) await expect(ask()).rejects.toThrow(WORDS);
});
