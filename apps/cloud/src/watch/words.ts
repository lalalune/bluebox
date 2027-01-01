const MICROS = 1_000_000;
const HOUR_SECONDS = 3_600;

/** @throws {never} */
export function dollars(micros: number): string {
  return `$${(micros / MICROS).toFixed(2)}`;
}

/** @throws {never} */
export function firstSentence(text: string): string {
  return /^.*?(?=\.(?:\s|$))/s.exec(text)?.[0] ?? text;
}

/** @throws {never} */
export function ago(then: number, now: number): string {
  const hours = Math.round((now - then) / HOUR_SECONDS);
  if (hours < 1) return "less than an hour ago";
  return hours === 1 ? "one hour ago" : `${String(hours)} hours ago`;
}

/** @throws {never} */
export function asList(names: readonly string[]): string {
  return JSON.stringify(names);
}
