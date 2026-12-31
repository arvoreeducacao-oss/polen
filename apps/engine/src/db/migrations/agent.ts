import type { Migration } from "../migrations.ts";

export const agentMigrations: Migration[] = [
  {
    id: "agent_0001_subjects_notes_and_done",
    statements: [
      `CREATE TABLE agent_subjects (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        title TEXT NOT NULL,
        icon TEXT NOT NULL,
        state TEXT NOT NULL,
        status_line TEXT NOT NULL,
        sources_json TEXT NOT NULL,
        people_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        done_at TEXT
      )`,
      `CREATE UNIQUE INDEX agent_subjects_conversation ON agent_subjects (conversation_id)`,
      `CREATE INDEX agent_subjects_state ON agent_subjects (state, updated_at)`,
      `CREATE TABLE agent_done (
        id TEXT PRIMARY KEY,
        subject_id TEXT,
        conversation_id TEXT NOT NULL,
        text TEXT NOT NULL,
        at TEXT NOT NULL,
        undone_at TEXT
      )`,
      `CREATE INDEX agent_done_at ON agent_done (at)`,
      `CREATE TABLE agent_notes (
        id TEXT PRIMARY KEY,
        subject_id TEXT NOT NULL,
        text TEXT NOT NULL,
        at TEXT NOT NULL
      )`,
      `CREATE INDEX agent_notes_subject ON agent_notes (subject_id, at)`,
      `CREATE TABLE agent_approval_subjects (
        approval_id TEXT PRIMARY KEY,
        subject_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX agent_approval_subjects_subject ON agent_approval_subjects (subject_id)`,
    ],
  },
  {
    id: "agent_0002_memory_passes",
    statements: [
      `ALTER TABLE agent_done ADD COLUMN kind TEXT NOT NULL DEFAULT 'action'`,
      `CREATE TABLE agent_memory_passes (
        conversation_id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        changes INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE INDEX agent_memory_passes_started ON agent_memory_passes (started_at)`,
      `CREATE TABLE agent_memory_changes (
        done_id TEXT PRIMARY KEY,
        pass_conversation_id TEXT NOT NULL,
        before_json TEXT NOT NULL,
        after_json TEXT NOT NULL,
        at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "agent_0003_themes",
    statements: [
      `CREATE TABLE agent_themes (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL,
        instructions TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        removed_at TEXT
      )`,
      `CREATE UNIQUE INDEX agent_themes_conversation ON agent_themes (conversation_id)`,
      `CREATE TABLE agent_theme_changes (
        done_id TEXT PRIMARY KEY,
        theme_id TEXT NOT NULL,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL,
        instructions TEXT NOT NULL
      )`,
      `CREATE TABLE agent_theme_proposals (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        themes_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        answered_at TEXT
      )`,
      `CREATE INDEX agent_theme_proposals_status ON agent_theme_proposals (status, created_at)`,
      `ALTER TABLE agent_subjects ADD COLUMN theme_id TEXT`,
      `CREATE INDEX agent_subjects_theme ON agent_subjects (theme_id)`,
    ],
  },
  {
    id: "agent_0004_suggestions",
    statements: [
      `CREATE TABLE agent_suggestions (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        subject_id TEXT,
        theme_id TEXT,
        position INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        answered_at TEXT
      )`,
      `CREATE INDEX agent_suggestions_status ON agent_suggestions (status, created_at)`,
    ],
  },
  {
    id: "agent_0005_reactions",
    statements: [
      `CREATE TABLE agent_reactions (
        message_id TEXT NOT NULL,
        bubble_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        emoji TEXT NOT NULL,
        at TEXT NOT NULL,
        PRIMARY KEY (message_id, bubble_id)
      )`,
      `CREATE INDEX agent_reactions_conversation ON agent_reactions (conversation_id, at)`,
    ],
  },
];
