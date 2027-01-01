import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { openPages } from "../prerender.mjs";
import { PAGES } from "../src/pages.ts";

interface Site {
  readonly draw: (address: string) => Promise<string>;
  readonly close: () => Promise<void>;
}

let site: Site;
const pages = new Map<string, string>();
const textOf = (html: string) =>
  html
    .replace(/<style.*?<\/style>/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ");

beforeAll(async () => {
  site = await openPages();
  for (const path of [...PAGES.map((page) => page.path), "/blog/whose-number", "/for/your-own-voice", "/nobody"]) pages.set(path, await site.draw(path));
});
afterAll(() => site.close());

describe("The pages as files, before anything runs", () => {
  test("Each page has one headline inside its main part, and no script of its own", () => {
    for (const [path, html] of pages) {
      expect([path, /<main\b[^>]*>(?=.*?<h1\b).*?<\/main>/s.test(html), html.match(/<h1\b/g)?.length, html.includes("<script")]).toEqual([path, true, 1, false]);
    }
  });

  test("The front page says without a click what it is, what it costs, what it needs, and that it is not open", () => {
    const words = textOf(pages.get("/") ?? "");
    for (const fact of ["Our AI calls, from your own number", "Your first call is free. Then from $9 a month (planned).", "an iPhone and a Mac with an Apple chip", "Not open yet"]) expect(words).toContain(fact);
  });

  test("No page says any more that there is no free call, or that everything costs", () => {
    for (const [path, html] of pages) expect([path, /no free (?:one|calls?)|nothing (?:else |at Bluebox )?is free|ours sends a bill/i.exec(textOf(html))?.[0]]).toEqual([path, undefined]);
  });

  test("There is one way to get in line: the same button on every page, and one field behind it", () => {
    for (const [path, html] of pages) {
      expect([path, html.includes('href="/get"')]).toEqual([path, true]);
      expect([path, (html.match(/type="email"/g) ?? []).length]).toEqual([path, path === "/get" ? 1 : 0]);
      expect([path, textOf(html).includes("Get Bluebox")]).toEqual([path, false]);
    }
  });

  test("No page promises to wait on hold", () => {
    for (const [path, html] of pages) expect([path, /I'll hold|die on hold|waits on hold for you/i.test(textOf(html))]).toEqual([path, false]);
  });
});
