// spec/console/calls.md, "Story: Learn what a call from my own phone is and costs"
import { Plans } from "@bluebox/core";
import { callMinuteMicros, callMinutes, microsInACent } from "../../gen/console__calls.ts";

const CALL_MINUTE_MICROS = callMinuteMicros(
  Plans.unitPriceMicros("SpokenLetters"),
  Plans.unitPriceMicros("HeardSeconds"),
  Plans.unitPriceMicros("ThoughtTokens"),
);

const COUNT = new Intl.NumberFormat("en");

export const CALL_MINUTE_PRICE = `${COUNT.format(CALL_MINUTE_MICROS / microsInACent)} cents`;

const FEW_MINUTES = 10;

export function fewMinutesLeft(micros: number | null): string {
  const minutes = micros === null ? FEW_MINUTES : callMinutes(micros, CALL_MINUTE_MICROS);
  return minutes < FEW_MINUTES ? ` You have about ${String(minutes)} minute${minutes === 1 ? "" : "s"} left.` : "";
}

export function aboutCallMinutes(micros: number): string {
  const minutes = callMinutes(micros, CALL_MINUTE_MICROS);
  return `about ${COUNT.format(minutes)} minute${minutes === 1 ? "" : "s"} of calls`;
}
