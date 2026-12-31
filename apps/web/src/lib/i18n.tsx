import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  resolveLocale,
  translate,
  translatePlural,
  type Locale,
  type MessageKey,
  type PluralKey,
  type Vars,
} from "@polen/shared/i18n";

type I18n = {
  locale: Locale;
  t: (key: MessageKey, vars?: Vars) => string;
  plural: (key: PluralKey, count: number, vars?: Vars) => string;
  relativeTime: (iso: string) => string;
  number: (value: number) => string;
};

const I18nContext = createContext<I18n | null>(null);

export function browserLocale(): Locale {
  return resolveLocale(typeof navigator === "undefined" ? [] : navigator.languages);
}

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo<I18n>(() => {
    const numberFormat = new Intl.NumberFormat(locale);
    const dateFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
    return {
      locale,
      t: (key, vars) => translate(locale, key, vars),
      plural: (key, count, vars) => translatePlural(locale, key, count, vars),
      number: (value) => numberFormat.format(value),
      relativeTime: (iso) => {
        const date = new Date(iso);
        const diffMinutes = Math.round((Date.now() - date.getTime()) / 60_000);
        if (diffMinutes < 1) return translate(locale, "time.justNow");
        if (diffMinutes < 60) return translate(locale, "time.minutesAgo", { count: diffMinutes });
        if (diffMinutes < 24 * 60) return translate(locale, "time.hoursAgo", { count: Math.round(diffMinutes / 60) });
        if (diffMinutes < 48 * 60) return translate(locale, "time.yesterday");
        return dateFormat.format(date);
      },
    };
  }, [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n needs I18nProvider");
  return value;
}

function zoned(timeZone: string | undefined): { timeZone?: string } {
  if (!timeZone) return {};
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return { timeZone };
  } catch {
    return {};
  }
}

export function formatClock(locale: Locale, iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    ...zoned(timeZone),
  }).format(new Date(iso));
}

export function formatReset(locale: Locale, iso: string, now: Date = new Date(), timeZone?: string): string {
  const at = new Date(iso);
  if (at.getTime() - now.getTime() < 86_400_000) return formatClock(locale, iso, timeZone);
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...zoned(timeZone),
  }).format(at);
}

export function formatMessageTime(locale: Locale, iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at);
  if (at.toDateString() === now.toDateString()) return time;
  const sameYear = at.getFullYear() === now.getFullYear();
  const day = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  })
    .format(at)
    .replace(/\.$/, "");
  return `${day}, ${time}`;
}

export function formatMessageFullTime(locale: Locale, iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(at);
}
