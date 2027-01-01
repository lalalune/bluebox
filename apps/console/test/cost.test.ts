// spec/console/index.md, "Story: Type words and hear them in my voice / A sound that broke off says what it cost, and nobody pays twice without knowing"
import type { WalletView } from "@bluebox/core";
import { expect, test } from "vitest";
import { costOfText, newLines } from "../src/cloud/cost.ts";

type Line = WalletView["lines"][number];

const line = (kind: Line["kind"], at: number, units: number, amount: number, projectId: string | null = null): Line => ({
  kind,
  at,
  units,
  amount,
  projectId,
  meter: units === 0 ? null : "SpokenLetters",
});
const paid = line("payment", 50, 0, 9_000_000);

test("only the lines of this text count, also when the same text was spoken in the same second", () => {
  const first = [line("finish", 100, 11, 1_100), line("hold", 100, 11, 1_100), paid];
  expect(newLines([paid], first)).toEqual(first.slice(0, 2));
  expect(newLines([], first)).toEqual(first);
  expect(newLines(first, first)).toEqual([]);
  expect(costOfText(11, newLines(first, first))).toBe("never asked");
  const second = [line("release", 100, 0, 0), line("hold", 100, 11, 1_100), ...first];
  expect(costOfText(11, newLines(first, second))).toBe(0);
  expect(costOfText(11, newLines(first, second.slice(1)))).toBe("still open");
});

test("what a program with a key used in the meantime is not called the cost of this text", () => {
  const own = [line("finish", 120, 300, 30_000), line("hold", 120, 839, 83_900)];
  const key = [line("finish", 121, 2_000, 200_000, "prj_1"), line("hold", 121, 2_000, 200_000, "prj_1")];
  expect(costOfText(839, newLines([paid], [...own, ...key, paid]))).toBe(30_000);
  expect(costOfText(839, newLines([paid], [...key, ...own.slice(1), paid]))).toBe("still open");
  expect(costOfText(839, newLines([paid], [...key, paid]))).toBe("never asked");
});
