export type WidgetClock = { now: number; timeZone: string; locale: string };

const calendarDate = /^\d{4}-\d{2}-\d{2}$/;
const instantDate = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const dayMs = 86_400_000;

export function valueAt(source: unknown, path: string): unknown {
  let value = source;
  for (const step of path.split(".")) {
    if (Array.isArray(value)) {
      const index = Number(step);
      if (!Number.isInteger(index) || index < 0) return undefined;
      value = value[index];
      continue;
    }
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, step)) return undefined;
    value = (value as Record<string, unknown>)[step];
  }
  return value;
}

export function dayIn(instant: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / dayMs);
}

export function addDays(day: string, days: number): string {
  return new Date((dayNumber(day) + days) * dayMs).toISOString().slice(0, 10);
}

export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function addMonths(day: string, months: number): string {
  const [year = 1970, month = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
}

const relativeDay = /^\{(today|week|month|now)([+-]\d{1,3})?\}$/;

export function dateToken(text: string, clock: WidgetClock): string | null {
  const match = relativeDay.exec(text.trim());
  if (!match) return null;
  const amount = Number(match[2] ?? 0);
  if (match[1] === "now") return new Date(clock.now + amount * 3_600_000).toISOString();
  const today = dayIn(clock.now, clock.timeZone);
  if (match[1] === "week") return addDays(weekStart(today), amount * 7);
  if (match[1] === "month") return addMonths(monthStart(today), amount);
  return addDays(today, amount);
}

export function withDates(value: unknown, clock: WidgetClock): unknown {
  if (typeof value === "string") return dateToken(value, clock) ?? value;
  if (Array.isArray(value)) return value.map((item) => withDates(item, clock));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withDates(item, clock)]));
  return value;
}

export function dayOf(value: unknown, timeZone: string): string | null {
  if (typeof value === "string" && calendarDate.test(value)) return value;
  const instant = instantOf(value);
  return instant === null ? null : dayIn(instant, timeZone);
}

export function instantOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value < 100_000_000_000 ? value * 1000 : value;
  if (typeof value !== "string" || !instantDate.test(value)) return null;
  const instant = Date.parse(value);
  return Number.isNaN(instant) ? null : instant;
}

export function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function withoutFinalDot(text: string): string {
  return text.replace(/\.$/, "");
}

export function dayLabel(day: string, clock: WidgetClock): string {
  const away = dayNumber(day) - dayNumber(dayIn(clock.now, clock.timeZone));
  if (away >= -1 && away <= 1)
    return new Intl.RelativeTimeFormat(clock.locale, { numeric: "auto" }).format(away, "day");
  if (away > 1 && away < 7) return formatDay(day, clock.locale, { weekday: "long" });
  return dateLabel(day, clock.locale);
}

export function dateLabel(day: string, locale: string): string {
  return formatDay(day, locale, { day: "numeric", month: "short" });
}

export function weekdayLabel(day: string, locale: string): string {
  return formatDay(day, locale, { weekday: "short" });
}

export function monthLabel(day: string, locale: string, width: "long" | "short" = "long"): string {
  return formatDay(day, locale, { month: width });
}

function formatDay(day: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  return withoutFinalDot(
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)),
  );
}

export const widgetFormats = [
  "time",
  "day",
  "date",
  "weekday",
  "month",
  "number",
  "compact",
  "percent",
  "money",
  "first",
  "word",
] as const;
export type WidgetFormat = (typeof widgetFormats)[number];

export function isWidgetFormat(name: string): name is WidgetFormat {
  return (widgetFormats as readonly string[]).includes(name);
}

export function formatValue(
  value: unknown,
  format: { name: WidgetFormat; argument: string | null } | null,
  clock: WidgetClock,
  words: Record<string, string>,
): string {
  if (value === null || value === undefined) return "";
  if (!format) return plainText(value, clock.locale);
  const { locale, timeZone } = clock;
  if (format.name === "word") return words[String(value)] ?? plainText(value, locale);
  if (format.name === "first") return plainText(value, locale).split(/\s+/)[0] ?? "";
  if (format.name === "time") {
    const instant = instantOf(value);
    if (instant === null) return "";
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(instant));
  }
  if (["day", "date", "weekday", "month"].includes(format.name)) {
    const day = dayOf(value, timeZone);
    if (!day) return "";
    if (format.name === "day") return dayLabel(day, clock);
    if (format.name === "date") return dateLabel(day, locale);
    return format.name === "weekday" ? weekdayLabel(day, locale) : monthLabel(day, locale);
  }
  const number = numberOf(value);
  if (number === null) return plainText(value, locale);
  if (format.name === "percent")
    return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(number);
  if (format.name === "compact")
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(number);
  if (format.name === "money") return money(number, format.argument, locale);
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(number);
}

function money(value: number, currency: string | null, locale: string): string {
  if (!currency) return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
  const large = Math.abs(value) >= 100_000;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: large ? 1 : 0,
      ...(large ? { notation: "compact" as const } : {}),
    }).format(value);
  } catch {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
  }
}

function plainText(value: unknown, locale: string): string {
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number") return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value))
    return value
      .filter((item) => typeof item === "string" || typeof item === "number")
      .map((item) => plainText(item, locale))
      .join(", ");
  return "";
}
