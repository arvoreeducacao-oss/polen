import { z } from "zod";
import {
  ScreenKey,
  canDo,
  maxScreenLinks,
  maxScreenParts,
  maxScreenStickies,
  maxScreenVersionList,
  type LinkScreensBody,
  type ScreenLinkList,
  type ScreenPartDetail,
  type ScreenPartList,
  type ScreenSticky,
  type ScreenStickyList,
  type UpdateStickyBody,
  type WritePartBody,
  type WriteStickyBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import { newDriveId, type DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure, accessOf } from "./items.ts";
import { openFile, storeHtml, touchFile } from "./screens.ts";

const PartRow = z.object({
  number: z.coerce.number().int(),
  html_sha256: z.string(),
  note: z.string().nullable(),
  author_id: z.string(),
  author_name: z.string().nullable(),
  created_at: z.coerce.date(),
});

const PartSummaryRow = z.object({ name: z.string(), latest: z.coerce.number().int(), updated_at: z.coerce.date() });

const LinkRow = z.object({ from_key: z.string(), el: z.string(), to_key: z.string(), label: z.string().nullable() });

const StickyRow = z.object({
  id: z.string(),
  text: z.string(),
  color: z.enum(["yellow", "pink", "green", "blue"]),
  section: z.string().nullable(),
  x: z.coerce.number().int(),
  y: z.coerce.number().int(),
  created_by: z.string(),
  created_by_name: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date().nullable(),
});

function partName(name: string): string {
  if (!ScreenKey.safeParse(name).success) throw new DriveFailure("not_found", 404);
  return name;
}

async function readText(store: BlobStore, sha256: string): Promise<string> {
  const blob = await store.get(sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  return new Response(blob.body).text();
}

export async function listParts(sql: Sql, caller: DriveCaller, itemId: string): Promise<ScreenPartList> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const result = await sql.query(
    `SELECT name, max(number) AS latest, max(created_at) AS updated_at FROM screen_parts
     WHERE file_id = $1 GROUP BY name ORDER BY name LIMIT $2`,
    [fileId, maxScreenParts],
  );
  return {
    parts: result.rows.map((raw) => {
      const row = PartSummaryRow.parse(raw);
      return { name: row.name, latest: row.latest, updatedAt: row.updated_at.toISOString() };
    }),
  };
}

export async function readPart(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  name: string,
  version?: number,
): Promise<ScreenPartDetail> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const result = await sql.query(
    `SELECT p.number, p.html_sha256, p.note, p.author_id, p.created_at,
       (SELECT COALESCE(o.name, o.email) FROM people o WHERE o.id = p.author_id) AS author_name
     FROM screen_parts p WHERE p.file_id = $1 AND p.name = $2 ORDER BY p.number DESC LIMIT $3`,
    [fileId, partName(name), maxScreenVersionList],
  );
  const rows = result.rows.map((raw) => PartRow.parse(raw));
  const chosen = version === undefined ? rows[0] : rows.find((row) => row.number === version);
  if (!chosen) throw new DriveFailure("not_found", 404);
  return {
    name,
    version: chosen.number,
    html: await readText(store, chosen.html_sha256),
    versions: rows.map((row) => ({
      number: row.number,
      note: row.note,
      author: { id: row.author_id, name: row.author_name ?? "" },
      createdAt: row.created_at.toISOString(),
    })),
  };
}

export async function writePart(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  name: string,
  input: WritePartBody,
): Promise<ScreenPartDetail> {
  await sql.transaction(async (tx) => {
    const { fileId } = await openFile(tx, caller, itemId, "write");
    const key = partName(name);
    const latest = await tx.query<{ number: number; html_sha256: string }>(
      "SELECT number, html_sha256 FROM screen_parts WHERE file_id = $1 AND name = $2 ORDER BY number DESC LIMIT 1",
      [fileId, key],
    );
    const sha256 = await storeHtml(tx, store, caller, input.html);
    if (latest.rows[0]?.html_sha256 === sha256) return;
    if (!latest.rows[0]) {
      const count = await tx.query<{ count: number }>(
        "SELECT count(DISTINCT name) AS count FROM screen_parts WHERE file_id = $1",
        [fileId],
      );
      if (Number(count.rows[0]?.count ?? 0) >= maxScreenParts) throw new DriveFailure("storage_full", 413);
    }
    const next = Number(latest.rows[0]?.number ?? 0) + 1;
    await tx.query(
      "INSERT INTO screen_parts (file_id, name, number, html_sha256, note, author_id) VALUES ($1, $2, $3, $4, $5, $6)",
      [fileId, key, next, sha256, input.note ?? null, caller.personId],
    );
    await touchFile(tx, fileId);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screen.part_changed",
      itemId,
      details: { part: key, version: next },
    });
  });
  return readPart(sql, store, caller, itemId, name);
}

export async function listLinks(sql: Sql, caller: DriveCaller, itemId: string): Promise<ScreenLinkList> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const result = await sql.query(
    "SELECT from_key, el, to_key, label FROM screen_links WHERE file_id = $1 ORDER BY created_at, from_key LIMIT $2",
    [fileId, maxScreenLinks],
  );
  return {
    links: result.rows.map((raw) => {
      const row = LinkRow.parse(raw);
      return { from: row.from_key, el: row.el || null, to: row.to_key, label: row.label };
    }),
  };
}

export async function linkScreens(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: LinkScreensBody,
): Promise<ScreenLinkList> {
  await sql.transaction(async (tx) => {
    const { fileId } = await openFile(tx, caller, itemId, "write");
    if (input.remove) {
      await tx.query(
        `DELETE FROM screen_links WHERE file_id = $1 AND from_key = $2 AND to_key = $3 AND ($4::text IS NULL OR el = $4)`,
        [fileId, input.from, input.to, input.el ?? null],
      );
    } else {
      const known = await tx.query<{ key: string }>(
        "SELECT key FROM screens WHERE file_id = $1 AND key = ANY($2::text[])",
        [fileId, [input.from, input.to]],
      );
      if (new Set(known.rows.map((row) => row.key)).size !== new Set([input.from, input.to]).size) {
        throw new DriveFailure("invalid", 400);
      }
      const count = await tx.query<{ count: number }>("SELECT count(*) AS count FROM screen_links WHERE file_id = $1", [
        fileId,
      ]);
      if (Number(count.rows[0]?.count ?? 0) >= maxScreenLinks) throw new DriveFailure("storage_full", 413);
      await tx.query(
        `INSERT INTO screen_links (file_id, from_key, el, to_key, label, created_by) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (file_id, from_key, el, to_key) DO UPDATE SET label = EXCLUDED.label`,
        [fileId, input.from, input.el ?? "", input.to, input.label ?? null, caller.personId],
      );
    }
    await touchFile(tx, fileId);
  });
  return listLinks(sql, caller, itemId);
}

function toSticky(raw: unknown): ScreenSticky {
  const row = StickyRow.parse(raw);
  return {
    id: row.id,
    text: row.text,
    color: row.color,
    section: row.section,
    x: row.x,
    y: row.y,
    createdBy: { id: row.created_by, name: row.created_by_name ?? "" },
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
  };
}

const selectStickies = `SELECT s.*, (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = s.created_by) AS created_by_name
  FROM screen_stickies s`;

export async function listStickies(sql: Sql, caller: DriveCaller, itemId: string): Promise<ScreenStickyList> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  const result = await sql.query(`${selectStickies} WHERE s.file_id = $1 ORDER BY s.created_at LIMIT $2`, [
    fileId,
    maxScreenStickies,
  ]);
  return { stickies: result.rows.map(toSticky) };
}

export async function addSticky(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: WriteStickyBody,
): Promise<ScreenSticky> {
  const id = await sql.transaction(async (tx) => {
    const { fileId } = await openFile(tx, caller, itemId, "comment");
    const count = await tx.query<{ count: number }>(
      "SELECT count(*) AS count FROM screen_stickies WHERE file_id = $1",
      [fileId],
    );
    if (Number(count.rows[0]?.count ?? 0) >= maxScreenStickies) throw new DriveFailure("storage_full", 413);
    const created = newDriveId();
    await tx.query(
      "INSERT INTO screen_stickies (id, file_id, text, color, section, x, y, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [created, fileId, input.text, input.color, input.section ?? null, input.x, input.y, caller.personId],
    );
    return created;
  });
  const result = await sql.query(`${selectStickies} WHERE s.id = $1`, [id]);
  return toSticky(result.rows[0]);
}

const StickyOwnerRow = z.object({ created_by: z.string() });

async function openOwnSticky(tx: Sql, caller: DriveCaller, itemId: string, stickyId: string): Promise<string> {
  const { item, fileId } = await openFile(tx, caller, itemId, "comment");
  const found = await tx.query("SELECT created_by FROM screen_stickies WHERE id = $1 AND file_id = $2 FOR UPDATE", [
    stickyId,
    fileId,
  ]);
  const row = found.rows[0] ? StickyOwnerRow.parse(found.rows[0]) : null;
  if (!row) throw new DriveFailure("not_found", 404);
  if (row.created_by !== caller.personId && !canDo(accessOf(item), "write", item.kind)) {
    throw new DriveFailure("forbidden", 403);
  }
  return fileId;
}

export async function updateSticky(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  stickyId: string,
  input: UpdateStickyBody,
): Promise<ScreenSticky> {
  await sql.transaction(async (tx) => {
    const fileId = await openOwnSticky(tx, caller, itemId, stickyId);
    const updated = await tx.query(
      `UPDATE screen_stickies SET text = COALESCE($3, text), color = COALESCE($4, color),
         section = CASE WHEN $5::boolean THEN $6 ELSE section END, x = COALESCE($7, x), y = COALESCE($8, y),
         updated_by = $9, updated_at = now()
       WHERE id = $1 AND file_id = $2
       RETURNING id`,
      [
        stickyId,
        fileId,
        input.text ?? null,
        input.color ?? null,
        input.section !== undefined,
        input.section ?? null,
        input.x ?? null,
        input.y ?? null,
        caller.personId,
      ],
    );
    if (updated.rows.length === 0) throw new DriveFailure("not_found", 404);
  });
  const result = await sql.query(`${selectStickies} WHERE s.id = $1`, [stickyId]);
  return toSticky(result.rows[0]);
}

export async function removeSticky(sql: Sql, caller: DriveCaller, itemId: string, stickyId: string): Promise<void> {
  await sql.transaction(async (tx) => {
    const fileId = await openOwnSticky(tx, caller, itemId, stickyId);
    const removed = await tx.query("DELETE FROM screen_stickies WHERE id = $1 AND file_id = $2 RETURNING id", [
      stickyId,
      fileId,
    ]);
    if (removed.rows.length === 0) throw new DriveFailure("not_found", 404);
  });
}
