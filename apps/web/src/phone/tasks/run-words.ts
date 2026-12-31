import type { Task, TaskRun } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { runProblem } from "../../screens/tasks/schedule-text.ts";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export type RunMark = "busy" | "need" | "done" | "failed" | "quiet";

const marks: Record<TaskRun["status"], RunMark> = {
  running: "busy",
  waiting_approval: "need",
  done: "done",
  error: "failed",
  stopped: "quiet",
  skipped: "quiet",
};

export function runMark(run: Pick<TaskRun, "status">): RunMark {
  return marks[run.status];
}

export function isOpenRun(run: Pick<TaskRun, "status"> | null | undefined): boolean {
  return run?.status === "running" || run?.status === "waiting_approval";
}

export function runLine(run: TaskRun, t: Translate): string {
  const status = t(`tasks.run.status.${run.status}` as MessageKey);
  const why = runProblem(run, t) ?? t(`tasks.run.trigger.${run.trigger}` as MessageKey);
  return `${status} · ${why}`;
}

export function lastRunTrouble(task: Task, t: Translate): string | null {
  const last = task.lastRun;
  if (last?.status === "waiting_approval") return t("tasks.run.status.waiting_approval");
  return last?.status === "error" ? runLine(last, t) : null;
}

export function runEnding(
  before: TaskRun | null | undefined,
  now: TaskRun | null | undefined,
): "done" | "wrong" | null {
  if (!before || !now || before.id !== now.id || !isOpenRun(before) || isOpenRun(now)) return null;
  if (now.status === "done") return "done";
  return now.status === "error" ? "wrong" : null;
}
