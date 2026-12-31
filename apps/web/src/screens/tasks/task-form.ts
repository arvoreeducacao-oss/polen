import { useState } from "react";
import {
  TaskSchedule,
  autoSelection,
  isAuto,
  upcomingRuns,
  zonedParts,
  type Task,
  type TaskDelivery,
  type TaskScheduleKind,
} from "@polen/shared";
import { isMessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { browserTimeZone, taskApi, useTaskChange } from "./api.ts";

export const kinds: TaskScheduleKind[] = ["once", "daily", "weekdays", "weekly", "monthly"];
export const deliveries: TaskDelivery[] = ["new_conversation", "same_conversation"];
export const autoKey = "auto";

export type TaskDraft = {
  title: string;
  prompt: string;
  kind: TaskScheduleKind;
  date: string;
  time: string;
  days: number[];
  day: number;
  modelKey: string;
  projectId: string;
  webSearch: boolean;
  delivery: TaskDelivery;
};

export function modelKey(selection: { connectionId: string; modelId: string } | null): string {
  return !selection || isAuto(selection) ? autoKey : `${selection.connectionId}/${selection.modelId}`;
}

function today(timeZone: string): { date: string; day: number } {
  const parts = zonedParts(Date.now(), timeZone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return { date: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`, day: parts.day };
}

function initialDraft(task: Task | null, timeZone: string): TaskDraft {
  const now = today(timeZone);
  const schedule = task?.schedule;
  return {
    title: task?.title ?? "",
    prompt: task?.prompt ?? "",
    kind: schedule?.kind ?? "weekly",
    date: schedule?.kind === "once" ? schedule.date : now.date,
    time: schedule?.time ?? "09:00",
    days: schedule?.kind === "weekly" ? schedule.days : [1],
    day: schedule?.kind === "monthly" ? schedule.day : now.day,
    modelKey: modelKey(task?.model ?? null),
    projectId: task?.projectId ?? "",
    webSearch: task?.tools.webSearch ?? false,
    delivery: task?.delivery ?? "new_conversation",
  };
}

function scheduleOf(draft: TaskDraft) {
  const base = { time: draft.time };
  switch (draft.kind) {
    case "once":
      return TaskSchedule.safeParse({ ...base, kind: "once", date: draft.date });
    case "weekly":
      return TaskSchedule.safeParse({ ...base, kind: "weekly", days: draft.days });
    case "monthly":
      return TaskSchedule.safeParse({ ...base, kind: "monthly", day: draft.day });
    default:
      return TaskSchedule.safeParse({ ...base, kind: draft.kind });
  }
}

export function useTaskForm(task: Task | null) {
  const { t } = useI18n();
  const timeZone = task?.timeZone ?? browserTimeZone();
  const [saved] = useState(() => initialDraft(task, timeZone));
  const [draft, setDraft] = useState(saved);
  const options = useModels().data?.models ?? [];
  const change = (patch: Partial<TaskDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const schedule = scheduleOf(draft);
  const upcoming = schedule.success ? upcomingRuns(schedule.data, timeZone, Date.now(), 3) : [];
  const model =
    draft.modelKey === autoKey
      ? { ...autoSelection }
      : (options
          .map((option) => ({ connectionId: option.connectionId, modelId: option.modelId }))
          .find((option) => modelKey(option) === draft.modelKey) ??
        task?.model ??
        null);
  const save = useTaskChange(async () => {
    if (!schedule.success) throw new ApiError(400, "invalid_body");
    const fields = {
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      schedule: schedule.data,
      timeZone,
      model,
      effort: task?.effort ?? null,
      projectId: draft.projectId || null,
      tools: { webSearch: draft.webSearch, research: task?.tools.research ?? false },
      delivery: draft.delivery,
    };
    if (task) return taskApi.update(task.id, fields);
    return taskApi.create({ ...fields, conversationId: null });
  });
  const errorCode = save.error instanceof ApiError ? save.error.code : save.error ? "unknown" : null;
  const errorKey = errorCode ? `tasks.editor.error.${errorCode}` : null;
  return {
    timeZone,
    draft,
    change,
    changed: JSON.stringify(draft) !== JSON.stringify(saved),
    inThePast: schedule.success && upcoming.length === 0,
    upcoming,
    model,
    ready: Boolean(draft.title.trim() && draft.prompt.trim()) && schedule.success && upcoming.length > 0,
    save,
    errorText: errorKey ? t(isMessageKey(errorKey) ? errorKey : "tasks.editor.error.unknown") : null,
  };
}
