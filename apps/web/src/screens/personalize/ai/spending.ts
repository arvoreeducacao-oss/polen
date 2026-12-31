import type { UsageReport } from "@polen/shared";

export type SpendingMeasure = "cost" | "tokens";

export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (monthNumber ?? 1) - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(locale: string, month: string): string {
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T12:00:00Z`),
  );
}

export function monthTotals(report: UsageReport | undefined): { cost: number; tokens: number } {
  return (report?.days ?? []).reduce(
    (sum, day) => ({ cost: sum.cost + day.costMicros, tokens: sum.tokens + day.inputTokens + day.outputTokens }),
    { cost: 0, tokens: 0 },
  );
}

export function compactCount(value: number, number: (value: number) => string): string {
  return value >= 10_000 ? new Intl.NumberFormat(undefined, { notation: "compact" }).format(value) : number(value);
}
