import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  MessagePart,
  type Project,
  type ProjectFileStatus,
  type ProjectChat,
  type ProjectFile,
  type ProjectSummary,
  type UpdateProjectBody,
} from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { conversations, files, messages } from "../../../db/schema.ts";
import { newId, nowIso } from "../../../ids.ts";
import { workProjectFiles, workProjects } from "../schema.ts";

type ProjectRow = typeof workProjects.$inferSelect;

const StoredParts = z.array(MessagePart);

export type ProjectFileText = { fileId: string; name: string; text: string | null; tokens: number };

export type MovableChat = { id: string; title: string; projectId: string | null };

export type ChatSearch = { words?: string; place: "anywhere" | "outside_projects" | "in_project"; projectId?: string };

function escapeLike(value: string): string {
  return value.replace(/[%_\\]/g, (character) => `\\${character}`);
}

export class ProjectRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async create(input: { name: string; description: string; instructions: string }): Promise<Project> {
    const now = nowIso();
    const id = newId("prj");
    await this.db.insert(workProjects).values({
      id,
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      modelConnectionId: null,
      modelId: null,
      fallbackConnectionId: null,
      fallbackModelId: null,
      connectorIdsJson: null,
      memoryScope: "shared",
      pinned: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    const created = await this.get(id);
    if (!created) throw new Error("project_missing");
    return created;
  }

  async get(id: string): Promise<Project | null> {
    const [row] = await this.db
      .select()
      .from(workProjects)
      .where(and(eq(workProjects.id, id), isNull(workProjects.deletedAt)));
    return row ? toProject(row) : null;
  }

  async list(): Promise<ProjectSummary[]> {
    const rows = await this.db
      .select()
      .from(workProjects)
      .where(isNull(workProjects.deletedAt))
      .orderBy(desc(workProjects.updatedAt));
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const chats = await this.db
      .select({
        projectId: conversations.projectId,
        count: sql<number>`count(*)`,
        last: sql<string | null>`max(${conversations.updatedAt})`,
      })
      .from(conversations)
      .where(and(inArray(conversations.projectId, ids), isNull(conversations.deletedAt)))
      .groupBy(conversations.projectId);
    const fileCounts = await this.db
      .select({ projectId: workProjectFiles.projectId, count: sql<number>`count(*)` })
      .from(workProjectFiles)
      .where(inArray(workProjectFiles.projectId, ids))
      .groupBy(workProjectFiles.projectId);
    return rows
      .map((row) => {
        const chat = chats.find((entry) => entry.projectId === row.id);
        const last = chat?.last && chat.last > row.updatedAt ? chat.last : row.updatedAt;
        return {
          ...toProject(row),
          chatCount: Number(chat?.count ?? 0),
          fileCount: Number(fileCounts.find((entry) => entry.projectId === row.id)?.count ?? 0),
          lastActivityAt: last,
        };
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActivityAt.localeCompare(a.lastActivityAt));
  }

  async update(id: string, patch: UpdateProjectBody): Promise<Project | null> {
    const touchesContent =
      patch.name !== undefined ||
      patch.description !== undefined ||
      patch.instructions !== undefined ||
      patch.model !== undefined ||
      patch.fallback !== undefined;
    if (!touchesContent && patch.pinned === undefined) return this.get(id);
    await this.db
      .update(workProjects)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.instructions !== undefined ? { instructions: patch.instructions } : {}),
        ...(patch.model !== undefined
          ? { modelConnectionId: patch.model?.connectionId ?? null, modelId: patch.model?.modelId ?? null }
          : {}),
        ...(patch.fallback !== undefined
          ? {
              fallbackConnectionId: patch.fallback?.connectionId ?? null,
              fallbackModelId: patch.fallback?.modelId ?? null,
            }
          : {}),
        ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
        ...(touchesContent ? { updatedAt: nowIso() } : {}),
      })
      .where(and(eq(workProjects.id, id), isNull(workProjects.deletedAt)));
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.db.update(workProjects).set({ deletedAt: nowIso() }).where(eq(workProjects.id, id));
    await this.db.update(conversations).set({ projectId: null }).where(eq(conversations.projectId, id));
    await this.db.delete(workProjectFiles).where(eq(workProjectFiles.projectId, id));
  }

  async addFile(input: {
    projectId: string;
    fileId: string;
    text: string | null;
    tokens: number;
    pages: number | null;
  }): Promise<void> {
    await this.db
      .insert(workProjectFiles)
      .values({ ...input, addedAt: nowIso() })
      .onConflictDoUpdate({
        target: [workProjectFiles.projectId, workProjectFiles.fileId],
        set: { text: input.text, tokens: input.tokens, pages: input.pages },
      });
    await this.touch(input.projectId);
  }

  async removeFile(projectId: string, fileId: string): Promise<boolean> {
    const existing = await this.db
      .select({ fileId: workProjectFiles.fileId })
      .from(workProjectFiles)
      .where(and(eq(workProjectFiles.projectId, projectId), eq(workProjectFiles.fileId, fileId)));
    if (existing.length === 0) return false;
    await this.db
      .delete(workProjectFiles)
      .where(and(eq(workProjectFiles.projectId, projectId), eq(workProjectFiles.fileId, fileId)));
    await this.touch(projectId);
    return true;
  }

  async files(projectId: string): Promise<ProjectFile[]> {
    const rows = await this.db
      .select({
        fileId: workProjectFiles.fileId,
        name: files.name,
        mime: files.mime,
        size: files.size,
        tokens: workProjectFiles.tokens,
        pages: workProjectFiles.pages,
        readable: sql<number>`${workProjectFiles.text} IS NOT NULL`,
        addedAt: workProjectFiles.addedAt,
      })
      .from(workProjectFiles)
      .innerJoin(files, eq(files.id, workProjectFiles.fileId))
      .where(eq(workProjectFiles.projectId, projectId))
      .orderBy(workProjectFiles.addedAt, sql`${workProjectFiles}.rowid`);
    return rows.map((row): ProjectFile => {
      const status: ProjectFileStatus = Number(row.readable) ? "ready" : "unreadable";
      return {
        fileId: row.fileId,
        name: row.name,
        mime: row.mime,
        size: row.size,
        tokens: row.tokens,
        pages: row.pages,
        status,
        addedAt: row.addedAt,
      };
    });
  }

  async fileTexts(projectId: string): Promise<ProjectFileText[]> {
    return this.db
      .select({
        fileId: workProjectFiles.fileId,
        name: files.name,
        text: workProjectFiles.text,
        tokens: workProjectFiles.tokens,
      })
      .from(workProjectFiles)
      .innerJoin(files, eq(files.id, workProjectFiles.fileId))
      .where(eq(workProjectFiles.projectId, projectId))
      .orderBy(workProjectFiles.addedAt, sql`${workProjectFiles}.rowid`);
  }

  async chats(projectId: string, limit = 50): Promise<ProjectChat[]> {
    const rows = await this.db
      .select({
        id: conversations.id,
        title: conversations.title,
        kind: conversations.kind,
        incognito: conversations.incognito,
        pinned: conversations.pinned,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .where(and(eq(conversations.projectId, projectId), isNull(conversations.deletedAt)))
      .orderBy(desc(conversations.pinned), desc(conversations.updatedAt))
      .limit(limit);
    const chats: ProjectChat[] = [];
    for (const row of rows) {
      const [latest] = await this.db
        .select({ partsJson: messages.partsJson })
        .from(messages)
        .where(and(eq(messages.conversationId, row.id), eq(messages.role, "assistant"), isNull(messages.stashKey)))
        .orderBy(desc(messages.seq))
        .limit(1);
      chats.push({
        ...row,
        kind: row.kind === "code" ? "code" : "chat",
        snippet: latest ? snippetOf(latest.partsJson) : "",
      });
    }
    return chats;
  }

  async forConversation(conversationId: string): Promise<Project | null> {
    const [row] = await this.db
      .select({ projectId: conversations.projectId })
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    return row?.projectId ? this.get(row.projectId) : null;
  }

  async findMovableChats(search: ChatSearch, limit: number): Promise<MovableChat[]> {
    const placeFilter =
      search.place === "outside_projects"
        ? isNull(conversations.projectId)
        : search.place === "in_project" && search.projectId
          ? eq(conversations.projectId, search.projectId)
          : undefined;
    return this.db
      .select({ id: conversations.id, title: conversations.title, projectId: conversations.projectId })
      .from(conversations)
      .where(
        and(
          eq(conversations.kind, "chat"),
          eq(conversations.incognito, false),
          isNull(conversations.deletedAt),
          placeFilter,
          search.words ? sql`${conversations.title} LIKE ${`%${escapeLike(search.words)}%`} ESCAPE '\\'` : undefined,
        ),
      )
      .orderBy(desc(conversations.updatedAt), desc(conversations.id))
      .limit(limit);
  }

  async movableChats(ids: string[]): Promise<MovableChat[]> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: conversations.id, title: conversations.title, projectId: conversations.projectId })
      .from(conversations)
      .where(
        and(
          inArray(conversations.id, ids),
          eq(conversations.kind, "chat"),
          eq(conversations.incognito, false),
          isNull(conversations.deletedAt),
        ),
      );
  }

  async moveChats(chats: MovableChat[], projectId: string | null): Promise<string[]> {
    const groups = new Map<string | null, string[]>();
    for (const chat of chats) groups.set(chat.projectId, [...(groups.get(chat.projectId) ?? []), chat.id]);
    const [first, ...rest] = [...groups].map(([from, ids]) =>
      this.db
        .update(conversations)
        .set({ projectId })
        .where(
          and(
            inArray(conversations.id, ids),
            from === null ? isNull(conversations.projectId) : eq(conversations.projectId, from),
            eq(conversations.kind, "chat"),
            eq(conversations.incognito, false),
            isNull(conversations.deletedAt),
          ),
        )
        .returning({ id: conversations.id }),
    );
    if (!first) return [];
    const results = await this.db.batch([first, ...rest]);
    const moved = results.flat().map((row) => row.id);
    if (projectId && moved.length > 0) await this.touch(projectId);
    return moved;
  }

  private async touch(projectId: string): Promise<void> {
    await this.db.update(workProjects).set({ updatedAt: nowIso() }).where(eq(workProjects.id, projectId));
  }
}

function snippetOf(partsJson: string): string {
  const parsed = StoredParts.safeParse(JSON.parse(partsJson));
  if (!parsed.success) return "";
  const text = parsed.data
    .map((part) => (part.type === "text" ? part.text : ""))
    .join(" ")
    .replace(/[#*_`>|[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text;
}

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    model: row.modelConnectionId && row.modelId ? { connectionId: row.modelConnectionId, modelId: row.modelId } : null,
    fallback:
      row.fallbackConnectionId && row.fallbackModelId
        ? { connectionId: row.fallbackConnectionId, modelId: row.fallbackModelId }
        : null,
    pinned: row.pinned,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
