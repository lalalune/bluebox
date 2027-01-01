// spec/core/plans.md, "Story: See what hosting costs"
import { CLOUD_ITEMS, CLOUD_METERS, Plans, formatMicros } from "@bluebox/core";
import { defineCommand } from "../runner.ts";

function describeItem(item: Plans.Item): string {
  const links = Plans.linksIncluded(item);
  const voices = Plans.voicesIncluded(item);
  const credit = Plans.creditMicros(item);
  const gives = [
    ...(voices > 0 ? [`${String(voices)} copied ${voices === 1 ? "voice" : "voices"}`] : []),
    ...(links > 0 ? [`${String(links)} ${links === 1 ? "link" : "links"}`] : []),
    ...(credit > 0 ? [`${formatMicros(credit)} to spend, about ${String(Plans.aboutMinutes(credit))} minutes of speech`] : []),
  ].join(", ");
  const price = `${formatMicros(Plans.priceCents(item) * Plans.microsPerCent)}${Plans.isMonthly(item) ? " a month" : " once"}`;
  return `  ${Plans.isMonthly(item) ? item : "Top-up"}: ${price}, ${gives}${Plans.isOffered(item, true, true, true) ? "" : " (not for sale yet)"}`;
}

export const billingCommand = defineCommand({
  name: "billing",
  summary: "Show what hosted Bluebox costs",
  usage: "bluebox billing plans [--json]",
  run: ({ positionals }) => {
    const wanted = (positionals[0] ?? "plans").toLowerCase();
    if (wanted !== "plans") {
      return { ok: false, exitCode: 2, message: `Unknown billing command "${wanted}". Try: pnpm bluebox billing plans` };
    }
    return {
      ok: true,
      data: {
        currency: "usd",
        items: CLOUD_ITEMS.map((item) => ({
          item,
          priceCents: Plans.priceCents(item),
          creditMicros: Plans.creditMicros(item),
          links: Plans.linksIncluded(item),
          voices: Plans.voicesIncluded(item),
          aboutMinutes: Plans.aboutMinutes(Plans.creditMicros(item)),
          monthly: Plans.isMonthly(item),
        })),
        prices: CLOUD_METERS.map((meter) => ({ meter, unitPriceMicros: Plans.unitPriceMicros(meter) })),
      },
      lines: [
        `Your first call is free. Then from ${formatMicros(Plans.priceCents("Starter") * Plans.microsPerCent).replace(/\.00$/, "")} a month (planned).`,
        "What hosted Bluebox costs, once it is open:",
        ...CLOUD_ITEMS.map(describeItem),
        "What use costs there:",
        `  Speaking: ${formatMicros(Plans.chargeMicros("SpokenLetters", 1_000))} for 1,000 letters`,
        `  Listening, live or to a file: ${formatMicros(Plans.chargeMicros("HeardSeconds", 60))} a minute`,
        `  Thinking: ${formatMicros(Plans.chargeMicros("ThoughtTokens", 1_000))} for 1,000 tokens in or out, about 750 words`,
        "This program costs nothing. The voice, the ears and the brain it uses are the hosted ones. After the first call they are paid from your plan.",
      ],
    };
  },
});
