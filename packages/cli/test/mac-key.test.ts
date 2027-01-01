// spec/cloud/access.md, "Story: Open an account and keep my keys to myself / A key belongs to one account for ever and never works again once it is removed"
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { macWord, sha256Hex } from "@bluebox/core";
import { afterEach, expect, test, vi } from "vitest";
import { person, withDataDir, withServer } from "./call-rig.ts";
import { KEY } from "./cloud-rig.ts";
import { onOwnPage } from "./page-rig.ts";

const CODE = "ABCDE-23456";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("this Mac gets its key with a short code that nobody copies, and a page that did not come from it gets nothing", async () => {
  const claims: { readonly code: string; readonly secret: string }[] = [];
  let proof = "";
  const cloud = http.createServer((request, response) => {
    let sent = "";
    request.on("data", (part: Buffer) => {
      sent += part.toString("utf8");
    });
    request.on("end", () => {
      const answer = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.url === "/api/cloud/keys/claim") {
        const claim = JSON.parse(sent) as { readonly code: string; readonly secret: string };
        claims.push(claim);
        const isRight = claim.code === CODE && sha256Hex(claim.secret) === proof;
        answer(isRight ? 200 : 403, isRight ? { key: KEY, email: "<rose>@example.com" } : { error: "NOT_ALLOWED", message: "no" });
      } else if (request.headers.authorization !== `Bearer ${KEY}`) answer(401, { error: "SIGN_IN" });
      else if (request.url === "/v1/voices") answer(200, { data: [{ id: "voice_1", name: "Me", created_at: 1 }] });
      else answer(200, { left_micros: 9_000_000, plan: "Starter" });
    });
  });
  await withServer(cloud, (port) =>
    withDataDir(async (dir) => {
      vi.stubEnv("BLUEBOX_CLOUD", `http://127.0.0.1:${String(port)}`);
      const keyFile = path.join(dir, "cloud-key.json");
      await onOwnPage(dir, person(true).ask, async (page) => {
        const start = async () => {
          const { status, body } = await page.ask("POST", "key/start");
          expect(status).toBe(200);
          const address = new URL(String(body.address));
          proof = address.pathname.replace("/mac/", "");
          expect([address.port, proof.length, address.searchParams.get("port"), body.word]).toEqual([String(port), 64, "4290", macWord(proof)]);
          expect(JSON.stringify(body)).not.toContain("secret");
          return { state: address.searchParams.get("state") ?? "" };
        };
        const crossSite = { "sec-fetch-site": "cross-site", origin: "https://blueboxphone.com" };
        expect((await page.visit("signed-in", { code: CODE, state: "" })).status).toBe(403);
        const { state } = await start();
        expect((await page.visit("signed-in", { code: CODE, state: `${state}x` }, crossSite)).status).toBe(403);
        expect((await page.visit("signed-in", { code: CODE, state }, { host: "evil.example" })).status).toBe(403);
        expect((await page.visit("snapshot", {}, crossSite)).status).toBe(403);
        expect(claims).toEqual([]);

        const done = await page.visit("signed-in", { code: CODE, state }, crossSite);
        expect(done.status).toBe(200);
        expect(done.text).toContain("&#60;rose&#62;@example.com");
        expect(done.text).not.toContain(KEY);
        expect(claims).toHaveLength(1);
        expect(fs.statSync(keyFile).mode & 0o777).toBe(0o600);
        expect((await page.ask("GET", "key")).body).toMatchObject({ lastFour: KEY.slice(-4), voice: "Me", problem: null });
        expect((await page.visit("signed-in", { code: CODE, state }, crossSite)).status).toBe(403);
        await page.ask("DELETE", "key");

        const wrong = await start();
        expect((await page.visit("signed-in", { code: "AAAAA-AAAAA", state: wrong.state }, crossSite)).status).toBe(409);
        expect(fs.existsSync(keyFile)).toBe(false);
        const late = await start();
        vi.useFakeTimers({ now: Date.now() + 601_000, toFake: ["Date"] });
        expect((await page.visit("signed-in", { code: CODE, state: late.state }, crossSite)).status).toBe(403);
        expect(claims).toHaveLength(2);
      });
    }),
  );
}, 30_000);
