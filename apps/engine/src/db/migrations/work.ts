import type { Migration } from "../migrations.ts";

export const workMigrations: Migration[] = [
  {
    id: "work_0001_artifacts",
    statements: [
      `CREATE TABLE work_artifacts (
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        project_id TEXT,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        language TEXT,
        latest_version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`,
      `CREATE INDEX work_artifacts_conversation ON work_artifacts (conversation_id)`,
      `CREATE INDEX work_artifacts_updated ON work_artifacts (updated_at)`,
      `CREATE TABLE work_artifact_versions (
        artifact_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        content TEXT NOT NULL,
        file_id TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (artifact_id, version)
      )`,
    ],
  },
  {
    id: "work_0002_projects",
    statements: [
      `CREATE TABLE work_projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        instructions TEXT NOT NULL,
        model_connection_id TEXT,
        model_id TEXT,
        fallback_connection_id TEXT,
        fallback_model_id TEXT,
        connector_ids_json TEXT,
        memory_scope TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`,
      `CREATE TABLE work_project_files (
        project_id TEXT NOT NULL,
        file_id TEXT NOT NULL,
        text TEXT,
        tokens INTEGER NOT NULL,
        pages INTEGER,
        added_at TEXT NOT NULL,
        PRIMARY KEY (project_id, file_id)
      )`,
    ],
  },
  {
    id: "work_0003_research",
    statements: [
      `CREATE TABLE work_research_runs (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        sources_json TEXT NOT NULL,
        wrap_up INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX work_research_runs_conversation ON work_research_runs (conversation_id, created_at)`,
    ],
  },
  {
    id: "work_0004_artifact_authors_and_drafts",
    statements: [
      `ALTER TABLE work_artifact_versions ADD COLUMN author_type TEXT`,
      `ALTER TABLE work_artifact_versions ADD COLUMN author_model TEXT`,
      `CREATE TABLE work_artifact_drafts (
        artifact_id TEXT PRIMARY KEY,
        base_version INTEGER NOT NULL,
        content TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "work_0005_artifact_data",
    statements: [
      `CREATE TABLE work_artifact_data (
        artifact_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        size INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (artifact_id, key)
      )`,
    ],
  },
  {
    id: "work_0006_project_pinned",
    statements: [`ALTER TABLE work_projects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`],
  },
];
