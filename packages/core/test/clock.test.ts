// spec/policy/index.md, "Story: Press Go, and Bluebox calls / The time at the other end stands beside stop, and at night there is more time to stop"
import { expect, test } from "vitest";
import { Policy, hoursThere, timeThere } from "../src/index.vibe";

const at = (iso: string) => Date.parse(iso);
const WINTER = at("2026-12-31T14:20:00Z");
const only = (number: string, now = WINTER) => timeThere([{ name: "Ann", number }], now);

test.each([
  ["+14155550101", "It is 6 in the morning there.", true],
  ["+16025550101", "It is 7 in the morning there.", true],
  ["+16155550101", "It is 8 in the morning there.", false],
  ["+12125550101", "It is 9 in the morning there.", false],
  ["+18505550101", "It is 8 or 9 in the morning there.", false],
  ["+18085550101", "It is 4 in the morning there.", true],
  ["+17095550101", "It is 10 in the morning there.", false],
  ["+442079460958", "It is 2 in the afternoon there.", false],
  ["+81355550101", "It is 11 at night there.", true],
  ["+61255550101", "It is between 10 at night and 1 in the morning there.", true],
  ["+18005550101", "", false],
  ["+1999", "", false],
])("a number tells what time it is there (%s)", (number, words, isNight) => {
  expect(only(number)).toEqual({ words, isNight });
});

test("summer time, noon, midnight and the two ends of the night are right", () => {
  const newYork = (iso: string) => only("+12125550101", at(iso));
  expect(newYork("2026-07-01T16:59:00Z").words).toBe("It is noon there.");
  expect(newYork("2026-07-01T04:00:00Z")).toEqual({ words: "It is midnight there.", isNight: true });
  expect([newYork("2026-12-31T01:59:00Z"), newYork("2026-12-31T02:00:00Z")]).toEqual([
    { words: "It is 8 in the evening there.", isNight: false },
    { words: "It is 9 at night there.", isNight: true },
  ]);
  expect([newYork("2026-12-31T12:59:00Z").isNight, newYork("2026-12-31T13:00:00Z").isNight]).toEqual([true, false]);
  expect([Policy.secondsToStop(true), Policy.secondsToStop(false)]).toEqual([10, 3]);
});

test("of several places the one where it is night is named, and one sentence is enough when it is the same everywhere", () => {
  const west = { name: "Oak Inn", number: "+14155550142" };
  const east = { name: "Hotel Vera", number: "+12125550131" };
  expect(timeThere([east, west], WINTER)).toEqual({ words: "It is 6 in the morning at Oak Inn.", isNight: true });
  expect(timeThere([west, { ...west, name: "Harbor House" }], WINTER).words).toBe("It is 6 in the morning there.");
  expect(timeThere([{ name: "Hotline", number: "+18005550101" }, east], WINTER)).toEqual({ words: "It is 9 in the morning at Hotel Vera.", isNight: false });
  expect(timeThere([], WINTER)).toEqual({ words: "", isNight: false });
});

test("every zone that is named exists, for each area code and each country", () => {
  for (let code = 200; code < 1000; code += 1) for (const hour of hoursThere(`+1${String(code)}5550101`, WINTER)) expect(hour).toBeLessThan(24);
  const known = Array.from({ length: 980 }, (_, at) => at + 20).filter((code) => hoursThere(`+${String(code)}5550101`, WINTER).length > 0 && !String(code).startsWith("1"));
  expect(known.length).toBeGreaterThan(190);
});
