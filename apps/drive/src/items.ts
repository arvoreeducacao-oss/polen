import { z } from "zod";
import {
  ArtifactKind,
  DesignFrameChanges,
  DriveItemKind,
  DriveManifest,
  DriveItemStatus,
  DriveStatusLabel,
  canDo,
  designFrameChanges,
  designSpec,
  parseEditableContent,
  driveBlobRefs,
  drivePageAddress,
  maxDriveVersionList,
  type DriveAction,
  type DriveErrorCode,
  type DriveItem,
  type DriveRole,
  type DriveVersion,
  type DriveVersionMadeBy,
  type DriveVersionSummary,
} from "@polen/shared";
import { activeAdminIds } from "./admin-ids.ts";
import { appendAudit } from "./audit.ts";
import { newDriveId, type DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { heldCondition } from "./held-sql.ts";
import { readPolicy } from "./policy.ts";
import { StoredPicture, withReaders, withTeamNames } from "./readers.ts";
import type { Sql } from "@polen/service";

export class DriveFailure extends Error {
  readonly code: DriveErrorCode;
  readonly status: 400 | 403 | 404 | 409 | 413;

  constructor(code: DriveErrorCode, status: 400 | 403 | 404 | 409 | 413) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const roleByRank: Record<number, DriveRole> = { 1: "viewer", 2: "commenter", 3: "editor" };

export const ItemRow = z.object({
  id: z.string(),
  kind: DriveItemKind,
  title: z.string(),
  parent_id: z.string().nullable(),
  owner_id: z.string().nullable(),
  owner_name: z.string().nullable().optional(),
  owner_picture: StoredPicture.optional(),
  editor_id: z.string().nullable().optional(),
  editor_name: z.string().nullable().optional(),
  editor_picture: StoredPicture.optional(),
  child_count: z.coerce.number().int().nullable().optional(),
  artifact_kind: ArtifactKind.nullable().optional().catch(null),
  team_folder: z.boolean(),
  current_version: z.coerce.number().int(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  trashed_at: z.coerce.date().nullable(),
  is_owner: z.boolean(),
  rank: z.coerce.number().int().nullable(),
  held: z.boolean().optional(),
  status: DriveItemStatus.nullable().optional(),
  status_label: DriveStatusLabel.nullable().optional(),
});
export type ItemRow = z.infer<typeof ItemRow>;

const VersionRow = z.object({
  item_id: z.string(),
  number: z.coerce.number().int(),
  author_id: z.string(),
  made_by: z.enum(["person", "ai"]),
  made_by_model: z.string().nullable(),
  manifest: z.unknown(),
  created_at: z.coerce.date(),
});

function madeByOf(row: { made_by: "person" | "ai"; made_by_model: string | null }): DriveVersionMadeBy {
  return row.made_by === "ai" && row.made_by_model ? { type: "ai", model: row.made_by_model } : { type: "person" };
}

function madeByColumns(madeBy: DriveVersionMadeBy | undefined): [string, string | null] {
  return madeBy?.type === "ai" ? ["ai", madeBy.model] : ["person", null];
}

function madeByDetails(madeBy: DriveVersionMadeBy | undefined): Record<string, string> {
  return madeBy?.type === "ai" ? { madeBy: "ai", model: madeBy.model } : {};
}

export function grantReaches(person: string): string {
  return `((g.principal_kind = 'person' AND g.principal_id = ${person})
    OR (g.principal_kind = 'group' AND g.principal_id IN (SELECT group_id FROM group_members WHERE person_id = ${person}))
    OR (g.principal_kind = 'company' AND EXISTS (SELECT 1 FROM people member WHERE member.id = ${person} AND member.active AND NOT member.is_agent)))`;
}

const roleRankSql = "CASE g.role WHEN 'viewer' THEN 1 WHEN 'commenter' THEN 2 ELSE 3 END";

function personRank(person: string): string {
  return `(SELECT max(r) FROM (
      SELECT ${roleRankSql} AS r
      FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id
      WHERE a.item_id = i.id AND ${grantReaches(person)}
      UNION ALL
      SELECT 3 FROM item_ancestors a JOIN items p ON p.id = a.ancestor_id
      WHERE a.item_id = i.id AND a.depth > 0 AND p.owner_id = ${person}
    ) ranks)`;
}

function agentFolderRank(folder: string): string {
  return `(SELECT 1 FROM item_ancestors a JOIN items chosen ON chosen.id = a.ancestor_id
      WHERE a.item_id = i.id AND a.ancestor_id = ${folder} AND chosen.kind = 'folder'
        AND EXISTS (SELECT 1 FROM item_ancestors t JOIN items team ON team.id = t.ancestor_id
          WHERE t.item_id = ${folder} AND team.team_folder AND team.trashed_at IS NULL)
      LIMIT 1)`;
}

function configurerRank(person: string): string {
  return `(CASE WHEN i.owner_id = ${person} THEN 3 ELSE ${personRank(person)} END)`;
}

export const selectItemWithAccess = `
  SELECT i.*,
    COALESCE(i.owner_id = $1, false) AS is_owner,
    (SELECT COALESCE(o.name, o.email) FROM people o WHERE o.id = i.owner_id) AS owner_name,
    (SELECT o.picture FROM people o WHERE o.id = i.owner_id) AS owner_picture,
    (SELECT v.author_id FROM versions v WHERE v.item_id = i.id AND v.number = i.current_version) AS editor_id,
    (SELECT COALESCE(e.name, e.email) FROM versions v JOIN people e ON e.id = v.author_id
      WHERE v.item_id = i.id AND v.number = i.current_version) AS editor_name,
    (SELECT e.picture FROM versions v JOIN people e ON e.id = v.author_id
      WHERE v.item_id = i.id AND v.number = i.current_version) AS editor_picture,
    CASE WHEN i.kind = 'artifact' THEN
      (SELECT v.manifest->>'artifactKind' FROM versions v
        WHERE v.item_id = i.id AND v.number = i.current_version) END AS artifact_kind,
    CASE WHEN i.kind = 'folder' THEN
      (SELECT count(*) FROM items c WHERE c.parent_id = i.id AND c.trashed_at IS NULL) END AS child_count,
    CASE WHEN i.owner_id = $1 THEN ${heldCondition("i")} ELSE false END AS held,
    (SELECT CASE
        WHEN NOT viewer.is_agent THEN ${personRank("$1")}
        WHEN viewer.configurer IS NULL OR viewer.folder IS NULL THEN NULL
        ELSE (SELECT CASE WHEN capped.own IS NULL OR capped.cap IS NULL THEN NULL ELSE LEAST(capped.own, capped.cap) END
              FROM (SELECT ${agentFolderRank("viewer.folder")} AS own, ${configurerRank("viewer.configurer")} AS cap) capped)
      END
      FROM (SELECT COALESCE(bool_or(v.is_agent), false) AS is_agent,
              max(c.id) FILTER (WHERE c.active AND NOT c.is_agent) AS configurer,
              max(v.agent_folder_id) FILTER (WHERE v.is_agent) AS folder
            FROM people v LEFT JOIN people c ON c.id = v.agent_configured_by
            WHERE v.id = $1) viewer) AS rank
  FROM items i`;

export async function peopleWithoutAccess(
  sql: Sql,
  itemId: string,
  personIds: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const found = await sql.query<{ id: string }>(
    `SELECT m.id FROM unnest($2::text[]) AS m(id) CROSS JOIN items i
     WHERE i.id = $1 AND NOT COALESCE(i.owner_id = m.id, false) AND ${personRank("m.id")} IS NULL`,
    [itemId, [...personIds]],
  );
  return new Set(found.rows.map((row) => row.id));
}

export function forbidAgent(caller: DriveCaller): void {
  if (caller.agent) throw new DriveFailure("forbidden", 403);
}

export function ownerFor(caller: DriveCaller): string {
  return caller.agent?.configuredBy ?? caller.personId;
}

export function accessOf(row: ItemRow) {
  return { owner: row.is_owner, role: row.rank === null ? null : (roleByRank[row.rank] ?? null) };
}

export function toDriveItem(row: ItemRow): DriveItem {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    parentId: row.parent_id,
    ownerId: row.owner_id,
    ownerName: row.owner_name ?? null,
    ...(row.owner_picture ? { ownerPicture: row.owner_picture } : {}),
    ...(row.editor_id ? { editorId: row.editor_id, editorName: row.editor_name ?? null } : {}),
    ...(row.editor_id && row.editor_picture ? { editorPicture: row.editor_picture } : {}),
    ...(row.artifact_kind ? { artifactKind: row.artifact_kind } : {}),
    ...(row.child_count === null || row.child_count === undefined ? {} : { childCount: row.child_count }),
    teamFolder: row.team_folder,
    currentVersion: row.current_version,
    access: accessOf(row),
    starred: false,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    trashedAt: row.trashed_at ? row.trashed_at.toISOString() : null,
    ...(row.held ? { held: true } : {}),
    ...(row.status && row.status_label ? { status: row.status, statusLabel: row.status_label } : {}),
  };
}

export async function loadItem(sql: Sql, personId: string, itemId: string): Promise<ItemRow | null> {
  const result = await sql.query(`${selectItemWithAccess} WHERE i.id = $2`, [personId, itemId]);
  return result.rows[0] ? ItemRow.parse(result.rows[0]) : null;
}

export async function requireAccess(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  action: DriveAction,
): Promise<ItemRow> {
  const row = await loadItem(sql, caller.personId, itemId);
  if (!row || row.trashed_at || !canDo(accessOf(row), "read", row.kind)) throw new DriveFailure("not_found", 404);
  if (!canDo(accessOf(row), action, row.kind)) throw new DriveFailure("forbidden", 403);
  if (row.kind === "screens" && (action === "write" || action === "comment") && (await screensReadOnly(sql))) {
    throw new DriveFailure("read_only", 409);
  }
  return row;
}

export async function screensReadOnly(sql: Sql): Promise<boolean> {
  return (await readPolicy(sql)).screensReadOnly;
}

const BlobSizeRow = z.object({ sha256: z.string(), size: z.coerce.number().int() });

export async function attachBlobs(
  tx: Sql,
  caller: DriveCaller,
  version: { itemId: string; number: number },
  manifest: DriveManifest,
): Promise<void> {
  const wanted = new Map<string, number>();
  for (const ref of driveBlobRefs(manifest)) {
    const seen = wanted.get(ref.sha256);
    if (seen !== undefined && seen !== ref.size) throw new DriveFailure("invalid", 400);
    wanted.set(ref.sha256, ref.size);
  }
  if (wanted.size === 0) return;
  const digests = [...wanted.keys()];
  const usable = await tx.query(
    `SELECT b.sha256, b.size FROM blobs b
     WHERE b.sha256 = ANY($1::text[]) AND (
       EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)
       OR EXISTS (SELECT 1 FROM version_blobs v WHERE v.sha256 = b.sha256 AND v.item_id = $3)
       OR EXISTS (SELECT 1 FROM document_room_files r WHERE r.sha256 = b.sha256 AND r.item_id = $3))`,
    [digests, caller.personId, version.itemId],
  );
  const stored = new Map(
    usable.rows.map((raw) => {
      const row = BlobSizeRow.parse(raw);
      return [row.sha256, row.size] as const;
    }),
  );
  for (const [sha256, size] of wanted) {
    const storedSize = stored.get(sha256);
    if (storedSize === undefined) throw new DriveFailure("blob_missing", 400);
    if (storedSize !== size) throw new DriveFailure("invalid", 400);
  }
  await tx.query("INSERT INTO version_blobs (item_id, number, sha256) SELECT $1, $2, unnest($3::text[])", [
    version.itemId,
    version.number,
    digests,
  ]);
}

export async function insertItem(
  sql: Sql,
  caller: DriveCaller,
  input: { kind: DriveItem["kind"]; title: string; parentId: string | null; parentKind?: DriveItem["kind"] },
): Promise<string> {
  if (input.parentId !== null) {
    const parent = await requireAccess(sql, caller, input.parentId, "write");
    if (parent.kind !== (input.parentKind ?? "folder")) throw new DriveFailure("invalid", 400);
  } else {
    forbidAgent(caller);
  }
  const id = newDriveId();
  await sql.query("INSERT INTO items (id, kind, title, parent_id, owner_id, address) VALUES ($1, $2, $3, $4, $5, $6)", [
    id,
    input.kind,
    input.title,
    input.parentId,
    ownerFor(caller),
    addressOf(input.kind, input.title),
  ]);
  await sql.query("INSERT INTO item_ancestors (item_id, ancestor_id, depth) VALUES ($1, $1, 0)", [id]);
  if (input.parentId !== null) {
    await sql.query(
      `INSERT INTO item_ancestors (item_id, ancestor_id, depth)
       SELECT $1, ancestor_id, depth + 1 FROM item_ancestors WHERE item_id = $2`,
      [id, input.parentId],
    );
  }
  return id;
}

function addressOf(kind: DriveItemKind, title: string): string | null {
  return kind === "page" ? drivePageAddress(title) : null;
}

export async function getItem(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveItem> {
  const row = await requireAccess(sql, caller, itemId, "read");
  const item = toDriveItem(row);
  if (row.kind === "screens" && (await screensReadOnly(sql))) item.readOnly = true;
  return (await withTeamNames(sql, await withReaders(sql, [item])))[0] ?? item;
}

export async function createFolder(
  sql: Sql,
  caller: DriveCaller,
  input: { title: string; parentId: string | null },
): Promise<DriveItem> {
  const id = await sql.transaction(async (tx) => {
    const created = await insertItem(tx, caller, { kind: "folder", title: input.title, parentId: input.parentId });
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.created",
      itemId: created,
      details: { kind: "folder" },
    });
    return created;
  });
  return getItem(sql, caller, id);
}

export async function moveIntoDrive(
  sql: Sql,
  caller: DriveCaller,
  input: { title: string; parentId: string | null; manifest: DriveManifest; madeBy?: DriveVersionMadeBy },
): Promise<DriveItem> {
  if (input.manifest.kind === "page") throw new DriveFailure("invalid", 400);
  const id = await sql.transaction(async (tx) => {
    const created = await insertItem(tx, caller, {
      kind: input.manifest.kind,
      title: input.title,
      parentId: input.parentId,
    });
    await tx.query(
      "INSERT INTO versions (item_id, number, author_id, made_by, made_by_model, manifest) VALUES ($1, 1, $2, $3, $4, $5)",
      [created, caller.personId, ...madeByColumns(input.madeBy), JSON.stringify(input.manifest)],
    );
    await attachBlobs(tx, caller, { itemId: created, number: 1 }, input.manifest);
    await tx.query("UPDATE items SET current_version = 1 WHERE id = $1", [created]);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.created",
      itemId: created,
      details: { kind: input.manifest.kind, ...madeByDetails(input.madeBy) },
    });
    return created;
  });
  return getItem(sql, caller, id);
}

export async function listChildren(sql: Sql, caller: DriveCaller, parentId: string | null): Promise<DriveItem[]> {
  if (parentId !== null) {
    const parent = await requireAccess(sql, caller, parentId, "read");
    if (parent.kind !== "folder") throw new DriveFailure("invalid", 400);
  }
  const result =
    parentId === null
      ? await sql.query(
          `${selectItemWithAccess} WHERE i.parent_id IS NULL AND i.owner_id = $1 AND i.trashed_at IS NULL ORDER BY i.kind = 'folder' DESC, i.updated_at DESC`,
          [caller.personId],
        )
      : await sql.query(
          `${selectItemWithAccess} WHERE i.parent_id = $2 AND i.trashed_at IS NULL ORDER BY i.kind = 'folder' DESC, i.updated_at DESC`,
          [caller.personId, parentId],
        );
  return withReaders(
    sql,
    result.rows
      .map((raw) => ItemRow.parse(raw))
      .filter((row) => canDo(accessOf(row), "read", row.kind))
      .map(toDriveItem),
  );
}

export async function renameItem(sql: Sql, caller: DriveCaller, itemId: string, title: string): Promise<DriveItem> {
  await sql.transaction(async (tx) => {
    const row = await requireAccess(tx, caller, itemId, "move");
    await tx.query("UPDATE items SET title = $2, address = $3, updated_at = now() WHERE id = $1", [
      itemId,
      title,
      addressOf(row.kind, title),
    ]);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.renamed",
      itemId,
      details: {},
    });
  });
  return getItem(sql, caller, itemId);
}

export async function resolveCommentsOnRemovedFrames(
  tx: Sql,
  caller: Pick<DriveCaller, "personId" | "deviceId">,
  itemId: string,
  frameChanges: DesignFrameChanges | undefined,
): Promise<void> {
  const removed = (frameChanges ?? []).filter((frame) => frame.change === "removed").map((frame) => frame.id);
  if (removed.length === 0) return;
  const resolved = await tx.query<{ id: string }>(
    `UPDATE comments SET resolved_at = now(), resolved_by = $3
     WHERE item_id = $1 AND parent_id IS NULL AND kind = 'comment' AND deleted_at IS NULL AND resolved_at IS NULL
       AND anchor->>'frame' = ANY($2::text[])
     RETURNING id`,
    [itemId, removed, caller.personId],
  );
  for (const comment of resolved.rows) {
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "comment.resolved",
      itemId,
      details: { comment: comment.id, frameRemoved: true },
    });
  }
}

async function hasLiveRoom(tx: Sql, itemId: string, current: number): Promise<boolean> {
  const room = await tx.query("SELECT 1 FROM document_rooms WHERE item_id = $1 AND base_version = $2", [
    itemId,
    current,
  ]);
  return room.rows.length > 0;
}

export async function addVersion(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: {
    baseVersion: number;
    manifest: DriveManifest;
    madeBy?: DriveVersionMadeBy;
    restoredFrom?: number;
    frameChanges?: DesignFrameChanges;
  },
): Promise<DriveItem> {
  if (input.manifest.kind === "page") throw new DriveFailure("invalid", 400);
  await sql.transaction(async (tx) => {
    const row = await requireAccess(tx, caller, itemId, "write");
    if (row.kind !== input.manifest.kind) throw new DriveFailure("invalid", 400);
    const locked = await tx.query<{ current_version: number }>(
      "SELECT current_version FROM items WHERE id = $1 FOR UPDATE",
      [itemId],
    );
    const current = Number(locked.rows[0]?.current_version ?? -1);
    if (input.restoredFrom === undefined && (await hasLiveRoom(tx, itemId, current))) {
      throw new DriveFailure("room_live", 409);
    }
    if (current !== input.baseVersion) throw new DriveFailure("version_conflict", 409);
    const next = current + 1;
    await tx.query(
      "INSERT INTO versions (item_id, number, author_id, made_by, made_by_model, manifest, frame_changes) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [
        itemId,
        next,
        caller.personId,
        ...madeByColumns(input.madeBy),
        JSON.stringify(input.manifest),
        input.frameChanges ? JSON.stringify(input.frameChanges) : null,
      ],
    );
    await attachBlobs(tx, caller, { itemId, number: next }, input.manifest);
    await tx.query("UPDATE items SET current_version = $2, updated_at = now() WHERE id = $1", [itemId, next]);
    await resolveCommentsOnRemovedFrames(tx, caller, itemId, input.frameChanges);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.version_added",
      itemId,
      details:
        input.restoredFrom === undefined
          ? { version: next, ...madeByDetails(input.madeBy) }
          : { version: next, restoredFrom: input.restoredFrom },
    });
  });
  return getItem(sql, caller, itemId);
}

export async function getVersion(sql: Sql, caller: DriveCaller, itemId: string, number: number): Promise<DriveVersion> {
  await requireAccess(sql, caller, itemId, "read");
  const result = await sql.query("SELECT * FROM versions WHERE item_id = $1 AND number = $2", [itemId, number]);
  if (!result.rows[0]) throw new DriveFailure("not_found", 404);
  const row = VersionRow.parse(result.rows[0]);
  const manifest = DriveManifest.parse(row.manifest);
  const authors = new Set([row.author_id]);
  if (manifest.kind === "page") {
    for (const trail of Object.values(manifest.tabs)) for (const entry of trail) authors.add(entry.authorId);
  }
  return {
    itemId: row.item_id,
    number: row.number,
    authorId: row.author_id,
    madeBy: madeByOf(row),
    manifest,
    createdAt: row.created_at.toISOString(),
    adminAuthorIds: await activeAdminIds(sql, [...authors]),
  };
}

const VersionSummaryRow = z.object({
  number: z.coerce.number().int(),
  created_at: z.coerce.date(),
  author_id: z.string(),
  made_by: z.enum(["person", "ai"]),
  made_by_model: z.string().nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  frame_changes: z.unknown(),
});

export async function listVersions(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveVersionSummary[]> {
  await requireAccess(sql, caller, itemId, "read");
  const result = await sql.query(
    `SELECT v.number, v.created_at, v.author_id, v.made_by, v.made_by_model, v.frame_changes, p.name, p.email
     FROM versions v LEFT JOIN people p ON p.id = v.author_id
     WHERE v.item_id = $1 ORDER BY v.number DESC LIMIT $2`,
    [itemId, maxDriveVersionList],
  );
  return result.rows.map((raw) => {
    const row = VersionSummaryRow.parse(raw);
    const frames = DesignFrameChanges.safeParse(row.frame_changes);
    return {
      number: row.number,
      author: row.email ? { id: row.author_id, name: row.name, email: row.email } : null,
      madeBy: madeByOf(row),
      createdAt: row.created_at.toISOString(),
      ...(frames.success ? { frames: frames.data } : {}),
    };
  });
}

async function designIn(blobs: BlobStore, manifest: DriveManifest) {
  if (manifest.kind !== "artifact" || manifest.artifactKind !== "design") return null;
  const blob = await blobs.get(manifest.content.sha256);
  if (!blob) return null;
  const parsed = parseEditableContent(designSpec, await new Response(blob.body).text());
  return parsed.ok ? parsed.content : null;
}

async function restoredFrameChanges(
  blobs: BlobStore,
  current: DriveManifest,
  restored: DriveManifest,
): Promise<DesignFrameChanges | undefined> {
  const before = await designIn(blobs, current);
  const after = before ? await designIn(blobs, restored) : null;
  return before && after ? designFrameChanges(before, after) : undefined;
}

export async function restoreVersion(
  sql: Sql,
  blobs: BlobStore,
  caller: DriveCaller,
  itemId: string,
  number: number,
  baseVersion: number,
): Promise<DriveItem> {
  const row = await requireAccess(sql, caller, itemId, "write");
  if (row.kind === "conversation" || row.kind === "folder" || row.kind === "page") {
    throw new DriveFailure("forbidden", 403);
  }
  if (number >= row.current_version) throw new DriveFailure("invalid", 400);
  if (baseVersion !== row.current_version) throw new DriveFailure("version_conflict", 409);
  const old = await getVersion(sql, caller, itemId, number);
  const current = await getVersion(sql, caller, itemId, row.current_version);
  const frameChanges = await restoredFrameChanges(blobs, current.manifest, old.manifest);
  return addVersion(sql, caller, itemId, {
    baseVersion,
    manifest: old.manifest,
    restoredFrom: number,
    ...(frameChanges ? { frameChanges } : {}),
  });
}

export async function relinkSubtree(tx: Sql, itemId: string, parentId: string | null): Promise<void> {
  await tx.query(
    `DELETE FROM item_ancestors
     WHERE item_id IN (SELECT item_id FROM item_ancestors WHERE ancestor_id = $1)
       AND ancestor_id IN (SELECT ancestor_id FROM item_ancestors WHERE item_id = $1 AND ancestor_id <> $1)`,
    [itemId],
  );
  if (parentId !== null) {
    await tx.query(
      `INSERT INTO item_ancestors (item_id, ancestor_id, depth)
       SELECT below.item_id, above.ancestor_id, above.depth + below.depth + 1
       FROM item_ancestors above CROSS JOIN item_ancestors below
       WHERE above.item_id = $2 AND below.ancestor_id = $1`,
      [itemId, parentId],
    );
  }
  await tx.query("UPDATE items SET parent_id = $2, updated_at = now() WHERE id = $1", [itemId, parentId]);
}
