import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fetched } from "../src/fetched.ts";

const PATIENCE = 8000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("A file that the page fetches when it is needed", () => {
  test("What came is kept, and asked for only once", async () => {
    const get = vi.fn(() => Promise.resolve("keypad"));
    const load = fetched(get, PATIENCE);
    expect([await load(), await load()]).toEqual(["keypad", "keypad"]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("What failed once is asked for again the next time", async () => {
    const get = vi.fn(() => Promise.resolve("keypad")).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const load = fetched(get, PATIENCE);
    await expect(load()).rejects.toThrow("Failed to fetch");
    expect(await load()).toBe("keypad");
    expect(get).toHaveBeenCalledTimes(2);
  });

  test("A line that hangs counts as a no after eight seconds, and two who wait ask only once", async () => {
    const get = vi.fn(() => new Promise<string>(() => undefined));
    const load = fetched(get, PATIENCE);
    const waiting = Promise.allSettled([load(), load()]);
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect((await waiting).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
