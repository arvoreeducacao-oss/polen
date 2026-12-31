import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const slackThreads = sqliteTable("slack_threads", {
  threadKey: text("thread_key").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  place: text("place").notNull(),
  createdAt: text("created_at").notNull(),
});

export const slackTurns = sqliteTable("slack_turns", {
  requestId: text("request_id").primaryKey(),
  threadKey: text("thread_key").notNull(),
  conversationId: text("conversation_id").notNull(),
  assistantMessageId: text("assistant_message_id"),
  errorCode: text("error_code"),
  createdAt: text("created_at").notNull(),
  outputFiles: text("output_files"),
});
