import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, like, max, notInArray, or } from "drizzle-orm";
import { z } from "zod";
import {
  AutoDecision,
  Effort,
  MessageHint,
  MessagePart,
  Usage,
  type Conversation,
  type ConversationKind,
  type Message,
  type MessageRole,
  type MessageStatus,
  type MessageVersions,
  type ModelSelection,
  type TurnHintCode,
} from "@polen/shared";
import type { Database } from "../db/client.ts";
import { conversations, messageVersions, messages } from "../db/schema.ts";
import { newId, nowIso } from "../ids.ts";
import type { ProviderRound } from "../providers/types.ts";
import { answerLine } from "./answer-line.ts";
import { roundsWithoutImages } from "./tool-images.ts";

type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

const StoredParts = z.array(MessagePart);
const StoredHints = z.array(MessageHint);

function parseHints(json: string | null): MessageHint[] {
  if (!json) return [];
  try {
    const parsed = StoredHints.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
const VersionKeys = z.array(z.string());

function parseKeys(json: string): string[] {
  try {
    const parsed = VersionKeys.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
const StoredRounds = z.array(
  z.object({
    text: z.string(),
    toolCalls: z.array(z.object({ id: z.string(), name: z.string(), input: z.unknown() })),
    toolResults: z.array(z.object({ toolCallId: z.string(), output: z.string(), isError: z.boolean() })),
    native: z.object({ provider: z.string(), modelId: z.string(), content: z.unknown() }).nullable(),
  }),
);

export type StoredMessage = Message & { seq: number; rounds: ProviderRound[] };

export class ChatRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async listConversations(options: {
    projectId?: string | null;
    kind?: ConversationKind;
    archived?: boolean;
    limit: number;
  }): Promise<Conversation[]> {
    const filters = [
      isNull(conversations.deletedAt),
      eq(conversations.incognito, false),
      options.archived ? isNotNull(conversations.archivedAt) : isNull(conversations.archivedAt),
    ];
    if (options.projectId) filters.push(eq(conversations.projectId, options.projectId));
    if (options.kind) filters.push(eq(conversations.kind, options.kind));
    const rows = await this.db
      .select()
      .from(conversations)
      .where(and(...filters))
      .orderBy(
        ...(options.archived
          ? [desc(conversations.archivedAt)]
          : [desc(conversations.pinned), desc(conversations.updatedAt)]),
      )
      .limit(options.limit);
    return rows.map(toConversation);
  }

  async lastAnswerLines(conversationIds: readonly string[]): Promise<Map<string, string>> {
    if (conversationIds.length === 0) return new Map();
    const answers = and(
      inArray(messages.conversationId, [...conversationIds]),
      eq(messages.role, "assistant"),
      isNull(messages.stashKey),
    );
    const last = this.db
      .select({ conversationId: messages.conversationId, seq: max(messages.seq).as("last_seq") })
      .from(messages)
      .where(answers)
      .groupBy(messages.conversationId)
      .as("last_answer");
    const rows = await this.db
      .select({ conversationId: messages.conversationId, partsJson: messages.partsJson, chosen: messages.chosen })
      .from(messages)
      .innerJoin(last, and(eq(messages.conversationId, last.conversationId), eq(messages.seq, last.seq)))
      .where(answers);
    const shown = new Map<string, string>();
    for (const row of rows) {
      if (row.chosen === true || !shown.has(row.conversationId)) shown.set(row.conversationId, row.partsJson);
    }
    const lines = new Map<string, string>();
    for (const [conversationId, partsJson] of shown) {
      const line = answerLine(partsJson);
      if (line) lines.set(conversationId, line);
    }
    return lines;
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const row = await this.db.query.conversations.findFirst({
      where: and(eq(conversations.id, id), isNull(conversations.deletedAt)),
    });
    return row ? toConversation(row) : null;
  }

  async createConversation(input: {
    kind: ConversationKind;
    projectId: string | null;
    model: ModelSelection | null;
    effort: Effort | null;
    incognito?: boolean;
  }): Promise<Conversation> {
    const now = nowIso();
    const row: ConversationRow = {
      id: newId("chat"),
      title: "",
      titleByPerson: false,
      kind: input.kind,
      projectId: input.projectId,
      modelConnectionId: input.model?.connectionId ?? null,
      modelId: input.model?.modelId ?? null,
      effort: input.effort,
      pinned: false,
      incognito: input.incognito ?? false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await this.db.insert(conversations).values(row);
    return toConversation(row);
  }

  async titleByPerson(id: string): Promise<boolean> {
    const row = await this.db.query.conversations.findFirst({
      where: eq(conversations.id, id),
      columns: { titleByPerson: true },
    });
    return row?.titleByPerson ?? false;
  }

  async updateConversation(
    id: string,
    patch: Partial<{
      title: string;
      titleByPerson: boolean;
      pinned: boolean;
      archived: boolean;
      model: ModelSelection | null;
      effort: Effort | null;
      projectId: string | null;
      kind: ConversationKind;
    }>,
  ): Promise<void> {
    await this.db
      .update(conversations)
      .set({
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.titleByPerson !== undefined ? { titleByPerson: patch.titleByPerson } : {}),
        ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
        ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
        ...(patch.archived !== undefined ? { archivedAt: patch.archived ? nowIso() : null } : {}),
        ...(patch.model !== undefined
          ? { modelConnectionId: patch.model?.connectionId ?? null, modelId: patch.model?.modelId ?? null }
          : {}),
        ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
        ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
        updatedAt: nowIso(),
      })
      .where(eq(conversations.id, id));
  }

  async deleteConversation(id: string): Promise<void> {
    await this.db.update(conversations).set({ deletedAt: nowIso() }).where(eq(conversations.id, id));
  }

  async listMessages(conversationId: string): Promise<StoredMessage[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), isNull(messages.stashKey)))
      .orderBy(asc(messages.seq), asc(messages.createdAt));
    return rows.map(toStoredMessage);
  }

  async getMessage(id: string): Promise<StoredMessage | null> {
    const row = await this.db.query.messages.findFirst({ where: eq(messages.id, id) });
    return row ? toStoredMessage(row) : null;
  }

  async streamingModelLabel(conversationId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ modelLabel: messages.modelLabel, modelId: messages.modelId })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.role, "assistant"),
          eq(messages.status, "streaming"),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);
    return row?.modelLabel ?? row?.modelId ?? null;
  }

  async nextSeq(conversationId: string): Promise<number> {
    const [row] = await this.db
      .select({ value: max(messages.seq) })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), isNull(messages.stashKey)));
    return (row?.value ?? -1) + 1;
  }

  async insertMessage(input: {
    conversationId: string;
    seq: number;
    role: MessageRole;
    parts: MessagePart[];
    status: MessageStatus;
    model: ModelSelection | null;
    modelLabel: string | null;
    connectionLabel: string | null;
    compareGroup: string | null;
    auto?: AutoDecision | null;
  }): Promise<StoredMessage> {
    const row: MessageRow = {
      id: newId("msg"),
      conversationId: input.conversationId,
      seq: input.seq,
      role: input.role,
      partsJson: JSON.stringify(input.parts),
      roundsJson: null,
      modelConnectionId: input.model?.connectionId ?? null,
      modelId: input.model?.modelId ?? null,
      modelLabel: input.modelLabel,
      connectionLabel: input.connectionLabel,
      status: input.status,
      errorCode: null,
      usageJson: null,
      compareGroup: input.compareGroup,
      chosen: input.compareGroup ? false : null,
      feedback: null,
      stashKey: null,
      autoJson: input.auto ? JSON.stringify(input.auto) : null,
      hintsJson: null,
      createdAt: nowIso(),
      finishedAt: null,
    };
    await this.db.insert(messages).values(row);
    await this.db
      .update(conversations)
      .set({ updatedAt: row.createdAt })
      .where(eq(conversations.id, input.conversationId));
    return toStoredMessage(row);
  }

  async saveParts(id: string, parts: MessagePart[]): Promise<void> {
    await this.db
      .update(messages)
      .set({ partsJson: JSON.stringify(parts) })
      .where(eq(messages.id, id));
  }

  async finishMessage(
    id: string,
    result: {
      parts: MessagePart[];
      rounds: ProviderRound[];
      status: MessageStatus;
      errorCode: string | null;
      usage: Usage | null;
      model: ModelSelection | null;
      modelLabel: string | null;
      connectionLabel: string | null;
    },
  ): Promise<void> {
    await this.db
      .update(messages)
      .set({
        partsJson: JSON.stringify(result.parts),
        roundsJson: JSON.stringify(roundsWithoutImages(result.rounds)),
        status: result.status,
        errorCode: result.errorCode,
        usageJson: result.usage ? JSON.stringify(result.usage) : null,
        modelConnectionId: result.model?.connectionId ?? null,
        modelId: result.model?.modelId ?? null,
        modelLabel: result.modelLabel,
        connectionLabel: result.connectionLabel,
        finishedAt: nowIso(),
      })
      .where(eq(messages.id, id));
  }

  async setHints(id: string, hints: MessageHint[]): Promise<void> {
    await this.db
      .update(messages)
      .set({ hintsJson: hints.length > 0 ? JSON.stringify(hints) : null })
      .where(eq(messages.id, id));
  }

  async dismissHint(id: string, code: TurnHintCode): Promise<boolean> {
    for (;;) {
      const row = await this.db.query.messages.findFirst({ where: eq(messages.id, id), columns: { hintsJson: true } });
      if (!row?.hintsJson) return false;
      const hints = parseHints(row.hintsJson);
      if (!hints.some((hint) => hint.code === code && !hint.dismissed)) return false;
      const updated = hints.map((hint) => (hint.code === code ? { ...hint, dismissed: true } : hint));
      const rows = await this.db
        .update(messages)
        .set({ hintsJson: JSON.stringify(updated) })
        .where(and(eq(messages.id, id), eq(messages.hintsJson, row.hintsJson)))
        .returning({ id: messages.id });
      if (rows.length > 0) return true;
    }
  }

  async hintCodesIn(conversationId: string): Promise<Set<TurnHintCode>> {
    const rows = await this.db
      .select({ hintsJson: messages.hintsJson })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), isNotNull(messages.hintsJson)));
    return new Set(rows.flatMap((row) => parseHints(row.hintsJson).map((hint) => hint.code)));
  }

  async chooseInGroup(conversationId: string, compareGroup: string, messageId: string): Promise<void> {
    await this.db
      .update(messages)
      .set({ chosen: false })
      .where(and(eq(messages.conversationId, conversationId), eq(messages.compareGroup, compareGroup)));
    await this.db.update(messages).set({ chosen: true }).where(eq(messages.id, messageId));
  }

  async isVisible(messageId: string): Promise<boolean> {
    const row = await this.db.query.messages.findFirst({
      where: and(eq(messages.id, messageId), isNull(messages.stashKey)),
    });
    return Boolean(row);
  }

  async visibleVersions(conversationId: string): Promise<MessageVersions[]> {
    const rows = await this.db
      .select()
      .from(messageVersions)
      .where(and(eq(messageVersions.conversationId, conversationId), isNull(messageVersions.stashKey)))
      .orderBy(asc(messageVersions.anchorSeq));
    const visible = await this.listMessages(conversationId);
    return rows.flatMap((row) => {
      const count = parseKeys(row.keysJson).length;
      const anchor = visible.find((message) => message.seq === row.anchorSeq && message.role === row.anchorRole);
      if (count < 2 || !anchor) return [];
      return [
        {
          id: row.id,
          messageId: anchor.id,
          anchorSeq: row.anchorSeq,
          role: row.anchorRole === "assistant" ? ("assistant" as const) : ("user" as const),
          index: Math.min(row.active, count - 1),
          count,
        },
      ];
    });
  }

  async branchAt(conversationId: string, anchorSeq: number, role: "user" | "assistant"): Promise<void> {
    const [existing] = await this.db
      .select()
      .from(messageVersions)
      .where(
        and(
          eq(messageVersions.conversationId, conversationId),
          eq(messageVersions.anchorSeq, anchorSeq),
          isNull(messageVersions.stashKey),
        ),
      )
      .limit(1);
    const keys = existing ? parseKeys(existing.keysJson) : [];
    const current = (existing ? keys[existing.active] : undefined) ?? newId("ver");
    if (!keys.includes(current)) keys.push(current);
    await this.stashFrom(conversationId, anchorSeq, current);
    const nextKeys = [...keys, newId("ver")];
    if (existing) {
      await this.db
        .update(messageVersions)
        .set({ keysJson: JSON.stringify(nextKeys), active: nextKeys.length - 1 })
        .where(eq(messageVersions.id, existing.id));
      return;
    }
    await this.db.insert(messageVersions).values({
      id: newId("vgr"),
      conversationId,
      anchorSeq,
      anchorRole: role,
      keysJson: JSON.stringify(nextKeys),
      active: nextKeys.length - 1,
      stashKey: null,
      createdAt: nowIso(),
    });
  }

  async switchVersion(conversationId: string, groupId: string, index: number): Promise<boolean> {
    const [group] = await this.db
      .select()
      .from(messageVersions)
      .where(
        and(
          eq(messageVersions.id, groupId),
          eq(messageVersions.conversationId, conversationId),
          isNull(messageVersions.stashKey),
        ),
      )
      .limit(1);
    if (!group) return false;
    const keys = parseKeys(group.keysJson);
    const target = keys[index];
    const current = keys[group.active];
    if (!target || !current) return false;
    if (index === group.active) return true;
    await this.stashFrom(conversationId, group.anchorSeq, current);
    await this.db
      .update(messages)
      .set({ stashKey: null })
      .where(and(eq(messages.conversationId, conversationId), eq(messages.stashKey, target)));
    await this.db
      .update(messageVersions)
      .set({ stashKey: null })
      .where(and(eq(messageVersions.conversationId, conversationId), eq(messageVersions.stashKey, target)));
    await this.db.update(messageVersions).set({ active: index }).where(eq(messageVersions.id, group.id));
    return true;
  }

  private async stashFrom(conversationId: string, anchorSeq: number, key: string): Promise<void> {
    await this.db
      .update(messages)
      .set({ stashKey: key })
      .where(and(eq(messages.conversationId, conversationId), isNull(messages.stashKey), gte(messages.seq, anchorSeq)));
    await this.db
      .update(messageVersions)
      .set({ stashKey: key })
      .where(
        and(
          eq(messageVersions.conversationId, conversationId),
          isNull(messageVersions.stashKey),
          gt(messageVersions.anchorSeq, anchorSeq),
        ),
      );
  }

  async deleteMessage(id: string): Promise<void> {
    await this.db.delete(messages).where(eq(messages.id, id));
  }

  async search(
    query: string,
    limit: number,
    hidden: ReadonlySet<string> = new Set(),
  ): Promise<{ conversation: Conversation; snippet: string | null }[]> {
    const pattern = `%${query.replace(/[%_\\]/g, (match) => `\\${match}`)}%`;
    const matchingMessages = await this.db
      .selectDistinct({ conversationId: messages.conversationId })
      .from(messages)
      .where(and(like(messages.partsJson, pattern), isNull(messages.stashKey)))
      .limit(200);
    const ids = matchingMessages.map((row) => row.conversationId);
    const rows = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          isNull(conversations.deletedAt),
          eq(conversations.incognito, false),
          hidden.size > 0 ? notInArray(conversations.id, [...hidden]) : undefined,
          or(like(conversations.title, pattern), ids.length > 0 ? inArray(conversations.id, ids) : undefined),
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(limit);
    const results: { conversation: Conversation; snippet: string | null }[] = [];
    const lowered = query.toLowerCase();
    for (const row of rows) {
      let snippet: string | null = null;
      for (const message of await this.listMessages(row.id)) {
        for (const part of message.parts) {
          if (part.type !== "text") continue;
          const at = part.text.toLowerCase().indexOf(lowered);
          if (at >= 0) {
            snippet = part.text
              .slice(Math.max(0, at - 60), at + 120)
              .replace(/\s+/g, " ")
              .trim();
            break;
          }
        }
        if (snippet) break;
      }
      results.push({ conversation: toConversation(row), snippet });
    }
    return results;
  }

  async setFeedback(id: string, feedback: "up" | "down" | null): Promise<void> {
    await this.db.update(messages).set({ feedback }).where(eq(messages.id, id));
  }

  async fork(conversationId: string, upToMessageId: string, title: string): Promise<Conversation | null> {
    const source = await this.getConversation(conversationId);
    const cut = await this.getMessage(upToMessageId);
    if (!source || !cut || cut.conversationId !== conversationId) return null;
    const created = await this.createConversation({
      kind: source.kind,
      projectId: source.projectId,
      model: source.model,
      effort: source.effort,
      incognito: source.incognito,
    });
    await this.updateConversation(created.id, { title });
    const history = (await this.listMessages(conversationId)).filter((message) => message.seq <= cut.seq);
    for (const message of history) {
      if (message.compareGroup && !(message.chosen ?? false) && message.id !== cut.id) {
        const group = history.filter((candidate) => candidate.compareGroup === message.compareGroup);
        const kept = group.find((candidate) => candidate.chosen) ?? group[0];
        if (kept?.id !== message.id) continue;
      }
      await this.db.insert(messages).values({
        id: newId("msg"),
        conversationId: created.id,
        seq: message.seq,
        role: message.role,
        partsJson: JSON.stringify(message.parts),
        roundsJson: JSON.stringify(roundsWithoutImages(message.rounds)),
        modelConnectionId: message.model?.connectionId ?? null,
        modelId: message.model?.modelId ?? null,
        modelLabel: message.modelLabel,
        connectionLabel: message.connectionLabel,
        status: message.status === "streaming" ? "stopped" : message.status,
        errorCode: message.errorCode,
        usageJson: message.usage ? JSON.stringify(message.usage) : null,
        compareGroup: null,
        chosen: null,
        feedback: null,
        autoJson: message.auto ? JSON.stringify(message.auto) : null,
        createdAt: message.createdAt,
        finishedAt: message.finishedAt ?? null,
      });
    }
    return this.getConversation(created.id);
  }

  async purgeIncognito(): Promise<void> {
    const rows = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.incognito, true));
    for (const row of rows) {
      await this.db.delete(messages).where(eq(messages.conversationId, row.id));
      await this.db.delete(conversations).where(eq(conversations.id, row.id));
    }
  }

  async markInterrupted(): Promise<void> {
    await this.db.update(messages).set({ status: "stopped" }).where(eq(messages.status, "streaming"));
  }
}

function toConversation(row: ConversationRow): Conversation {
  const effort = Effort.safeParse(row.effort);
  return {
    id: row.id,
    title: row.title,
    kind: row.kind === "code" ? "code" : "chat",
    projectId: row.projectId,
    model: row.modelConnectionId && row.modelId ? { connectionId: row.modelConnectionId, modelId: row.modelId } : null,
    effort: effort.success ? effort.data : null,
    pinned: row.pinned,
    incognito: row.incognito,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toStoredMessage(row: MessageRow): StoredMessage {
  const parts = StoredParts.safeParse(JSON.parse(row.partsJson));
  const rounds = row.roundsJson ? StoredRounds.safeParse(JSON.parse(row.roundsJson)) : null;
  const usage = row.usageJson ? Usage.safeParse(JSON.parse(row.usageJson)) : null;
  const auto = row.autoJson ? AutoDecision.safeParse(JSON.parse(row.autoJson)) : null;
  const hints = parseHints(row.hintsJson);
  return {
    id: row.id,
    conversationId: row.conversationId,
    seq: row.seq,
    role: row.role === "assistant" ? "assistant" : "user",
    parts: parts.success ? parts.data : [],
    rounds: rounds?.success ? (rounds.data as ProviderRound[]) : [],
    model: row.modelConnectionId && row.modelId ? { connectionId: row.modelConnectionId, modelId: row.modelId } : null,
    modelLabel: row.modelLabel,
    connectionLabel: row.connectionLabel,
    status: (["streaming", "done", "error", "stopped"] as const).includes(row.status as MessageStatus)
      ? (row.status as MessageStatus)
      : "done",
    errorCode: row.errorCode,
    usage: usage?.success ? usage.data : null,
    compareGroup: row.compareGroup,
    chosen: row.chosen,
    feedback: row.feedback === "up" || row.feedback === "down" ? row.feedback : null,
    auto: auto?.success ? auto.data : null,
    ...(hints.length > 0 ? { hints } : {}),
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
  };
}

export function publicMessage(message: StoredMessage): Message {
  const { seq: _seq, rounds: _rounds, ...rest } = message;
  return rest;
}
