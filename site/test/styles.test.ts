import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const styleOf = (name: string) => fs.readFileSync(path.join(import.meta.dirname, "../src", name), "utf8");
const rule = (css: string, selector: string) => {
  const from = css.indexOf(`${selector} {`);
  return from === -1 ? "" : css.slice(from, css.indexOf("}", from));
};

describe("Styles that broke once", () => {
  test("What sticks out of the open phone is cut off and cannot be scrolled to, so a keyboard cannot push the page aside", () => {
    expect(rule(styleOf("phone/phone.css"), ".bb-stage")).toMatch(/overflow: clip;/);
  });

  test("Before anything runs the headline stands above the words and not at a fixed height over them", () => {
    const css = styleOf("rooms/pile/pile.css");
    expect(rule(css, ".pile .early-title")).not.toMatch(/position|inset|bottom/);
    expect(rule(css, ".pile[data-early]")).toMatch(/flex-direction: column;/);
  });
});
