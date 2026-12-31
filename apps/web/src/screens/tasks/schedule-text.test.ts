import { describe, expect, it } from "vitest";
import type { TaskRun } from "@polen/shared";
import { translate, type MessageKey } from "@polen/shared/i18n";
import { describeSchedule, formatRunTime, runProblem } from "./schedule-text.ts";

const en = (key: MessageKey, vars?: Record<string, string | number>) => translate("en", key, vars);
const pt = (key: MessageKey, vars?: Record<string, string | number>) => translate("pt-BR", key, vars);

const run: TaskRun = {
  id: "run_1",
  taskId: "task_1",
  conversationId: "chat_1",
  trigger: "schedule",
  scheduledFor: "2026-11-30T12:00:00.000Z",
  startedAt: "2026-11-30T12:00:00.000Z",
  finishedAt: "2026-11-30T12:00:04.000Z",
  status: "error",
  errorCode: "spend_limit",
  summary: null,
};

describe("describeSchedule", () => {
  it("lists weekly days from Monday on, in the person's language", () => {
    const schedule = { kind: "weekly" as const, days: [0, 4, 1], time: "08:30" };
    expect(describeSchedule(schedule, en, "en")).toBe("Weekly (Monday, Thursday, and Sunday) at 08:30");
    expect(describeSchedule(schedule, pt, "pt-BR")).toBe(
      "Toda semana (segunda-feira, quinta-feira e domingo) às 08:30",
    );
  });

  it("writes the other kinds", () => {
    expect(describeSchedule({ kind: "weekdays", time: "09:00" }, pt, "pt-BR")).toBe("De segunda a sexta às 09:00");
    expect(describeSchedule({ kind: "monthly", day: 31, time: "10:00" }, en, "en")).toBe("Monthly on day 31 at 10:00");
    expect(describeSchedule({ kind: "once", date: "2026-12-01", time: "07:15" }, en, "en")).toBe(
      "Dec 1, 2026 at 07:15",
    );
  });
});

describe("formatRunTime", () => {
  it("shows the time in the task's zone", () => {
    expect(formatRunTime("2026-11-30T12:00:00.000Z", "America/Sao_Paulo", "en")).toBe("Mon, Nov 30, 09:00");
  });
});

describe("runProblem", () => {
  it("explains a known error and falls back for an unknown one", () => {
    expect(runProblem(run, en)).toBe("Your spending limit stopped it.");
    expect(runProblem({ ...run, errorCode: "something_new" }, en)).toBe("Something went wrong.");
    expect(runProblem({ ...run, status: "done", errorCode: null }, en)).toBeNull();
  });
});
