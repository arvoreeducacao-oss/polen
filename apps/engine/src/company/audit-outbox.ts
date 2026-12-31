import { basename } from "node:path";
import { and, asc, eq, gt, gte, isNull, notExists, or } from "drizzle-orm";
import { z } from "zod";
import {
  MessagePart,
  Usage,
  type CompanyAuditMessage,
  type CompanyIncognitoUploadBody,
  type CompanyChatUpload,
  type CompanyCodeAgent,
  type CompanyModelSource,
} from "@polen/shared";
import { codeSessions } from "../areas/code/schema.ts";
import { syncRecords } from "../areas/sync/schema.ts";
import type { Database } from "../db/client.ts";
import { companyAuditSent, connections, conversations, messages } from "../db/schema.ts";
import type { SettingsService } from "../settings/service.ts";
import { orgConnectionIdOf } from "./adapter.ts";
import type { CompanyClient } from "./client.ts";

export type AuditClient = Pick<CompanyClient, "me" | "place" | "uploadChats" | "uploadIncognito">;

export const auditChatsPerUpload = 50;
export const auditMessagesPerChat = 500;
export const auditUploadBytes = 1_900_000;
const auditCandidates = 200;
const maxText = 200_000;
const maxSummary = 500;
const summaryFromOutput = new Set(["drive_search", "drive_read"]);
const settingsKey = "company_audit";

const AuditSettings = z.object({
  base: z.string().nullable().default(null),
  since: z.string().nullable().default(null),
});

type MessageRow = typeof messages.$inferSelect;
type ConversationRow = typeof conversations.$inferSelect;
type ToolPart = Extract<MessagePart, { type: "tool" }>;
type ConnectionFacts = { source: CompanyModelSource; engine: CompanyCodeAgent };
type IncognitoSession = z.input<typeof CompanyIncognitoUploadBody>["sessions"][number];

const StoredParts = z.array(MessagePart);

function partsOf(row: MessageRow): MessagePart[] {
  try {
    const parsed = StoredParts.safeParse(JSON.parse(row.partsJson));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function usageOf(row: MessageRow): z.infer<typeof Usage> | null {
  if (!row.usageJson) return null;
  try {
    const parsed = Usage.safeParse(JSON.parse(row.usageJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function clip(text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) : text;
}

export function sizeOf(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

export function auditStep(part: ToolPart): { kind: string; summary: string } {
  const firstLine = (part.output ?? "").split("\n", 1)[0]?.trim() ?? "";
  const summary = summaryFromOutput.has(part.name) && firstLine ? firstLine : (part.title ?? part.name);
  return { kind: clip(part.name, 50), summary: clip(summary, maxSummary) };
}

function engineOf(provider: string | null): CompanyCodeAgent {
  if (provider === "claude_code") return "claude_code";
  if (provider === "codex") return "codex";
  return "moss";
}

function sourceOf(kind: string | null): CompanyModelSource {
  if (kind === "plan") return "plan";
  if (kind === "local") return "local";
  return "own_key";
}

export class CompanyAuditOutbox {
  private readonly db: Database;
  private readonly settings: SettingsService;
  private readonly client: AuditClient;
  private readonly now: () => Date;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(options: {
    db: Database;
    settings: SettingsService;
    client: AuditClient;
    now?: () => Date;
    intervalMs?: number;
  }) {
    this.db = options.db;
    this.settings = options.settings;
    this.client = options.client;
    this.now = options.now ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? 60_000;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.intervalMs);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  flush(): Promise<void> {
    this.running ??= this.send()
      .catch(() => undefined)
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async since(): Promise<string | null> {
    const base = this.client.place();
    if (!base) return null;
    const stored = await this.settings.read(settingsKey, AuditSettings);
    if (stored.base === base && stored.since) return stored.since;
    const since = this.now().toISOString();
    await this.settings.write(settingsKey, { base, since });
    return since;
  }

  private async send(): Promise<void> {
    if (!(await this.client.me())) return;
    const since = await this.since();
    if (!since) return;
    const candidates = await this.db
      .select({ conversation: conversations, cursor: companyAuditSent })
      .from(conversations)
      .leftJoin(companyAuditSent, eq(companyAuditSent.conversationId, conversations.id))
      .where(
        and(
          isNull(conversations.deletedAt),
          gte(conversations.updatedAt, since),
          or(isNull(companyAuditSent.seenUpdatedAt), gt(conversations.updatedAt, companyAuditSent.seenUpdatedAt)),
        ),
      )
      .orderBy(asc(conversations.updatedAt))
      .limit(auditCandidates);
    const facts = new Map<string, ConnectionFacts>();
    const chats: { upload: CompanyChatUpload; lastSeq: number; seen: string | null }[] = [];
    const sessions: { session: IncognitoSession; count: number; seen: string | null }[] = [];
    let bytes = 0;
    for (const { conversation, cursor } of candidates) {
      if (chats.length >= auditChatsPerUpload) break;
      if (conversation.incognito) {
        const found = await this.incognitoSession(conversation, since, facts);
        if (found && found.count > (cursor?.sentCount ?? 0)) sessions.push(found);
        else if (!found || found.seen) await this.remember(conversation.id, { seenUpdatedAt: conversation.updatedAt });
        continue;
      }
      const chat = await this.chatUpload(conversation, cursor?.sentSeq ?? -1, since, facts);
      if (chat === "caught_up") {
        await this.remember(conversation.id, { seenUpdatedAt: conversation.updatedAt });
        continue;
      }
      if (chat === "waiting") continue;
      const size = sizeOf(chat.upload);
      if (bytes + size > auditUploadBytes && chats.length > 0) break;
      chats.push(chat);
      bytes += size;
    }
    if (chats.length > 0) {
      await this.client.uploadChats({ chats: chats.map((chat) => chat.upload) });
      for (const chat of chats) {
        await this.remember(chat.upload.chatId, { sentSeq: chat.lastSeq, seenUpdatedAt: chat.seen });
      }
    }
    if (sessions.length > 0) {
      await this.client.uploadIncognito({ sessions: sessions.map((item) => item.session) });
      for (const item of sessions) {
        await this.remember(item.session.id, { sentCount: item.count, seenUpdatedAt: item.seen });
      }
    }
  }

  private async remember(
    conversationId: string,
    change: { sentSeq?: number; sentCount?: number; seenUpdatedAt: string | null },
  ): Promise<void> {
    const updatedAt = this.now().toISOString();
    await this.db
      .insert(companyAuditSent)
      .values({
        conversationId,
        sentSeq: change.sentSeq ?? -1,
        sentCount: change.sentCount ?? 0,
        seenUpdatedAt: change.seenUpdatedAt,
        updatedAt,
      })
      .onConflictDoUpdate({ target: companyAuditSent.conversationId, set: { ...change, updatedAt } });
  }

  private async finishedMessages(
    conversationId: string,
    afterSeq: number,
    since: string,
  ): Promise<{ rows: MessageRow[]; complete: boolean }> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.seq, afterSeq),
          gte(messages.createdAt, since),
          isNull(messages.stashKey),
          notExists(
            this.db
              .select({ id: syncRecords.entityId })
              .from(syncRecords)
              .where(and(eq(syncRecords.entity, "message"), eq(syncRecords.entityId, messages.id))),
          ),
        ),
      )
      .orderBy(asc(messages.seq))
      .limit(auditMessagesPerChat);
    const firstOpen = rows.findIndex((row) => row.status === "streaming");
    if (firstOpen >= 0) return { rows: rows.slice(0, firstOpen), complete: false };
    return { rows, complete: rows.length < auditMessagesPerChat };
  }

  private async factsFor(connectionId: string | null, cache: Map<string, ConnectionFacts>): Promise<ConnectionFacts> {
    if (!connectionId) return { source: "own_key", engine: "moss" };
    const known = cache.get(connectionId);
    if (known) return known;
    let result: ConnectionFacts;
    if (orgConnectionIdOf(connectionId) !== null) {
      result = { source: "company", engine: "moss" };
    } else {
      const row = await this.db.query.connections.findFirst({ where: eq(connections.id, connectionId) });
      result = { source: sourceOf(row?.kind ?? null), engine: engineOf(row?.provider ?? null) };
    }
    cache.set(connectionId, result);
    return result;
  }

  private async auditMessage(row: MessageRow, cache: Map<string, ConnectionFacts>): Promise<CompanyAuditMessage> {
    const parts = partsOf(row);
    const facts = await this.factsFor(row.modelConnectionId, cache);
    const usage = usageOf(row);
    const label = row.modelLabel ?? row.modelId;
    return {
      id: row.id,
      role: row.role === "assistant" ? "assistant" : "user",
      at: row.createdAt,
      text: clip(
        parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("\n\n"),
        maxText,
      ),
      steps: parts.filter((part): part is ToolPart => part.type === "tool").map(auditStep),
      files: parts
        .filter((part) => part.type === "attachment")
        .map((part) => ({ name: clip(part.name, 300), size: part.size })),
      model: row.role === "assistant" && label ? { label: clip(label, 200), source: facts.source } : null,
      costMicros: facts.source === "company" ? null : (usage?.costMicros ?? null),
    };
  }

  private async placeOf(conversation: ConversationRow): Promise<CompanyChatUpload["place"]> {
    if (conversation.kind !== "code") return null;
    const [session] = await this.db
      .select()
      .from(codeSessions)
      .where(eq(codeSessions.conversationId, conversation.id))
      .limit(1);
    if (!session) return null;
    return { kind: session.isGit ? "repo" : "folder", name: clip(basename(session.folderPath), 300) };
  }

  private async chatUpload(
    conversation: ConversationRow,
    afterSeq: number,
    since: string,
    cache: Map<string, ConnectionFacts>,
  ): Promise<{ upload: CompanyChatUpload; lastSeq: number; seen: string | null } | "caught_up" | "waiting"> {
    const { rows, complete } = await this.finishedMessages(conversation.id, afterSeq, since);
    if (rows.length === 0) return complete ? "caught_up" : "waiting";
    const auditMessages = await Promise.all(rows.map((row) => this.auditMessage(row, cache)));
    const engine = (await this.factsFor(conversation.modelConnectionId, cache)).engine;
    const upload: CompanyChatUpload = {
      chatId: conversation.id,
      title: clip(conversation.title, 300) || null,
      place: await this.placeOf(conversation),
      startedAt: conversation.createdAt,
      engine,
      messages: auditMessages,
    };
    let kept = rows.length;
    while (kept > 1 && sizeOf({ ...upload, messages: auditMessages.slice(0, kept) }) > auditUploadBytes) {
      kept = Math.ceil(kept / 2);
    }
    const lastKept = rows[kept - 1];
    if (!lastKept) return "waiting";
    return {
      upload: { ...upload, messages: auditMessages.slice(0, kept) },
      lastSeq: lastKept.seq,
      seen: complete && kept === rows.length ? conversation.updatedAt : null,
    };
  }

  private async incognitoSession(
    conversation: ConversationRow,
    since: string,
    cache: Map<string, ConnectionFacts>,
  ): Promise<{ session: IncognitoSession; count: number; seen: string | null } | null> {
    const all = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversation.id), gte(messages.createdAt, since)))
      .orderBy(asc(messages.seq));
    const rows = all.filter((row) => row.status !== "streaming");
    const seen = rows.length === all.length ? conversation.updatedAt : null;
    const last = rows.at(-1);
    if (!last) return null;
    const models = new Map<string, { label: string; source: CompanyModelSource }>();
    let costMicros: number | null = null;
    for (const row of rows) {
      if (row.role !== "assistant") continue;
      const facts = await this.factsFor(row.modelConnectionId, cache);
      const label = row.modelLabel ?? row.modelId;
      if (label && models.size < 20)
        models.set(`${facts.source}:${label}`, { label: clip(label, 200), source: facts.source });
      const cost = facts.source === "company" ? null : (usageOf(row)?.costMicros ?? null);
      if (cost !== null) costMicros = (costMicros ?? 0) + cost;
    }
    return {
      session: {
        id: conversation.id,
        startedAt: conversation.createdAt,
        endedAt: last.createdAt,
        messages: rows.length,
        engine: (await this.factsFor(conversation.modelConnectionId, cache)).engine,
        models: [...models.values()],
        costMicros,
      },
      count: rows.length,
      seen,
    };
  }
}
