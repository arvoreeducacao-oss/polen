import { and, count, desc, eq, inArray } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import {
  MemoryLayer,
  MemoryPreferences,
  MemorySource,
  MemoryTopic,
  maxMemoryEvidence,
  type Conversation,
  type CreateMemoryBody,
  type Memory,
  type MemoryScope,
  type UpdateMemoryBody,
} from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { newId, nowIso } from "../../../ids.ts";
import type { SettingsService } from "../../../settings/service.ts";

export const memories = sqliteTable("memories", {
  id: text("id").primaryKey(),
  text: text("text").notNull(),
  scope: text("scope").$type<MemoryScope>().notNull(),
  projectId: text("project_id"),
  source: text("source").notNull(),
  conversationId: text("conversation_id"),
  topic: text("topic"),
  layer: text("layer").notNull(),
  evidenceJson: text("evidence_json").notNull(),
  checkedAt: text("checked_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

type MemoryRow = typeof memories.$inferSelect;

export const memoryPreferencesKey = "memory_preferences";
const maxMemories = 2000;

function parseEvidence(json: string): string[] {
  try {
    const parsed = z.array(z.string()).safeParse(JSON.parse(json));
    return parsed.success ? parsed.data.slice(0, maxMemoryEvidence) : [];
  } catch {
    return [];
  }
}

export function memoryOfRow(row: MemoryRow): Memory {
  const source = MemorySource.safeParse(row.source);
  const topic = MemoryTopic.safeParse(row.topic);
  const layer = MemoryLayer.safeParse(row.layer);
  return {
    id: row.id,
    text: row.text,
    scope: row.scope,
    projectId: row.projectId,
    source: source.success ? source.data : "chat",
    conversationId: row.conversationId,
    topic: topic.success ? topic.data : null,
    layer: layer.success ? layer.data : "core",
    evidence: parseEvidence(row.evidenceJson),
    checkedAt: row.checkedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function rowOfMemory(memory: Memory): MemoryRow {
  return {
    id: memory.id,
    text: memory.text,
    scope: memory.scope,
    projectId: memory.projectId,
    source: memory.source,
    conversationId: memory.conversationId,
    topic: memory.topic,
    layer: memory.layer,
    evidenceJson: JSON.stringify(memory.evidence.slice(0, maxMemoryEvidence)),
    checkedAt: memory.checkedAt,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
  };
}

export function appliesTo(memory: Pick<Memory, "scope" | "projectId">, conversation: Conversation | null): boolean {
  if (memory.scope === "everywhere") return true;
  if (!conversation) return false;
  if (memory.scope === "code") return conversation.kind === "code";
  return memory.projectId !== null && memory.projectId === conversation.projectId;
}

export type NewMemory = CreateMemoryBody & {
  source: Memory["source"];
  conversationId: string | null;
  topic?: Memory["topic"];
  layer?: Memory["layer"];
  evidence?: string[];
};

export class MemoryStore {
  private readonly db: Database;
  private readonly settings: SettingsService;

  constructor(options: { db: Database; settings: SettingsService }) {
    this.db = options.db;
    this.settings = options.settings;
  }

  async preferences(): Promise<MemoryPreferences> {
    return this.settings.read(memoryPreferencesKey, MemoryPreferences);
  }

  async savePreferences(patch: Partial<MemoryPreferences>): Promise<MemoryPreferences> {
    const next = MemoryPreferences.parse({ ...(await this.preferences()), ...patch });
    await this.settings.write(memoryPreferencesKey, next);
    return next;
  }

  async list(): Promise<Memory[]> {
    const rows = await this.db.select().from(memories).orderBy(desc(memories.updatedAt)).limit(maxMemories);
    return rows.map(memoryOfRow);
  }

  async get(id: string): Promise<Memory | null> {
    const rows = await this.db.select().from(memories).where(eq(memories.id, id)).limit(1);
    const row = rows[0];
    return row ? memoryOfRow(row) : null;
  }

  async getMany(ids: string[]): Promise<Memory[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.select().from(memories).where(inArray(memories.id, ids));
    return rows.map(memoryOfRow);
  }

  async countBy(source: Memory["source"], layer?: Memory["layer"]): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(memories)
      .where(and(eq(memories.source, source), layer ? eq(memories.layer, layer) : undefined));
    return row?.value ?? 0;
  }

  async create(input: NewMemory): Promise<Memory> {
    const duplicate = (await this.list()).find(
      (memory) =>
        memory.text.toLowerCase() === input.text.toLowerCase() &&
        memory.scope === input.scope &&
        memory.projectId === input.projectId,
    );
    if (duplicate) return duplicate;
    const now = nowIso();
    const memory: Memory = {
      id: newId("mem"),
      text: input.text,
      scope: input.scope,
      projectId: input.scope === "project" ? input.projectId : null,
      source: input.source,
      conversationId: input.conversationId,
      topic: input.topic ?? null,
      layer: input.layer ?? "core",
      evidence: (input.evidence ?? (input.conversationId ? [input.conversationId] : [])).slice(0, maxMemoryEvidence),
      checkedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.insert(memories).values(rowOfMemory(memory));
    return memory;
  }

  async update(id: string, patch: UpdateMemoryBody): Promise<Memory | null> {
    const current = await this.get(id);
    if (!current) return null;
    const scope = patch.scope ?? current.scope;
    const now = nowIso();
    const next: Memory = {
      ...current,
      text: patch.text ?? current.text,
      scope,
      projectId: scope === "project" ? (patch.projectId !== undefined ? patch.projectId : current.projectId) : null,
      ...(current.source === "agent" ? { source: "manual" as const, layer: "core" as const, checkedAt: now } : {}),
      updatedAt: now,
    };
    await this.db.update(memories).set(rowOfMemory(next)).where(eq(memories.id, id));
    return next;
  }

  async write(memory: Memory): Promise<Memory> {
    const row = rowOfMemory(memory);
    await this.db.insert(memories).values(row).onConflictDoUpdate({ target: memories.id, set: row });
    return memory;
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(memories).where(eq(memories.id, id));
  }

  async forConversation(conversation: Conversation | null): Promise<Memory[]> {
    return (await this.list()).filter((memory) => appliesTo(memory, conversation));
  }
}
