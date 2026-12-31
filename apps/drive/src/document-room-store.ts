import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import * as Y from "yjs";
import {
  Design,
  DocumentContent,
  DriveManifest,
  designFrameChanges,
  documentImageIds,
  documentMentionIds,
  editableKindSpec,
  isEditableArtifactKind,
  maxDriveArtifactFiles,
  maxDriveBlobBytes,
  maxDriveNewMentions,
  parseEditableContent,
  serializeEditableContent,
  type DocumentBlock,
  type DesignFrameChanges,
  type DocumentWidth,
  type DriveArtifactFile,
} from "@polen/shared";
import { isLiveRoomKind, readLiveRoom, type LiveRoomKind } from "@polen/shared/live-room";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { lockBlob } from "./blobs.ts";
import { roomFilesOf } from "./document-room-files.ts";
import { DriveFailure, attachBlobs, requireAccess, resolveCommentsOnRemovedFrames } from "./items.ts";

export const maxRoomStateBytes = 32 * 1024 * 1024;

export const roomIdentityShape = /^[A-Za-z0-9_-]{16}$/;

export type StoredRoom = { identity: string; state: Uint8Array; baseVersion: number };

export type RoomStatus = { identity: string | null; currentVersion: number };

const StoredRow = z.object({
  identity: z.string(),
  state: z.instanceof(Uint8Array),
  base_version: z.coerce.number().int(),
  current_version: z.coerce.number().int(),
});

const VersionRow = z.object({ manifest: z.unknown() });

const StatusRow = z.object({ identity: z.string(), base_version: z.coerce.number().int() });

function newRoomIdentity(): string {
  return randomBytes(12).toString("base64url");
}

const isRoomKind = (kind: string) => kind === "document" || isLiveRoomKind(kind);

async function requireRoomItem(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  action: "read" | "write",
  accepts: (artifactKind: string) => boolean = isRoomKind,
) {
  const row = await requireAccess(sql, caller, itemId, action);
  if (row.kind !== "artifact" || row.current_version < 1) throw new DriveFailure("not_found", 404);
  const version = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    itemId,
    row.current_version,
  ]);
  const manifest = DriveManifest.safeParse(version.rows[0] ? VersionRow.parse(version.rows[0]).manifest : null);
  if (!manifest.success || manifest.data.kind !== "artifact" || !accepts(manifest.data.artifactKind)) {
    throw new DriveFailure("not_found", 404);
  }
  return { row, artifactKind: manifest.data.artifactKind };
}

export async function roomStatus(sql: Sql, caller: DriveCaller, itemId: string): Promise<RoomStatus> {
  const { row } = await requireRoomItem(sql, caller, itemId, "read", isEditableArtifactKind);
  const stored = await sql.query("SELECT identity, base_version FROM document_rooms WHERE item_id = $1", [itemId]);
  const room = stored.rows[0] ? StatusRow.parse(stored.rows[0]) : null;
  return {
    identity: room && room.base_version === row.current_version ? room.identity : null,
    currentVersion: row.current_version,
  };
}

export async function canJoinRoom(sql: Sql, caller: DriveCaller, itemId: string): Promise<{ canWrite: boolean }> {
  await requireRoomItem(sql, caller, itemId, "read");
  try {
    await requireAccess(sql, caller, itemId, "write");
    return { canWrite: true };
  } catch (error) {
    if (error instanceof DriveFailure && error.code === "forbidden") return { canWrite: false };
    throw error;
  }
}

function holdsLiveContent(doc: Y.Doc, kind: LiveRoomKind): boolean {
  const room = readLiveRoom(doc);
  const spec = editableKindSpec(kind);
  return room?.kind === kind && spec !== null && spec.content.safeParse(room.content).success;
}

export function isValidRoomState(state: Uint8Array, artifactKind = "document"): boolean {
  if (state.byteLength === 0 || state.byteLength > maxRoomStateBytes) return false;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    if (doc.store.clients.size === 0) return false;
    return isLiveRoomKind(artifactKind) ? holdsLiveContent(doc, artifactKind) : readLiveRoom(doc) === null;
  } catch {
    return false;
  } finally {
    doc.destroy();
  }
}

export async function seedRoom(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: { baseVersion: number; state: Uint8Array },
): Promise<{ identity: string }> {
  const { artifactKind } = await requireRoomItem(sql, caller, itemId, "write");
  if (!isValidRoomState(input.state, artifactKind)) throw new DriveFailure("invalid", 400);
  return sql.transaction(async (tx) => {
    const checked = await requireRoomItem(tx, caller, itemId, "write");
    if (checked.artifactKind !== artifactKind) throw new DriveFailure("version_conflict", 409);
    const locked = await tx.query<{ current_version: number }>(
      "SELECT current_version FROM items WHERE id = $1 FOR UPDATE",
      [itemId],
    );
    const current = Number(locked.rows[0]?.current_version ?? -1);
    if (current !== input.baseVersion) throw new DriveFailure("version_conflict", 409);
    const identity = newRoomIdentity();
    const written = await tx.query(
      `INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)
       ON CONFLICT (item_id) DO UPDATE
         SET identity = EXCLUDED.identity, state = EXCLUDED.state, base_version = EXCLUDED.base_version, updated_at = now()
       WHERE document_rooms.base_version <> EXCLUDED.base_version
       RETURNING item_id`,
      [itemId, identity, input.state, input.baseVersion],
    );
    if (written.rows.length === 0) throw new DriveFailure("room_exists", 409);
    return { identity };
  });
}

export async function loadRoom(sql: Sql, itemId: string): Promise<StoredRoom | null> {
  const result = await sql.query(
    `SELECT r.identity, r.state, r.base_version, i.current_version FROM document_rooms r
     JOIN items i ON i.id = r.item_id
     WHERE r.item_id = $1 AND i.trashed_at IS NULL`,
    [itemId],
  );
  if (!result.rows[0]) return null;
  const row = StoredRow.parse(result.rows[0]);
  if (row.base_version !== row.current_version) return null;
  return { identity: row.identity, state: row.state, baseVersion: row.base_version };
}

export async function saveRoom(sql: Sql, itemId: string, room: StoredRoom): Promise<boolean> {
  const result = await sql.query(
    `UPDATE document_rooms SET state = $4, updated_at = now()
     WHERE item_id = $1 AND identity = $2 AND base_version = $3
       AND base_version = (SELECT current_version FROM items WHERE id = $1)
     RETURNING item_id`,
    [itemId, room.identity, room.baseVersion, room.state],
  );
  return result.rows.length === 1;
}

type RoomVersionBase = {
  itemId: string;
  identity: string;
  baseVersion: number;
  author: DriveCaller;
  madeByModel?: string | null;
  state: Uint8Array;
};

type DocumentRoomContent = { blocks: DocumentBlock[]; width?: DocumentWidth | null; live?: undefined };

type LiveRoomContent = { live: { kind: LiveRoomKind; content: unknown } };

export type RoomContent = DocumentRoomContent | LiveRoomContent;

export type RoomVersionInput = RoomVersionBase & RoomContent;

export type RoomVersionResult =
  | { kind: "saved"; version: number; manifest: DriveManifest; mentions: string[] }
  | { kind: "unchanged" }
  | { kind: "outdated" }
  | { kind: "no_access" }
  | { kind: "invalid" };

type ArtifactManifest = Extract<DriveManifest, { kind: "artifact" }>;

type PreparedVersion =
  | {
      kind: "ready";
      bytes: Uint8Array;
      files: DriveArtifactFile[];
      mentions: string[];
      frameChanges?: DesignFrameChanges;
    }
  | { kind: "unchanged" }
  | { kind: "invalid" };

const RoomLockRow = z.object({ identity: z.string(), base_version: z.coerce.number().int() });

const StoredContent = z.looseObject({ blocks: z.array(z.unknown()) });

async function bytesOf(store: BlobStore, sha256: string): Promise<Uint8Array | null> {
  const blob = await store.get(sha256);
  return blob ? new Uint8Array(await new Response(blob.body).arrayBuffer()) : null;
}

function contentOf(bytes: Uint8Array): z.infer<typeof StoredContent> | null {
  try {
    const parsed = StoredContent.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function canonical(value: unknown): string {
  return JSON.stringify(JSON.parse(JSON.stringify(value)) as unknown, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
      : inner,
  );
}

function mentionsOf(content: unknown): string[] {
  const parsed = DocumentContent.safeParse(content);
  return parsed.success ? documentMentionIds(parsed.data) : [];
}

function fileIdsOf(files: readonly DriveArtifactFile[]): string {
  return files
    .map((file) => file.id)
    .sort()
    .join(",");
}

async function roomVersionFiles(
  sql: Sql,
  itemId: string,
  kept: readonly DriveArtifactFile[],
  usedIds: readonly string[],
): Promise<DriveArtifactFile[]> {
  const used = new Set(usedIds);
  const keptIds = new Set(kept.map((file) => file.id));
  const missing = [...used].filter((id) => !keptIds.has(id));
  if (missing.length === 0) return [...kept];
  const found = await roomFilesOf(sql, itemId, missing);
  const keptUsed = kept.filter((file) => used.has(file.id));
  const keptUnused = kept.filter((file) => !used.has(file.id));
  return [...keptUsed, ...found, ...keptUnused].slice(0, maxDriveArtifactFiles);
}

async function canWrite(sql: Sql, input: RoomVersionInput): Promise<boolean> {
  try {
    await requireAccess(sql, input.author, input.itemId, "write");
    return true;
  } catch (error) {
    if (error instanceof DriveFailure) return false;
    throw error;
  }
}

function withRoomWidth(
  content: z.infer<typeof StoredContent>,
  width: DocumentWidth | null,
): z.infer<typeof StoredContent> {
  if (width === null) return content;
  const { layout: _layout, ...rest } = content;
  return width === "wide" ? { ...rest, layout: { width } } : rest;
}

async function prepareDocumentVersion(
  sql: Sql,
  input: RoomVersionBase & DocumentRoomContent,
  base: ArtifactManifest,
  previousBytes: Uint8Array,
): Promise<PreparedVersion> {
  const previous = contentOf(previousBytes);
  if (!previous) return { kind: "invalid" };
  const next = withRoomWidth({ ...previous, blocks: input.blocks }, input.width ?? null);
  const parsedNext = DocumentContent.safeParse(next);
  const files = parsedNext.success
    ? await roomVersionFiles(sql, input.itemId, base.files ?? [], documentImageIds(parsedNext.data))
    : [];
  const sameFiles = fileIdsOf(files) === fileIdsOf(base.files ?? []);
  if (canonical(previous) === canonical(next) && sameFiles) return { kind: "unchanged" };
  if (!parsedNext.success) return { kind: "invalid" };
  const before = new Set(mentionsOf(previous));
  const mentions = mentionsOf(next)
    .filter((person) => !before.has(person))
    .slice(0, maxDriveNewMentions);
  return { kind: "ready", bytes: new TextEncoder().encode(JSON.stringify(next)), files, mentions };
}

async function prepareLiveVersion(
  sql: Sql,
  input: RoomVersionBase & LiveRoomContent,
  base: ArtifactManifest,
  previousBytes: Uint8Array,
): Promise<PreparedVersion> {
  const spec = editableKindSpec(input.live.kind);
  if (!spec || base.artifactKind !== input.live.kind) return { kind: "invalid" };
  const parsedNext = spec.content.safeParse(input.live.content);
  if (!parsedNext.success) return { kind: "invalid" };
  const usedIds = spec.files?.ids(parsedNext.data) ?? [];
  const files = await roomVersionFiles(sql, input.itemId, base.files ?? [], usedIds);
  const sameFiles = fileIdsOf(files) === fileIdsOf(base.files ?? []);
  const previous = parseEditableContent(spec, new TextDecoder().decode(previousBytes));
  if (previous.ok && canonical(previous.content) === canonical(parsedNext.data) && sameFiles) {
    return { kind: "unchanged" };
  }
  const bytes = new TextEncoder().encode(serializeEditableContent(parsedNext.data));
  const frameChanges =
    input.live.kind === "design" && previous.ok
      ? designFrameChanges(Design.parse(previous.content), Design.parse(parsedNext.data))
      : undefined;
  return { kind: "ready", bytes, files, mentions: [], ...(frameChanges ? { frameChanges } : {}) };
}

export async function writeRoomVersion(
  sql: Sql,
  store: BlobStore,
  input: RoomVersionInput,
): Promise<RoomVersionResult> {
  if (!(await canWrite(sql, input))) return { kind: "no_access" };
  const stored = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    input.itemId,
    input.baseVersion,
  ]);
  const manifest = DriveManifest.safeParse(stored.rows[0] ? VersionRow.parse(stored.rows[0]).manifest : null);
  const wantedKind = input.live ? input.live.kind : "document";
  if (!manifest.success || manifest.data.kind !== "artifact" || manifest.data.artifactKind !== wantedKind) {
    return { kind: "outdated" };
  }
  const base = manifest.data;
  const previousBytes = await bytesOf(store, base.content.sha256);
  if (!previousBytes) return { kind: "invalid" };
  const prepared = input.live
    ? await prepareLiveVersion(sql, input, base, previousBytes)
    : await prepareDocumentVersion(sql, input, base, previousBytes);
  if (prepared.kind !== "ready") return prepared;
  const { bytes, files, frameChanges } = prepared;
  if (bytes.byteLength > maxDriveBlobBytes) return { kind: "invalid" };
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await store.put(sha256, bytes);
  const { files: _baseFiles, ...withoutFiles } = base;
  const nextManifest: DriveManifest = {
    ...withoutFiles,
    content: { ...base.content, sha256, size: bytes.byteLength },
    ...(files.length > 0 ? { files } : {}),
  };
  const written = await sql.transaction(async (tx): Promise<RoomVersionResult> => {
    if (!(await canWrite(tx, input))) return { kind: "no_access" };
    const locked = await tx.query<{ current_version: number }>(
      "SELECT current_version FROM items WHERE id = $1 FOR UPDATE",
      [input.itemId],
    );
    const room = await tx.query("SELECT identity, base_version FROM document_rooms WHERE item_id = $1 FOR UPDATE", [
      input.itemId,
    ]);
    const current = Number(locked.rows[0]?.current_version ?? -1);
    const roomRow = room.rows[0] ? RoomLockRow.parse(room.rows[0]) : null;
    if (
      current !== input.baseVersion ||
      roomRow?.identity !== input.identity ||
      roomRow.base_version !== input.baseVersion
    ) {
      return { kind: "outdated" };
    }
    const number = current + 1;
    await lockBlob(tx, sha256);
    await tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2) ON CONFLICT (sha256) DO NOTHING", [
      sha256,
      bytes.byteLength,
    ]);
    await tx.query(
      `INSERT INTO blob_uploads (sha256, person_id) VALUES ($1, $2)
       ON CONFLICT (sha256, person_id) DO UPDATE SET created_at = now()`,
      [sha256, input.author.personId],
    );
    await tx.query(
      "INSERT INTO versions (item_id, number, author_id, made_by, made_by_model, manifest, frame_changes) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [
        input.itemId,
        number,
        input.author.personId,
        input.madeByModel ? "ai" : "person",
        input.madeByModel ?? null,
        JSON.stringify(nextManifest),
        frameChanges ? JSON.stringify(frameChanges) : null,
      ],
    );
    await attachBlobs(tx, input.author, { itemId: input.itemId, number }, nextManifest);
    await tx.query("UPDATE items SET current_version = $2, updated_at = now() WHERE id = $1", [input.itemId, number]);
    await resolveCommentsOnRemovedFrames(tx, input.author, input.itemId, frameChanges);
    await tx.query("UPDATE document_rooms SET base_version = $2, state = $3, updated_at = now() WHERE item_id = $1", [
      input.itemId,
      number,
      input.state,
    ]);
    await appendAudit(tx, {
      actorId: input.author.personId,
      deviceId: input.author.deviceId,
      action: "item.version_added",
      itemId: input.itemId,
      details: { version: number },
    });
    return { kind: "saved", version: number, manifest: nextManifest, mentions: [] };
  });
  return written.kind === "saved" ? { ...written, mentions: prepared.mentions } : written;
}
