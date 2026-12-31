import type { Migration } from "../migrations.ts";

export const personalizeMigrations: Migration[] = [
  {
    id: "personalize_0001_connectors",
    statements: [
      `CREATE TABLE mcp_connectors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL,
        url TEXT,
        command TEXT,
        args_json TEXT,
        env_names_json TEXT,
        catalog_id TEXT,
        enabled INTEGER NOT NULL,
        status TEXT NOT NULL,
        error_code TEXT,
        redirect_url TEXT,
        tools_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE mcp_tool_rules (
        connector_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        rule TEXT NOT NULL,
        PRIMARY KEY (connector_id, tool_name)
      )`,
    ],
  },
  {
    id: "personalize_0002_skills",
    statements: [
      `CREATE TABLE skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        source TEXT NOT NULL,
        source_ref TEXT,
        enabled INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "personalize_0003_memory",
    statements: [
      `CREATE TABLE memories (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        scope TEXT NOT NULL,
        project_id TEXT,
        source TEXT NOT NULL,
        conversation_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX memories_scope ON memories (scope, project_id)`,
      `CREATE TABLE imported_conversations (
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        PRIMARY KEY (source, external_id)
      )`,
    ],
  },
  {
    id: "personalize_0004_project_settings",
    statements: [
      `CREATE TABLE project_personalization (
        project_id TEXT PRIMARY KEY,
        connector_ids_json TEXT,
        memory_scope TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "personalize_0005_connector_error_detail",
    statements: [`ALTER TABLE mcp_connectors ADD COLUMN error_detail TEXT`],
  },
  {
    id: "personalize_0006_mcp_apps",
    statements: [
      `CREATE TABLE mcp_app_documents (
        hash TEXT PRIMARY KEY,
        html TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE mcp_apps (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        connector_id TEXT NOT NULL,
        connector_name TEXT NOT NULL,
        tool TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        resource_uri TEXT NOT NULL,
        document_hash TEXT NOT NULL,
        csp_json TEXT NOT NULL,
        permissions_json TEXT NOT NULL,
        prefers_border INTEGER NOT NULL,
        input_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX mcp_apps_conversation ON mcp_apps (conversation_id)`,
    ],
  },
  {
    id: "personalize_0007_mcp_app_source",
    statements: [`ALTER TABLE mcp_apps ADD COLUMN source TEXT NOT NULL DEFAULT 'local'`],
  },
  {
    id: "personalize_0008_skill_image_origin",
    statements: [
      `UPDATE files SET origin = 'skill'
        WHERE id IN (
          SELECT json_extract(entry.value, '$.fileId')
          FROM settings, json_each(
            CASE WHEN json_valid(settings.value) THEN settings.value ELSE '{}' END,
            '$.files'
          ) AS entry
          WHERE settings.key = 'skill_image_files'
        )`,
    ],
  },
  {
    id: "personalize_0009_vault_secrets",
    statements: [
      `CREATE TABLE vault_secrets (
        name TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        origin TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_used_at TEXT
      )`,
    ],
  },
  {
    id: "personalize_0010_imported_projects",
    statements: [
      `CREATE TABLE imported_projects (
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        PRIMARY KEY (source, external_id)
      )`,
    ],
  },
  {
    id: "personalize_0011_memory_layers",
    statements: [
      `ALTER TABLE memories ADD COLUMN topic TEXT`,
      `ALTER TABLE memories ADD COLUMN layer TEXT NOT NULL DEFAULT 'core'`,
      `ALTER TABLE memories ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE memories ADD COLUMN checked_at TEXT`,
      `CREATE INDEX memories_layer ON memories (layer, source)`,
    ],
  },
];
