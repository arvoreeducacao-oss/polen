import type { Migration } from "../migrations.ts";

type RowName = "NEW" | "OLD";

type TrackedTable = {
  table: string;
  entity: string;
  id: (row: RowName) => string;
  shared: (row: RowName) => string;
};

function outsideAnonymousConversation(column: string): string {
  return `NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id = ${column} AND c.incognito = 1)`;
}

const trackedTables: TrackedTable[] = [
  {
    table: "conversations",
    entity: "conversation",
    id: (row) => `${row}.id`,
    shared: (row) => `${row}.incognito = 0`,
  },
  {
    table: "messages",
    entity: "message",
    id: (row) => `${row}.id`,
    shared: (row) => outsideAnonymousConversation(`${row}.conversation_id`),
  },
  {
    table: "message_versions",
    entity: "message_version",
    id: (row) => `${row}.id`,
    shared: (row) => outsideAnonymousConversation(`${row}.conversation_id`),
  },
  {
    table: "files",
    entity: "file",
    id: (row) => `${row}.id`,
    shared: (row) => outsideAnonymousConversation(`${row}.conversation_id`),
  },
  {
    table: "work_artifacts",
    entity: "artifact",
    id: (row) => `${row}.id`,
    shared: (row) => outsideAnonymousConversation(`${row}.conversation_id`),
  },
  {
    table: "work_artifact_versions",
    entity: "artifact_version",
    id: (row) => `${row}.artifact_id || ':' || ${row}.version`,
    shared: (row) =>
      `NOT EXISTS (SELECT 1 FROM work_artifacts a JOIN conversations c ON c.id = a.conversation_id WHERE a.id = ${row}.artifact_id AND c.incognito = 1)`,
  },
  {
    table: "work_projects",
    entity: "project",
    id: (row) => `${row}.id`,
    shared: () => "1",
  },
  {
    table: "work_project_files",
    entity: "project_file",
    id: (row) => `${row}.project_id || ':' || ${row}.file_id`,
    shared: () => "1",
  },
  {
    table: "code_sessions",
    entity: "code_session",
    id: (row) => `${row}.conversation_id`,
    shared: (row) => outsideAnonymousConversation(`${row}.conversation_id`),
  },
  {
    table: "work_research_runs",
    entity: "research_run",
    id: (row) => `${row}.id`,
    shared: (row) => outsideAnonymousConversation(`${row}.conversation_id`),
  },
];

const operations = [
  { event: "INSERT", row: "NEW" },
  { event: "UPDATE", row: "NEW" },
  { event: "DELETE", row: "OLD" },
] as const;

function trackingTriggers(tracked: TrackedTable): string[] {
  return operations.map(
    ({ event, row }) => `CREATE TRIGGER sync_track_${tracked.table}_${event.toLowerCase()}
      AFTER ${event} ON ${tracked.table}
      FOR EACH ROW WHEN (SELECT paused FROM sync_tracking WHERE id = 1) = 0 AND (${tracked.shared(row)})
      BEGIN
        UPDATE sync_clock SET rev = rev + 1 WHERE id = 1;
        DELETE FROM sync_changes WHERE entity = '${tracked.entity}' AND entity_id = ${tracked.id(row)};
        INSERT INTO sync_changes (entity, entity_id, rev)
          VALUES ('${tracked.entity}', ${tracked.id(row)}, (SELECT rev FROM sync_clock WHERE id = 1));
      END`,
  );
}

export const syncMigrations: Migration[] = [
  {
    id: "sync_0001_change_log",
    statements: [
      `CREATE TABLE sync_clock (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL)`,
      `INSERT INTO sync_clock (id, rev) VALUES (1, 0)`,
      `CREATE TABLE sync_tracking (id INTEGER PRIMARY KEY CHECK (id = 1), paused INTEGER NOT NULL)`,
      `INSERT INTO sync_tracking (id, paused) VALUES (1, 0)`,
      `CREATE TABLE sync_changes (
        entity TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        rev INTEGER NOT NULL,
        PRIMARY KEY (entity, entity_id)
      )`,
      `CREATE INDEX sync_changes_rev ON sync_changes (rev)`,
      ...trackedTables.flatMap(trackingTriggers),
    ],
  },
  {
    id: "sync_0002_records_and_places",
    statements: [
      `CREATE TABLE sync_records (
        entity TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        origin TEXT NOT NULL,
        origin_rev INTEGER,
        hub_rev INTEGER,
        written_offline INTEGER NOT NULL DEFAULT 0,
        snapshot TEXT,
        PRIMARY KEY (entity, entity_id)
      )`,
      `CREATE TABLE sync_places (
        conversation_id TEXT PRIMARY KEY,
        origin TEXT NOT NULL,
        folder_name TEXT NOT NULL,
        repo_url TEXT,
        is_git INTEGER NOT NULL,
        branch TEXT,
        pr_number INTEGER,
        pr_url TEXT,
        updated_at TEXT NOT NULL
      )`,
      ...trackingTriggers({
        table: "sync_places",
        entity: "code_session",
        id: (row) => `${row}.conversation_id`,
        shared: () => "1",
      }),
    ],
  },
  {
    id: "sync_0003_drop_change_log",
    statements: [
      ...[...trackedTables.map((tracked) => tracked.table), "sync_places"].flatMap((table) =>
        operations.map(({ event }) => `DROP TRIGGER IF EXISTS sync_track_${table}_${event.toLowerCase()}`),
      ),
      `DROP TABLE IF EXISTS sync_changes`,
      `DROP TABLE IF EXISTS sync_tracking`,
      `DROP TABLE IF EXISTS sync_clock`,
    ],
  },
];
