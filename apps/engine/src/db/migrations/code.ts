import type { Migration } from "../migrations.ts";

export const codeMigrations: Migration[] = [
  {
    id: "code_0001_sessions",
    statements: [
      `CREATE TABLE code_sessions (
        conversation_id TEXT PRIMARY KEY,
        folder_path TEXT NOT NULL,
        work_path TEXT NOT NULL,
        is_git INTEGER NOT NULL,
        worktree INTEGER NOT NULL,
        base_branch TEXT,
        base_commit TEXT,
        branch TEXT,
        runs_on TEXT NOT NULL,
        permission_mode TEXT NOT NULL,
        plan_first INTEGER NOT NULL,
        pr_number INTEGER,
        pr_url TEXT,
        pr_draft INTEGER,
        turn_started_at TEXT,
        turn_finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX code_sessions_updated ON code_sessions (updated_at)`,
      `CREATE TABLE code_folders (
        path TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        last_used_at TEXT NOT NULL
      )`,
      `CREATE TABLE code_cli_sessions (
        conversation_id TEXT NOT NULL,
        connection_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        seen_seq INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, connection_id)
      )`,
    ],
  },
  {
    id: "code_0002_project_folders",
    statements: [
      `CREATE TABLE code_project_folders (
        project_id TEXT PRIMARY KEY,
        folder_path TEXT NOT NULL,
        starts_chats INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "code_0003_session_engine",
    statements: [`ALTER TABLE code_sessions ADD COLUMN engine TEXT`],
  },
  {
    id: "code_0004_session_scratch",
    statements: [`ALTER TABLE code_sessions ADD COLUMN scratch INTEGER NOT NULL DEFAULT 0`],
  },
  {
    id: "code_0005_session_device",
    statements: [`ALTER TABLE code_sessions ADD COLUMN device_id TEXT`],
  },
];
