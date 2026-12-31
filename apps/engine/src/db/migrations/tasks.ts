import type { Migration } from "../migrations.ts";

export const tasksMigrations: Migration[] = [
  {
    id: "tasks_0001_tasks_and_runs",
    statements: [
      `CREATE TABLE tasks_tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        schedule_json TEXT NOT NULL,
        time_zone TEXT NOT NULL,
        model_connection_id TEXT,
        model_id TEXT,
        effort TEXT,
        project_id TEXT,
        tools_json TEXT NOT NULL,
        delivery TEXT NOT NULL,
        conversation_id TEXT,
        status TEXT NOT NULL,
        next_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`,
      `CREATE INDEX tasks_tasks_next_run ON tasks_tasks (status, next_run_at)`,
      `CREATE TABLE tasks_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        conversation_id TEXT,
        message_id TEXT,
        trigger TEXT NOT NULL,
        scheduled_for TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        error_code TEXT,
        summary TEXT
      )`,
      `CREATE INDEX tasks_runs_task ON tasks_runs (task_id, started_at)`,
      `CREATE INDEX tasks_runs_conversation ON tasks_runs (conversation_id)`,
    ],
  },
  {
    id: "tasks_0002_owner",
    statements: [`ALTER TABLE tasks_tasks ADD COLUMN owner TEXT NOT NULL DEFAULT 'person'`],
  },
];
