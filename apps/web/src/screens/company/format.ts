export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function displayName(person: { name: string | null; email: string }): string {
  return person.name?.trim() || person.email;
}

export function nearLimitPercent(limitShare: number | null, warnAtPercent = 80): number | null {
  if (limitShare === null) return null;
  const percent = Math.round(limitShare * 100);
  return percent >= warnAtPercent ? percent : null;
}

export function formatMoney(micros: number, locale: string): string {
  const dollars = micros / 1_000_000;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: dollars >= 100 || Number.isInteger(dollars) ? 0 : 2,
    maximumFractionDigits: dollars >= 100 ? 0 : 2,
  }).format(dollars);
}

export function formatCompanyDay(iso: string, locale: string, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(new Date(iso));
  }
}
