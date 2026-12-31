import { Hono } from "hono";
import { z } from "zod";
import {
  DriveId,
  DriveRoomFilesBody,
  isEditableFileMime,
  maxDriveArtifactFiles,
  type DriveArtifactFile,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller, DriveEnv } from "./auth.ts";
import { DriveFailure, requireAccess } from "./items.ts";

const RoomFileRow = z.object({
  file_id: z.string(),
  sha256: z.string(),
  size: z.coerce.number().int(),
  media_type: z.string(),
  name: z.string(),
});

const CountRow = z.object({ total: z.coerce.number().int() });

function fileOf(raw: unknown): DriveArtifactFile {
  const row = RoomFileRow.parse(raw);
  return { id: row.file_id, blob: { sha256: row.sha256, size: row.size, mediaType: row.media_type, name: row.name } };
}

export async function roomFilesOf(sql: Sql, itemId: string, fileIds?: readonly string[]): Promise<DriveArtifactFile[]> {
  const result = fileIds
    ? await sql.query(
        `SELECT file_id, sha256, size, media_type, name FROM document_room_files
         WHERE item_id = $1 AND file_id = ANY($2::text[]) ORDER BY created_at, file_id LIMIT $3`,
        [itemId, fileIds, maxDriveArtifactFiles],
      )
    : await sql.query(
        `SELECT file_id, sha256, size, media_type, name FROM document_room_files
         WHERE item_id = $1 ORDER BY created_at, file_id LIMIT $2`,
        [itemId, maxDriveArtifactFiles],
      );
  return result.rows.map(fileOf);
}

export async function listRoomFiles(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveArtifactFile[]> {
  await requireAccess(sql, caller, itemId, "read");
  return roomFilesOf(sql, itemId);
}

export async function addRoomFiles(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  files: readonly DriveArtifactFile[],
): Promise<DriveArtifactFile[]> {
  if (files.some((file) => !isEditableFileMime(file.blob.mediaType))) throw new DriveFailure("invalid", 400);
  await sql.transaction(async (tx) => {
    await requireAccess(tx, caller, itemId, "write");
    const room = await tx.query("SELECT 1 FROM document_rooms WHERE item_id = $1 FOR UPDATE", [itemId]);
    if (room.rows.length === 0) throw new DriveFailure("not_found", 404);
    const counted = CountRow.parse(
      (await tx.query("SELECT count(*) AS total FROM document_room_files WHERE item_id = $1", [itemId])).rows[0],
    );
    if (counted.total + files.length > maxDriveArtifactFiles) throw new DriveFailure("invalid", 400);
    for (const file of files) {
      const usable = await tx.query<{ size: unknown }>(
        `SELECT b.size FROM blobs b
         WHERE b.sha256 = $1 AND EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)`,
        [file.blob.sha256, caller.personId],
      );
      const row = usable.rows[0];
      if (!row) throw new DriveFailure("blob_missing", 400);
      if (Number(row.size) !== file.blob.size) throw new DriveFailure("invalid", 400);
      await tx.query(
        `INSERT INTO document_room_files (item_id, file_id, sha256, size, media_type, name, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (item_id, file_id) DO NOTHING`,
        [itemId, file.id, file.blob.sha256, file.blob.size, file.blob.mediaType, file.blob.name, caller.personId],
      );
    }
  });
  return roomFilesOf(sql, itemId);
}

function itemIdOf(value: string | undefined): string {
  const parsed = DriveId.safeParse(value);
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export function roomFileRoutes(sql: Sql): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/items/:id/room-files", async (c) =>
    c.json({ files: await listRoomFiles(sql, c.get("caller"), itemIdOf(c.req.param("id"))) }),
  );

  routes.post("/items/:id/room-files", async (c) => {
    const itemId = itemIdOf(c.req.param("id"));
    const parsed = DriveRoomFilesBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    return c.json({ files: await addRoomFiles(sql, c.get("caller"), itemId, parsed.data.files) }, 201);
  });

  return routes;
}
