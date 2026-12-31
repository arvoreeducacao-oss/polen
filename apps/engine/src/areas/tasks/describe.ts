import type { TaskLocale, TaskSchedule } from "@polen/shared";

const sundayNoonUtc = Date.UTC(2026, 10, 29, 12);
const dayMs = 86_400_000;

export function weekdayNames(days: number[], locale: TaskLocale): string {
  const format = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  const names = [...days].sort((a, b) => a - b).map((day) => format.format(new Date(sundayNoonUtc + day * dayMs)));
  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names);
}

export function localDate(date: string, locale: TaskLocale): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12)),
  );
}

export function localMoment(instant: number, timeZone: string, locale: TaskLocale): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
}

export function scheduleParams(schedule: TaskSchedule, locale: TaskLocale): Record<string, string> {
  switch (schedule.kind) {
    case "once":
      return { time: schedule.time, date: localDate(schedule.date, locale) };
    case "daily":
    case "weekdays":
      return { time: schedule.time };
    case "weekly":
      return { time: schedule.time, days: weekdayNames(schedule.days, locale) };
    case "monthly":
      return { time: schedule.time, day: String(schedule.day) };
  }
}

export function scheduleInEnglish(schedule: TaskSchedule): string {
  switch (schedule.kind) {
    case "once":
      return `on ${localDate(schedule.date, "en")} at ${schedule.time}`;
    case "daily":
      return `every day at ${schedule.time}`;
    case "weekdays":
      return `every weekday at ${schedule.time}`;
    case "weekly":
      return `weekly (${weekdayNames(schedule.days, "en")}) at ${schedule.time}`;
    case "monthly":
      return `monthly on day ${schedule.day} at ${schedule.time}`;
  }
}
