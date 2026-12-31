import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  DriveBlockAnchor,
  DriveChatHandle,
  DriveCommentAnchor,
  DriveCommentImage,
  DriveCommentImageType,
  DriveFilmAnchor,
  DriveFrameAnchor,
  DrivePagePassage,
  DrivePagePiece,
  DriveRowAnchor,
  DriveScreenAnchor,
  DriveSlideAnchor,
  DriveVideoAnchor,
  DriveBoardAnchor,
  DriveCellAnchor,
  DriveFileManifest,
  type DriveCellShift,
  canDo,
  driveAgentHandle,
  isDriveFilm,
  isInstallableArtifactKind,
  maxDrivePendingMentions,
  maxDriveMentionResults,
  maxDriveComments,
  type AddCommentBody,
  type CommentNotificationReason,
  type DriveComment,
  type DriveCommentImageRef,
  type DriveCommentList,
  type EditCommentBody,
  type DriveMentionable,
  type DrivePendingMentions,
  type ServiceNotification,
} from "@polen/shared";
import { appendAudit } from "./audit.ts";
import { newDriveId, type DriveCaller } from "./auth.ts";
import type { BlobStore, StoredBlob } from "./blob-store.ts";
import { DriveFailure, accessOf, grantReaches, loadItem, requireAccess, type ItemRow } from "./items.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import { StoredPicture, pictureField } from "./readers.ts";
import { shiftCellAnchor } from "@polen/shared/spreadsheet";

const CommentRow = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  author_id: z.string(),
  legacy_author: z.string().nullable(),
  author_name: z.string().nullable(),
  author_email: z.string().nullable(),
  author_picture: StoredPicture,
  body: z.string().nullable(),
  version: z.coerce.number().int(),
  anchor: z.unknown().nullable(),
  kind: z.enum(["comment", "note"]).default("comment"),
  category: z.string().nullable().optional(),
  made_by: z.enum(["person", "ai"]).default("person"),
  resolved_at: z.coerce.date().nullable().optional(),
  resolved_by: z.string().nullable().optional(),
  resolved_by_name: z.string().nullable().optional(),
  created_at: z.coerce.date(),
  deleted_at: z.coerce.date().nullable(),
  edited_at: z.coerce.date().nullable().optional(),
  images: z.array(DriveCommentImage).nullable().optional(),
  mentions: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .nullable()
    .optional(),
});
const ParentRow = z.object({
  parent_id: z.string().nullable(),
  author_id: z.string(),
  deleted_at: z.coerce.date().nullable(),
});
const MentionedRow = z.object({ id: z.string(), email: z.string() });
const MentionableRow = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  picture: StoredPicture,
});

function likeEscaped(text: string): string {
  return text.toLowerCase().replace(/[\\%_]/g, (match) => `\\${match}`);
}

function likePattern(text: string): string {
  return `%${likeEscaped(text)}%`;
}

export async function mentionable(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  query: string,
): Promise<DriveMentionable> {
  await requireAccess(sql, caller, itemId, "comment");
  const result = await sql.query(
    `SELECT p.id, p.email, p.name, p.picture FROM people p
     WHERE p.active AND NOT p.is_agent AND p.id <> $2
       AND (lower(p.email) LIKE $3 OR lower(COALESCE(p.name, '')) LIKE $3)
       AND (
         EXISTS (SELECT 1 FROM item_ancestors a JOIN items i ON i.id = a.ancestor_id
                 WHERE a.item_id = $1 AND i.owner_id = p.id)
         OR EXISTS (SELECT 1 FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id
                    WHERE a.item_id = $1 AND ${grantReaches("p.id")}))
     ORDER BY CASE
         WHEN lower(COALESCE(p.name, '')) LIKE $5 THEN 0
         WHEN lower(COALESCE(p.name, '')) LIKE $6 THEN 1
         WHEN lower(p.email) LIKE $5 THEN 2
         ELSE 3
       END, lower(COALESCE(p.name, p.email)), p.id
     LIMIT $4`,
    [
      itemId,
      caller.personId,
      likePattern(query),
      maxDriveMentionResults,
      `${likeEscaped(query)}%`,
      `% ${likeEscaped(query)}%`,
    ],
  );
  return {
    people: result.rows.map((raw) => {
      const row = MentionableRow.parse(raw);
      return { id: row.id, email: row.email, name: row.name, ...pictureField(row.picture) };
    }),
  };
}
const OwnRow = z.object({ author_id: z.string(), deleted_at: z.coerce.date().nullable() });

const selectComments = `
  SELECT c.id, c.parent_id, c.author_id, c.legacy_author, p.name AS author_name, p.email AS author_email, p.picture AS author_picture,
    c.body, c.version, c.anchor, c.kind, c.category, c.made_by, c.resolved_at, c.resolved_by, c.created_at, c.deleted_at,
    c.edited_at,
    (SELECT COALESCE(r.name, r.email) FROM people r WHERE r.id = c.resolved_by) AS resolved_by_name,
    (SELECT json_agg(json_build_object('position', i.position, 'mediaType', i.media_type, 'size', b.size) ORDER BY i.position)
       FROM comment_images i JOIN blobs b ON b.sha256 = i.sha256 WHERE i.comment_id = c.id) AS images,
    (SELECT json_agg(json_build_object('id', mp.id, 'name', COALESCE(mp.name, mp.email)) ORDER BY mp.id)
       FROM comment_mentions m JOIN people mp ON mp.id = m.person_id WHERE m.comment_id = c.id) AS mentions
  FROM comments c LEFT JOIN people p ON p.id = c.author_id`;

function toComment(row: z.infer<typeof CommentRow>, caller: DriveCaller): DriveComment {
  const anchor = row.anchor === null ? null : DriveCommentAnchor.safeParse(row.anchor);
  const screen = row.anchor === null || anchor?.success ? null : DriveScreenAnchor.safeParse(row.anchor);
  const page =
    row.anchor === null || anchor?.success || screen?.success ? null : DrivePagePassage.safeParse(row.anchor);
  const tableRow =
    row.anchor === null || anchor?.success || screen?.success || page?.success
      ? null
      : DriveRowAnchor.safeParse(row.anchor);
  const frame =
    row.anchor === null || anchor?.success || screen?.success || page?.success || tableRow?.success
      ? null
      : DriveFrameAnchor.safeParse(row.anchor);
  const block =
    row.anchor === null || anchor?.success || screen?.success || page?.success || tableRow?.success || frame?.success
      ? null
      : DriveBlockAnchor.safeParse(row.anchor);
  const slide =
    row.anchor === null ||
    anchor?.success ||
    screen?.success ||
    page?.success ||
    tableRow?.success ||
    frame?.success ||
    block?.success
      ? null
      : DriveSlideAnchor.safeParse(row.anchor);
  const board =
    row.anchor === null ||
    anchor?.success ||
    screen?.success ||
    page?.success ||
    tableRow?.success ||
    frame?.success ||
    block?.success ||
    slide?.success
      ? null
      : DriveBoardAnchor.safeParse(row.anchor);
  const cells =
    row.anchor === null ||
    anchor?.success ||
    screen?.success ||
    page?.success ||
    tableRow?.success ||
    frame?.success ||
    block?.success ||
    slide?.success ||
    board?.success
      ? null
      : DriveCellAnchor.safeParse(row.anchor);
  const pagePiece = DrivePagePiece.safeParse(row.anchor);
  const video = DriveVideoAnchor.safeParse(row.anchor);
  const film = DriveFilmAnchor.safeParse(row.anchor);
  return {
    id: row.id,
    parentId: row.parent_id,
    author: row.author_email
      ? { id: row.author_id, name: row.author_name, email: row.author_email, ...pictureField(row.author_picture) }
      : null,
    ...(row.legacy_author ? { legacyAuthor: row.legacy_author } : {}),
    body: row.deleted_at ? null : row.body,
    version: row.version,
    anchor: anchor?.success ? anchor.data : null,
    ...(screen?.success ? { screen: screen.data } : {}),
    ...(page?.success ? { page: page.data } : {}),
    ...(tableRow?.success ? { row: tableRow.data } : {}),
    ...(frame?.success ? { frame: frame.data } : {}),
    ...(block?.success ? { block: block.data } : {}),
    ...(slide?.success ? { slide: slide.data } : {}),
    ...(board?.success ? { board: board.data } : {}),
    ...(cells?.success ? { cells: cells.data } : {}),
    ...(pagePiece.success ? { pagePiece: pagePiece.data } : {}),
    ...(video.success ? { video: video.data } : {}),
    ...(film.success ? { film: film.data } : {}),
    ...(row.kind === "note" ? { kind: "note" as const, category: row.category ?? null } : {}),
    ...(row.made_by === "ai" ? { madeBy: "ai" as const } : {}),
    ...(row.resolved_at && row.resolved_by
      ? {
          resolved: {
            by: { id: row.resolved_by, name: row.resolved_by_name ?? null },
            at: row.resolved_at.toISOString(),
          },
        }
      : {}),
    ...(row.images?.length && !row.deleted_at ? { images: row.images } : {}),
    ...(row.mentions?.length && !row.deleted_at ? { mentions: row.mentions } : {}),
    ...(row.edited_at && !row.deleted_at ? { edited: row.edited_at.toISOString() } : {}),
    createdAt: row.created_at.toISOString(),
    deleted: row.deleted_at !== null,
    mine: row.author_id === caller.personId,
  };
}

export async function listComments(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveCommentList> {
  const item = await requireAccess(sql, caller, itemId, "read");
  const result = await sql.query(`${selectComments} WHERE c.item_id = $1 ORDER BY c.created_at, c.id LIMIT $2`, [
    itemId,
    maxDriveComments,
  ]);
  const rows = result.rows.map((raw) => CommentRow.parse(raw));
  const answered = new Set(rows.flatMap((row) => (row.parent_id && !row.deleted_at ? [row.parent_id] : [])));
  return {
    comments: rows.filter((row) => !row.deleted_at || answered.has(row.id)).map((row) => toComment(row, caller)),
    canComment: canDo(accessOf(item), "comment", item.kind),
  };
}

async function commentRecipients(
  sql: Sql,
  input: { itemId: string; commenterId: string; parentAuthorId: string | null; mentions: readonly string[] },
): Promise<{ email: string; reason: CommentNotificationReason }[]> {
  const reasons = new Map<string, CommentNotificationReason>();
  if (input.parentAuthorId) reasons.set(input.parentAuthorId, "reply");
  for (const mentioned of input.mentions) reasons.set(mentioned, "mention");
  reasons.delete(input.commenterId);
  if (reasons.size === 0) return [];
  const people = await sql.query("SELECT id, email FROM people WHERE id = ANY($1) AND active ORDER BY email", [
    [...reasons.keys()],
  ]);
  const recipients: { email: string; reason: CommentNotificationReason }[] = [];
  for (const raw of people.rows) {
    const person = MentionedRow.parse(raw);
    const item = await loadItem(sql, person.id, input.itemId);
    if (!item || item.trashed_at || !canDo(accessOf(item), "read", item.kind)) continue;
    recipients.push({ email: person.email, reason: reasons.get(person.id) ?? "mention" });
  }
  return recipients;
}

const slideArtifactKinds: ReadonlySet<string> = new Set(["presentation", "deck"]);

const ArtifactKindRow = z.object({ artifact_kind: z.string().nullable() });

async function artifactKindOf(sql: Sql, item: ItemRow): Promise<string | null> {
  if (item.kind !== "artifact") return null;
  const found = await sql.query(
    "SELECT manifest->>'artifactKind' AS artifact_kind FROM versions WHERE item_id = $1 AND number = $2",
    [item.id, item.current_version],
  );
  return found.rows[0] ? ArtifactKindRow.parse(found.rows[0]).artifact_kind : null;
}

const ManifestRow = z.object({ manifest: z.unknown() });

export async function isFilmItem(sql: Sql, item: { id: string; kind: string; version: number }): Promise<boolean> {
  if (item.kind !== "file") return false;
  const found = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    item.id,
    item.version,
  ]);
  const manifest = found.rows[0] ? DriveFileManifest.safeParse(ManifestRow.parse(found.rows[0]).manifest) : null;
  return manifest?.success === true && isDriveFilm(manifest.data.blob);
}

async function takesPassages(sql: Sql, item: ItemRow): Promise<boolean> {
  if (item.kind === "page") return true;
  const artifactKind = await artifactKindOf(sql, item);
  return artifactKind !== null && isInstallableArtifactKind(artifactKind);
}

export async function addComment(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: AddCommentBody,
  notifier: DriveNotifier = silentNotifier,
): Promise<DriveComment> {
  const { id, notice } = await sql.transaction(async (tx) => {
    const item = await requireAccess(tx, caller, itemId, "comment");
    const parentId = input.parentId ?? null;
    let parentAuthorId: string | null = null;
    if (parentId !== null) {
      if (
        input.anchor ||
        input.page ||
        input.row ||
        input.frame ||
        input.block ||
        input.slide ||
        input.board ||
        input.cells ||
        input.video ||
        input.film ||
        input.pagePiece
      ) {
        throw new DriveFailure("invalid", 400);
      }
      const parent = await tx.query(
        "SELECT parent_id, author_id, deleted_at FROM comments WHERE id = $1 AND item_id = $2",
        [parentId, itemId],
      );
      const row = parent.rows[0] ? ParentRow.parse(parent.rows[0]) : null;
      if (!row || row.parent_id !== null || row.deleted_at) throw new DriveFailure("not_found", 404);
      parentAuthorId = row.author_id;
    }
    if (input.anchor && item.kind !== "conversation") throw new DriveFailure("invalid", 400);
    if ((input.page || input.pagePiece) && !(await takesPassages(tx, item))) throw new DriveFailure("invalid", 400);
    if (input.row && item.kind !== "artifact") throw new DriveFailure("invalid", 400);
    if (input.frame && item.kind !== "artifact") throw new DriveFailure("invalid", 400);
    if (input.block && (await artifactKindOf(tx, item)) !== "document") throw new DriveFailure("invalid", 400);
    if (input.slide && !slideArtifactKinds.has((await artifactKindOf(tx, item)) ?? "")) {
      throw new DriveFailure("invalid", 400);
    }
    if (input.board && (await artifactKindOf(tx, item)) !== "board") throw new DriveFailure("invalid", 400);
    if (input.cells && (await artifactKindOf(tx, item)) !== "spreadsheet") throw new DriveFailure("invalid", 400);
    if (input.video && (await artifactKindOf(tx, item)) !== "video") throw new DriveFailure("invalid", 400);
    if (input.film && !(await isFilmItem(tx, { id: item.id, kind: item.kind, version: item.current_version }))) {
      throw new DriveFailure("invalid", 400);
    }
    const places = [
      input.anchor,
      input.screen,
      input.page,
      input.row,
      input.frame,
      input.block,
      input.slide,
      input.board,
      input.cells,
      input.video,
      input.film,
      input.pagePiece,
    ];
    if (places.filter(Boolean).length > 1) {
      throw new DriveFailure("invalid", 400);
    }
    if (input.screen) {
      if (parentId !== null || item.kind !== "screens") throw new DriveFailure("invalid", 400);
      await requireScreenVersion(tx, itemId, input.screen.screen, input.screen.version);
    }
    const note = input.kind === "note";
    if (note && (parentId !== null || (input.mentions?.length ?? 0) > 0)) throw new DriveFailure("invalid", 400);
    if (!note && input.category !== undefined) throw new DriveFailure("invalid", 400);
    const created = newDriveId();
    const anchor =
      input.anchor ??
      input.screen ??
      input.page ??
      input.row ??
      input.frame ??
      input.block ??
      input.slide ??
      input.board ??
      input.cells ??
      input.video ??
      input.film ??
      input.pagePiece ??
      null;
    await tx.query(
      `INSERT INTO comments (id, item_id, parent_id, author_id, body, version, anchor, kind, category, made_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        created,
        itemId,
        parentId,
        caller.personId,
        input.body,
        item.current_version,
        anchor ? JSON.stringify(anchor) : null,
        note ? "note" : "comment",
        note ? (input.category ?? null) : null,
        caller.app || caller.agent ? "ai" : "person",
      ],
    );
    await attachImages(tx, caller, created, input.images ?? []);
    const mentioned = [...new Set(input.mentions ?? [])].filter((person) => person !== caller.personId);
    if (mentioned.length > 0) {
      await tx.query(
        `INSERT INTO comment_mentions (comment_id, person_id)
         SELECT $1, p.id FROM people p WHERE p.id = ANY($2::text[])`,
        [created, mentioned],
      );
    }
    if (parentId !== null) {
      await tx.query("UPDATE comments SET resolved_at = NULL, resolved_by = NULL WHERE id = $1", [parentId]);
    }
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "comment.added",
      itemId,
      details: { comment: created, reply: parentId !== null },
    });
    const recipients = await commentRecipients(tx, {
      itemId,
      commenterId: caller.personId,
      parentAuthorId,
      mentions: input.mentions ?? [],
    });
    const notice: ServiceNotification | null =
      recipients.length === 0
        ? null
        : {
            kind: "drive_comment",
            actor: { email: caller.email, name: caller.name?.trim() || null },
            item: { id: item.id, title: item.title, kind: item.kind },
            commentId: created,
            recipients,
          };
    return { id: created, notice };
  });
  if (notice) notifier.send(notice);
  const found = await sql.query(`${selectComments} WHERE c.id = $1`, [id]);
  return toComment(CommentRow.parse(found.rows[0]), caller);
}

async function requireScreenVersion(tx: Sql, itemId: string, key: string, version: number): Promise<void> {
  const found = await tx.query(
    `SELECT 1 FROM screens_files f JOIN screens s ON s.file_id = COALESCE(f.proposal_of, f.item_id)
     WHERE f.item_id = $1 AND s.key = $2 AND s.latest_version >= $3`,
    [itemId, key, version],
  );
  if (found.rows.length === 0) throw new DriveFailure("invalid", 400);
}

export async function resolveComment(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  commentId: string,
  reopen: boolean,
): Promise<DriveComment> {
  await sql.transaction(async (tx) => {
    await requireAccess(tx, caller, itemId, "comment");
    const found = await tx.query("SELECT parent_id, kind, deleted_at FROM comments WHERE id = $1 AND item_id = $2", [
      commentId,
      itemId,
    ]);
    const row = found.rows[0] as { parent_id: string | null; kind: string; deleted_at: Date | null } | undefined;
    if (!row || row.deleted_at) throw new DriveFailure("not_found", 404);
    if (row.parent_id !== null || row.kind === "note") throw new DriveFailure("invalid", 400);
    await tx.query(
      reopen
        ? "UPDATE comments SET resolved_at = NULL, resolved_by = NULL WHERE id = $1"
        : "UPDATE comments SET resolved_at = now(), resolved_by = $2 WHERE id = $1 AND resolved_at IS NULL",
      reopen ? [commentId] : [commentId, caller.personId],
    );
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: reopen ? "comment.reopened" : "comment.resolved",
      itemId,
      details: { comment: commentId },
    });
  });
  const result = await sql.query(`${selectComments} WHERE c.id = $1`, [commentId]);
  return toComment(CommentRow.parse(result.rows[0]), caller);
}

const PendingRow = z.object({
  id: z.string(),
  item_id: z.string(),
  thread_id: z.string(),
  created_at: z.coerce.date(),
});

const handlePattern = (handle: string) => `(^|[^[:alnum:]_])@${handle}([^[:alnum:]_-]|$)`;

async function handleRows(sql: Sql, handle: string) {
  const result = await sql.query(
    `SELECT c.id, c.item_id, COALESCE(c.parent_id, c.id) AS thread_id, c.created_at
     FROM comments c
     JOIN comments root ON root.id = COALESCE(c.parent_id, c.id)
     JOIN items i ON i.id = c.item_id
     WHERE i.kind = 'screens' AND i.trashed_at IS NULL AND c.made_by = 'person' AND c.kind = 'comment'
       AND c.deleted_at IS NULL AND root.deleted_at IS NULL AND root.resolved_at IS NULL
       AND c.body ~* $1
       AND NOT EXISTS (
         SELECT 1 FROM comments answer
         WHERE answer.item_id = c.item_id AND answer.made_by = 'ai' AND answer.deleted_at IS NULL
           AND COALESCE(answer.parent_id, answer.id) = COALESCE(c.parent_id, c.id)
           AND answer.created_at >= c.created_at AND answer.id <> c.id)
     ORDER BY c.created_at, c.id
     LIMIT $2`,
    [handlePattern(DriveChatHandle.parse(handle)), maxDrivePendingMentions * 4],
  );
  return result.rows.map((raw) => PendingRow.parse(raw));
}

export async function pendingMentions(
  sql: Sql,
  caller: DriveCaller,
  handle: string = driveAgentHandle,
): Promise<DrivePendingMentions> {
  const result = await sql.query(
    `SELECT c.id, c.item_id, COALESCE(c.parent_id, c.id) AS thread_id, c.created_at
     FROM comment_mentions m
     JOIN comments c ON c.id = m.comment_id
     JOIN comments root ON root.id = COALESCE(c.parent_id, c.id)
     JOIN items i ON i.id = c.item_id
     WHERE m.person_id = $1 AND c.deleted_at IS NULL AND root.deleted_at IS NULL AND root.resolved_at IS NULL
       AND i.trashed_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM comments answer
         WHERE answer.item_id = c.item_id AND answer.author_id = $1 AND answer.deleted_at IS NULL
           AND COALESCE(answer.parent_id, answer.id) = COALESCE(c.parent_id, c.id)
           AND answer.created_at >= c.created_at AND answer.id <> c.id)
     ORDER BY c.created_at, c.id
     LIMIT $2`,
    [caller.personId, maxDrivePendingMentions * 2],
  );
  const personal = result.rows.map((raw) => PendingRow.parse(raw));
  const handled = caller.app || caller.agent ? await handleRows(sql, handle) : [];
  const seen = new Set<string>();
  const rows = [...personal, ...handled]
    .filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)))
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || a.id.localeCompare(b.id));
  const mentions: DrivePendingMentions["mentions"] = [];
  for (const row of rows) {
    const item = await loadItem(sql, caller.personId, row.item_id);
    if (!item || item.trashed_at || !canDo(accessOf(item), "comment", item.kind)) continue;
    const found = await sql.query(`${selectComments} WHERE c.id = $1`, [row.id]);
    mentions.push({
      item: { id: item.id, title: item.title, kind: item.kind },
      comment: toComment(CommentRow.parse(found.rows[0]), caller),
      threadId: row.thread_id,
    });
    if (mentions.length >= maxDrivePendingMentions) break;
  }
  return { mentions };
}

const SizeRow = z.object({ size: z.coerce.number().int() });

async function attachImages(
  tx: Sql,
  caller: DriveCaller,
  commentId: string,
  images: readonly DriveCommentImageRef[],
): Promise<void> {
  for (const [position, image] of images.entries()) {
    const found = await tx.query(
      `SELECT b.size FROM blobs b
       WHERE b.sha256 = $1 AND EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)`,
      [image.sha256, caller.personId],
    );
    const row = found.rows[0] ? SizeRow.parse(found.rows[0]) : null;
    if (!row) throw new DriveFailure("blob_missing", 400);
    if (row.size !== image.size) throw new DriveFailure("invalid", 400);
    await tx.query("INSERT INTO comment_images (comment_id, position, sha256, media_type) VALUES ($1, $2, $3, $4)", [
      commentId,
      position,
      image.sha256,
      image.mediaType,
    ]);
  }
}

const EditableRow = z.object({ author_id: z.string(), deleted_at: z.coerce.date().nullable() });

export async function editComment(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  commentId: string,
  input: EditCommentBody,
): Promise<DriveComment> {
  await sql.transaction(async (tx) => {
    await requireAccess(tx, caller, itemId, "comment");
    const found = await tx.query(
      "SELECT author_id, deleted_at FROM comments WHERE id = $1 AND item_id = $2 FOR UPDATE",
      [commentId, itemId],
    );
    const row = found.rows[0] ? EditableRow.parse(found.rows[0]) : null;
    if (!row || row.deleted_at) throw new DriveFailure("not_found", 404);
    if (row.author_id !== caller.personId) throw new DriveFailure("forbidden", 403);
    await tx.query("UPDATE comments SET body = $2, edited_at = now() WHERE id = $1", [commentId, input.body]);
    const mentioned = [...new Set(input.mentions ?? [])].filter((person) => person !== caller.personId);
    if (mentioned.length > 0) {
      await tx.query(
        `INSERT INTO comment_mentions (comment_id, person_id)
         SELECT $1, p.id FROM people p WHERE p.id = ANY($2::text[])
         ON CONFLICT DO NOTHING`,
        [commentId, mentioned],
      );
    }
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "comment.edited",
      itemId,
      details: { comment: commentId },
    });
  });
  const found = await sql.query(`${selectComments} WHERE c.id = $1`, [commentId]);
  return toComment(CommentRow.parse(found.rows[0]), caller);
}

const ImageRow = z.object({ sha256: z.string(), media_type: DriveCommentImageType });

export async function readCommentImage(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  commentId: string,
  position: number,
): Promise<{ blob: StoredBlob; mediaType: DriveCommentImageType }> {
  await requireAccess(sql, caller, itemId, "read");
  const found = await sql.query(
    `SELECT i.sha256, i.media_type FROM comment_images i JOIN comments c ON c.id = i.comment_id
     WHERE c.id = $1 AND c.item_id = $2 AND c.deleted_at IS NULL AND i.position = $3`,
    [commentId, itemId, position],
  );
  const row = found.rows[0] ? ImageRow.parse(found.rows[0]) : null;
  if (!row) throw new DriveFailure("not_found", 404);
  const blob = await store.get(row.sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  return { blob, mediaType: row.media_type };
}

const NoteRow = z.object({ kind: z.string(), deleted_at: z.coerce.date().nullable() });

export async function removeNote(sql: Sql, caller: DriveCaller, itemId: string, noteId: string): Promise<void> {
  const found = await sql.query("SELECT kind, deleted_at FROM comments WHERE id = $1 AND item_id = $2", [
    noteId,
    itemId,
  ]);
  const row = found.rows[0] ? NoteRow.parse(found.rows[0]) : null;
  if (!row || row.deleted_at || row.kind !== "note") throw new DriveFailure("not_found", 404);
  await deleteComment(sql, caller, itemId, noteId);
}

export async function deleteComment(sql: Sql, caller: DriveCaller, itemId: string, commentId: string): Promise<void> {
  await sql.transaction(async (tx) => {
    const item = await requireAccess(tx, caller, itemId, "read");
    const found = await tx.query("SELECT author_id, deleted_at FROM comments WHERE id = $1 AND item_id = $2", [
      commentId,
      itemId,
    ]);
    const row = found.rows[0] ? OwnRow.parse(found.rows[0]) : null;
    if (!row || row.deleted_at) throw new DriveFailure("not_found", 404);
    if (row.author_id !== caller.personId && !item.is_owner) throw new DriveFailure("forbidden", 403);
    await tx.query("UPDATE comments SET body = NULL, deleted_at = now() WHERE id = $1", [commentId]);
    await tx.query("DELETE FROM comment_images WHERE comment_id = $1", [commentId]);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "comment.deleted",
      itemId,
      details: { comment: commentId, byOwner: row.author_id !== caller.personId },
    });
  });
}

const AnchoredRow = z.object({ id: z.string(), anchor: z.unknown() });

export async function shiftCellComments(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  shifts: readonly DriveCellShift[],
): Promise<{ moved: number }> {
  return sql.transaction(async (tx) => {
    const item = await requireAccess(tx, caller, itemId, "write");
    if ((await artifactKindOf(tx, item)) !== "spreadsheet") throw new DriveFailure("invalid", 400);
    const sheets = [...new Set(shifts.map((shift) => shift.sheet))];
    const found = await tx.query(
      `SELECT id, anchor FROM comments
        WHERE item_id = $1 AND parent_id IS NULL AND deleted_at IS NULL AND anchor ? 'range' AND anchor->>'sheet' = ANY($2)
        FOR UPDATE`,
      [itemId, sheets],
    );
    let moved = 0;
    for (const row of found.rows.map((entry) => AnchoredRow.parse(entry))) {
      const parsed = DriveCellAnchor.safeParse(row.anchor);
      if (!parsed.success) continue;
      let anchor = parsed.data;
      let changed = false;
      for (const shift of shifts) {
        const next = shiftCellAnchor(anchor, shift);
        if (!next) continue;
        anchor = next;
        changed = true;
      }
      if (!changed) continue;
      await tx.query("UPDATE comments SET anchor = $1 WHERE id = $2", [JSON.stringify(anchor), row.id]);
      moved += 1;
    }
    return { moved };
  });
}
