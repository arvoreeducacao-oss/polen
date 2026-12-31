import type { TaskSchedule } from "./tasks.ts";

export type LocalDateTime = { year: number; month: number; day: number; hour: number; minute: number };

const dayMs = 86_400_000;
const searchDays = 400;
const formatters = new Map<string, Intl.DateTimeFormat>();

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function isLocalDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function zonedParts(instant: number, timeZone: string): LocalDateTime & { second: number } {
  const parts = formatterFor(timeZone).formatToParts(new Date(instant));
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour") % 24,
    minute: value("minute"),
    second: value("second"),
  };
}

function offsetMs(instant: number, timeZone: string): number {
  const local = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

function sameWallTime(instant: number, local: LocalDateTime, timeZone: string): boolean {
  const seen = zonedParts(instant, timeZone);
  return (
    seen.year === local.year &&
    seen.month === local.month &&
    seen.day === local.day &&
    seen.hour === local.hour &&
    seen.minute === local.minute
  );
}

export function zonedToInstant(local: LocalDateTime, timeZone: string): number {
  const wall = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  const before = wall - offsetMs(wall - dayMs, timeZone);
  const after = wall - offsetMs(wall + dayMs, timeZone);
  const matches = [before, after].filter((candidate) => sameWallTime(candidate, local, timeZone));
  if (matches.length > 0) return Math.min(...matches);
  return before;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseTime(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(":").map(Number);
  return { hour: hour ?? 0, minute: minute ?? 0 };
}

function runsOn(schedule: TaskSchedule, date: Date): boolean {
  const weekday = date.getUTCDay();
  switch (schedule.kind) {
    case "once":
      return true;
    case "daily":
      return true;
    case "weekdays":
      return weekday >= 1 && weekday <= 5;
    case "weekly":
      return schedule.days.includes(weekday);
    case "monthly": {
      const lastDay = daysInMonth(date.getUTCFullYear(), date.getUTCMonth() + 1);
      return date.getUTCDate() === Math.min(schedule.day, lastDay);
    }
  }
}

export function nextRunAfter(schedule: TaskSchedule, timeZone: string, after: number): number | null {
  const { hour, minute } = parseTime(schedule.time);
  if (schedule.kind === "once") {
    const [year, month, day] = schedule.date.split("-").map(Number);
    const instant = zonedToInstant({ year: year ?? 0, month: month ?? 0, day: day ?? 0, hour, minute }, timeZone);
    return instant > after ? instant : null;
  }
  const today = zonedParts(after, timeZone);
  const start = Date.UTC(today.year, today.month - 1, today.day) - dayMs;
  for (let index = 0; index < searchDays; index += 1) {
    const date = new Date(start + index * dayMs);
    if (!runsOn(schedule, date)) continue;
    const instant = zonedToInstant(
      { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute },
      timeZone,
    );
    if (instant > after) return instant;
  }
  return null;
}

export function upcomingRuns(schedule: TaskSchedule, timeZone: string, after: number, count: number): number[] {
  const runs: number[] = [];
  let cursor = after;
  while (runs.length < count) {
    const next = nextRunAfter(schedule, timeZone, cursor);
    if (next === null) break;
    runs.push(next);
    cursor = next;
  }
  return runs;
}
