import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  ArtifactKind,
  type ArtifactAuthor,
  type ArtifactDraft,
  type ArtifactListQuery,
  type ArtifactSummary,
  type ArtifactVersion,
  type ArtifactVersionInfo,
} from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { conversations } from "../../../db/schema.ts";
import { newId, nowIso } from "../../../ids.ts";
import { workArtifactData, workArtifactDrafts, workArtifacts, workArtifactVersions } from "../schema.ts";

type ArtifactRow = typeof workArtifacts.$inferSelect;

export type CommitDraftResult =
  { ok: true; artifact: ArtifactSummary } | { ok: false; reason: "no_draft" | "version_conflict" | "not_found" };

function authorColumns(author: ArtifactAuthor | null | undefined): {
  authorType: string | null;
  authorModel: string | null;
} {
  if (!author) return { authorType: null, authorModel: null };
  return author.type === "ai"
    ? { authorType: "ai", authorModel: author.model }
    : { authorType: "person", authorModel: null };
}

function authorOf(row: { authorType: string | null; authorModel: string | null }): ArtifactAuthor | null {
  if (row.authorType === "person") return { type: "person" };
  if (row.authorType === "ai" && row.authorModel) return { type: "ai", model: row.authorModel };
  return null;
}

export class ArtifactRepository {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async create(input: {
    conversationId: string | null;
    projectId: string | null;
    title: string;
    kind: ArtifactKind;
    language: string | null;
    content: string;
    fileId?: string | null;
    author?: ArtifactAuthor | null;
  }): Promise<ArtifactSummary> {
    const now = nowIso();
    const id = newId("art");
    await this.db.insert(workArtifacts).values({
      id,
      conversationId: input.conversationId,
      projectId: input.projectId,
      title: input.title,
      kind: input.kind,
      language: input.language,
      latestVersion: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    await this.db.insert(workArtifactVersions).values({
      artifactId: id,
      version: 1,
      content: input.content,
      fileId: input.fileId ?? null,
      ...authorColumns(input.author),
      createdAt: now,
    });
    const created = await this.get(id);
    if (!created) throw new Error("artifact_missing");
    return created;
  }

  async addVersion(
    id: string,
    input: {
      content: string;
      title?: string;
      fileId?: string | null;
      author?: ArtifactAuthor | null;
      afterVersion?: number;
    },
  ): Promise<ArtifactSummary | null> {
    const current = await this.get(id);
    if (!current) return null;
    if (input.afterVersion !== undefined && current.latestVersion !== input.afterVersion) return null;
    const version = current.latestVersion + 1;
    const now = nowIso();
    await this.db.insert(workArtifactVersions).values({
      artifactId: id,
      version,
      content: input.content,
      fileId: input.fileId ?? null,
      ...authorColumns(input.author),
      createdAt: now,
    });
    await this.db
      .update(workArtifacts)
      .set({ latestVersion: version, updatedAt: now, ...(input.title ? { title: input.title } : {}) })
      .where(eq(workArtifacts.id, id));
    return this.get(id);
  }

  async get(id: string): Promise<ArtifactSummary | null> {
    const [row] = await this.db
      .select({ artifact: workArtifacts, conversationTitle: conversations.title })
      .from(workArtifacts)
      .leftJoin(conversations, eq(conversations.id, workArtifacts.conversationId))
      .where(and(eq(workArtifacts.id, id), isNull(workArtifacts.deletedAt)));
    return row ? toSummary(row.artifact, row.conversationTitle) : null;
  }

  async list(query: ArtifactListQuery): Promise<ArtifactSummary[]> {
    const filters = [isNull(workArtifacts.deletedAt)];
    if (query.conversationId) filters.push(eq(workArtifacts.conversationId, query.conversationId));
    if (query.projectId) filters.push(eq(workArtifacts.projectId, query.projectId));
    if (query.kind) filters.push(eq(workArtifacts.kind, query.kind));
    if (query.search) {
      const pattern = `%${query.search.replace(/[%_\\]/g, (match) => `\\${match}`)}%`;
      const matches = or(
        sql`${workArtifacts.title} LIKE ${pattern} ESCAPE '\\'`,
        sql`${conversations.title} LIKE ${pattern} ESCAPE '\\'`,
      );
      if (matches) filters.push(matches);
    }
    const rows = await this.db
      .select({ artifact: workArtifacts, conversationTitle: conversations.title })
      .from(workArtifacts)
      .leftJoin(conversations, eq(conversations.id, workArtifacts.conversationId))
      .where(and(...filters))
      .orderBy(desc(workArtifacts.updatedAt))
      .limit(query.limit);
    return rows.map((row) => toSummary(row.artifact, row.conversationTitle));
  }

  async fileIds(): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ fileId: workArtifactVersions.fileId })
      .from(workArtifactVersions)
      .where(isNotNull(workArtifactVersions.fileId));
    return rows.map((row) => row.fileId).filter((fileId): fileId is string => fileId !== null);
  }

  async versions(id: string): Promise<ArtifactVersionInfo[]> {
    const rows = await this.db
      .select({
        version: workArtifactVersions.version,
        size: sql<number>`length(${workArtifactVersions.content})`,
        authorType: workArtifactVersions.authorType,
        authorModel: workArtifactVersions.authorModel,
        createdAt: workArtifactVersions.createdAt,
      })
      .from(workArtifactVersions)
      .where(eq(workArtifactVersions.artifactId, id))
      .orderBy(desc(workArtifactVersions.version));
    return rows.map((row) => ({
      version: row.version,
      size: Number(row.size),
      author: authorOf(row),
      createdAt: row.createdAt,
    }));
  }

  async version(id: string, version: number): Promise<ArtifactVersion | null> {
    const [row] = await this.db
      .select()
      .from(workArtifactVersions)
      .where(and(eq(workArtifactVersions.artifactId, id), eq(workArtifactVersions.version, version)));
    return row
      ? {
          artifactId: row.artifactId,
          version: row.version,
          content: row.content,
          fileId: row.fileId,
          author: authorOf(row),
          createdAt: row.createdAt,
        }
      : null;
  }

  async draft(id: string): Promise<ArtifactDraft | null> {
    const [row] = await this.db.select().from(workArtifactDrafts).where(eq(workArtifactDrafts.artifactId, id));
    return row ? { baseVersion: row.baseVersion, content: row.content, updatedAt: row.updatedAt } : null;
  }

  async saveDraft(id: string, input: { baseVersion: number; content: string }): Promise<ArtifactDraft> {
    const updatedAt = nowIso();
    await this.db
      .insert(workArtifactDrafts)
      .values({ artifactId: id, baseVersion: input.baseVersion, content: input.content, updatedAt })
      .onConflictDoUpdate({
        target: workArtifactDrafts.artifactId,
        set: { baseVersion: input.baseVersion, content: input.content, updatedAt },
      });
    return { baseVersion: input.baseVersion, content: input.content, updatedAt };
  }

  async discardDraft(id: string): Promise<void> {
    await this.db.delete(workArtifactDrafts).where(eq(workArtifactDrafts.artifactId, id));
  }

  async commitDraft(id: string): Promise<CommitDraftResult> {
    const artifact = await this.get(id);
    if (!artifact) return { ok: false, reason: "not_found" };
    const pending = await this.draft(id);
    if (!pending) return { ok: false, reason: "no_draft" };
    if (pending.baseVersion !== artifact.latestVersion) return { ok: false, reason: "version_conflict" };
    const current = await this.version(id, artifact.latestVersion);
    await this.discardDraft(id);
    if (current?.content === pending.content) return { ok: true, artifact };
    const updated = await this.addVersion(id, { content: pending.content, author: { type: "person" } });
    return updated ? { ok: true, artifact: updated } : { ok: false, reason: "not_found" };
  }

  async commitDrafts(conversationId: string): Promise<void> {
    const rows = await this.db
      .select({ id: workArtifacts.id })
      .from(workArtifacts)
      .innerJoin(workArtifactDrafts, eq(workArtifactDrafts.artifactId, workArtifacts.id))
      .where(and(eq(workArtifacts.conversationId, conversationId), isNull(workArtifacts.deletedAt)));
    for (const row of rows) await this.commitDraft(row.id);
  }

  async rename(id: string, title: string): Promise<ArtifactSummary | null> {
    await this.db
      .update(workArtifacts)
      .set({ title, updatedAt: nowIso() })
      .where(and(eq(workArtifacts.id, id), isNull(workArtifacts.deletedAt)));
    return this.get(id);
  }

  async setProject(id: string, projectId: string | null): Promise<void> {
    await this.db
      .update(workArtifacts)
      .set({ projectId, updatedAt: nowIso() })
      .where(and(eq(workArtifacts.id, id), isNull(workArtifacts.deletedAt)));
  }

  async remove(id: string): Promise<void> {
    await this.db.update(workArtifacts).set({ deletedAt: nowIso() }).where(eq(workArtifacts.id, id));
    await this.discardDraft(id);
    await this.db.delete(workArtifactData).where(eq(workArtifactData.artifactId, id));
  }
}

function toSummary(row: ArtifactRow, conversationTitle: string | null): ArtifactSummary {
  const kind = ArtifactKind.safeParse(row.kind);
  return {
    id: row.id,
    title: row.title,
    kind: kind.success ? kind.data : "code",
    language: row.language,
    conversationId: row.conversationId,
    conversationTitle,
    projectId: row.projectId,
    latestVersion: row.latestVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
