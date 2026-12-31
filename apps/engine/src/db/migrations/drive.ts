import type { Migration } from "../migrations.ts";

export const driveMigrations: Migration[] = [
  {
    id: "drive_0001_links",
    statements: [
      `CREATE TABLE drive_links (
        local_kind TEXT NOT NULL,
        local_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        saved_at TEXT NOT NULL,
        PRIMARY KEY (local_kind, local_id)
      )`,
      `CREATE UNIQUE INDEX drive_links_item ON drive_links (item_id)`,
    ],
  },
  {
    id: "drive_0002_link_state",
    statements: [
      `ALTER TABLE drive_links ADD COLUMN local_version TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE drive_links ADD COLUMN include_attachments INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE drive_links ADD COLUMN sync_error TEXT`,
    ],
  },
  {
    id: "drive_0003_offline_copies",
    statements: [
      `CREATE TABLE drive_offline_items (
        item_id TEXT PRIMARY KEY,
        item TEXT NOT NULL,
        opened_at TEXT NOT NULL
      )`,
      `CREATE TABLE drive_offline_versions (
        item_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        version TEXT NOT NULL,
        PRIMARY KEY (item_id, number)
      )`,
      `CREATE TABLE drive_offline_blobs (
        item_id TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (item_id, sha256)
      )`,
      `CREATE TABLE drive_offline_policy (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        days INTEGER,
        checked_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "drive_0004_version_map",
    statements: [
      `CREATE TABLE drive_version_map (
        local_kind TEXT NOT NULL,
        local_id TEXT NOT NULL,
        local_version TEXT NOT NULL,
        drive_version INTEGER NOT NULL,
        PRIMARY KEY (local_kind, local_id, local_version)
      )`,
    ],
  },
  {
    id: "drive_0005_auto_save",
    statements: [
      `CREATE TABLE drive_auto_saves (
        local_kind TEXT NOT NULL,
        local_id TEXT NOT NULL,
        skipped INTEGER NOT NULL,
        reason TEXT NOT NULL,
        attempts INTEGER NOT NULL,
        retry_at TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (local_kind, local_id)
      )`,
      `CREATE TABLE drive_backfill (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        finished_at TEXT NOT NULL
      )`,
    ],
  },
  {
    id: "drive_0006_loose_uploads",
    statements: [`ALTER TABLE drive_backfill ADD COLUMN loose_uploads_at TEXT`],
  },
  {
    id: "drive_0007_shortcuts",
    statements: [
      `CREATE TABLE drive_pins (
        item_id TEXT PRIMARY KEY,
        item TEXT NOT NULL,
        pinned_at TEXT NOT NULL
      )`,
      `CREATE TABLE drive_opens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id TEXT NOT NULL,
        item TEXT NOT NULL,
        opened_at TEXT NOT NULL
      )`,
      `CREATE INDEX drive_opens_item ON drive_opens (item_id, opened_at)`,
      `CREATE INDEX drive_opens_opened ON drive_opens (opened_at)`,
    ],
  },
];
