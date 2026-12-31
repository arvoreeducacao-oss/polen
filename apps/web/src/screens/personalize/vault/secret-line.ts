import type { VaultSecret } from "@polen/shared";
import type { Locale, MessageKey, Vars } from "@polen/shared/i18n";

type LineContext = { t: (key: MessageKey, vars?: Vars) => string; locale: Locale; now: Date };

const dayMs = 86_400_000;

function dayNumber(date: Date): number {
  return Math.floor((date.getTime() - date.getTimezoneOffset() * 60_000) / dayMs);
}

function shortDate(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
}

function savedText(iso: string, context: LineContext): string {
  const date = new Date(iso);
  const days = dayNumber(context.now) - dayNumber(date);
  if (days <= 0) return context.t("vault.savedToday");
  if (days === 1) return context.t("vault.savedYesterday");
  return context.t("vault.savedOn", { date: shortDate(date, context.locale) });
}

function usedText(iso: string | null, context: LineContext): string {
  if (!iso) return context.t("vault.neverUsed");
  const date = new Date(iso);
  const minutes = Math.floor((context.now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return context.t("vault.usedNow");
  if (minutes < 60) return context.t("vault.usedMinutes", { count: minutes });
  const days = dayNumber(context.now) - dayNumber(date);
  if (days <= 0) return context.t("vault.usedHours", { count: Math.floor(minutes / 60) });
  if (days === 1) return context.t("vault.usedYesterday");
  return context.t("vault.usedOn", { date: shortDate(date, context.locale) });
}

export function secretLine(secret: VaultSecret, context: LineContext): string {
  const origin = secret.origin === "pasted" ? context.t("vault.originPasted") : secret.label;
  return `${origin} · ${savedText(secret.createdAt, context)}, ${usedText(secret.lastUsedAt, context)}`;
}
