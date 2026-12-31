import { desc, eq } from "drizzle-orm";
import type { Database } from "../../db/client.ts";
import { nowIso } from "../../ids.ts";
import type { CliSession, CliSessionStore } from "../../providers/types.ts";
import {
  codeCliSessions,
  codeFolders,
  codeProjectFolders,
  codeSessions,
  type CodeProjectFolderRow,
  type CodeSessionRow,
} from "./schema.ts";

export class CodeStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async insert(row: CodeSessionRow): Promise<void> {
    await this.db.insert(codeSessions).values(row);
  }

  async get(conversationId: string): Promise<CodeSessionRow | null> {
    const [row] = await this.db
      .select()
      .from(codeSessions)
      .where(eq(codeSessions.conversationId, conversationId))
      .limit(1);
    return row ?? null;
  }

  async list(limit: number): Promise<CodeSessionRow[]> {
    return this.db.select().from(codeSessions).orderBy(desc(codeSessions.updatedAt)).limit(limit);
  }

  async update(conversationId: string, patch: Partial<Omit<CodeSessionRow, "conversationId">>): Promise<void> {
    await this.db
      .update(codeSessions)
      .set({ ...patch, updatedAt: patch.updatedAt ?? nowIso() })
      .where(eq(codeSessions.conversationId, conversationId));
  }

  async remove(conversationId: string): Promise<void> {
    await this.db.delete(codeSessions).where(eq(codeSessions.conversationId, conversationId));
    await this.db.delete(codeCliSessions).where(eq(codeCliSessions.conversationId, conversationId));
  }

  async touchFolder(path: string, name: string): Promise<void> {
    const lastUsedAt = nowIso();
    await this.db
      .insert(codeFolders)
      .values({ path, name, lastUsedAt })
      .onConflictDoUpdate({ target: codeFolders.path, set: { lastUsedAt } });
  }

  async folders(): Promise<{ path: string; name: string; lastUsedAt: string }[]> {
    return this.db.select().from(codeFolders).orderBy(desc(codeFolders.lastUsedAt)).limit(50);
  }

  async removeFolder(path: string): Promise<void> {
    await this.db.delete(codeFolders).where(eq(codeFolders.path, path));
  }

  async projectFolder(projectId: string): Promise<CodeProjectFolderRow | null> {
    const [row] = await this.db
      .select()
      .from(codeProjectFolders)
      .where(eq(codeProjectFolders.projectId, projectId))
      .limit(1);
    return row ?? null;
  }

  async setProjectFolder(projectId: string, folderPath: string, startsChats: boolean): Promise<void> {
    const updatedAt = nowIso();
    await this.db
      .insert(codeProjectFolders)
      .values({ projectId, folderPath, startsChats, updatedAt })
      .onConflictDoUpdate({ target: codeProjectFolders.projectId, set: { folderPath, startsChats, updatedAt } });
  }

  async updateProjectFolder(projectId: string, startsChats: boolean): Promise<void> {
    await this.db
      .update(codeProjectFolders)
      .set({ startsChats, updatedAt: nowIso() })
      .where(eq(codeProjectFolders.projectId, projectId));
  }

  async removeProjectFolder(projectId: string): Promise<void> {
    await this.db.delete(codeProjectFolders).where(eq(codeProjectFolders.projectId, projectId));
  }

  cliSessions(): CliSessionStore {
    return {
      get: async (conversationId, connectionId): Promise<CliSession | null> => {
        const rows = await this.db
          .select()
          .from(codeCliSessions)
          .where(eq(codeCliSessions.conversationId, conversationId));
        const row = rows.find((candidate) => candidate.connectionId === connectionId);
        return row ? { sessionId: row.sessionId, seenSeq: row.seenSeq } : null;
      },
      save: async (conversationId, connectionId, session) => {
        await this.db
          .insert(codeCliSessions)
          .values({
            conversationId,
            connectionId,
            sessionId: session.sessionId,
            seenSeq: session.seenSeq,
            updatedAt: nowIso(),
          })
          .onConflictDoUpdate({
            target: [codeCliSessions.conversationId, codeCliSessions.connectionId],
            set: { sessionId: session.sessionId, seenSeq: session.seenSeq, updatedAt: nowIso() },
          });
      },
    };
  }
}
