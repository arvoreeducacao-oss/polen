import { z } from "zod";
import { AutoDecision } from "./auto-model.ts";
import { Effort, ModelSelection } from "./models.ts";
import { ArtifactSelection } from "./work.ts";
import { ArtifactChange } from "./artifact-change.ts";
import { McpAppRef } from "./mcp-apps.ts";
import { MessageHint } from "./turn-hints.ts";
import { LiveViewPart, LiveViewState, LiveViewStatePart } from "./live-view.ts";
import { QuestionAnswersPart } from "./questions.ts";
import { WidgetPart } from "./widget/view.ts";

export const ToolStatus = z.enum(["running", "done", "error", "waiting_approval", "denied"]);
export type ToolStatus = z.infer<typeof ToolStatus>;

export const TextPart = z.object({ type: z.literal("text"), text: z.string() });
export const ReasoningPart = z.object({ type: z.literal("reasoning"), text: z.string() });
export const nameConversationToolName = "name_conversation";

export const ToolPart = z.object({
  type: z.literal("tool"),
  id: z.string(),
  name: z.string(),
  title: z.string().nullable(),
  label: z.string().max(200).nullish(),
  input: z.unknown(),
  output: z.string().nullable(),
  status: ToolStatus,
  app: McpAppRef.nullish(),
});
export const AttachmentPart = z.object({
  type: z.literal("attachment"),
  fileId: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int(),
  origin: z.literal("connector").optional(),
});
export type AttachmentPart = z.infer<typeof AttachmentPart>;
export const ArtifactPart = z.object({
  type: z.literal("artifact"),
  artifactId: z.string(),
  version: z.number().int(),
  title: z.string(),
  kind: z.string(),
  change: ArtifactChange.nullable().optional(),
});
export const ScreensPart = z.object({
  type: z.literal("screens"),
  itemId: z.string(),
  proposal: z.string().nullable(),
  title: z.string(),
  file: z.string(),
  screen: z.string().nullable(),
  version: z.number().int().nullable(),
});
export type ScreensPart = z.infer<typeof ScreensPart>;
export const MessageSelection = ArtifactSelection.extend({ title: z.string().trim().min(1).max(200) }).strict();
export type MessageSelection = z.infer<typeof MessageSelection>;
export const ArtifactSelectionPart = MessageSelection.extend({ type: z.literal("artifact_selection") }).strict();
export type ArtifactSelectionPart = z.infer<typeof ArtifactSelectionPart>;
export const MessageQuote = z
  .object({ messageId: z.string().min(1).max(64), bubbleId: z.string().min(1).max(200) })
  .strict();
export type MessageQuote = z.infer<typeof MessageQuote>;

export const maxQuoteChars = 1200;

export const QuotePart = MessageQuote.extend({
  type: z.literal("quote"),
  text: z.string().max(maxQuoteChars),
}).strict();
export type QuotePart = z.infer<typeof QuotePart>;

export const SourcePart = z.object({
  type: z.literal("source"),
  url: z.string(),
  title: z.string(),
});
export const SkillPart = z.object({
  type: z.literal("skill"),
  skillId: z.string(),
  name: z.string(),
  source: z.enum(["company", "own"]),
});
export const NoticePart = z.object({
  type: z.literal("notice"),
  code: z.enum([
    "limit_switched",
    "connection_switched",
    "limit_reached",
    "stopped",
    "refused",
    "spend_warning",
    "design_model",
    "step_limit",
    "context_full",
  ]),
  fromLabel: z.string().nullable(),
  toLabel: z.string().nullable(),
  resetsAt: z.string().nullable(),
});

export const CompactionPart = z.object({
  type: z.literal("compaction"),
  status: z.enum(["running", "done", "failed"]),
  summary: z.string().nullable(),
  round: z.number().int().nonnegative(),
});

export const MessagePart = z.discriminatedUnion("type", [
  TextPart,
  ReasoningPart,
  ToolPart,
  AttachmentPart,
  ArtifactPart,
  ScreensPart,
  ArtifactSelectionPart,
  LiveViewPart,
  LiveViewStatePart,
  WidgetPart,
  QuotePart,
  SourcePart,
  SkillPart,
  NoticePart,
  CompactionPart,
  QuestionAnswersPart,
]);
export type MessagePart = z.infer<typeof MessagePart>;
export type TextPart = z.infer<typeof TextPart>;
export type ToolPart = z.infer<typeof ToolPart>;
export type NoticePart = z.infer<typeof NoticePart>;
export type CompactionPart = z.infer<typeof CompactionPart>;
export type SkillPart = z.infer<typeof SkillPart>;

export const MessageRole = z.enum(["user", "assistant"]);
export type MessageRole = z.infer<typeof MessageRole>;

export const MessageStatus = z.enum(["streaming", "done", "error", "stopped"]);
export type MessageStatus = z.infer<typeof MessageStatus>;

export const Usage = z.object({
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  costMicros: z.number().int().nullable(),
});
export type Usage = z.infer<typeof Usage>;

export const Message = z.object({
  id: z.string(),
  conversationId: z.string(),
  role: MessageRole,
  parts: z.array(MessagePart),
  model: ModelSelection.nullable(),
  modelLabel: z.string().nullable(),
  connectionLabel: z.string().nullable(),
  status: MessageStatus,
  errorCode: z.string().nullable(),
  usage: Usage.nullable(),
  compareGroup: z.string().nullable(),
  chosen: z.boolean().nullable(),
  feedback: z.enum(["up", "down"]).nullable(),
  auto: AutoDecision.nullable().optional().catch(null),
  hints: z.array(MessageHint).optional().catch([]),
  createdAt: z.string(),
  finishedAt: z.string().nullish(),
});
export type Message = z.infer<typeof Message>;

export const ConversationKind = z.enum(["chat", "code"]);
export type ConversationKind = z.infer<typeof ConversationKind>;

export const Conversation = z.object({
  id: z.string(),
  title: z.string(),
  kind: ConversationKind,
  projectId: z.string().nullable(),
  model: ModelSelection.nullable(),
  effort: Effort.nullable(),
  pinned: z.boolean(),
  incognito: z.boolean(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Conversation = z.infer<typeof Conversation>;

export const ConversationGlance = z.object({ line: z.string().nullable(), running: z.boolean() });
export type ConversationGlance = z.infer<typeof ConversationGlance>;

export type ListedConversation = Conversation & { glance?: ConversationGlance };

export const CreateConversationBody = z.object({
  projectId: z.string().optional(),
  incognito: z.boolean().default(false),
  kind: ConversationKind.default("chat"),
  model: ModelSelection.optional(),
  effort: Effort.optional(),
});

export const autoModelId = "auto";

export const MessageOrigin = z.enum(["typed", "dictated"]);
export type MessageOrigin = z.infer<typeof MessageOrigin>;

export const SendMessageBody = z.object({
  text: z.string().max(200_000),
  attachmentIds: z.array(z.string()).max(20).default([]),
  selection: MessageSelection.optional(),
  view: LiveViewState.optional(),
  quote: MessageQuote.optional(),
  model: ModelSelection.optional(),
  effort: Effort.nullable().optional(),
  compareWith: ModelSelection.optional(),
  origin: MessageOrigin.optional(),
  tools: z
    .object({
      webSearch: z.boolean().default(false),
      research: z.boolean().default(false),
    })
    .default({ webSearch: false, research: false }),
});
export type SendMessageBody = z.infer<typeof SendMessageBody>;

export const MessageVersions = z.object({
  id: z.string(),
  messageId: z.string(),
  anchorSeq: z.number().int(),
  role: z.enum(["user", "assistant"]),
  index: z.number().int(),
  count: z.number().int(),
});
export type MessageVersions = z.infer<typeof MessageVersions>;

export const EditMessageBody = z.object({ text: z.string().max(200_000) });

export const SwitchVersionBody = z.object({ index: z.number().int().min(0).max(999) });

export const FileKind = z.enum(["image", "document", "spreadsheet", "code", "other"]);
export type FileKind = z.infer<typeof FileKind>;

export const LibraryFile = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int(),
  kind: FileKind,
  origin: z.enum(["uploaded", "generated"]),
  conversation: z.object({ id: z.string(), title: z.string() }).nullable(),
  createdAt: z.string(),
});
export type LibraryFile = z.infer<typeof LibraryFile>;

export const fileCoverLimits = { lines: 14, lineLength: 90, rows: 8, columns: 5, cellLength: 24 } as const;

export const FileCover = z.object({ lines: z.array(z.string()), rows: z.array(z.array(z.string())) });
export type FileCover = z.infer<typeof FileCover>;

export const UpdateConversationBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  model: ModelSelection.optional(),
  effort: Effort.nullable().optional(),
  projectId: z.string().nullable().optional(),
});

export const OfflineChat = z.object({
  id: z.string().min(1),
  title: z.string(),
  updatedAt: z.string(),
  savedAt: z.number(),
});
export type OfflineChat = z.infer<typeof OfflineChat>;

export const OfflineConversation = z.object({
  conversation: Conversation,
  messages: z.array(Message),
  versions: z.array(MessageVersions).optional(),
});
export type OfflineConversation = z.infer<typeof OfflineConversation>;

export function unansweredPersonMessages<T extends { role: string }>(messages: readonly T[]): T[] {
  const lastAnswer = messages.findLastIndex((message) => message.role === "assistant");
  return messages.slice(lastAnswer + 1).filter((message) => message.role === "user");
}
