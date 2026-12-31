import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  maxDriveAdminMatches,
  maxDriveHolds,
  type CreateHoldBody,
  type DriveAdminFolder,
  type DriveAdminPerson,
  type DriveHold,
  type DriveHoldCount,
  type DriveHoldKind,
} from "@polen/shared";
import { requireAdmin } from "./admin.ts";
import { appendAudit } from "./audit.ts";
import { newDriveId, type DriveCaller } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { StoredPicture, pictureField } from "./readers.ts";

const CountRow = z.object({ items: z.coerce.number().int(), in_trash: z.coerce.number().int() });
const HoldRow = z.object({
  id: z.string(),
  name: z.string(),
  note: z.string().nullable(),
  target_kind: z.enum(["person", "folder"]),
  target_id: z.string(),
  created_at: z.coerce.date(),
  created_by: z.string(),
  creator_name: z.string().nullable(),
  person_name: z.string().nullable(),
  person_email: z.string().nullable(),
  person_picture: StoredPicture,
  folder_title: z.string().nullable(),
});
const PersonRow = z.object({
  id: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  picture: StoredPicture,
  active: z.boolean(),
  inactive_since: z.coerce.date().nullable(),
});
const FolderRow = z.object({
  id: z.string(),
  title: z.string(),
  owner_name: z.string().nullable(),
  team_folder: z.boolean(),
});
const AncestorTitleRow = z.object({ item_id: z.string(), title: z.string(), depth: z.coerce.number().int() });

function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

async function countHeld(sql: Sql, kind: DriveHoldKind, targetId: string): Promise<DriveHoldCount> {
  const result =
    kind === "person"
      ? await sql.query(
          "SELECT count(*) AS items, count(*) FILTER (WHERE trashed_at IS NOT NULL) AS in_trash FROM items WHERE owner_id = $1",
          [targetId],
        )
      : await sql.query(
          `SELECT count(*) AS items, count(*) FILTER (WHERE i.trashed_at IS NOT NULL) AS in_trash
           FROM item_ancestors a JOIN items i ON i.id = a.item_id WHERE a.ancestor_id = $1`,
          [targetId],
        );
  const row = CountRow.parse(result.rows[0]);
  return { items: row.items, inTrash: row.in_trash };
}

async function requireTarget(sql: Sql, kind: DriveHoldKind, targetId: string): Promise<void> {
  const found =
    kind === "person"
      ? await sql.query("SELECT 1 FROM people WHERE id = $1", [targetId])
      : await sql.query("SELECT 1 FROM items WHERE id = $1 AND kind = 'folder' AND trashed_at IS NULL", [targetId]);
  if (found.rows.length === 0) throw new DriveFailure("not_found", 404);
}

const selectHolds = `
  SELECT h.id, h.name, h.note, h.target_kind, h.target_id, h.created_at, h.created_by,
    c.name AS creator_name, p.name AS person_name, p.email AS person_email, p.picture AS person_picture,
    f.title AS folder_title
  FROM holds h
  LEFT JOIN people c ON c.id = h.created_by
  LEFT JOIN people p ON h.target_kind = 'person' AND p.id = h.target_id
  LEFT JOIN items f ON h.target_kind = 'folder' AND f.id = h.target_id`;

async function toHold(sql: Sql, row: z.infer<typeof HoldRow>): Promise<DriveHold> {
  const target: DriveHold["target"] =
    row.target_kind === "person"
      ? {
          kind: "person",
          person: {
            id: row.target_id,
            name: row.person_name,
            email: row.person_email ?? "",
            ...pictureField(row.person_picture),
          },
        }
      : { kind: "folder", folder: { id: row.target_id, title: row.folder_title ?? "" } };
  return {
    id: row.id,
    name: row.name,
    note: row.note,
    target,
    ...(await countHeld(sql, row.target_kind, row.target_id)),
    createdAt: row.created_at.toISOString(),
    createdBy: { id: row.created_by, name: row.creator_name },
  };
}

export async function listHolds(sql: Sql, caller: DriveCaller): Promise<DriveHold[]> {
  await requireAdmin(sql, caller);
  const result = await sql.query(
    `${selectHolds} WHERE h.released_at IS NULL ORDER BY h.created_at DESC, h.id LIMIT $1`,
    [maxDriveHolds],
  );
  const holds: DriveHold[] = [];
  for (const raw of result.rows) holds.push(await toHold(sql, HoldRow.parse(raw)));
  return holds;
}

export async function previewHold(
  sql: Sql,
  caller: DriveCaller,
  target: { kind: DriveHoldKind; id: string },
): Promise<DriveHoldCount> {
  await requireAdmin(sql, caller);
  await requireTarget(sql, target.kind, target.id);
  return countHeld(sql, target.kind, target.id);
}

export async function createHold(sql: Sql, caller: DriveCaller, input: CreateHoldBody): Promise<DriveHold> {
  const id = await sql.transaction(async (tx) => {
    await requireAdmin(tx, caller);
    await requireTarget(tx, input.target.kind, input.target.id);
    const created = newDriveId();
    await tx.query(
      "INSERT INTO holds (id, name, note, target_kind, target_id, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
      [created, input.name, input.note ?? null, input.target.kind, input.target.id, caller.personId],
    );
    const count = await countHeld(tx, input.target.kind, input.target.id);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "hold.created",
      itemId: input.target.kind === "folder" ? input.target.id : null,
      details: { name: input.name, kind: input.target.kind, target: input.target.id, items: count.items },
    });
    return created;
  });
  const found = await sql.query(`${selectHolds} WHERE h.id = $1`, [id]);
  return toHold(sql, HoldRow.parse(found.rows[0]));
}

export async function releaseHold(sql: Sql, caller: DriveCaller, holdId: string): Promise<void> {
  await sql.transaction(async (tx) => {
    await requireAdmin(tx, caller);
    const released = await tx.query(
      `UPDATE holds SET released_at = now(), released_by = $2
       WHERE id = $1 AND released_at IS NULL RETURNING name, target_kind, target_id`,
      [holdId, caller.personId],
    );
    const row = released.rows[0]
      ? z
          .object({ name: z.string(), target_kind: z.enum(["person", "folder"]), target_id: z.string() })
          .parse(released.rows[0])
      : null;
    if (!row) throw new DriveFailure("not_found", 404);
    const count = await countHeld(tx, row.target_kind, row.target_id);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "hold.released",
      itemId: row.target_kind === "folder" ? row.target_id : null,
      details: { name: row.name, kind: row.target_kind, target: row.target_id, items: count.items },
    });
  });
}

export async function findPeople(sql: Sql, caller: DriveCaller, query: string): Promise<DriveAdminPerson[]> {
  await requireAdmin(sql, caller);
  const result = await sql.query(
    `SELECT id, name, email, picture, active, inactive_since FROM people
     WHERE email ILIKE $1 OR name ILIKE $1 ORDER BY active DESC, email LIMIT $2`,
    [likePattern(query), maxDriveAdminMatches],
  );
  return result.rows.map((raw) => {
    const row = PersonRow.parse(raw);
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      ...pictureField(row.picture),
      active: row.active,
      inactiveSince: row.inactive_since ? row.inactive_since.toISOString() : null,
    };
  });
}

export async function findFolders(sql: Sql, caller: DriveCaller, query: string): Promise<DriveAdminFolder[]> {
  await requireAdmin(sql, caller);
  const result = await sql.query(
    `SELECT i.id, i.title, COALESCE(o.name, o.email) AS owner_name, i.team_folder
     FROM items i LEFT JOIN people o ON o.id = i.owner_id
     WHERE i.kind = 'folder' AND i.trashed_at IS NULL AND i.title ILIKE $1
     ORDER BY i.team_folder DESC, lower(i.title), i.id LIMIT $2`,
    [likePattern(query), maxDriveAdminMatches],
  );
  const folders = result.rows.map((raw) => FolderRow.parse(raw));
  const ancestors =
    folders.length === 0
      ? []
      : (
          await sql.query(
            `SELECT a.item_id, p.title, a.depth FROM item_ancestors a JOIN items p ON p.id = a.ancestor_id
             WHERE a.item_id = ANY($1::text[]) AND a.depth > 0`,
            [folders.map((folder) => folder.id)],
          )
        ).rows.map((raw) => AncestorTitleRow.parse(raw));
  return folders.map((folder) => ({
    id: folder.id,
    title: folder.title,
    ownerName: folder.owner_name,
    teamFolder: folder.team_folder,
    path: ancestors
      .filter((link) => link.item_id === folder.id)
      .sort((a, b) => b.depth - a.depth)
      .map((link) => link.title)
      .slice(-20),
  }));
}
