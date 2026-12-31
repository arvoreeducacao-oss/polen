import type { CompanyUsage } from "@polen/shared";

export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function recentMonths(today: Date, count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    monthKey(new Date(today.getFullYear(), today.getMonth() - index, 1)),
  );
}

export function barHeights(days: CompanyUsage["days"]): number[] {
  const highest = Math.max(0, ...days.map((day) => day.spentMicros));
  if (highest === 0) return days.map(() => 0);
  return days.map((day) => Math.max(2, Math.round((day.spentMicros / highest) * 100)));
}

export function sharePercent(spentMicros: number, limitMicros: number | null): number | null {
  if (!limitMicros) return null;
  return Math.min(100, Math.round((spentMicros / limitMicros) * 100));
}
