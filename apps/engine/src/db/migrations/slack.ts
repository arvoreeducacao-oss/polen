import type { Migration } from "../migrations.ts";

export const slackMigrations: Migration[] = [
  {
    id: "slack_0001_threads_and_turns",
    statements: [
      `CREATE TABLE slack_threads (
        thread_key TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        place TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX slack_threads_conversation ON slack_threads (conversation_id)`,
      `CREATE TABLE slack_turns (
        request_id TEXT PRIMARY KEY,
        thread_key TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        assistant_message_id TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "slack_0002_turn_output_files",
    statements: ["ALTER TABLE slack_turns ADD COLUMN output_files TEXT"],
  },
];
