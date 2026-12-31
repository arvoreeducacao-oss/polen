import { and, asc, count, eq, isNull } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { unzipSync } from "fflate";
import { z } from "zod";
import type { ArtifactKind, HistoryExportPart, HistoryImportResult, HistorySource } from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { conversations, messages } from "../../../db/schema.ts";
import { newId, nowIso } from "../../../ids.ts";
import { workArtifacts, workArtifactVersions } from "../../work/schema.ts";
import { coworkAuditFile, coworkSessionFile, parseCoworkEntries } from "./cowork.ts";

export const importedConversations = sqliteTable("imported_conversations", {
  source: text("source").$type<HistorySource>().notNull(),
  externalId: text("external_id").notNull(),
  conversationId: text("conversation_id").notNull(),
  importedAt: text("imported_at").notNull(),
});

export const maxHistoryBytes = 1024 * 1024 * 1024;
const maxJsonBytes = 600 * 1024 * 1024;
const maxMessageChars = 400_000;
const maxArtifactChars = 2_000_000;

export class HistoryError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export type ImportedArtifactRef = { key: string; version: number };

export type ImportedMessage = {
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  artifacts?: ImportedArtifactRef[];
};

export type ImportedArtifact = {
  key: string;
  title: string;
  kind: ArtifactKind;
  language: string | null;
  versions: { content: string; createdAt: string }[];
};

export type ImportedConversation = {
  source: HistorySource;
  externalId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ImportedMessage[];
  artifacts?: ImportedArtifact[];
};

function isoFrom(value: unknown, fallback: string): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value > 1e12 ? value : value * 1000);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
  }
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
  }
  return fallback;
}

function uniqueRefs(list: ImportedArtifactRef[]): ImportedArtifactRef[] {
  const seen = new Set<string>();
  return list.filter((ref) => {
    const id = `${ref.version}:${ref.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function mergeTurns(list: ImportedMessage[]): ImportedMessage[] {
  const merged: ImportedMessage[] = [];
  for (const message of list) {
    const text = message.text.trim();
    const refs = message.artifacts ?? [];
    if (!text && refs.length === 0) continue;
    const last = merged.at(-1);
    if (last && last.role === message.role) {
      if (text) last.text = (last.text ? `${last.text}\n\n${text}` : text).slice(0, maxMessageChars);
      if (refs.length > 0) last.artifacts = uniqueRefs([...(last.artifacts ?? []), ...refs]);
    } else {
      merged.push({
        role: message.role,
        text: text.slice(0, maxMessageChars),
        createdAt: message.createdAt,
        ...(refs.length > 0 ? { artifacts: uniqueRefs(refs) } : {}),
      });
    }
  }
  return merged;
}

const ChatGptMessage = z
  .object({
    author: z.object({ role: z.string().nullish() }).loose().nullish(),
    create_time: z.number().nullish(),
    content: z
      .object({
        content_type: z.string().nullish(),
        parts: z.array(z.unknown()).nullish(),
        text: z.string().nullish(),
      })
      .loose()
      .nullish(),
    metadata: z.record(z.string(), z.unknown()).nullish(),
  })
  .loose();

const ChatGptNode = z
  .object({
    parent: z.string().nullish(),
    message: z.unknown().optional(),
  })
  .loose();

const ChatGptConversation = z
  .object({
    title: z.string().nullish(),
    create_time: z.number().nullish(),
    update_time: z.number().nullish(),
    mapping: z.record(z.string(), z.unknown()),
    current_node: z.string().nullish(),
    conversation_id: z.string().nullish(),
    id: z.string().nullish(),
  })
  .loose();

function chatGptText(message: z.infer<typeof ChatGptMessage>): string {
  const body = message.content;
  if (!body) return "";
  if (typeof body.text === "string") return body.text;
  return (body.parts ?? [])
    .map((part) => (typeof part === "string" ? part : ""))
    .filter(Boolean)
    .join("\n");
}

export function parseChatGpt(items: unknown[]): ImportedConversation[] {
  const result: ImportedConversation[] = [];
  for (const item of items) {
    const parsed = ChatGptConversation.safeParse(item);
    if (!parsed.success) continue;
    const conversation = parsed.data;
    const fallback = isoFrom(conversation.create_time, nowIso());
    const chain: z.infer<typeof ChatGptNode>[] = [];
    let cursor = conversation.current_node ?? Object.keys(conversation.mapping).at(-1) ?? null;
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const node = ChatGptNode.safeParse(conversation.mapping[cursor]);
      if (!node.success) break;
      chain.push(node.data);
      cursor = node.data.parent ?? null;
    }
    chain.reverse();
    const turns: ImportedMessage[] = [];
    for (const node of chain) {
      const parsedMessage = ChatGptMessage.safeParse(node.message);
      if (!parsedMessage.success) continue;
      const message = parsedMessage.data;
      const role = message.author?.role;
      if (role !== "user" && role !== "assistant") continue;
      if (message.metadata?.is_visually_hidden_from_conversation === true) continue;
      turns.push({ role, text: chatGptText(message), createdAt: isoFrom(message.create_time, fallback) });
    }
    const merged = mergeTurns(turns);
    if (merged.length === 0) continue;
    const externalId = conversation.conversation_id ?? conversation.id ?? `${fallback}:${conversation.title ?? ""}`;
    result.push({
      source: "chatgpt",
      externalId,
      title: (conversation.title ?? "").trim().slice(0, 120),
      createdAt: fallback,
      updatedAt: isoFrom(conversation.update_time, fallback),
      messages: merged,
    });
  }
  return result;
}

const claudeRootMessageId = "00000000-0000-4000-8000-000000000000";

const ClaudeBlock = z
  .object({
    type: z.string().nullish(),
    text: z.string().nullish(),
    name: z.string().nullish(),
    input: z.unknown().optional(),
  })
  .loose();

const ClaudeArtifactInput = z
  .object({
    id: z.string().nullish(),
    command: z.string().nullish(),
    title: z.string().nullish(),
    type: z.string().nullish(),
    language: z.string().nullish(),
    content: z.string().nullish(),
    old_str: z.string().nullish(),
    new_str: z.string().nullish(),
  })
  .loose();

const ClaudeAttachment = z
  .object({
    file_name: z.string().nullish(),
    extracted_content: z.string().nullish(),
  })
  .loose();

const ClaudeMessage = z
  .object({
    uuid: z.string().nullish(),
    parent_message_uuid: z.string().nullish(),
    sender: z.string().nullish(),
    text: z.string().nullish(),
    created_at: z.string().nullish(),
    content: z.array(z.unknown()).nullish(),
    attachments: z.array(z.unknown()).nullish(),
  })
  .loose();

type ClaudeMessage = z.infer<typeof ClaudeMessage>;

const ClaudeConversation = z
  .object({
    uuid: z.string(),
    name: z.string().nullish(),
    created_at: z.string().nullish(),
    updated_at: z.string().nullish(),
    current_leaf_message_uuid: z.string().nullish(),
    chat_messages: z.array(z.unknown()),
  })
  .loose();

const artifactFenceLanguages: Record<string, string> = {
  "text/html": "html",
  "image/svg+xml": "svg",
  "application/vnd.ant.mermaid": "mermaid",
  "application/vnd.ant.react": "jsx",
};

function fenced(body: string, language: string): string {
  const longestRun = Array.from(body.matchAll(/`+/g)).reduce((longest, match) => Math.max(longest, match[0].length), 2);
  const fence = "`".repeat(longestRun + 1);
  return `${fence}${language}\n${body}\n${fence}`;
}

function labeled(label: string | null | undefined, body: string): string {
  const title = label?.trim();
  return title ? `**${title}**\n\n${body}` : body;
}

const claudeArtifactKinds: Record<string, ArtifactKind> = {
  "text/markdown": "markdown",
  "text/html": "html",
  "application/vnd.ant.react": "react",
  "image/svg+xml": "svg",
  "application/vnd.ant.mermaid": "mermaid",
  "application/vnd.ant.code": "code",
};

function claudeArtifactText(artifact: z.infer<typeof ClaudeArtifactInput>): string {
  const body = artifact.content?.trim();
  if (!body || artifact.command === "update") return "";
  if (artifact.type === "text/markdown") return labeled(artifact.title, body);
  const language = artifact.language ?? artifactFenceLanguages[artifact.type ?? ""] ?? "";
  return labeled(artifact.title, fenced(body, language));
}

class ClaudeArtifacts {
  private readonly byKey = new Map<string, ImportedArtifact>();

  list(): ImportedArtifact[] {
    return Array.from(this.byKey.values());
  }

  apply(artifact: z.infer<typeof ClaudeArtifactInput>, createdAt: string): ImportedArtifactRef | null {
    const key = (artifact.id?.trim() || artifact.title?.trim() || "").slice(0, 200);
    if (!key) return null;
    const current = this.byKey.get(key);
    const latest = current ? { key, version: current.versions.length } : null;
    const content = this.nextContent(artifact, current);
    if (content === null || !content.trim() || content.length > maxArtifactChars) return latest;
    if (current?.versions.at(-1)?.content === content) return latest;
    const kind = claudeArtifactKinds[artifact.type ?? ""] ?? current?.kind ?? "code";
    const next: ImportedArtifact = {
      key,
      title: artifact.title?.trim().slice(0, 120) || current?.title || key.slice(0, 120),
      kind,
      language: kind === "code" ? (artifact.language ?? current?.language ?? null) : null,
      versions: [...(current?.versions ?? []), { content, createdAt }],
    };
    this.byKey.set(key, next);
    return { key, version: next.versions.length };
  }

  private nextContent(artifact: z.infer<typeof ClaudeArtifactInput>, current: ImportedArtifact | undefined) {
    if (artifact.command !== "update") return artifact.content ?? null;
    const previous = current?.versions.at(-1)?.content;
    const oldText = artifact.old_str;
    if (previous === undefined || !oldText || !previous.includes(oldText)) return null;
    return previous.replace(oldText, () => artifact.new_str ?? "");
  }
}

type ClaudeBlockResult = { text: string; artifact: ImportedArtifactRef | null };

function claudeBlock(block: unknown, artifacts: ClaudeArtifacts, createdAt: string): ClaudeBlockResult {
  const parsed = ClaudeBlock.safeParse(block);
  if (!parsed.success) return { text: "", artifact: null };
  const { type, text, name, input } = parsed.data;
  if (type === "text") return { text: text ?? "", artifact: null };
  if (type !== "tool_use" || name !== "artifacts") return { text: "", artifact: null };
  const artifact = ClaudeArtifactInput.safeParse(input);
  if (!artifact.success) return { text: "", artifact: null };
  const ref = artifacts.apply(artifact.data, createdAt);
  return ref ? { text: "", artifact: ref } : { text: claudeArtifactText(artifact.data), artifact: null };
}

function claudeAttachmentText(attachment: unknown): string {
  const parsed = ClaudeAttachment.safeParse(attachment);
  if (!parsed.success) return "";
  const body = parsed.data.extracted_content?.trim();
  return body ? labeled(parsed.data.file_name, fenced(body, "")) : "";
}

function claudeMessageContent(
  message: ClaudeMessage,
  artifacts: ClaudeArtifacts,
  createdAt: string,
): { text: string; artifacts: ImportedArtifactRef[] } {
  const blocks = message.content ?? [];
  const results =
    blocks.length > 0
      ? blocks.map((block) => claudeBlock(block, artifacts, createdAt))
      : [{ text: message.text ?? "", artifact: null }];
  const pasted = (message.attachments ?? []).map(claudeAttachmentText);
  const text = [...results.map((result) => result.text), ...pasted]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
  return { text, artifacts: results.flatMap((result) => (result.artifact ? [result.artifact] : [])) };
}

function latestClaudeMessage(list: ClaudeMessage[]): ClaudeMessage | undefined {
  let latest: ClaudeMessage | undefined;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const message of list) {
    const time = Date.parse(message.created_at ?? "");
    const comparable = Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
    if (comparable >= latestTime) {
      latest = message;
      latestTime = comparable;
    }
  }
  return latest;
}

function currentClaudeBranch(list: ClaudeMessage[], leafId: string | null | undefined): ClaudeMessage[] {
  if (!list.some((message) => message.parent_message_uuid)) return list;
  const byId = new Map<string, ClaudeMessage>();
  for (const message of list) {
    if (!message.uuid || byId.has(message.uuid)) return list;
    byId.set(message.uuid, message);
  }
  const branch: ClaudeMessage[] = [];
  const visited = new Set<string>();
  let cursor = (leafId ? byId.get(leafId) : undefined) ?? latestClaudeMessage(list);
  while (cursor?.uuid) {
    if (visited.has(cursor.uuid)) return list;
    visited.add(cursor.uuid);
    branch.push(cursor);
    const parentId = cursor.parent_message_uuid;
    if (!parentId || parentId === claudeRootMessageId) return branch.reverse();
    cursor = byId.get(parentId);
  }
  return list;
}

export function parseClaude(items: unknown[]): ImportedConversation[] {
  const result: ImportedConversation[] = [];
  for (const item of items) {
    const parsed = ClaudeConversation.safeParse(item);
    if (!parsed.success) continue;
    const conversation = parsed.data;
    const fallback = isoFrom(conversation.created_at, nowIso());
    const chatMessages = conversation.chat_messages.flatMap((entry) => {
      const message = ClaudeMessage.safeParse(entry);
      return message.success ? [message.data] : [];
    });
    const branch = currentClaudeBranch(chatMessages, conversation.current_leaf_message_uuid);
    const artifacts = new ClaudeArtifacts();
    const turns: ImportedMessage[] = branch.flatMap((message) => {
      const role = message.sender === "human" ? "user" : message.sender === "assistant" ? "assistant" : null;
      if (!role) return [];
      const createdAt = isoFrom(message.created_at, fallback);
      return [{ role, createdAt, ...claudeMessageContent(message, artifacts, createdAt) }];
    });
    const merged = mergeTurns(turns);
    if (merged.length === 0) continue;
    const created = artifacts.list();
    result.push({
      source: "claude",
      externalId: conversation.uuid,
      title: (conversation.name ?? "").trim().slice(0, 120),
      createdAt: fallback,
      updatedAt: isoFrom(conversation.updated_at, fallback),
      messages: merged,
      ...(created.length > 0 ? { artifacts: created } : {}),
    });
  }
  return result;
}

function exportRecords(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const nested = (value as Record<string, unknown>).conversations;
  return Array.isArray(nested) ? nested : [value];
}

const ExportManifest = z.object({ data_files: z.array(z.unknown()) }).loose();

const ExportManifestFile = z
  .object({
    category: z.string().nullish(),
    filename: z.string().nullish(),
    export_url: z.string().nullish(),
  })
  .loose();

const exportPartHosts = new Set(["claude.ai"]);
const importedCategories = new Set(["conversations", "projects"]);
const importedArchiveName = /(^|[\\/])(conversations?|projects?)[^\\/]*\.zip$/i;
const importedFileName = /(conversations?|projects?)[^/]*\.json$/i;
const importedFolderFile = /(^|\/)(conversations?|projects?)[^/]*\/.+\.json$/i;

function exportPartUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || !exportPartHosts.has(url.hostname)) return null;
  return url.toString();
}

function importedParts(manifest: z.infer<typeof ExportManifest>): HistoryExportPart[] {
  return manifest.data_files.flatMap((entry) => {
    const parsed = ExportManifestFile.safeParse(entry);
    if (!parsed.success) return [];
    const { category, filename, export_url: exportUrl } = parsed.data;
    const fallbackName = category === "projects" ? "projects.zip" : "conversations.zip";
    const name = filename?.split(/[\\/]/).at(-1)?.trim().slice(0, 200) || fallbackName;
    if (!importedCategories.has(category ?? "") && !importedArchiveName.test(name)) return [];
    const url = exportPartUrl(exportUrl);
    return url ? [{ filename: name, url }] : [];
  });
}

export type HistoryFiles = {
  items: unknown[];
  manifests: number;
  exportParts: HistoryExportPart[];
  cowork: ImportedConversation[];
};

function isCoworkEntry(name: string): boolean {
  return coworkSessionFile.test(name) || coworkAuditFile.test(name);
}

export function readHistoryFiles(files: { name: string; bytes: Uint8Array }[]): HistoryFiles {
  const items: unknown[] = [];
  const exportParts = new Map<string, HistoryExportPart>();
  let manifests = 0;
  const coworkEntries: Record<string, Uint8Array> = {};
  const decoder = new TextDecoder();
  const take = (bytes: Uint8Array) => {
    if (bytes.byteLength > maxJsonBytes) return;
    let value: unknown;
    try {
      value = JSON.parse(decoder.decode(bytes));
    } catch {
      return;
    }
    const manifest = ExportManifest.safeParse(value);
    if (manifest.success) {
      manifests += 1;
      for (const part of importedParts(manifest.data)) exportParts.set(part.url, part);
      return;
    }
    for (const item of exportRecords(value)) items.push(item);
  };
  for (const file of files) {
    const zipped = file.bytes[0] === 0x50 && file.bytes[1] === 0x4b;
    if (!zipped) {
      take(file.bytes);
      continue;
    }
    const wholeArchive = importedArchiveName.test(file.name);
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(file.bytes, {
        filter: (entry) =>
          entry.originalSize <= maxJsonBytes &&
          (isCoworkEntry(entry.name) ||
            (wholeArchive
              ? /\.json$/i.test(entry.name)
              : importedFileName.test(entry.name) || importedFolderFile.test(entry.name))),
      });
    } catch {
      throw new HistoryError("unreadable");
    }
    for (const [name, bytes] of Object.entries(entries)) {
      if (isCoworkEntry(name)) coworkEntries[name] = bytes;
      else take(bytes);
    }
  }
  return {
    items,
    manifests,
    exportParts: Array.from(exportParts.values()),
    cowork: parseCoworkEntries(coworkEntries),
  };
}

export function parseHistory(source: HistorySource, items: unknown[]): ImportedConversation[] {
  const primary = source === "chatgpt" ? parseChatGpt(items) : parseClaude(items);
  if (primary.length > 0) return primary;
  return source === "chatgpt" ? parseClaude(items) : parseChatGpt(items);
}

type ArtifactRows = {
  ids: Map<string, { id: string; title: string; kind: ArtifactKind }>;
  artifacts: (typeof workArtifacts.$inferInsert)[];
  versions: (typeof workArtifactVersions.$inferInsert)[];
};

function artifactRows(conversationId: string, list: ImportedArtifact[], label: string): ArtifactRows {
  const rows: ArtifactRows = { ids: new Map(), artifacts: [], versions: [] };
  for (const artifact of list) {
    const id = newId("art");
    const first = artifact.versions[0];
    const last = artifact.versions.at(-1);
    if (!first || !last) continue;
    rows.ids.set(artifact.key, { id, title: artifact.title, kind: artifact.kind });
    rows.artifacts.push({
      id,
      conversationId,
      projectId: null,
      title: artifact.title,
      kind: artifact.kind,
      language: artifact.language,
      latestVersion: artifact.versions.length,
      createdAt: first.createdAt,
      updatedAt: last.createdAt,
      deletedAt: null,
    });
    artifact.versions.forEach((version, index) => {
      rows.versions.push({
        artifactId: id,
        version: index + 1,
        content: version.content,
        fileId: null,
        authorType: "ai",
        authorModel: label,
        createdAt: version.createdAt,
      });
    });
  }
  return rows;
}

function messageParts(message: ImportedMessage, rows: ArtifactRows): unknown[] {
  const parts: unknown[] = message.text ? [{ type: "text", text: message.text }] : [];
  for (const ref of message.artifacts ?? []) {
    const artifact = rows.ids.get(ref.key);
    if (artifact) {
      parts.push({
        type: "artifact",
        artifactId: artifact.id,
        version: ref.version,
        title: artifact.title,
        kind: artifact.kind,
      });
    }
  }
  return parts;
}

async function addMissingArtifacts(db: Database, conversationId: string, item: ImportedConversation): Promise<number> {
  if (!item.artifacts?.length) return 0;
  const live = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), isNull(conversations.deletedAt)))
    .limit(1);
  if (live.length === 0) return 0;
  const [existing] = await db
    .select({ value: count() })
    .from(workArtifacts)
    .where(eq(workArtifacts.conversationId, conversationId));
  if ((existing?.value ?? 0) > 0) return 0;
  const rows = artifactRows(conversationId, item.artifacts, item.source === "chatgpt" ? "ChatGPT" : "Claude");
  if (rows.artifacts.length === 0) return 0;
  await db.batch([
    db.insert(workArtifacts).values(rows.artifacts),
    db.insert(workArtifactVersions).values(rows.versions),
  ]);
  return rows.artifacts.length;
}

type AppendedTurns = { messages: number; artifacts: number };

async function appendNewTurns(
  db: Database,
  conversationId: string,
  item: ImportedConversation,
): Promise<AppendedTurns | null> {
  const live = await db
    .select({ id: conversations.id, updatedAt: conversations.updatedAt })
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), isNull(conversations.deletedAt)))
    .limit(1);
  if (!live[0]) return null;
  const stored = await db
    .select({ role: messages.role, createdAt: messages.createdAt })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.seq));
  if (stored.length >= item.messages.length) return null;
  const samePrefix = stored.every((message, index) => {
    const incoming = item.messages[index];
    return incoming?.role === message.role && incoming.createdAt === message.createdAt;
  });
  if (!samePrefix) return null;
  const fresh = item.messages.slice(stored.length);
  const label = item.source === "chatgpt" ? "ChatGPT" : "Claude";
  const referenced = new Set(fresh.flatMap((message) => (message.artifacts ?? []).map((ref) => ref.key)));
  const imported = (item.artifacts ?? []).filter((artifact) => referenced.has(artifact.key));
  const current =
    imported.length > 0
      ? await db
          .select({
            id: workArtifacts.id,
            title: workArtifacts.title,
            kind: workArtifacts.kind,
            latestVersion: workArtifacts.latestVersion,
            deletedAt: workArtifacts.deletedAt,
          })
          .from(workArtifacts)
          .where(eq(workArtifacts.conversationId, conversationId))
      : [];
  const created = artifactRows(
    conversationId,
    imported.filter((artifact) => !current.some((row) => row.title === artifact.title)),
    label,
  );
  const extended: { id: string; latestVersion: number; updatedAt: string }[] = [];
  for (const artifact of imported) {
    const row = current.find((candidate) => candidate.title === artifact.title);
    if (!row || row.deletedAt || row.latestVersion > artifact.versions.length) continue;
    created.ids.set(artifact.key, { id: row.id, title: row.title, kind: row.kind as ArtifactKind });
    const missing = artifact.versions.slice(row.latestVersion);
    const last = missing.at(-1);
    if (!last) continue;
    missing.forEach((version, index) => {
      created.versions.push({
        artifactId: row.id,
        version: row.latestVersion + index + 1,
        content: version.content,
        fileId: null,
        authorType: "ai",
        authorModel: label,
        createdAt: version.createdAt,
      });
    });
    extended.push({ id: row.id, latestVersion: artifact.versions.length, updatedAt: last.createdAt });
  }
  const updatedAt = item.updatedAt > live[0].updatedAt ? item.updatedAt : live[0].updatedAt;
  await db.batch([
    db.insert(messages).values(
      fresh.map((message, index) => ({
        id: newId("msg"),
        conversationId,
        seq: stored.length + index,
        role: message.role,
        partsJson: JSON.stringify(messageParts(message, created)),
        roundsJson: null,
        modelConnectionId: null,
        modelId: null,
        modelLabel: message.role === "assistant" ? label : null,
        connectionLabel: null,
        status: "done",
        errorCode: null,
        usageJson: null,
        compareGroup: null,
        chosen: null,
        createdAt: message.createdAt,
      })),
    ),
    db.update(conversations).set({ updatedAt }).where(eq(conversations.id, conversationId)),
    ...(created.artifacts.length > 0 ? [db.insert(workArtifacts).values(created.artifacts)] : []),
    ...(created.versions.length > 0 ? [db.insert(workArtifactVersions).values(created.versions)] : []),
    ...extended.map((row) =>
      db
        .update(workArtifacts)
        .set({ latestVersion: row.latestVersion, updatedAt: row.updatedAt })
        .where(eq(workArtifacts.id, row.id)),
    ),
  ]);
  return { messages: fresh.length, artifacts: created.artifacts.length };
}

export async function saveHistory(db: Database, list: ImportedConversation[]): Promise<HistoryImportResult> {
  const result: HistoryImportResult = { imported: 0, skipped: 0, messages: 0 };
  let artifactCount = 0;
  let updated = 0;
  for (const item of list) {
    const existing = await db
      .select({ id: importedConversations.conversationId })
      .from(importedConversations)
      .where(and(eq(importedConversations.source, item.source), eq(importedConversations.externalId, item.externalId)))
      .limit(1);
    if (existing[0]) {
      const appended = await appendNewTurns(db, existing[0].id, item);
      if (appended) {
        updated += 1;
        result.messages += appended.messages;
        artifactCount += appended.artifacts;
        continue;
      }
      result.skipped += 1;
      artifactCount += await addMissingArtifacts(db, existing[0].id, item);
      continue;
    }
    const conversationId = newId("chat");
    const label = item.source === "chatgpt" ? "ChatGPT" : "Claude";
    const rows = artifactRows(conversationId, item.artifacts ?? [], label);
    const conversationInsert = db.insert(conversations).values({
      id: conversationId,
      title: item.title || item.messages[0]?.text.split("\n")[0]?.slice(0, 60) || rows.artifacts[0]?.title || "",
      kind: "chat",
      projectId: null,
      modelConnectionId: null,
      modelId: null,
      effort: null,
      pinned: false,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      deletedAt: null,
    });
    const messageInsert = db.insert(messages).values(
      item.messages.map((message, seq) => ({
        id: newId("msg"),
        conversationId,
        seq,
        role: message.role,
        partsJson: JSON.stringify(messageParts(message, rows)),
        roundsJson: null,
        modelConnectionId: null,
        modelId: null,
        modelLabel: message.role === "assistant" ? label : null,
        connectionLabel: null,
        status: "done",
        errorCode: null,
        usageJson: null,
        compareGroup: null,
        chosen: null,
        createdAt: message.createdAt,
      })),
    );
    const markInsert = db.insert(importedConversations).values({
      source: item.source,
      externalId: item.externalId,
      conversationId,
      importedAt: nowIso(),
    });
    if (rows.artifacts.length > 0) {
      await db.batch([
        conversationInsert,
        messageInsert,
        db.insert(workArtifacts).values(rows.artifacts),
        db.insert(workArtifactVersions).values(rows.versions),
        markInsert,
      ]);
    } else {
      await db.batch([conversationInsert, messageInsert, markInsert]);
    }
    result.imported += 1;
    result.messages += item.messages.length;
    artifactCount += rows.artifacts.length;
  }
  return { ...result, ...(updated > 0 ? { updated } : {}), artifacts: artifactCount };
}

export function withCowork(chats: HistoryImportResult, cowork: HistoryImportResult): HistoryImportResult {
  const updated = (chats.updated ?? 0) + (cowork.updated ?? 0);
  return {
    ...chats,
    imported: chats.imported + cowork.imported,
    skipped: chats.skipped + cowork.skipped,
    messages: chats.messages + cowork.messages,
    ...(updated > 0 ? { updated } : {}),
    cowork: cowork.imported + (cowork.updated ?? 0),
  };
}
