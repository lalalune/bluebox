import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { APP_ONLY, HOUSE_ONLY, SIGN_UP as SIGN_UP_OF_THE_TEXTS, plan, readJson, redirects } from "../build.mjs";
import { NOWHERE, SHORT } from "../src/phone/scenes.ts";
import { FIRST_CALL, KEYS, PAGES, SIGN_UP, isOfTheApp, pageOf, roomOf, wayOfKey } from "../src/pages.ts";

interface Written {
  readonly path: string;
  readonly kind: string;
  readonly title: string;
  readonly description: string;
}

const written = plan({ today: "2027-01-04" }) as unknown as readonly Written[];

describe("The pages of the website", () => {
  test("Each key of the phone leads to a page or tells its joke, and never to nothing", () => {
    for (const { key } of KEYS) expect([key, wayOfKey(key) !== undefined || NOWHERE[key] !== undefined]).toEqual([key, true]);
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
    for (const path of ["/", "/prices"]) expect([path, pageOf(path).about.includes(sentence)]).toEqual([path, true]);
    expect(pageOf("/prices").words?.join(" ").includes(sentence)).toBe(true);
    expect(SHORT["/prices"]?.beats.at(-1)?.aloud).toBe(sentence);
  });

  test("Signing up is a page of the program: the pound key and the old waiting list both lead there", () => {
    expect([SIGN_UP, SIGN_UP_OF_THE_TEXTS, isOfTheApp(SIGN_UP)]).toEqual(["/sign-in", "/sign-in", true]);
    expect([wayOfKey("#"), KEYS.find(({ key }) => key === "#")?.name]).toEqual([SIGN_UP, "Sign up"]);
    expect(PAGES.some(({ path }) => path === "/get")).toBe(false);
    const old = new Set((readJson("redirects.json") as { readonly moved: readonly (readonly string[])[] }).moved.map(([from]) => from));
    expect(redirects((address: string) => (old.has(address) ? undefined : true))).toContain("/get /sign-in 301");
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

  test("Every page that the program links to is opened by the program or is a page of the house, and no old address leads away from it", () => {
    const program = path.resolve(import.meta.dirname, "../../apps/console/src");
    const read = (folder: string): string =>
      fs
        .readdirSync(folder, { withFileTypes: true })
        .map((entry) => (entry.isDirectory() ? read(path.join(folder, entry.name)) : /\.tsx?$/.test(entry.name) ? fs.readFileSync(path.join(folder, entry.name), "utf8") : ""))
        .join("\n");
    const ofTheProgram = new Set(["console", ...Array.from(fs.readFileSync(path.join(program, "pages.ts"), "utf8").matchAll(/^ {2}"?([a-z-]+)"?: (?:\{ title|PLANS)/gm), ([, name = ""]) => name)]);
    const linked = new Set(Array.from(read(program).matchAll(/["'`]\/([a-z][a-z-]*)(?=["'`/?#])/g), ([, name = ""]) => name).filter((name) => ofTheProgram.has(name)));
    const old = new Set((readJson("redirects.json") as { readonly moved: readonly (readonly string[])[] }).moved.map(([from]) => from));
    expect([ofTheProgram.size > 15, ...["plans", "dashboard", "sign-in", "voice", "calls", "billing"].map((name) => linked.has(name))]).toEqual([true, true, true, true, true, true, true]);
    for (const name of linked) {
      const address = `/${name}`;
      expect([address, Object.hasOwn(APP_ONLY, address) || PAGES.some((page) => page.path === address), old.has(address)]).toEqual([address, true, false]);
    }
  });

  test("A short page is painted on the phone, and every other address is a wrong number", () => {
    for (const { path, kind } of PAGES) expect([path, kind === "phone"]).toEqual([path, SHORT[path] !== undefined]);
    expect(pageOf("/nobody").kind).toBe("phone");
    expect(roomOf(pageOf("/blog/whose-number"))).toBe("/blog");
    expect(roomOf(pageOf("/for/your-own-voice"))).toBe("/blog");
  });
});
