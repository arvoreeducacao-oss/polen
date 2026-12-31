import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const appsInstalled = sqliteTable("apps_installed", {
  id: text("id").primaryKey(),
  artifactId: text("artifact_id").notNull(),
  name: text("name").notNull(),
  iconGlyph: text("icon_glyph").notNull(),
  iconColor: text("icon_color").notNull(),
  shortcut: text("shortcut"),
  grantsVersion: integer("grants_version"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const appsGrants = sqliteTable(
  "apps_grants",
  {
    appId: text("app_id").notNull(),
    permission: text("permission").notNull(),
    version: integer("version").notNull(),
    state: text("state").notNull(),
    decidedAt: text("decided_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.appId, table.permission, table.version] })],
);

export const appsConnectorRules = sqliteTable(
  "apps_connector_rules",
  {
    appId: text("app_id").notNull(),
    version: integer("version").notNull(),
    connectorId: text("connector_id").notNull(),
    tool: text("tool").notNull(),
    decidedAt: text("decided_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.appId, table.version, table.connectorId, table.tool] })],
);
