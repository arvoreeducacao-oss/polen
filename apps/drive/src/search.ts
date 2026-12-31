import { z } from "zod";
import type { Sql } from "@polen/service";
import { DriveManifest, canDo, type DriveSearchQuery, type DriveSearchResult } from "@polen/shared";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { ItemRow, accessOf, selectItemWithAccess, toDriveItem } from "./items.ts";
import {
  blobText,
  foldText,
  manifestArtifactKind,
  manifestText,
  maxIndexedBlobBytes,
  maxIndexedChars,
  prefixQuery,
  searchWords,
  snippetFor,
} from "./search-text.ts";

export const searchIndexLockKey = 7_301_446;
export const maxIndexBatch = 50;

const PendingRow = z.object({
  id: z.string(),
  title: z.string(),
  current_version: z.coerce.number().int(),
  manifest: z.unknown().nullable(),
});
const Locked = z.object({ locked: z.boolean() });
const FoundRow = ItemRow.extend({ body: z.string() });
const AncestorRow = z.object({ item_id: z.string(), ancestor_id: z.string(), depth: z.coerce.number().int() });

async function readBlob(blobs: BlobStore, sha256: string): Promise<Uint8Array | null> {
  const stored = await blobs.get(sha256);
  if (!stored) return null;
  if (stored.size > maxIndexedBlobBytes) {
    await stored.body.cancel();
    return null;
  }
  return new Uint8Array(await new Response(stored.body).arrayBuffer());
}

export async function bodyOf(blobs: BlobStore, rawManifest: unknown): Promise<string> {
  const parsed = rawManifest === null ? null : DriveManifest.safeParse(rawManifest);
  const manifest = parsed?.success ? parsed.data : null;
  const extracted = manifestText(manifest);
  const artifactKind = manifestArtifactKind(manifest);
  const parts = [extracted.text];
  for (const ref of extracted.blobs) {
    const bytes = await readBlob(blobs, ref.sha256).catch(() => null);
    if (bytes) parts.push(blobText(ref, bytes, artifactKind));
  }
  return parts.join(" ").trim().slice(0, maxIndexedChars);
}

export async function indexPendingItems(sql: Sql, blobs: BlobStore, batch: number = maxIndexBatch): Promise<number> {
  return sql.transaction(async (tx) => {
    const lock = await tx.query("SELECT pg_try_advisory_xact_lock($1) AS locked", [searchIndexLockKey]);
    if (!Locked.parse(lock.rows[0]).locked) return 0;
    const pending = await tx.query(
      `SELECT i.id, i.title, i.current_version, v.manifest
       FROM items i
       LEFT JOIN versions v ON v.item_id = i.id AND v.number = i.current_version
       LEFT JOIN search_documents d ON d.item_id = i.id
       WHERE d.item_id IS NULL OR d.version <> i.current_version OR d.title <> i.title
       ORDER BY i.updated_at, i.id
       LIMIT $1`,
      [batch],
    );
    for (const raw of pending.rows) {
      const row = PendingRow.parse(raw);
      const body = await bodyOf(blobs, row.manifest);
      await tx.query(
        `INSERT INTO search_documents (item_id, version, title, body, document, indexed_at)
         VALUES ($1, $2, $3, $4, setweight(to_tsvector('simple', $5), 'A') || setweight(to_tsvector('simple', $6), 'B'), now())
         ON CONFLICT (item_id) DO UPDATE SET version = EXCLUDED.version, title = EXCLUDED.title, body = EXCLUDED.body,
           document = EXCLUDED.document, indexed_at = now()`,
        [row.id, row.current_version, row.title, body, foldText(row.title), foldText(body)],
      );
    }
    return pending.rows.length;
  });
}

export async function readablePaths(sql: Sql, caller: DriveCaller, itemIds: string[]): Promise<Map<string, string[]>> {
  const paths = new Map<string, string[]>(itemIds.map((id) => [id, []]));
  if (itemIds.length === 0) return paths;
  const links = await sql.query(
    "SELECT item_id, ancestor_id, depth FROM item_ancestors WHERE item_id = ANY($1::text[]) AND depth > 0",
    [itemIds],
  );
  const chains = links.rows.map((raw) => AncestorRow.parse(raw));
  const ancestorIds = [...new Set(chains.map((link) => link.ancestor_id))];
  if (ancestorIds.length === 0) return paths;
  const ancestors = await sql.query(`${selectItemWithAccess} WHERE i.id = ANY($2::text[])`, [
    caller.personId,
    ancestorIds,
  ]);
  const readable = new Map(
    ancestors.rows
      .map((raw) => ItemRow.parse(raw))
      .filter((row) => canDo(accessOf(row), "read", row.kind))
      .map((row) => [row.id, row.title] as const),
  );
  for (const id of itemIds) {
    const above = chains.filter((link) => link.item_id === id).sort((a, b) => a.depth - b.depth);
    const titles: string[] = [];
    for (const link of above) {
      const title = readable.get(link.ancestor_id);
      if (title === undefined) break;
      titles.unshift(title);
    }
    paths.set(id, titles.slice(-20));
  }
  return paths;
}

export async function searchDrive(
  sql: Sql,
  caller: DriveCaller,
  query: DriveSearchQuery,
): Promise<DriveSearchResult[]> {
  const words = searchWords(query.q);
  if (words.length === 0) return [];
  const params: unknown[] = [caller.personId, prefixQuery(words)];
  const filters: string[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    filters.push(clause.replaceAll("?", `$${params.length}`));
  };
  if (query.kinds.length > 0) add("i.kind = ANY(?::text[])", query.kinds);
  if (query.ownerId) add("i.owner_id = ?", query.ownerId);
  if (query.folderId) {
    add(
      "EXISTS (SELECT 1 FROM item_ancestors f WHERE f.item_id = i.id AND f.ancestor_id = ? AND f.depth > 0)",
      query.folderId,
    );
  }
  if (query.modifiedAfter) add("i.updated_at >= ?", query.modifiedAfter);
  if (query.modifiedBefore) add("i.updated_at < ?", query.modifiedBefore);
  params.push(query.limit);
  const found = await sql.query(
    `SELECT a.*, d.body FROM (
       ${selectItemWithAccess}
       WHERE i.trashed_at IS NULL
         AND i.id IN (SELECT item_id FROM search_documents WHERE document @@ to_tsquery('simple', $2))
         ${filters.map((filter) => `AND ${filter}`).join(" ")}
     ) a
     JOIN search_documents d ON d.item_id = a.id
     WHERE a.is_owner OR a.rank IS NOT NULL
     ORDER BY ts_rank(d.document, to_tsquery('simple', $2)) DESC, a.updated_at DESC, a.id
     LIMIT $${params.length}`,
    params,
  );
  const rows = found.rows.map((raw) => FoundRow.parse(raw));
  const paths = await readablePaths(
    sql,
    caller,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    item: toDriveItem(row),
    snippet: snippetFor(row.body, words).slice(0, 600),
    path: paths.get(row.id) ?? [],
  }));
}
