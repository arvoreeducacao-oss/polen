import type { TaskRun, TaskSchedule } from "@polen/shared";
import { isMessageKey, type Locale, type MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const sundayNoonUtc = Date.UTC(2026, 10, 29, 12);
const dayMs = 86_400_000;

export const weekOrder = [1, 2, 3, 4, 5, 6, 0] as const;

export function weekdayName(day: number, locale: Locale, width: "short" | "long"): string {
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(
    new Date(sundayNoonUtc + day * dayMs),
  );
}

function localDate(date: string, locale: Locale): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12)),
  );
}

export function describeSchedule(schedule: TaskSchedule, t: Translate, locale: Locale): string {
  switch (schedule.kind) {
    case "once":
      return t("tasks.schedule.once", { date: localDate(schedule.date, locale), time: schedule.time });
    case "daily":
      return t("tasks.schedule.daily", { time: schedule.time });
    case "weekdays":
      return t("tasks.schedule.weekdays", { time: schedule.time });
    case "weekly": {
      const days = weekOrder
        .filter((day) => schedule.days.includes(day))
        .map((day) => weekdayName(day, locale, "long"));
      const list = new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(days);
      return t("tasks.schedule.weekly", { days: list, time: schedule.time });
    }
    case "monthly":
      return t("tasks.schedule.monthly", { day: schedule.day, time: schedule.time });
  }
}

export function formatRunTime(iso: string, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function runProblem(run: TaskRun, t: Translate): string | null {
  if (!run.errorCode || run.status === "done") return null;
  const key = `tasks.run.error.${run.errorCode}`;
  return isMessageKey(key) ? t(key) : t("tasks.run.error.unknown");
}
