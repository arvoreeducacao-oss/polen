import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const agentSubjects = sqliteTable("agent_subjects", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  title: text("title").notNull(),
  icon: text("icon").notNull(),
  state: text("state").notNull(),
  statusLine: text("status_line").notNull(),
  sourcesJson: text("sources_json").notNull(),
  peopleJson: text("people_json").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  doneAt: text("done_at"),
  themeId: text("theme_id"),
});

export const agentThemes = sqliteTable("agent_themes", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  name: text("name").notNull(),
  emoji: text("emoji").notNull(),
  instructions: text("instructions").notNull(),
  position: integer("position").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  removedAt: text("removed_at"),
});

export const agentThemeChanges = sqliteTable("agent_theme_changes", {
  doneId: text("done_id").primaryKey(),
  themeId: text("theme_id").notNull(),
  name: text("name").notNull(),
  emoji: text("emoji").notNull(),
  instructions: text("instructions").notNull(),
});

export const agentThemeProposals = sqliteTable("agent_theme_proposals", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  themesJson: text("themes_json").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  answeredAt: text("answered_at"),
});

export const agentSuggestions = sqliteTable("agent_suggestions", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  title: text("title").notNull(),
  reason: text("reason").notNull(),
  subjectId: text("subject_id"),
  themeId: text("theme_id"),
  position: integer("position").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  answeredAt: text("answered_at"),
});

export const agentReactions = sqliteTable(
  "agent_reactions",
  {
    messageId: text("message_id").notNull(),
    bubbleId: text("bubble_id").notNull(),
    conversationId: text("conversation_id").notNull(),
    emoji: text("emoji").notNull(),
    at: text("at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.bubbleId] })],
);

export const agentDone = sqliteTable("agent_done", {
  id: text("id").primaryKey(),
  subjectId: text("subject_id"),
  conversationId: text("conversation_id").notNull(),
  kind: text("kind").notNull(),
  text: text("text").notNull(),
  at: text("at").notNull(),
  undoneAt: text("undone_at"),
});

export const agentNotes = sqliteTable("agent_notes", {
  id: text("id").primaryKey(),
  subjectId: text("subject_id").notNull(),
  text: text("text").notNull(),
  at: text("at").notNull(),
});

export const agentApprovalSubjects = sqliteTable("agent_approval_subjects", {
  approvalId: text("approval_id").primaryKey(),
  subjectId: text("subject_id").notNull(),
  createdAt: text("created_at").notNull(),
});

export const agentMemoryPasses = sqliteTable("agent_memory_passes", {
  conversationId: text("conversation_id").primaryKey(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status").notNull(),
  changes: integer("changes").notNull(),
});

export const agentMemoryChanges = sqliteTable("agent_memory_changes", {
  doneId: text("done_id").primaryKey(),
  passConversationId: text("pass_conversation_id").notNull(),
  beforeJson: text("before_json").notNull(),
  afterJson: text("after_json").notNull(),
  at: text("at").notNull(),
});
