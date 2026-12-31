import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ConnectionErrorCode, ConnectionKind, ConnectionStatus, ProviderId } from "@polen/shared";

export const connections = sqliteTable("connections", {
  id: text("id").primaryKey(),
  provider: text("provider").$type<ProviderId>().notNull(),
  kind: text("kind").$type<ConnectionKind>().notNull(),
  label: text("label").notNull(),
  baseUrl: text("base_url"),
  account: text("account"),
  status: text("status").$type<ConnectionStatus>().notNull(),
  errorCode: text("error_code").$type<ConnectionErrorCode>(),
  limitResetsAt: text("limit_resets_at"),
  usageWindow: text("usage_window"),
  position: integer("position").notNull(),
  modelsJson: text("models_json"),
  createdAt: text("created_at").notNull(),
});

export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  titleByPerson: integer("title_by_person", { mode: "boolean" }).notNull().default(false),
  kind: text("kind").notNull(),
  projectId: text("project_id"),
  modelConnectionId: text("model_connection_id"),
  modelId: text("model_id"),
  effort: text("effort"),
  pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
  incognito: integer("incognito", { mode: "boolean" }).notNull().default(false),
  archivedAt: text("archived_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  seq: integer("seq").notNull(),
  role: text("role").notNull(),
  partsJson: text("parts_json").notNull(),
  roundsJson: text("rounds_json"),
  modelConnectionId: text("model_connection_id"),
  modelId: text("model_id"),
  modelLabel: text("model_label"),
  connectionLabel: text("connection_label"),
  status: text("status").notNull(),
  errorCode: text("error_code"),
  usageJson: text("usage_json"),
  compareGroup: text("compare_group"),
  chosen: integer("chosen", { mode: "boolean" }),
  feedback: text("feedback"),
  stashKey: text("stash_key"),
  autoJson: text("auto_json"),
  hintsJson: text("hints_json"),
  createdAt: text("created_at").notNull(),
  finishedAt: text("finished_at"),
});

export const messageVersions = sqliteTable("message_versions", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  anchorSeq: integer("anchor_seq").notNull(),
  anchorRole: text("anchor_role").notNull(),
  keysJson: text("keys_json").notNull(),
  active: integer("active").notNull(),
  stashKey: text("stash_key"),
  createdAt: text("created_at").notNull(),
});

export const files = sqliteTable("files", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  storagePath: text("storage_path").notNull(),
  conversationId: text("conversation_id"),
  origin: text("origin").$type<"uploaded" | "generated" | "skill">().notNull().default("uploaded"),
  createdAt: text("created_at").notNull(),
});

export const cliSessions = sqliteTable("cli_sessions", {
  conversationId: text("conversation_id").notNull(),
  connectionId: text("connection_id").notNull(),
  sessionId: text("session_id").notNull(),
  seenSeq: integer("seen_seq").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const companyAuditSent = sqliteTable("company_audit_sent", {
  conversationId: text("conversation_id").primaryKey(),
  sentSeq: integer("sent_seq").notNull(),
  sentCount: integer("sent_count").notNull(),
  seenUpdatedAt: text("seen_updated_at"),
  updatedAt: text("updated_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  createdAt: text("created_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const usageEvents = sqliteTable("usage_events", {
  id: text("id").primaryKey(),
  connectionId: text("connection_id").notNull(),
  modelId: text("model_id").notNull(),
  purpose: text("purpose").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  costMicros: integer("cost_micros"),
  createdAt: text("created_at").notNull(),
});

export const approvals = sqliteTable("approvals", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  messageId: text("message_id"),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  messageJson: text("message_json"),
  connectorJson: text("connector_json"),
  secretJson: text("secret_json"),
  questionJson: text("question_json"),
  detail: text("detail").notNull(),
  source: text("source").notNull(),
  status: text("status").notNull(),
  decision: text("decision"),
  sessionAllowed: integer("session_allowed", { mode: "boolean" }).notNull(),
  alwaysAllowed: integer("always_allowed", { mode: "boolean" }).notNull().default(false),
  decidedBy: text("decided_by"),
  scopeKey: text("scope_key").notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
});

export const parkedCalls = sqliteTable("parked_calls", {
  approvalId: text("approval_id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  tool: text("tool").notNull(),
  inputJson: text("input_json").notNull(),
  title: text("title").notNull(),
  source: text("source").notNull(),
  scopeKey: text("scope_key").notNull(),
  grantsJson: text("grants_json").notNull(),
  permission: integer("permission", { mode: "boolean" }).notNull(),
  placeJson: text("place_json"),
  state: text("state").$type<"waiting" | "approved" | "running" | "settled" | "told">().notNull(),
  answer: text("answer").$type<"allowed" | "denied" | "later" | "withdrawn">(),
  output: text("output"),
  failed: integer("failed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  answeredAt: text("answered_at"),
});
