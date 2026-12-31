import type { Task, TaskRun } from "@polen/shared";
import { translate } from "@polen/shared/i18n";
import { describe, expect, it } from "vitest";
import { isOpenRun, lastRunTrouble, runEnding, runLine, runMark } from "./run-words.ts";

const t: Parameters<typeof runLine>[1] = (key, vars) => translate("en", key, vars);

const run = (change: Partial<TaskRun> = {}): TaskRun =>
  ({
    id: "run_1",
    status: "done",
    trigger: "schedule",
    startedAt: "2026-03-02T08:30:00.000Z",
    errorCode: null,
    summary: null,
    conversationId: "c1",
    ...change,
  }) as TaskRun;

describe("the runs of a task on the phone", () => {
  it("says how a run ended and what started it, or why it failed", () => {
    expect(runLine(run(), t)).toBe(`${t("tasks.run.status.done")} · ${t("tasks.run.trigger.schedule")}`);
    expect(runLine(run({ status: "error", errorCode: "limit_reached" }), t)).toBe(
      `${t("tasks.run.status.error")} · ${t("tasks.run.error.limit_reached")}`,
    );
  });

  it("tells on the list only what went wrong or waits for the person", () => {
    const task = (lastRun: TaskRun | null) => ({ lastRun }) as Task;
    expect(lastRunTrouble(task(null), t)).toBeNull();
    expect(lastRunTrouble(task(run()), t)).toBeNull();
    expect(lastRunTrouble(task(run({ status: "waiting_approval" })), t)).toBe(t("tasks.run.status.waiting_approval"));
    expect(lastRunTrouble(task(run({ status: "error", errorCode: "auth" })), t)).toContain(t("tasks.run.error.auth"));
  });

  it("feels the end of a run that was open on the screen, once", () => {
    const open = run({ status: "running" });
    expect(runEnding(open, run())).toBe("done");
    expect(runEnding(open, run({ status: "error" }))).toBe("wrong");
    expect(runEnding(open, open)).toBeNull();
    expect(runEnding(run(), run())).toBeNull();
    expect(runEnding(null, run())).toBeNull();
    expect(runEnding(open, run({ id: "run_2" }))).toBeNull();
  });

  it("marks what still runs apart from what ended", () => {
    expect(isOpenRun(run({ status: "running" }))).toBe(true);
    expect(isOpenRun(run())).toBe(false);
    expect(isOpenRun(null)).toBe(false);
    expect(runMark(run({ status: "error" }))).toBe("failed");
    expect(runMark(run({ status: "skipped" }))).toBe("quiet");
  });
});
