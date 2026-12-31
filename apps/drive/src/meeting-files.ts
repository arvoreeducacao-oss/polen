import { createHash } from "node:crypto";
import { z } from "zod";
import {
  DriveManifest,
  maxBytesForArtifactKind,
  maxMeetingFilesListed,
  type DriveItem,
  type DriveMeetingFile,
  type DriveMeetingListRequest,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { Sql } from "@polen/service";
import { saveThroughLiveRoom, versionTextOf, type AgentRoomInput } from "./agent-room-save.ts";
import type { DriveCaller } from "./auth.ts";
import { uploadBlob } from "./blobs.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure, addVersion, getItem, loadItem, moveIntoDrive, renameItem } from "./items.ts";
import { changedContent, newContent, type MeetingSaveRequest } from "./meeting-content.ts";
import type { RoomAgentClient } from "./room-agent.ts";

export const meetingsDeviceId = "service:meetings";
const madeBy = { type: "ai" as const, model: brand.name };
const aliasPrefix = "meeting";

export type MeetingFileDeps = { sql: Sql; blobs: BlobStore; publicUrl: string; rooms?: RoomAgentClient };

const PersonRow = z.object({ id: z.string(), email: z.string(), name: z.string().nullable() });
const AliasRow = z.object({ item_id: z.string() });
const FileRow = z.object({
  alias: z.string(),
  id: z.string(),
  title: z.string(),
  manifest: z.unknown(),
  current_version: z.coerce.number().int(),
  updated_at: z.coerce.date(),
});

async function ownerOf(sql: Sql, email: string): Promise<DriveCaller | null> {
  const found = await sql.query(
    "SELECT id, email, name FROM people WHERE lower(email) = $1 AND active AND NOT is_agent",
    [email],
  );
  if (!found.rows[0]) return null;
  const person = PersonRow.parse(found.rows[0]);
  return {
    personId: person.id,
    email: person.email.toLowerCase(),
    name: person.name,
    deviceId: meetingsDeviceId,
  };
}

const aliasOf = (meeting: string, file: number) => `${aliasPrefix}:${meeting}.${file}`;

async function storedManifest(
  deps: MeetingFileDeps,
  caller: DriveCaller,
  kind: MeetingSaveRequest["kind"],
  text: string,
): Promise<DriveManifest> {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > maxBytesForArtifactKind(kind)) throw new DriveFailure("value_too_large", 413);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await uploadBlob(deps.sql, deps.blobs, caller, sha256, bytes);
  const [mediaType, extension] = kind === "html" ? ["text/html", "html"] : ["application/json", "json"];
  return {
    kind: "artifact",
    artifactKind: kind,
    language: null,
    content: { sha256, size: bytes.byteLength, mediaType, name: `${kind === "html" ? "page" : kind}.${extension}` },
  };
}

function fileOf(deps: MeetingFileDeps, input: MeetingSaveRequest, item: DriveItem): DriveMeetingFile {
  return {
    id: item.id,
    meeting: input.meeting,
    file: input.file,
    title: item.title,
    kind: input.kind,
    version: item.currentVersion,
    link: `${deps.publicUrl}/drive/i/${item.id}`,
    savedAt: item.updatedAt,
  };
}

async function saveIntoRoom(deps: MeetingFileDeps, caller: DriveCaller, itemId: string, input: AgentRoomInput) {
  if (deps.rooms) {
    const outcome = await deps.rooms.save(caller, itemId, input);
    if (outcome.kind === "applied") return true;
    if (outcome.kind === "no_room") return false;
  }
  return (await saveThroughLiveRoom(deps.sql, deps.blobs, caller, itemId, input)) !== null;
}

async function createFile(deps: MeetingFileDeps, caller: DriveCaller, input: MeetingSaveRequest): Promise<DriveItem> {
  const manifest = await storedManifest(deps, caller, input.kind, newContent(input));
  return deps.sql.transaction(async (tx) => {
    const item = await moveIntoDrive(tx, caller, { title: input.title, parentId: null, manifest, madeBy });
    await tx.query("INSERT INTO item_aliases (alias, item_id, created_by) VALUES ($1, $2, $3)", [
      aliasOf(input.meeting, input.file),
      item.id,
      caller.personId,
    ]);
    return item;
  });
}

async function updateFile(
  deps: MeetingFileDeps,
  caller: DriveCaller,
  input: MeetingSaveRequest,
  itemId: string,
): Promise<DriveItem> {
  const row = await loadItem(deps.sql, caller.personId, itemId);
  if (!row || row.trashed_at || row.owner_id !== caller.personId) throw new DriveFailure("not_found", 404);
  const item = await getItem(deps.sql, caller, itemId);
  const now = await versionTextOf(deps.sql, deps.blobs, itemId, item.currentVersion);
  if (now.artifactKind !== input.kind) throw new DriveFailure("version_conflict", 409);
  const base = await versionTextOf(deps.sql, deps.blobs, itemId, input.baseVersion ?? 1);
  const text = changedContent(input, base.text, now.text);
  if (text !== now.text) {
    const manifest = await storedManifest(deps, caller, input.kind, text);
    const baseVersion = item.currentVersion;
    if (!(await saveIntoRoom(deps, caller, itemId, { baseVersion, content: text, model: madeBy.model }))) {
      await addVersion(deps.sql, caller, itemId, { baseVersion, manifest, madeBy });
    }
  }
  const named = await deps.sql.query(
    "SELECT 1 FROM audit_events WHERE item_id = $1 AND action = 'item.renamed' AND device_id <> $2 LIMIT 1",
    [itemId, meetingsDeviceId],
  );
  if (item.title !== input.title && named.rows.length === 0) await renameItem(deps.sql, caller, itemId, input.title);
  return getItem(deps.sql, caller, itemId);
}

export async function saveMeetingFile(deps: MeetingFileDeps, input: MeetingSaveRequest): Promise<DriveMeetingFile> {
  const caller = await ownerOf(deps.sql, input.ownerEmail);
  if (!caller) throw new DriveFailure("not_found", 404);
  const known = await deps.sql.query("SELECT item_id FROM item_aliases WHERE alias = $1", [
    aliasOf(input.meeting, input.file),
  ]);
  const item = known.rows[0]
    ? await updateFile(deps, caller, input, AliasRow.parse(known.rows[0]).item_id)
    : await createFile(deps, caller, input);
  return fileOf(deps, input, item);
}

export async function listMeetingFiles(
  deps: MeetingFileDeps,
  input: DriveMeetingListRequest,
): Promise<DriveMeetingFile[]> {
  const caller = await ownerOf(deps.sql, input.ownerEmail);
  if (!caller) return [];
  const found = await deps.sql.query(
    `SELECT a.alias, i.id, i.title, v.manifest, i.current_version, i.updated_at
     FROM item_aliases a JOIN items i ON i.id = a.item_id
     JOIN versions v ON v.item_id = i.id AND v.number = i.current_version
     WHERE i.owner_id = $1 AND a.created_by = $1 AND i.trashed_at IS NULL
       AND split_part(a.alias, ':', 1) = $2
       AND ($3::text IS NULL OR split_part(split_part(a.alias, ':', 2), '.', 1) = $3)
     ORDER BY a.created_at DESC LIMIT $4`,
    [caller.personId, aliasPrefix, input.meeting, maxMeetingFilesListed],
  );
  return found.rows.map((raw) => {
    const row = FileRow.parse(raw);
    const [meeting = "", file = "0"] = row.alias.slice(aliasPrefix.length + 1).split(".");
    const manifest = DriveManifest.parse(row.manifest);
    return {
      id: row.id,
      meeting,
      file: Number(file),
      title: row.title,
      kind: manifest.kind === "artifact" ? manifest.artifactKind : manifest.kind,
      version: row.current_version,
      link: `${deps.publicUrl}/drive/i/${row.id}`,
      savedAt: row.updated_at.toISOString(),
    };
  });
}
