import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { curly, pictureOf, readPages } from "./build.mjs";

const say = (line) => process.stdout.write(`${line}\n`);

const { values } = parseArgs({ options: { playwright: { type: "string", default: "playwright" }, only: { type: "string" } } });
const { chromium } = await import(values.playwright);
const HERE = import.meta.dirname;
const cards = [...readPages(), { path: "/blog", h1: "Things to read on hold.", card: "You have time. Dave had time, too." }].filter((page) => values.only === undefined || page.path === values.only);

const size = (h1) => (h1.length > 60 ? 80 : h1.length > 44 ? 92 : h1.length > 28 ? 108 : 132);
const page = (h1, card) => `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{display:flex;width:1200px;height:630px;flex-direction:column;background:#0c0b0a;color:#f4e9d3;padding:54px 64px 58px;font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
b{font-size:40px;font-weight:800;letter-spacing:-.045em}
main{display:flex;flex:1;flex-direction:column;justify-content:flex-end;gap:26px}
h1{max-width:1072px;font-size:${size(h1)}px;font-weight:800;letter-spacing:-.05em;line-height:.94;text-wrap:balance}
h1 i{display:inline-block;width:.24em;height:.15em;margin-left:.06em;border-radius:50%;background:#1f62e0}
p{max-width:1000px;color:#b9ad97;font-size:34px;font-weight:600;letter-spacing:-.025em;line-height:1.25;text-wrap:balance}
</style><b>bluebox</b><main><h1>${curly(h1).replace(/\.$/, "<i></i>")}</h1><p>${curly(card)}</p></main>`;

const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
fs.mkdirSync(path.join(HERE, "pictures"), { recursive: true });
for (const { path: address, h1, card } of cards) {
  await tab.setContent(page(h1, card));
  const tooHigh = await tab.evaluate(() => globalThis.document.documentElement.scrollHeight > 630);
  if (tooHigh) say(`The words of ${address} do not fit into the picture.`);
  await tab.screenshot({ path: path.join(HERE, "pictures", path.basename(pictureOf(address))) });
}
const LIST = path.join(HERE, "pictures/words.json");
const painted = fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, "utf8")) : {};
for (const { path: address, h1, card } of cards) painted[address] = `${h1} | ${card}`;
fs.writeFileSync(LIST, `${JSON.stringify(Object.fromEntries(Object.entries(painted).sort()), null, 1)}\n`);
await browser.close();
say(`${cards.length} pictures made.`);
