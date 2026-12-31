import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const tasksTasks = sqliteTable("tasks_tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  prompt: text("prompt").notNull(),
  scheduleJson: text("schedule_json").notNull(),
  timeZone: text("time_zone").notNull(),
  modelConnectionId: text("model_connection_id"),
  modelId: text("model_id"),
  effort: text("effort"),
  projectId: text("project_id"),
  toolsJson: text("tools_json").notNull(),
  delivery: text("delivery").notNull(),
  conversationId: text("conversation_id"),
  status: text("status").notNull(),
  owner: text("owner").notNull().default("person"),
  nextRunAt: text("next_run_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const tasksRuns = sqliteTable("tasks_runs", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull(),
  conversationId: text("conversation_id"),
  messageId: text("message_id"),
  trigger: text("trigger").notNull(),
  scheduledFor: text("scheduled_for").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status").notNull(),
  errorCode: text("error_code"),
  summary: text("summary"),
});
