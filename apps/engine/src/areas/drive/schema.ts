import { blob, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const driveLinks = sqliteTable(
  "drive_links",
  {
    localKind: text("local_kind").notNull(),
    localId: text("local_id").notNull(),
    itemId: text("item_id").notNull(),
    version: integer("version").notNull(),
    savedAt: text("saved_at").notNull(),
    localVersion: text("local_version").notNull().default(""),
    includeAttachments: integer("include_attachments", { mode: "boolean" }).notNull().default(true),
    syncError: text("sync_error"),
  },
  (table) => [primaryKey({ columns: [table.localKind, table.localId] })],
);

export const driveVersionMap = sqliteTable(
  "drive_version_map",
  {
    localKind: text("local_kind").notNull(),
    localId: text("local_id").notNull(),
    localVersion: text("local_version").notNull(),
    driveVersion: integer("drive_version").notNull(),
  },
  (table) => [primaryKey({ columns: [table.localKind, table.localId, table.localVersion] })],
);

export const driveOfflineItems = sqliteTable("drive_offline_items", {
  itemId: text("item_id").primaryKey(),
  item: text("item").notNull(),
  openedAt: text("opened_at").notNull(),
});

export const driveOfflineVersions = sqliteTable(
  "drive_offline_versions",
  {
    itemId: text("item_id").notNull(),
    number: integer("number").notNull(),
    version: text("version").notNull(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.number] })],
);

export const driveOfflineBlobs = sqliteTable(
  "drive_offline_blobs",
  {
    itemId: text("item_id").notNull(),
    sha256: text("sha256").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.sha256] })],
);

export const driveOfflinePolicy = sqliteTable("drive_offline_policy", {
  id: integer("id").primaryKey(),
  days: integer("days"),
  checkedAt: text("checked_at").notNull(),
});

export const driveAutoSaves = sqliteTable(
  "drive_auto_saves",
  {
    localKind: text("local_kind").notNull(),
    localId: text("local_id").notNull(),
    skipped: integer("skipped", { mode: "boolean" }).notNull(),
    reason: text("reason").notNull(),
    attempts: integer("attempts").notNull(),
    retryAt: text("retry_at"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.localKind, table.localId] })],
);

export const driveBackfill = sqliteTable("drive_backfill", {
  id: integer("id").primaryKey(),
  finishedAt: text("finished_at").notNull(),
  looseUploadsAt: text("loose_uploads_at"),
});

export const drivePins = sqliteTable("drive_pins", {
  itemId: text("item_id").primaryKey(),
  item: text("item").notNull(),
  pinnedAt: text("pinned_at").notNull(),
});

export const driveOpens = sqliteTable("drive_opens", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemId: text("item_id").notNull(),
  item: text("item").notNull(),
  openedAt: text("opened_at").notNull(),
});
