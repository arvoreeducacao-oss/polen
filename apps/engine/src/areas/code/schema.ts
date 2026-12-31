import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { CodeEngine, CodeRunsOn, PermissionMode } from "@polen/shared";

export const codeSessions = sqliteTable("code_sessions", {
  conversationId: text("conversation_id").primaryKey(),
  folderPath: text("folder_path").notNull(),
  workPath: text("work_path").notNull(),
  isGit: integer("is_git", { mode: "boolean" }).notNull(),
  worktree: integer("worktree", { mode: "boolean" }).notNull(),
  baseBranch: text("base_branch"),
  baseCommit: text("base_commit"),
  branch: text("branch"),
  runsOn: text("runs_on").$type<CodeRunsOn>().notNull(),
  permissionMode: text("permission_mode").$type<PermissionMode>().notNull(),
  planFirst: integer("plan_first", { mode: "boolean" }).notNull(),
  prNumber: integer("pr_number"),
  prUrl: text("pr_url"),
  prDraft: integer("pr_draft", { mode: "boolean" }),
  turnStartedAt: text("turn_started_at"),
  turnFinishedAt: text("turn_finished_at"),
  engine: text("engine").$type<CodeEngine>(),
  scratch: integer("scratch", { mode: "boolean" }).notNull().default(false),
  deviceId: text("device_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type CodeSessionRow = typeof codeSessions.$inferSelect;

export const codeFolders = sqliteTable("code_folders", {
  path: text("path").primaryKey(),
  name: text("name").notNull(),
  lastUsedAt: text("last_used_at").notNull(),
});

export const codeProjectFolders = sqliteTable("code_project_folders", {
  projectId: text("project_id").primaryKey(),
  folderPath: text("folder_path").notNull(),
  startsChats: integer("starts_chats", { mode: "boolean" }).notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type CodeProjectFolderRow = typeof codeProjectFolders.$inferSelect;

export const codeCliSessions = sqliteTable(
  "code_cli_sessions",
  {
    conversationId: text("conversation_id").notNull(),
    connectionId: text("connection_id").notNull(),
    sessionId: text("session_id").notNull(),
    seenSeq: integer("seen_seq").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.conversationId, table.connectionId] })],
);
