type Settings = Readonly<Record<string, unknown>>;

export interface Need {
  readonly door: string;
  readonly names: readonly string[];
}

const PRICES = ["STARTER_MONTHLY", "CREATOR_MONTHLY", "STUDIO_MONTHLY", "TOPUP_10", "TOPUP_25"].map((item) => `STRIPE_PRICE_${item}`);
const FIND: Settings = { overture: ["PLACES"], web: ["AI", "CLOUD_FIND_GATEWAY"] };
const BRAIN: Settings = { cloudflare: ["AI"], cerebras: ["CLOUD_BRAIN_API", "CLOUD_BRAIN_KEY"] };

/** @throws {never} */
function picked(from: Settings, pick: string, settings: Settings): readonly string[] {
  const chosen = settings[pick];
  const names = typeof chosen === "string" ? from[chosen] : undefined;
  return Array.isArray(names) ? (names as readonly string[]) : [pick];
}

/** @throws {never} */
export function whatIsMissing(settings: Settings): readonly Need[] {
  const doors: readonly Need[] = [
    { door: "Signing in", names: ["CLOUD_PUBLIC_URL", "CLOUD_OWNER_EMAIL", "CLOUD_MAIL_FROM"] },
    { door: "Speaking", names: ["CLOUD_VOICE_KIND", "CLOUD_VOICE_API", "CLOUD_VOICE_KEY"] },
    { door: "Listening", names: ["AI"] },
    { door: "Thinking", names: picked(BRAIN, "CLOUD_BRAIN_KIND", settings) },
    { door: "Selling", names: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", ...PRICES] },
    { door: "Help for customers", names: ["CLOUD_SUPPORT_EMAIL"] },
    { door: "Never call again", names: ["CLOUD_NEVER_KEY"] },
    { door: "Finding a number", names: picked(FIND, "CLOUD_FIND_KIND", settings) },
    { door: "Backups", names: ["BACKUP"] },
  ];
  return doors
    .map(({ door, names }) => ({ door, names: names.filter((name) => (settings[name] ?? "") === "") }))
    .filter(({ names }) => names.length > 0);
}
