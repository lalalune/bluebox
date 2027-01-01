// spec/cloud/find.md, "Story: Find a business's number"
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { CLOUD_REFUSALS, type FindAsk, type FindView } from "@bluebox/core";
import { createChatRelayHub, createTestApprovalDesk } from "@bluebox/phone";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { createCliTransports } from "../src/context.ts";
import { saveHostedKey } from "../src/hosted.ts";
import { createCliVoiceClient, createLiveConsoleApiHandler, withBlueboxStore } from "../src/index.ts";
import { consoleRequest, person, withDataDir, withServer } from "./call-rig.ts";
import { KEY } from "./cloud-rig.ts";

const LUIGI = "+19375550111";
const PLACE = { name: "Luigi's", street: "12 Main Street", town: "Harborview, OH", phone: LUIGI, openNow: null, sameName: true, from: "Overture Maps" };
const HOME = "Harborview, Ohio";
const FOUND: FindView = { answer: "PlacesFound", near: HOME, which: [], places: [PLACE], listedOn: "2026-12-16" };
const EMPTY = { near: "", which: [], places: [] };

interface Service {
  readonly asked: FindAsk[];
  says: { readonly status?: number; readonly body: unknown };
}

interface Page {
  readonly dir: string;
  readonly service: Service;
  readonly ask: (route: string, body: unknown) => Promise<{ readonly status: number | undefined; readonly body: Readonly<Record<string, unknown>> }>;
  readonly look: () => Promise<string>;
}

async function onPage(answers: ReturnType<typeof person>, run: (page: Page) => Promise<void>): Promise<void> {
  const service: Service = { asked: [], says: { body: FOUND } };
  const server = http.createServer((request, response) => {
    let sent = "";
    request.on("data", (part: Buffer) => {
      sent += part.toString("utf8");
    });
    request.on("end", () => {
      const isRight = request.method === "POST" && request.url === "/v1/find" && request.headers.authorization === `Bearer ${KEY}`;
      service.asked.push(JSON.parse(sent) as FindAsk);
      const { status = 200, body } = isRight ? service.says : { status: 401, body: { error: "SIGN_IN" } };
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
  });
  await withServer(server, (port) =>
    withDataDir((dir) =>
      withBlueboxStore(dir, async (store) => {
        saveHostedKey(dir, { address: `http://127.0.0.1:${String(port)}`, key: KEY });
        const voiceClient = createCliVoiceClient({ dataDir: dir, testMode: true });
        const api = createLiveConsoleApiHandler({
          store,
          voiceClient,
          approvals: createTestApprovalDesk(answers.ask, store),
          relayHub: await Effect.runPromise(createChatRelayHub()),
          transports: createCliTransports(dir, voiceClient),
          getBaseUrl: () => "http://127.0.0.1:4290",
        });
        const send = async (method: string, route: string, rawBody: string) => api({ ...consoleRequest(dir), method, pathname: `/api/console/${route}`, rawBody });
        await run({
          dir,
          service,
          ask: async (route, body) => {
            const response = await send("POST", route, JSON.stringify(body));
            return { status: response?.status, body: JSON.parse(String(response?.body)) as Readonly<Record<string, unknown>> };
          },
          look: async () => String((await send("GET", "snapshot", ""))?.body),
        });
      }),
    ),
  );
}

describe('the call page finds a number (spec/cloud/find.md, "Story: Find a business\'s number")', () => {
  // spec/cloud/find.md, "Story: Find a business's number / Finding alone calls nobody, and only the number that was found is called"
  test("a found number is only shown: nothing is saved or called by finding it, and saving it needs no window", async () => {
    const nobody = person(false);
    await onPage(nobody, async ({ ask, look, dir }) => {
      expect(await ask("find", { words: "Luigi's in Harborview" })).toEqual({ status: 200, body: { ...FOUND, area: "" } });
      const afterwards = await look();
      for (const trace of [LUIGI, "Luigi", "Harborview"]) expect(afterwards).not.toContain(trace);
      expect(fs.readdirSync(dir).filter((file) => /find|names|area/.test(file))).toEqual([]);

      const save = async (name: string) => (await ask("action", { action: "saveNumber", payload: { destination: LUIGI, name } })).status;
      expect(await save(PLACE.name)).toBe(200);
      expect(await look()).toContain("Luigi's");
      expect(await save("Harbor Pizza")).toBe(200);
      const renamed = await look();
      expect(renamed).toContain("Harbor Pizza");
      expect(renamed).not.toContain("Luigi's");
      expect(nobody.questions).toEqual([]);
    });
  }, 30_000);

  // spec/cloud/find.md, "Story: Find a business's number / At most one question comes back, and only when nobody could know the place"
  test("my own town is asked for once and kept on this computer with its full name, and an unknown one is not kept", async () => {
    await onPage(person(true), async ({ ask, service, dir }) => {
      const file = path.join(dir, "home-area");
      service.says = { body: { ...EMPTY, answer: "NeedsTown" } };
      expect((await ask("find", { words: "hotels near me" })).body).toEqual({ ...EMPTY, answer: "NeedsTown", area: "" });
      service.says = { body: { ...EMPTY, answer: "UnknownTown", home: "" } };
      expect((await ask("find", { words: "hotels near me", area: "Nowhereville" })).body.area).toBe("");
      service.says = { body: { ...FOUND, home: "" } };
      expect((await ask("find", { words: "pizza in Harborview", area: "Blahblah" })).body.area).toBe("");
      expect(fs.existsSync(file)).toBe(false);
      service.says = { body: { ...FOUND, home: HOME } };
      expect((await ask("find", { words: "hotels near me", area: " harborveiw,\noh " })).body.area).toBe(HOME);
      expect([fs.readFileSync(file, "utf8"), fs.statSync(file).mode & 0o777]).toEqual([`${HOME}\n`, 0o600]);
      expect((await ask("find", { words: "Luigi's", place: "Twinford, Texas" })).body.area).toBe(HOME);
      expect(service.asked).toEqual([
        { words: "hotels near me", place: "", area: "" },
        { words: "hotels near me", place: "", area: "Nowhereville" },
        { words: "pizza in Harborview", place: "", area: "Blahblah" },
        { words: "hotels near me", place: "", area: "harborveiw, oh" },
        { words: "Luigi's", place: "Twinford, Texas", area: HOME },
      ]);
    });
  }, 30_000);

  test("a wrong own town is changed in one step, and one that is not known any more is asked for again", async () => {
    await onPage(person(true), async ({ ask, service, dir }) => {
      const kept = () => fs.readFileSync(path.join(dir, "home-area"), "utf8").trim();
      service.says = { body: { ...FOUND, home: HOME } };
      await ask("find", { words: "hotels near me", area: HOME });
      service.says = { body: { ...EMPTY, answer: "UnknownTown", home: "" } };
      expect((await ask("find", { words: "hotels near me", area: "Blahblah" })).body).toMatchObject({ answer: "UnknownTown", area: HOME });
      expect(kept()).toBe(HOME);
      service.says = { body: { ...FOUND, near: "Twinford, Texas", home: "Twinford, Texas" } };
      expect((await ask("find", { words: "hotels near me", area: "twinford tx" })).body.area).toBe("Twinford, Texas");
      expect(kept()).toBe("Twinford, Texas");
      service.says = { body: { ...EMPTY, answer: "UnknownTown", home: "" } };
      expect((await ask("find", { words: "hotels near me" })).body).toEqual({ ...EMPTY, answer: "NeedsTown", area: "" });
      expect(fs.existsSync(path.join(dir, "home-area"))).toBe(false);
    });
  }, 30_000);

  // spec/cloud/find.md, "Story: Find a business's number / Only ordinary American numbers are offered, never emergency, premium-rate or foreign ones"
  test("911 is answered on this computer, before any key is needed", async () => {
    await onPage(person(true), async ({ ask, service, dir }) => {
      fs.rmSync(path.join(dir, "cloud-key.json"));
      for (const words of ["911", "9-1-1", " 988 "]) {
        expect(await ask("find", { words }), words).toMatchObject({ status: 409, body: { error: "NOT_ALLOWED", message: expect.stringContaining("call it yourself") as string } });
      }
      expect(service.asked).toEqual([]);
    });
  }, 30_000);

  // spec/cloud/find.md, "Story: Find a business's number / Only ordinary American numbers are offered, never emergency, premium-rate or foreign ones"
  test("refusals arrive in plain words, and an answer that is not in order is never shown", async () => {
    await onPage(person(true), async ({ ask, service, dir }) => {
      const find = () => ask("find", { words: "Luigi's in Harborview" });
      const said = "You have used your 50 look-ups for today.";
      service.says = { status: CLOUD_REFUSALS.TOO_OFTEN.status, body: { error: "TOO_OFTEN", message: said } };
      expect(await find()).toEqual({ status: 409, body: { ok: false, error: "TOO_OFTEN", message: said } });
      for (const body of [{}, { answer: "Hello" }, { ...FOUND, places: [] }, { ...FOUND, places: [{ ...PLACE, phone: "911" }, { ...PLACE, phone: "+442079460101" }] }]) {
        service.says = { body };
        expect(await find(), JSON.stringify(body)).toMatchObject({ status: 409, body: { error: "NO_ANSWER" } });
      }
      service.says = { body: { ...FOUND, places: [...Array.from({ length: 9 }, () => PLACE), "no"] } };
      expect((await find()).body.places).toHaveLength(5);
      service.says = { body: { ...FOUND, places: [{ ...PLACE, name: "Lu\u202eigi\u0007's", from: 7 }] } };
      expect((await find()).body.places).toMatchObject([{ name: "Lu igi 's", from: "" }]);
      service.says = { body: { ...FOUND, listedOn: "yesterday", places: [{ ...PLACE, isFromAnotherState: true }] } };
      expect((await find()).body).toEqual({ ...EMPTY, answer: "PlacesFound", near: HOME, places: [{ ...PLACE, isFromAnotherState: true }], area: "" });
      fs.rmSync(path.join(dir, "cloud-key.json"));
      expect(await find()).toMatchObject({ status: 409, body: { error: "NO_KEY" } });
    });
  }, 30_000);
});
