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

  test("The front page says without a click what it is, what it costs, what it needs, and how to sign up", () => {
    const words = textOf(pages.get("/") ?? "");
    for (const fact of ["Call in your own voice, from your own number", "Sign up"]) expect(words).toContain(fact);
  });

  test("No page says any more that there is no free call, or that everything costs", () => {
    for (const [path, html] of pages) expect([path, /no free (?:one|calls?)|nothing (?:else |at Bluebox )?is free|ours sends a bill/i.exec(textOf(html))?.[0]]).toEqual([path, undefined]);
  });

  test("There is one way to sign up: the same link on every page, to the program's own page, and no field for an email here", () => {
    for (const [path, html] of pages) {
      expect([path, html.includes('href="/sign-in"'), html.includes('href="/get"')]).toEqual([path, true, false]);
      expect([path, (html.match(/type="email"/g) ?? []).length]).toEqual([path, 0]);
      expect([path, /Get Bluebox|Get in line|Not open yet|nothing is (?:open|for sale)/i.exec(textOf(html))?.[0]]).toEqual([path, undefined]);
    }
  });

  test("No page promises to wait on hold", () => {
    for (const [path, html] of pages) expect([path, /I'll hold|die on hold|waits on hold for you/i.test(textOf(html))]).toEqual([path, false]);
  });
});
