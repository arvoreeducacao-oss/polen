import { z } from "zod";
import { Effort, ModelSelection } from "./models.ts";
import { isTimeZone, isLocalDate } from "./task-schedule.ts";

export const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const LocalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isLocalDate);
export const TimeZone = z.string().min(1).max(64).refine(isTimeZone);

export const weekdays = [0, 1, 2, 3, 4, 5, 6] as const;
export const Weekday = z.number().int().min(0).max(6);

export const TaskSchedule = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), date: LocalDate, time: LocalTime }),
  z.object({ kind: z.literal("daily"), time: LocalTime }),
  z.object({ kind: z.literal("weekdays"), time: LocalTime }),
  z.object({
    kind: z.literal("weekly"),
    days: z
      .array(Weekday)
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length),
    time: LocalTime,
  }),
  z.object({ kind: z.literal("monthly"), day: z.number().int().min(1).max(31), time: LocalTime }),
]);
export type TaskSchedule = z.infer<typeof TaskSchedule>;
export type TaskScheduleKind = TaskSchedule["kind"];

export const TaskDelivery = z.enum(["new_conversation", "same_conversation"]);
export type TaskDelivery = z.infer<typeof TaskDelivery>;

export const TaskOwner = z.enum(["person", "agent"]);
export type TaskOwner = z.infer<typeof TaskOwner>;

export const TaskStatus = z.enum(["active", "paused", "finished"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskRunStatus = z.enum(["running", "waiting_approval", "done", "error", "stopped", "skipped"]);
export type TaskRunStatus = z.infer<typeof TaskRunStatus>;

export const TaskRunTrigger = z.enum(["schedule", "catch_up", "manual"]);
export type TaskRunTrigger = z.infer<typeof TaskRunTrigger>;

export const TaskTools = z.object({
  webSearch: z.boolean().default(false),
  research: z.boolean().default(false),
});
export type TaskTools = z.infer<typeof TaskTools>;

export const TaskRun = z.object({
  id: z.string(),
  taskId: z.string(),
  conversationId: z.string().nullable(),
  trigger: TaskRunTrigger,
  scheduledFor: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  status: TaskRunStatus,
  errorCode: z.string().nullable(),
  summary: z.string().nullable(),
});
export type TaskRun = z.infer<typeof TaskRun>;

export const Task = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  schedule: TaskSchedule,
  timeZone: z.string(),
  model: ModelSelection.nullable(),
  effort: Effort.nullable(),
  projectId: z.string().nullable(),
  tools: TaskTools,
  delivery: TaskDelivery,
  conversationId: z.string().nullable(),
  status: TaskStatus,
  owner: TaskOwner.default("person"),
  nextRunAt: z.string().nullable(),
  lastRun: TaskRun.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof Task>;

const taskFields = {
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(20_000),
  schedule: TaskSchedule,
  timeZone: TimeZone,
  model: ModelSelection.nullable(),
  effort: Effort.nullable(),
  projectId: z.string().min(1).max(64).nullable(),
  tools: TaskTools,
  delivery: TaskDelivery,
};

export const CreateTaskBody = z.object({
  ...taskFields,
  model: taskFields.model.default(null),
  effort: taskFields.effort.default(null),
  projectId: taskFields.projectId.default(null),
  tools: taskFields.tools.default({ webSearch: false, research: false }),
  delivery: taskFields.delivery.default("new_conversation"),
  conversationId: z.string().min(1).max(64).nullable().default(null),
});
export type CreateTaskBody = z.infer<typeof CreateTaskBody>;

export const UpdateTaskBody = z
  .object({ ...taskFields, status: z.enum(["active", "paused"]) })
  .partial()
  .refine((body) => Object.keys(body).length > 0);
export type UpdateTaskBody = z.infer<typeof UpdateTaskBody>;

export const TaskLocale = z.enum(["en", "pt-BR"]);
export type TaskLocale = z.infer<typeof TaskLocale>;

export const TaskTimeZoneBody = z.object({ timeZone: TimeZone, locale: TaskLocale.optional() });
export type TaskTimeZoneBody = z.infer<typeof TaskTimeZoneBody>;

export const TaskNotificationKind = z.enum(["task_run_finished", "task_run_needs_approval"]);
export type TaskNotificationKind = z.infer<typeof TaskNotificationKind>;

export const TaskNotification = z.object({
  kind: TaskNotificationKind,
  taskId: z.string(),
  taskTitle: z.string(),
  runId: z.string(),
  conversationId: z.string(),
  status: TaskRunStatus,
  approvalId: z.string().nullable(),
  path: z.string(),
  at: z.string(),
});
export type TaskNotification = z.infer<typeof TaskNotification>;

export const taskToolLabels: Record<string, string> = {
  schedule_task: "tasks.tool.schedule",
  list_tasks: "tasks.tool.list",
  cancel_task: "tasks.tool.cancel",
};
