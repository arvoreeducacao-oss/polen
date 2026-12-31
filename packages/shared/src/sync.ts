import { z } from "zod";
import { ConversationKind, MessagePart, MessageRole, MessageStatus, Usage } from "./chat.ts";

export const syncProtocolVersion = 1;
export const maxSyncRecordBytes = 12 * 1024 * 1024;
export const maxSyncBatchBytes = 16 * 1024 * 1024;
export const maxSyncRecordsPerBatch = 500;

export const SyncEntity = z.enum([
  "conversation",
  "message",
  "message_version",
  "file",
  "artifact",
  "artifact_version",
  "project",
  "project_file",
  "code_session",
  "research_run",
]);
export type SyncEntity = z.infer<typeof SyncEntity>;

export const cloudOrigin = "cloud";
export const SyncOrigin = z.union([z.literal(cloudOrigin), z.string().regex(/^dev_[0-9a-z]{16}$/)]);
export type SyncOrigin = z.infer<typeof SyncOrigin>;

const RecordId = z.string().regex(/^[A-Za-z0-9_:.-]{1,200}$/);
const Instant = z.string().min(1).max(40);
const Sha256 = z.string().regex(/^[a-f0-9]{64}$/);

export const SyncConversationData = z
  .object({
    title: z.string().max(1000),
    kind: ConversationKind,
    projectId: RecordId.nullable(),
    pinned: z.boolean(),
    archivedAt: Instant.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
    deletedAt: Instant.nullable(),
  })
  .strict();
export type SyncConversationData = z.infer<typeof SyncConversationData>;

export const SyncMessageData = z
  .object({
    conversationId: RecordId,
    seq: z.number().int().nonnegative(),
    role: MessageRole,
    parts: z.array(MessagePart),
    modelLabel: z.string().max(200).nullable(),
    connectionLabel: z.string().max(200).nullable(),
    status: MessageStatus,
    errorCode: z.string().max(100).nullable(),
    usage: Usage.nullable(),
    compareGroup: z.string().max(100).nullable(),
    chosen: z.boolean().nullable(),
    feedback: z.enum(["up", "down"]).nullable(),
    stashKey: z.string().max(100).nullable(),
    createdAt: Instant,
  })
  .strict();
export type SyncMessageData = z.infer<typeof SyncMessageData>;

export const SyncMessageVersionData = z
  .object({
    conversationId: RecordId,
    anchorSeq: z.number().int().nonnegative(),
    anchorRole: MessageRole,
    keys: z.array(z.string().max(100)).max(1000),
    active: z.number().int().nonnegative(),
    stashKey: z.string().max(100).nullable(),
    createdAt: Instant,
  })
  .strict();
export type SyncMessageVersionData = z.infer<typeof SyncMessageVersionData>;

export const SyncFileData = z
  .object({
    name: z.string().min(1).max(500),
    mime: z.string().min(1).max(200),
    size: z.number().int().nonnegative(),
    sha256: Sha256,
    conversationId: RecordId.nullable(),
    origin: z.enum(["uploaded", "generated"]),
    createdAt: Instant,
  })
  .strict();
export type SyncFileData = z.infer<typeof SyncFileData>;

export const SyncArtifactData = z
  .object({
    conversationId: RecordId.nullable(),
    projectId: RecordId.nullable(),
    title: z.string().max(1000),
    kind: z.string().min(1).max(50),
    language: z.string().max(50).nullable(),
    latestVersion: z.number().int().nonnegative(),
    createdAt: Instant,
    updatedAt: Instant,
    deletedAt: Instant.nullable(),
  })
  .strict();
export type SyncArtifactData = z.infer<typeof SyncArtifactData>;

export const SyncArtifactVersionData = z
  .object({
    artifactId: RecordId,
    version: z.number().int().positive(),
    content: z.string(),
    fileId: RecordId.nullable(),
    authorType: z.string().max(20).nullable(),
    authorModel: z.string().max(200).nullable(),
    createdAt: Instant,
  })
  .strict();
export type SyncArtifactVersionData = z.infer<typeof SyncArtifactVersionData>;

export const SyncProjectData = z
  .object({
    name: z.string().max(500),
    description: z.string().max(20_000),
    instructions: z.string().max(200_000),
    memoryScope: z.string().min(1).max(50),
    createdAt: Instant,
    updatedAt: Instant,
    deletedAt: Instant.nullable(),
  })
  .strict();
export type SyncProjectData = z.infer<typeof SyncProjectData>;

export const SyncProjectFileData = z
  .object({
    projectId: RecordId,
    fileId: RecordId,
    text: z.string().nullable(),
    tokens: z.number().int().nonnegative(),
    pages: z.number().int().nonnegative().nullable(),
    addedAt: Instant,
  })
  .strict();
export type SyncProjectFileData = z.infer<typeof SyncProjectFileData>;

export const SyncCodeSessionData = z
  .object({
    folderName: z.string().min(1).max(300),
    repoUrl: z.string().max(500).nullable(),
    isGit: z.boolean(),
    branch: z.string().max(300).nullable(),
    prNumber: z.number().int().positive().nullable(),
    prUrl: z.string().max(500).nullable(),
    updatedAt: Instant,
  })
  .strict();
export type SyncCodeSessionData = z.infer<typeof SyncCodeSessionData>;

export const SyncResearchRunData = z
  .object({
    conversationId: RecordId,
    messageId: RecordId,
    steps: z.unknown(),
    sources: z.unknown(),
    wrapUp: z.boolean(),
    createdAt: Instant,
    updatedAt: Instant,
  })
  .strict();
export type SyncResearchRunData = z.infer<typeof SyncResearchRunData>;

export const syncDataSchemas = {
  conversation: SyncConversationData,
  message: SyncMessageData,
  message_version: SyncMessageVersionData,
  file: SyncFileData,
  artifact: SyncArtifactData,
  artifact_version: SyncArtifactVersionData,
  project: SyncProjectData,
  project_file: SyncProjectFileData,
  code_session: SyncCodeSessionData,
  research_run: SyncResearchRunData,
} satisfies Record<SyncEntity, z.ZodType>;

export type SyncDataOf<E extends SyncEntity> = z.infer<(typeof syncDataSchemas)[E]>;

export type SyncRecordOf<E extends SyncEntity> =
  { entity: E; id: string; deleted: false; data: SyncDataOf<E> } | { entity: E; id: string; deleted: true };
export type SyncRecord = { [E in SyncEntity]: SyncRecordOf<E> }[SyncEntity];

export const SyncEnvelope = z
  .object({ entity: SyncEntity, id: RecordId, deleted: z.boolean(), data: z.unknown().optional() })
  .strict();

export function parseSyncRecord(value: unknown): SyncRecord | null {
  const envelope = SyncEnvelope.safeParse(value);
  if (!envelope.success) return null;
  const { entity, id, deleted, data } = envelope.data;
  if (deleted) return { entity, id, deleted: true } as SyncRecord;
  const parsed = syncDataSchemas[entity].safeParse(data);
  return parsed.success ? ({ entity, id, deleted: false, data: parsed.data } as SyncRecord) : null;
}
