import { agentMigrations } from "./migrations/agent.ts";
import { appsMigrations } from "./migrations/apps.ts";
import { codeMigrations } from "./migrations/code.ts";
import { driveMigrations } from "./migrations/drive.ts";
import { executorMigrations } from "./migrations/executor.ts";
import { personalizeMigrations } from "./migrations/personalize.ts";
import { slackMigrations } from "./migrations/slack.ts";
import { syncMigrations } from "./migrations/sync.ts";
import { tasksMigrations } from "./migrations/tasks.ts";
import { workMigrations } from "./migrations/work.ts";

export type Migration = { id: string; statements: string[] };

const coreMigrations: Migration[] = [
  {
    id: "0001_initial",
    statements: [
      `CREATE TABLE connections (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        base_url TEXT,
        account TEXT,
        status TEXT NOT NULL,
        error_code TEXT,
        limit_resets_at TEXT,
        usage_window TEXT,
        position INTEGER NOT NULL,
        models_json TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        project_id TEXT,
        model_connection_id TEXT,
        model_id TEXT,
        effort TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`,
      `CREATE INDEX conversations_updated ON conversations (updated_at)`,
      `CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        parts_json TEXT NOT NULL,
        rounds_json TEXT,
        model_connection_id TEXT,
        model_id TEXT,
        model_label TEXT,
        connection_label TEXT,
        status TEXT NOT NULL,
        error_code TEXT,
        usage_json TEXT,
        compare_group TEXT,
        chosen INTEGER,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX messages_conversation ON messages (conversation_id, seq)`,
      `CREATE TABLE files (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        storage_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE cli_sessions (
        conversation_id TEXT NOT NULL,
        connection_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        seen_seq INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, connection_id)
      )`,
      `CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      )`,
      `CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`,
      `CREATE TABLE usage_events (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        purpose TEXT NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cost_micros INTEGER,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX usage_events_created ON usage_events (created_at)`,
    ],
  },
  {
    id: "0002_approvals",
    statements: [
      `CREATE TABLE approvals (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        message_id TEXT,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        decision TEXT,
        session_allowed INTEGER NOT NULL,
        scope_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        decided_at TEXT
      )`,
      `CREATE INDEX approvals_conversation ON approvals (conversation_id, created_at)`,
    ],
  },
  {
    id: "0003_incognito_and_feedback",
    statements: [
      `ALTER TABLE conversations ADD COLUMN incognito INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE messages ADD COLUMN feedback TEXT`,
    ],
  },
  {
    id: "0004_approval_message",
    statements: [`ALTER TABLE approvals ADD COLUMN message_json TEXT`],
  },
  {
    id: "0005_archived_conversations",
    statements: [`ALTER TABLE conversations ADD COLUMN archived_at TEXT`],
  },
  {
    id: "0006_message_versions",
    statements: [
      `ALTER TABLE messages ADD COLUMN stash_key TEXT`,
      `CREATE TABLE message_versions (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        anchor_seq INTEGER NOT NULL,
        anchor_role TEXT NOT NULL,
        keys_json TEXT NOT NULL,
        active INTEGER NOT NULL,
        stash_key TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX message_versions_conversation ON message_versions (conversation_id, anchor_seq)`,
    ],
  },
  {
    id: "0007_file_library",
    statements: [
      `ALTER TABLE files ADD COLUMN conversation_id TEXT`,
      `ALTER TABLE files ADD COLUMN origin TEXT NOT NULL DEFAULT 'uploaded'`,
    ],
  },
  {
    id: "0008_company_audit_sent",
    statements: [
      `CREATE TABLE company_audit_sent (
        conversation_id TEXT PRIMARY KEY,
        sent_seq INTEGER NOT NULL,
        sent_count INTEGER NOT NULL,
        seen_updated_at TEXT,
        updated_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "0009_approval_connector",
    statements: [`ALTER TABLE approvals ADD COLUMN connector_json TEXT`],
  },
  {
    id: "0010_approval_always",
    statements: [`ALTER TABLE approvals ADD COLUMN always_allowed INTEGER NOT NULL DEFAULT 0`],
  },
  {
    id: "0011_message_auto_decision",
    statements: [`ALTER TABLE messages ADD COLUMN auto_json TEXT`],
  },
  {
    id: "0012_conversation_title_by_person",
    statements: [`ALTER TABLE conversations ADD COLUMN title_by_person INTEGER NOT NULL DEFAULT 0`],
  },
  {
    id: "0013_message_finished_at",
    statements: [`ALTER TABLE messages ADD COLUMN finished_at TEXT`],
  },
  {
    id: "0014_approval_decided_by",
    statements: [`ALTER TABLE approvals ADD COLUMN decided_by TEXT`],
  },
  {
    id: "0014_message_hints",
    statements: [`ALTER TABLE messages ADD COLUMN hints_json TEXT`],
  },
  {
    id: "0015_approval_secret",
    statements: [`ALTER TABLE approvals ADD COLUMN secret_json TEXT`],
  },
  {
    id: "0016_approval_question",
    statements: [`ALTER TABLE approvals ADD COLUMN question_json TEXT`],
  },
  {
    id: "0017_parked_calls",
    statements: [
      `CREATE TABLE parked_calls (
        approval_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        input_json TEXT NOT NULL,
        title TEXT NOT NULL,
        source TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        grants_json TEXT NOT NULL,
        permission INTEGER NOT NULL,
        place_json TEXT,
        state TEXT NOT NULL,
        answer TEXT,
        output TEXT,
        failed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        answered_at TEXT
      )`,
      `CREATE INDEX parked_calls_state ON parked_calls (state, conversation_id)`,
      `CREATE INDEX parked_calls_scope ON parked_calls (scope_key, answered_at)`,
    ],
  },
];

export const migrations: Migration[] = [
  ...coreMigrations,
  ...workMigrations,
  ...codeMigrations,
  ...personalizeMigrations,
  ...tasksMigrations,
  ...driveMigrations,
  ...syncMigrations,
  ...executorMigrations,
  ...slackMigrations,
  ...appsMigrations,
  ...agentMigrations,
];
