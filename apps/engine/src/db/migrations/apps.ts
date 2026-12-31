import type { Migration } from "../migrations.ts";

export const appsMigrations: Migration[] = [
  {
    id: "apps_0001_installed_grants_data",
    statements: [
      `CREATE TABLE apps_installed (
        id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL,
        name TEXT NOT NULL,
        icon_glyph TEXT NOT NULL,
        icon_color TEXT NOT NULL,
        shortcut TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX apps_installed_artifact ON apps_installed (artifact_id)`,
      `CREATE TABLE apps_grants (
        app_id TEXT NOT NULL,
        permission TEXT NOT NULL,
        version INTEGER NOT NULL,
        state TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        PRIMARY KEY (app_id, permission, version)
      )`,
      `CREATE TABLE apps_data (
        app_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        size INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (app_id, key)
      )`,
    ],
  },
  {
    id: "apps_0002_connector_rules",
    statements: [
      `CREATE TABLE apps_connector_rules (
        app_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        connector_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        PRIMARY KEY (app_id, version, connector_id, tool)
      )`,
      `ALTER TABLE apps_installed ADD COLUMN grants_version INTEGER`,
    ],
  },
  {
    id: "apps_0003_data_by_artifact",
    statements: [
      `INSERT OR IGNORE INTO work_artifact_data (artifact_id, key, value, size, updated_at)
        SELECT apps_installed.artifact_id, apps_data.key, apps_data.value, apps_data.size, apps_data.updated_at
        FROM apps_data JOIN apps_installed ON apps_installed.id = apps_data.app_id`,
      `DROP TABLE apps_data`,
    ],
  },
];
