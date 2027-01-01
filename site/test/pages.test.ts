import { describe, expect, test } from "vitest";
import { APP_ONLY, HOUSE_ONLY, plan, readJson } from "../build.mjs";
import { NOWHERE, SHORT } from "../src/phone/scenes.ts";
import { FIRST_CALL, KEYS, PAGES, isOfTheApp, pageOf, pageOfKey, roomOf } from "../src/pages.ts";

interface Written {
  readonly path: string;
  readonly kind: string;
  readonly title: string;
  readonly description: string;
}

const written = plan({ today: "2027-01-04" }) as unknown as readonly Written[];

describe("The pages of the website", () => {
  test("Each key of the phone leads to a page or tells its joke, and never to nothing", () => {
    for (const { key } of KEYS) expect([key, pageOfKey(key) !== undefined || NOWHERE[key] !== undefined]).toEqual([key, true]);
  });

  test("The title and the description are the same in the page file and after the page has started", () => {
    for (const { path, title, description } of written.filter(({ kind }) => kind === "app")) {
      const page = PAGES.find((one) => one.path === path);
      expect([path, page?.title, page?.about]).toEqual([path, title, description]);
    }
    for (const path of Object.keys(HOUSE_ONLY)) expect(pageOf(path).title).not.toBe(pageOf("/nobody").title);
  });

  test("The free first call is told in one sentence, the same in the texts, on the phone and for search engines", () => {
    const { ours } = readJson("facts.json") as { readonly ours: Readonly<Record<string, string>> };
    const sentence = FIRST_CALL.join(" ");
    expect(sentence).toBe(ours["first-call"]);
    for (const path of ["/", "/prices", "/get"]) expect([path, pageOf(path).about.includes(sentence)]).toEqual([path, true]);
    for (const path of ["/prices", "/get"]) {
      expect([path, pageOf(path).words?.join(" ").includes(sentence)]).toEqual([path, true]);
      expect([path, SHORT[path]?.beats.at(-1)?.aloud]).toEqual([path, sentence]);
    }
  });

  test("The questions about the free call have a page, and the prices lead to it", () => {
    const answers = "/for/your-first-call";
    expect(written.some(({ path }) => path === answers)).toBe(true);
    expect(pageOf(answers).kind).toBe("paper");
    expect(SHORT["/prices"]?.note.slice(2).map((door) => door[1])).toEqual([answers]);
  });

  test("A page of the program is opened by the browser and never by the house", () => {
    for (const path of Object.keys(APP_ONLY)) expect([path, isOfTheApp(path), PAGES.some((page) => page.path === path)]).toEqual([path, true, false]);
    for (const { path } of PAGES) expect([path, isOfTheApp(path)]).toEqual([path, false]);
  });

  test("A short page is painted on the phone, and every other address is a wrong number", () => {
    for (const { path, kind } of PAGES) expect([path, kind === "phone"]).toEqual([path, SHORT[path] !== undefined]);
    expect(pageOf("/nobody").kind).toBe("phone");
    expect(roomOf(pageOf("/blog/whose-number"))).toBe("/blog");
    expect(roomOf(pageOf("/for/your-own-voice"))).toBe("/blog");
  });
});
