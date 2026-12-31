import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const workArtifacts = sqliteTable("work_artifacts", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id"),
  projectId: text("project_id"),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  language: text("language"),
  latestVersion: integer("latest_version").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const workArtifactVersions = sqliteTable(
  "work_artifact_versions",
  {
    artifactId: text("artifact_id").notNull(),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    fileId: text("file_id"),
    authorType: text("author_type"),
    authorModel: text("author_model"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.artifactId, table.version] })],
);

export const workArtifactDrafts = sqliteTable("work_artifact_drafts", {
  artifactId: text("artifact_id").primaryKey(),
  baseVersion: integer("base_version").notNull(),
  content: text("content").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const workArtifactData = sqliteTable(
  "work_artifact_data",
  {
    artifactId: text("artifact_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    size: integer("size").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.artifactId, table.key] })],
);

export const workProjects = sqliteTable("work_projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  instructions: text("instructions").notNull(),
  modelConnectionId: text("model_connection_id"),
  modelId: text("model_id"),
  fallbackConnectionId: text("fallback_connection_id"),
  fallbackModelId: text("fallback_model_id"),
  connectorIdsJson: text("connector_ids_json"),
  memoryScope: text("memory_scope").notNull(),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const workProjectFiles = sqliteTable(
  "work_project_files",
  {
    projectId: text("project_id").notNull(),
    fileId: text("file_id").notNull(),
    text: text("text"),
    tokens: integer("tokens").notNull(),
    pages: integer("pages"),
    addedAt: text("added_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.fileId] })],
);

export const workResearchRuns = sqliteTable("work_research_runs", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  messageId: text("message_id").notNull(),
  stepsJson: text("steps_json").notNull(),
  sourcesJson: text("sources_json").notNull(),
  wrapUp: integer("wrap_up", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
