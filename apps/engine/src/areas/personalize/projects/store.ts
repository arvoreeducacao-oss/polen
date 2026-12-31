import { eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { ProjectMemoryMode } from "@polen/shared";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { Database } from "../../../db/client.ts";
import { nowIso } from "../../../ids.ts";
import type { ProjectScope, ProjectScopeLookup } from "../project-scope.ts";

export const projectPersonalization = sqliteTable("project_personalization", {
  projectId: text("project_id").primaryKey(),
  connectorIdsJson: text("connector_ids_json"),
  memoryScope: text("memory_scope").$type<ProjectMemoryMode>().notNull(),
  updatedAt: text("updated_at").notNull(),
});

type ProjectRow = typeof projectPersonalization.$inferSelect;

const ConnectorIds = z.array(z.string());

function toScope(projectId: string, row: ProjectRow | undefined): ProjectScope {
  if (!row) return { projectId, connectorIds: null, memoryScope: "shared" };
  let connectorIds: string[] | null = null;
  if (row.connectorIdsJson) {
    try {
      const parsed = ConnectorIds.safeParse(JSON.parse(row.connectorIdsJson));
      connectorIds = parsed.success ? parsed.data : null;
    } catch {
      connectorIds = null;
    }
  }
  const scope = ProjectMemoryMode.safeParse(row.memoryScope);
  return { projectId, connectorIds, memoryScope: scope.success ? scope.data : "shared" };
}

export class ProjectSettingsStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async get(projectId: string): Promise<ProjectScope> {
    const rows = await this.db
      .select()
      .from(projectPersonalization)
      .where(eq(projectPersonalization.projectId, projectId))
      .limit(1);
    return toScope(projectId, rows[0]);
  }

  async setConnectors(projectId: string, connectorIds: string[] | null): Promise<ProjectScope> {
    const current = await this.get(projectId);
    await this.save({ ...current, connectorIds: connectorIds ? [...new Set(connectorIds)] : null });
    return this.get(projectId);
  }

  async setMemoryScope(projectId: string, memoryScope: ProjectMemoryMode): Promise<ProjectScope> {
    const current = await this.get(projectId);
    await this.save({ ...current, memoryScope });
    return this.get(projectId);
  }

  async forgetConnector(connectorId: string): Promise<void> {
    const rows = await this.db.select().from(projectPersonalization);
    for (const row of rows) {
      const scope = toScope(row.projectId, row);
      if (!scope.connectorIds?.includes(connectorId)) continue;
      await this.save({ ...scope, connectorIds: scope.connectorIds.filter((id) => id !== connectorId) });
    }
  }

  lookup(repository: ChatRepository): ProjectScopeLookup {
    return async (conversationId) => {
      const conversation = await repository.getConversation(conversationId);
      return conversation?.projectId ? this.get(conversation.projectId) : null;
    };
  }

  private async save(scope: ProjectScope): Promise<void> {
    const values = {
      connectorIdsJson: scope.connectorIds === null ? null : JSON.stringify(scope.connectorIds),
      memoryScope: scope.memoryScope,
      updatedAt: nowIso(),
    };
    await this.db
      .insert(projectPersonalization)
      .values({ projectId: scope.projectId, ...values })
      .onConflictDoUpdate({ target: projectPersonalization.projectId, set: values });
  }
}
