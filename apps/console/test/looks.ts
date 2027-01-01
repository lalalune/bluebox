import { expect, vi } from "vitest";
import { page } from "vitest/browser";

export const SIZES = [
  { width: 375, height: 812, scheme: "light" },
  { width: 375, height: 812, scheme: "dark" },
  { width: 1280, height: 900, scheme: "light" },
  { width: 1280, height: 900, scheme: "dark" },
] as const;

function mix(color: string, behind: readonly number[]): readonly number[] {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (canvas === null) throw new Error("No canvas");
  canvas.putImageData(new ImageData(new Uint8ClampedArray([...behind, 255]), 1, 1), 0, 0);
  canvas.fillStyle = color;
  canvas.fillRect(0, 0, 1, 1);
  return Array.from(canvas.getImageData(0, 0, 1, 1).data).slice(0, 3);
}

function luminance(rgb: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((part) => {
    const share = part / 255;
    return share <= 0.040_45 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function hardToRead(): readonly string[] {
  const found: string[] = [];
  for (const element of document.body.querySelectorAll("*")) {
    const text = Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent?.trim() ?? "")
      .join("");
    if (text === "" || element.closest("svg, script, style, .sr-only, :disabled") !== null || !element.checkVisibility()) continue;
    const parents: Element[] = [];
    for (let at: Element | null = element; at !== null; at = at.parentElement) parents.unshift(at);
    const behind = parents.reduce<readonly number[]>((under, at) => mix(getComputedStyle(at).backgroundColor, under), [255, 255, 255]);
    const [darker = 0, lighter = 0] = [luminance(mix(getComputedStyle(element).color, behind)), luminance(behind)].sort((a, b) => a - b);
    if ((lighter + 0.05) / (darker + 0.05) < 4.5) found.push(text);
  }
  return found;
}

export async function looksRight(): Promise<void> {
  await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  await vi.waitFor(() => expect(hardToRead()).toEqual([]));
}

const LETTERS = { usual: "100%", wide: "117%" } as const;

export async function useLetters(kind: keyof typeof LETTERS): Promise<() => void> {
  const family = `Letters ${kind}`;
  const style = document.createElement("style");
  const face = (weight: string, names: readonly string[]) =>
    `@font-face { font-family: "${family}"; font-weight: ${weight}; size-adjust: ${LETTERS[kind]}; src: ${names.map((name) => `local("${name}")`).join(", ")}; }`;
  style.textContent = [face("100 599", ["Arial", "Liberation Sans"]), face("600 900", ["Arial Bold", "Liberation Sans Bold"]), `:root { --font-sans: "${family}"; }`].join("\n");
  document.head.append(style);
  await Promise.all([...document.fonts].filter((each) => each.family.includes(family)).map((each) => each.load()));
  return () => style.remove();
}
