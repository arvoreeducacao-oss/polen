import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const syncRecords = sqliteTable(
  "sync_records",
  {
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    origin: text("origin").notNull(),
    originRev: integer("origin_rev"),
    hubRev: integer("hub_rev"),
    writtenOffline: integer("written_offline", { mode: "boolean" }).notNull().default(false),
    snapshot: text("snapshot"),
  },
  (table) => [primaryKey({ columns: [table.entity, table.entityId] })],
);

export const syncPlaces = sqliteTable("sync_places", {
  conversationId: text("conversation_id").primaryKey(),
  origin: text("origin").notNull(),
  folderName: text("folder_name").notNull(),
  repoUrl: text("repo_url"),
  isGit: integer("is_git", { mode: "boolean" }).notNull(),
  branch: text("branch"),
  prNumber: integer("pr_number"),
  prUrl: text("pr_url"),
  updatedAt: text("updated_at").notNull(),
});
