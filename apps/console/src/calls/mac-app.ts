// spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"
export function macAppAddress(): string | undefined {
  const raw: unknown = import.meta.env.VITE_BLUEBOX_MAC_APP_URL;
  return typeof raw === "string" && URL.canParse(raw) && new URL(raw).protocol === "https:" ? raw : undefined;
}

export function isInTheMacApp(): boolean {
  return window.navigator.userAgent.includes("BlueboxMac");
}
