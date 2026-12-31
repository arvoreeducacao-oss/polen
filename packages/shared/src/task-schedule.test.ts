import { describe, expect, it } from "vitest";
import { nextRunAfter, upcomingRuns, zonedToInstant } from "./task-schedule.ts";
import { CreateTaskBody, TaskSchedule, UpdateTaskBody } from "./tasks.ts";

const at = (iso: string) => Date.parse(iso);
const iso = (instant: number | null) => (instant === null ? null : new Date(instant).toISOString());

describe("zonedToInstant", () => {
  it("reads a wall time in a zone without daylight saving", () => {
    expect(iso(zonedToInstant({ year: 2026, month: 3, day: 9, hour: 9, minute: 0 }, "America/Sao_Paulo"))).toBe(
      "2026-03-09T12:00:00.000Z",
    );
  });

  it("moves a time that does not exist forward by the length of the gap", () => {
    expect(iso(zonedToInstant({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, "America/New_York"))).toBe(
      "2026-03-08T07:30:00.000Z",
    );
  });

  it("picks the first of a time that happens twice", () => {
    expect(iso(zonedToInstant({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, "America/New_York"))).toBe(
      "2026-11-01T05:30:00.000Z",
    );
  });
});

describe("nextRunAfter", () => {
  it("runs a one time task once, and never after it passed", () => {
    const schedule = TaskSchedule.parse({ kind: "once", date: "2026-12-01", time: "08:15" });
    expect(iso(nextRunAfter(schedule, "Europe/Lisbon", at("2026-11-25T10:00:00Z")))).toBe("2026-12-01T08:15:00.000Z");
    expect(nextRunAfter(schedule, "Europe/Lisbon", at("2026-12-01T08:15:00Z"))).toBeNull();
  });

  it("runs a daily task later today, or tomorrow once today's time passed", () => {
    const schedule = TaskSchedule.parse({ kind: "daily", time: "18:00" });
    expect(iso(nextRunAfter(schedule, "America/Sao_Paulo", at("2026-11-25T12:00:00Z")))).toBe(
      "2026-11-25T21:00:00.000Z",
    );
    expect(iso(nextRunAfter(schedule, "America/Sao_Paulo", at("2026-11-25T21:00:00Z")))).toBe(
      "2026-11-26T21:00:00.000Z",
    );
  });

  it("uses the local day, not the UTC day", () => {
    const schedule = TaskSchedule.parse({ kind: "daily", time: "00:30" });
    expect(iso(nextRunAfter(schedule, "Asia/Tokyo", at("2026-11-25T14:00:00Z")))).toBe("2026-11-25T15:30:00.000Z");
  });

  it("skips Saturday and Sunday on weekdays", () => {
    const schedule = TaskSchedule.parse({ kind: "weekdays", time: "09:00" });
    expect(iso(nextRunAfter(schedule, "America/Sao_Paulo", at("2026-11-27T13:00:00Z")))).toBe(
      "2026-11-30T12:00:00.000Z",
    );
  });

  it("runs weekly on the chosen days only", () => {
    const schedule = TaskSchedule.parse({ kind: "weekly", days: [1, 4], time: "09:00" });
    expect(
      upcomingRuns(schedule, "America/Sao_Paulo", at("2026-11-25T12:00:00Z"), 3).map((instant) => iso(instant)),
    ).toEqual(["2026-11-26T12:00:00.000Z", "2026-11-30T12:00:00.000Z", "2026-12-03T12:00:00.000Z"]);
  });

  it("runs monthly on the last day when the month is shorter", () => {
    const schedule = TaskSchedule.parse({ kind: "monthly", day: 31, time: "10:00" });
    expect(upcomingRuns(schedule, "UTC", at("2027-01-31T10:00:00Z"), 3).map((instant) => iso(instant))).toEqual([
      "2027-02-28T10:00:00.000Z",
      "2027-03-31T10:00:00.000Z",
      "2027-04-30T10:00:00.000Z",
    ]);
  });

  it("keeps the local hour across a daylight saving change", () => {
    const schedule = TaskSchedule.parse({ kind: "daily", time: "09:00" });
    expect(
      upcomingRuns(schedule, "America/New_York", at("2026-03-07T15:00:00Z"), 2).map((instant) => iso(instant)),
    ).toEqual(["2026-03-08T13:00:00.000Z", "2026-03-09T13:00:00.000Z"]);
    expect(
      upcomingRuns(schedule, "Europe/London", at("2026-10-24T09:00:00Z"), 2).map((instant) => iso(instant)),
    ).toEqual(["2026-10-25T09:00:00.000Z", "2026-10-26T09:00:00.000Z"]);
  });

  it("runs once on the night a time happens twice", () => {
    const schedule = TaskSchedule.parse({ kind: "daily", time: "01:30" });
    expect(
      upcomingRuns(schedule, "America/New_York", at("2026-10-31T12:00:00Z"), 2).map((instant) => iso(instant)),
    ).toEqual(["2026-11-01T05:30:00.000Z", "2026-11-02T06:30:00.000Z"]);
  });
});

describe("task bodies", () => {
  it("refuse a day that does not exist, a repeated weekday and an unknown zone", () => {
    expect(TaskSchedule.safeParse({ kind: "once", date: "2026-02-30", time: "09:00" }).success).toBe(false);
    expect(TaskSchedule.safeParse({ kind: "weekly", days: [1, 1], time: "09:00" }).success).toBe(false);
    expect(TaskSchedule.safeParse({ kind: "daily", time: "24:00" }).success).toBe(false);
    expect(
      CreateTaskBody.safeParse({
        title: "Northwind digest",
        prompt: "Summarize the week",
        schedule: { kind: "daily", time: "09:00" },
        timeZone: "Mars/Olympus",
      }).success,
    ).toBe(false);
  });

  it("fill the defaults of a new task", () => {
    const body = CreateTaskBody.parse({
      title: "Northwind digest",
      prompt: "Summarize the week",
      schedule: { kind: "weekdays", time: "09:00" },
      timeZone: "America/Sao_Paulo",
    });
    expect(body.delivery).toBe("new_conversation");
    expect(body.tools).toEqual({ webSearch: false, research: false });
    expect(body.model).toBeNull();
  });

  it("refuse an empty change", () => {
    expect(UpdateTaskBody.safeParse({}).success).toBe(false);
    expect(UpdateTaskBody.safeParse({ status: "paused" }).success).toBe(true);
  });
});
