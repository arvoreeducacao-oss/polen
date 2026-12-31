import { basename } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";
import {
  MessagePart,
  Usage,
  type SyncDataOf,
  type SyncEntity,
  type SyncOrigin,
  type SyncRecord,
  type SyncRecordOf,
} from "@polen/shared";
import { codeSessions } from "../code/schema.ts";
import type { Database } from "../../db/client.ts";
import { conversations, files, messageVersions, messages } from "../../db/schema.ts";
import {
  workArtifactData,
  workArtifacts,
  workArtifactVersions,
  workProjectFiles,
  workProjects,
  workResearchRuns,
} from "../work/schema.ts";
import { syncPlaces } from "./schema.ts";

export const maxToolSummaryChars = 300;

type FileRow = typeof files.$inferSelect;

export type SyncRecordsOptions = {
  digestOf: (file: FileRow) => Promise<string | null>;
  storagePathFor: (fileId: string) => string;
};

type Write = BatchItem<"sqlite">;

export type SyncKey = { entity: SyncEntity; id: string };

export async function writeAll(db: Database, writes: readonly Write[]): Promise<void> {
  const [first, ...rest] = writes;
  if (!first) return;
  await db.batch([first, ...rest]);
}

const insertionOrder = sql`rowid`;

const StoredParts = z.array(MessagePart);
const StoredKeys = z.array(z.string());
const Feedback = z.enum(["up", "down"]);

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function splitPair(id: string): [string, string] | null {
  const at = id.indexOf(":");
  if (at <= 0 || at === id.length - 1) return null;
  return [id.slice(0, at), id.slice(at + 1)];
}

export function sharedParts(parts: MessagePart[]): MessagePart[] {
  return parts.map((part) => {
    if (part.type !== "tool") return part;
    const firstLine = (part.output ?? "").split("\n", 1)[0]?.trim() ?? "";
    return {
      ...part,
      input: null,
      output: firstLine ? firstLine.slice(0, maxToolSummaryChars) : null,
    };
  });
}

function live<E extends SyncEntity>(entity: E, id: string, data: SyncDataOf<E>): SyncRecordOf<E> {
  return { entity, id, deleted: false, data };
}

function gone<E extends SyncEntity>(entity: E, id: string): SyncRecordOf<E> {
  return { entity, id, deleted: true };
}

export class SyncRecords {
  private readonly db: Database;
  private readonly options: SyncRecordsOptions;

  constructor(db: Database, options: SyncRecordsOptions) {
    this.db = db;
    this.options = options;
  }

  private async anonymous(conversationId: string | null): Promise<boolean> {
    if (!conversationId) return false;
    const row = await this.db.query.conversations.findFirst({
      columns: { incognito: true },
      where: eq(conversations.id, conversationId),
    });
    return row?.incognito ?? false;
  }

  async sharedKeys(): Promise<SyncKey[]> {
    const keys = (entity: SyncEntity, ids: { id: string }[]): SyncKey[] => ids.map(({ id }) => ({ entity, id }));
    const projects = await this.db.select({ id: workProjects.id }).from(workProjects).orderBy(insertionOrder);
    const chats = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.incognito, false))
      .orderBy(insertionOrder);
    const messageRows = await this.db.select({ id: messages.id }).from(messages).orderBy(insertionOrder);
    const versionRows = await this.db.select({ id: messageVersions.id }).from(messageVersions).orderBy(insertionOrder);
    const fileRows = await this.db.select({ id: files.id }).from(files).orderBy(insertionOrder);
    const artifacts = await this.db.select({ id: workArtifacts.id }).from(workArtifacts).orderBy(insertionOrder);
    const artifactVersions = await this.db
      .select({ id: sql<string>`${workArtifactVersions.artifactId} || ':' || ${workArtifactVersions.version}` })
      .from(workArtifactVersions)
      .orderBy(insertionOrder);
    const projectFiles = await this.db
      .select({ id: sql<string>`${workProjectFiles.projectId} || ':' || ${workProjectFiles.fileId}` })
      .from(workProjectFiles)
      .orderBy(insertionOrder);
    const sessions = await this.db
      .select({ id: codeSessions.conversationId })
      .from(codeSessions)
      .orderBy(insertionOrder);
    const places = await this.db.select({ id: syncPlaces.conversationId }).from(syncPlaces).orderBy(insertionOrder);
    const sessionIds = new Set(sessions.map(({ id }) => id));
    const research = await this.db.select({ id: workResearchRuns.id }).from(workResearchRuns).orderBy(insertionOrder);
    return [
      ...keys("project", projects),
      ...keys("conversation", chats),
      ...keys("message", messageRows),
      ...keys("message_version", versionRows),
      ...keys("file", fileRows),
      ...keys("artifact", artifacts),
      ...keys("artifact_version", artifactVersions),
      ...keys("project_file", projectFiles),
      ...keys("code_session", sessions),
      ...keys(
        "code_session",
        places.filter(({ id }) => !sessionIds.has(id)),
      ),
      ...keys("research_run", research),
    ];
  }

  async read(entity: SyncEntity, id: string): Promise<SyncRecord | null> {
    switch (entity) {
      case "conversation":
        return this.readConversation(id);
      case "message":
        return this.readMessage(id);
      case "message_version":
        return this.readMessageVersion(id);
      case "file":
        return this.readFile(id);
      case "artifact":
        return this.readArtifact(id);
      case "artifact_version":
        return this.readArtifactVersion(id);
      case "project":
        return this.readProject(id);
      case "project_file":
        return this.readProjectFile(id);
      case "code_session":
        return this.readCodeSession(id);
      case "research_run":
        return this.readResearchRun(id);
    }
  }

  private async readConversation(id: string): Promise<SyncRecord | null> {
    const row = await this.db.query.conversations.findFirst({ where: eq(conversations.id, id) });
    if (!row) return gone("conversation", id);
    if (row.incognito) return null;
    return live("conversation", id, {
      title: row.title,
      kind: row.kind === "code" ? "code" : "chat",
      projectId: row.projectId,
      pinned: row.pinned,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt,
    });
  }

  private async readMessage(id: string): Promise<SyncRecord | null> {
    const row = await this.db.query.messages.findFirst({ where: eq(messages.id, id) });
    if (!row) return gone("message", id);
    if (await this.anonymous(row.conversationId)) return null;
    const parts = StoredParts.safeParse(parseJson(row.partsJson));
    const usage = Usage.safeParse(parseJson(row.usageJson));
    const feedback = Feedback.safeParse(row.feedback);
    return live("message", id, {
      conversationId: row.conversationId,
      seq: row.seq,
      role: row.role === "assistant" ? "assistant" : "user",
      parts: parts.success ? sharedParts(parts.data) : [],
      modelLabel: row.modelLabel,
      connectionLabel: row.connectionLabel,
      status: row.status === "streaming" || row.status === "error" || row.status === "stopped" ? row.status : "done",
      errorCode: row.errorCode,
      usage: usage.success ? usage.data : null,
      compareGroup: row.compareGroup,
      chosen: row.chosen,
      feedback: feedback.success ? feedback.data : null,
      stashKey: row.stashKey,
      createdAt: row.createdAt,
    });
  }

  private async readMessageVersion(id: string): Promise<SyncRecord | null> {
    const row = await this.db.query.messageVersions.findFirst({ where: eq(messageVersions.id, id) });
    if (!row) return gone("message_version", id);
    if (await this.anonymous(row.conversationId)) return null;
    const keys = StoredKeys.safeParse(parseJson(row.keysJson));
    return live("message_version", id, {
      conversationId: row.conversationId,
      anchorSeq: row.anchorSeq,
      anchorRole: row.anchorRole === "assistant" ? "assistant" : "user",
      keys: keys.success ? keys.data : [],
      active: row.active,
      stashKey: row.stashKey,
      createdAt: row.createdAt,
    });
  }

  private async readFile(id: string): Promise<SyncRecord | null> {
    const row = await this.db.query.files.findFirst({ where: eq(files.id, id) });
    if (!row) return gone("file", id);
    if (row.origin === "skill" || (await this.anonymous(row.conversationId))) return null;
    const sha256 = await this.options.digestOf(row);
    if (!sha256) return null;
    return live("file", id, {
      name: row.name,
      mime: row.mime,
      size: row.size,
      sha256,
      conversationId: row.conversationId,
      origin: row.origin === "generated" ? "generated" : "uploaded",
      createdAt: row.createdAt,
    });
  }

  private async readArtifact(id: string): Promise<SyncRecord | null> {
    const [row] = await this.db.select().from(workArtifacts).where(eq(workArtifacts.id, id)).limit(1);
    if (!row) return gone("artifact", id);
    if (await this.anonymous(row.conversationId)) return null;
    return live("artifact", id, {
      conversationId: row.conversationId,
      projectId: row.projectId,
      title: row.title,
      kind: row.kind,
      language: row.language,
      latestVersion: row.latestVersion,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt,
    });
  }

  private async readArtifactVersion(id: string): Promise<SyncRecord | null> {
    const pair = splitPair(id);
    const version = pair ? Number(pair[1]) : Number.NaN;
    if (!pair || !Number.isInteger(version)) return null;
    const [row] = await this.db
      .select()
      .from(workArtifactVersions)
      .where(and(eq(workArtifactVersions.artifactId, pair[0]), eq(workArtifactVersions.version, version)))
      .limit(1);
    if (!row) return gone("artifact_version", id);
    const [artifact] = await this.db
      .select({ conversationId: workArtifacts.conversationId })
      .from(workArtifacts)
      .where(eq(workArtifacts.id, row.artifactId))
      .limit(1);
    if (await this.anonymous(artifact?.conversationId ?? null)) return null;
    return live("artifact_version", id, {
      artifactId: row.artifactId,
      version: row.version,
      content: row.content,
      fileId: row.fileId,
      authorType: row.authorType,
      authorModel: row.authorModel,
      createdAt: row.createdAt,
    });
  }

  private async readProject(id: string): Promise<SyncRecord | null> {
    const [row] = await this.db.select().from(workProjects).where(eq(workProjects.id, id)).limit(1);
    if (!row) return gone("project", id);
    return live("project", id, {
      name: row.name,
      description: row.description,
      instructions: row.instructions,
      memoryScope: row.memoryScope,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt,
    });
  }

  private async readProjectFile(id: string): Promise<SyncRecord | null> {
    const pair = splitPair(id);
    if (!pair) return null;
    const [row] = await this.db
      .select()
      .from(workProjectFiles)
      .where(and(eq(workProjectFiles.projectId, pair[0]), eq(workProjectFiles.fileId, pair[1])))
      .limit(1);
    if (!row) return gone("project_file", id);
    return live("project_file", id, {
      projectId: row.projectId,
      fileId: row.fileId,
      text: row.text,
      tokens: row.tokens,
      pages: row.pages,
      addedAt: row.addedAt,
    });
  }

  private async readCodeSession(id: string): Promise<SyncRecord | null> {
    if (await this.anonymous(id)) return null;
    const [session] = await this.db.select().from(codeSessions).where(eq(codeSessions.conversationId, id)).limit(1);
    if (session) {
      return live("code_session", id, {
        folderName: basename(session.folderPath) || session.folderPath,
        repoUrl: null,
        isGit: session.isGit,
        branch: session.branch,
        prNumber: session.prNumber,
        prUrl: session.prUrl,
        updatedAt: session.updatedAt,
      });
    }
    const [place] = await this.db.select().from(syncPlaces).where(eq(syncPlaces.conversationId, id)).limit(1);
    if (!place) return gone("code_session", id);
    return live("code_session", id, {
      folderName: place.folderName,
      repoUrl: place.repoUrl,
      isGit: place.isGit,
      branch: place.branch,
      prNumber: place.prNumber,
      prUrl: place.prUrl,
      updatedAt: place.updatedAt,
    });
  }

  private async readResearchRun(id: string): Promise<SyncRecord | null> {
    const [row] = await this.db.select().from(workResearchRuns).where(eq(workResearchRuns.id, id)).limit(1);
    if (!row) return gone("research_run", id);
    if (await this.anonymous(row.conversationId)) return null;
    return live("research_run", id, {
      conversationId: row.conversationId,
      messageId: row.messageId,
      steps: parseJson(row.stepsJson),
      sources: parseJson(row.sourcesJson),
      wrapUp: row.wrapUp,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  writes(record: SyncRecord, origin: SyncOrigin): Write[] {
    if (record.deleted) return this.deletion(record.entity, record.id);
    switch (record.entity) {
      case "conversation":
        return this.writeConversation(record.id, record.data);
      case "message":
        return this.writeMessage(record.id, record.data);
      case "message_version":
        return this.writeMessageVersion(record.id, record.data);
      case "file":
        return this.writeFile(record.id, record.data);
      case "artifact":
        return this.writeArtifact(record.id, record.data);
      case "artifact_version":
        return this.writeArtifactVersion(record.data);
      case "project":
        return this.writeProject(record.id, record.data);
      case "project_file":
        return this.writeProjectFile(record.data);
      case "code_session":
        return this.writePlace(record.id, record.data, origin);
      case "research_run":
        return this.writeResearchRun(record.id, record.data);
    }
  }

  private deletion(entity: SyncEntity, id: string): Write[] {
    const pair = splitPair(id);
    switch (entity) {
      case "conversation":
        return [this.db.delete(conversations).where(eq(conversations.id, id))];
      case "message":
        return [this.db.delete(messages).where(eq(messages.id, id))];
      case "message_version":
        return [this.db.delete(messageVersions).where(eq(messageVersions.id, id))];
      case "file":
        return [this.db.delete(files).where(eq(files.id, id))];
      case "artifact":
        return [
          this.db.delete(workArtifacts).where(eq(workArtifacts.id, id)),
          this.db.delete(workArtifactData).where(eq(workArtifactData.artifactId, id)),
        ];
      case "artifact_version":
        return pair && Number.isInteger(Number(pair[1]))
          ? [
              this.db
                .delete(workArtifactVersions)
                .where(
                  and(eq(workArtifactVersions.artifactId, pair[0]), eq(workArtifactVersions.version, Number(pair[1]))),
                ),
            ]
          : [];
      case "project":
        return [this.db.delete(workProjects).where(eq(workProjects.id, id))];
      case "project_file":
        return pair
          ? [
              this.db
                .delete(workProjectFiles)
                .where(and(eq(workProjectFiles.projectId, pair[0]), eq(workProjectFiles.fileId, pair[1]))),
            ]
          : [];
      case "code_session":
        return [this.db.delete(syncPlaces).where(eq(syncPlaces.conversationId, id))];
      case "research_run":
        return [this.db.delete(workResearchRuns).where(eq(workResearchRuns.id, id))];
    }
  }

  private writeConversation(id: string, data: SyncDataOf<"conversation">): Write[] {
    return [
      this.db
        .insert(conversations)
        .values({ id, ...data, incognito: false })
        .onConflictDoUpdate({ target: conversations.id, set: data }),
    ];
  }

  private writeMessage(id: string, data: SyncDataOf<"message">): Write[] {
    const shared = {
      conversationId: data.conversationId,
      seq: data.seq,
      role: data.role,
      partsJson: JSON.stringify(data.parts),
      modelLabel: data.modelLabel,
      connectionLabel: data.connectionLabel,
      status: data.status,
      errorCode: data.errorCode,
      usageJson: data.usage ? JSON.stringify(data.usage) : null,
      compareGroup: data.compareGroup,
      chosen: data.chosen,
      feedback: data.feedback,
      stashKey: data.stashKey,
      createdAt: data.createdAt,
    };
    return [
      this.db
        .insert(messages)
        .values({ id, ...shared, roundsJson: null, modelConnectionId: null, modelId: null })
        .onConflictDoUpdate({ target: messages.id, set: shared }),
    ];
  }

  private writeMessageVersion(id: string, data: SyncDataOf<"message_version">): Write[] {
    const shared = {
      conversationId: data.conversationId,
      anchorSeq: data.anchorSeq,
      anchorRole: data.anchorRole,
      keysJson: JSON.stringify(data.keys),
      active: data.active,
      stashKey: data.stashKey,
      createdAt: data.createdAt,
    };
    return [
      this.db
        .insert(messageVersions)
        .values({ id, ...shared })
        .onConflictDoUpdate({ target: messageVersions.id, set: shared }),
    ];
  }

  private writeFile(id: string, data: SyncDataOf<"file">): Write[] {
    const shared = {
      name: data.name,
      mime: data.mime,
      size: data.size,
      conversationId: data.conversationId,
      origin: data.origin,
      createdAt: data.createdAt,
    };
    return [
      this.db
        .insert(files)
        .values({ id, ...shared, storagePath: this.options.storagePathFor(id) })
        .onConflictDoUpdate({ target: files.id, set: shared }),
    ];
  }

  private writeArtifact(id: string, data: SyncDataOf<"artifact">): Write[] {
    return [
      this.db
        .insert(workArtifacts)
        .values({ id, ...data })
        .onConflictDoUpdate({ target: workArtifacts.id, set: data }),
    ];
  }

  private writeArtifactVersion(data: SyncDataOf<"artifact_version">): Write[] {
    const { artifactId: _artifactId, version: _version, ...rest } = data;
    return [
      this.db
        .insert(workArtifactVersions)
        .values(data)
        .onConflictDoUpdate({ target: [workArtifactVersions.artifactId, workArtifactVersions.version], set: rest }),
    ];
  }

  private writeProject(id: string, data: SyncDataOf<"project">): Write[] {
    return [
      this.db
        .insert(workProjects)
        .values({ id, ...data })
        .onConflictDoUpdate({ target: workProjects.id, set: data }),
    ];
  }

  private writeProjectFile(data: SyncDataOf<"project_file">): Write[] {
    const { projectId: _projectId, fileId: _fileId, ...rest } = data;
    return [
      this.db
        .insert(workProjectFiles)
        .values(data)
        .onConflictDoUpdate({ target: [workProjectFiles.projectId, workProjectFiles.fileId], set: rest }),
    ];
  }

  private writePlace(id: string, data: SyncDataOf<"code_session">, origin: SyncOrigin): Write[] {
    const place = { origin, ...data };
    return [
      this.db
        .insert(syncPlaces)
        .values({ conversationId: id, ...place })
        .onConflictDoUpdate({ target: syncPlaces.conversationId, set: place }),
    ];
  }

  private writeResearchRun(id: string, data: SyncDataOf<"research_run">): Write[] {
    const shared = {
      conversationId: data.conversationId,
      messageId: data.messageId,
      stepsJson: JSON.stringify(data.steps ?? []),
      sourcesJson: JSON.stringify(data.sources ?? []),
      wrapUp: data.wrapUp,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
    };
    return [
      this.db
        .insert(workResearchRuns)
        .values({ id, ...shared })
        .onConflictDoUpdate({ target: workResearchRuns.id, set: shared }),
    ];
  }
}
