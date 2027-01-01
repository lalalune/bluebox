import { describe, expect, test, vi } from "vitest";
import { setPoster } from "../src/phone/poster.ts";

const fillText = vi.fn();
const paper = {
  font: "",
  fillText,
  measureText: (line: string) => ({ width: (line.length * Number(/ ([\d.]+)px/.exec(paper.font)?.[1])) / 2 }),
} as unknown as CanvasRenderingContext2D;
const print = (h: number) => {
  fillText.mockClear();
  return setPoster(paper, "YOUR FIRST CALL\nIS FREE.", { x: 0, y: 0, w: 360, h }, { align: "center", color: "#fff" });
};

describe("The big words behind the keys", () => {
  test("They are as large as their room allows, one line under the other, and stay inside it", () => {
    const [first, second] = print(300);
    expect(fillText).toHaveBeenCalledTimes(2);
    expect(second?.[1]).toBeGreaterThan((first?.[1] ?? 0) + (first?.[3] ?? 0));
    expect(Math.round(first?.[2] ?? 0)).toBe(360);
  });

  test("In a room too low to read them they are not printed at all", () => {
    expect(print(30)).toEqual([]);
    expect(fillText).not.toHaveBeenCalled();
  });
});
