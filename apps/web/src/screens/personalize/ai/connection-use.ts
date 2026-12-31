import type { Connection, ProviderId, UsageReport } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

export type ConnectionUsage = UsageReport["connections"][number];

export const planApps: Partial<Record<ProviderId, string>> = {
  claude_code: "Claude Code",
  codex: "Codex",
  gemini_cli: "Gemini CLI",
};

export function utilizationPercent(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const percent = value <= 1 ? value * 100 : value;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

export function windowLabel(window: string | null | undefined): MessageKey {
  if (!window) return "usage.windowGeneric";
  if (window.startsWith("five_hour")) return "usage.window5h";
  if (window.startsWith("seven_day")) return "usage.windowWeek";
  return "usage.windowGeneric";
}

export function usedPercent(connection: Connection, usage: ConnectionUsage | undefined): number | null {
  if (connection.status === "error") return null;
  if (connection.kind === "plan")
    return connection.status === "limited" ? 100 : utilizationPercent(connection.usageWindow?.utilization);
  if (connection.kind !== "api_key" || !usage || usage.limitMicros === null) return null;
  return usage.limitMicros === 0 ? 100 : Math.min(100, Math.round((usage.costMicros / usage.limitMicros) * 100));
}

export function resetTime(connection: Connection): string | null {
  if (connection.kind !== "plan") return null;
  return connection.status === "limited" ? connection.limitResetsAt : (connection.usageWindow?.resetsAt ?? null);
}

export function isToday(iso: string): boolean {
  return new Date(iso).toDateString() === new Date().toDateString();
}

export function resetHour(locale: string, iso: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function resetDay(locale: string, iso: string): string {
  const date = new Date(iso);
  const withinWeek = date.getTime() - Date.now() < 6 * 24 * 3_600_000;
  return new Intl.DateTimeFormat(locale, withinWeek ? { weekday: "long" } : { day: "numeric", month: "long" }).format(
    date,
  );
}
