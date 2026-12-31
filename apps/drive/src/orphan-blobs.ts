import { z } from "zod";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import type { BlobStore } from "./blob-store.ts";
import { lockBlob } from "./blobs.ts";

export const orphanGraceMs = 24 * 60 * 60 * 1000;
export const maxOrphanPurgeBatch = 100;

export type OrphanPurgeSummary = { blobs: number; bytes: number };

const CandidateRow = z.object({ sha256: z.string() });
const SizeRow = z.object({ size: z.coerce.number().int().nonnegative() });

const orphanCondition = `
  b.created_at <= $1
  AND NOT EXISTS (SELECT 1 FROM version_blobs v WHERE v.sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM screen_versions s WHERE s.html_sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM screen_versions s WHERE s.shot_sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM screen_versions s WHERE s.thumb_sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM comment_images i WHERE i.sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM screen_parts s WHERE s.html_sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM screen_board_images s WHERE s.sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM document_room_files r WHERE r.sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM design_frame_pictures p WHERE p.sha256 = b.sha256)
  AND NOT EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.created_at > $1)
  AND NOT EXISTS (
    SELECT 1 FROM blob_uploads u JOIN holds h
      ON h.released_at IS NULL AND h.target_kind = 'person' AND h.target_id = u.person_id
    WHERE u.sha256 = b.sha256)`;

export async function purgeOrphanBlobs(
  sql: Sql,
  store: BlobStore,
  now: () => Date = () => new Date(),
  batch: number = maxOrphanPurgeBatch,
): Promise<OrphanPurgeSummary> {
  const cutoff = new Date(now().getTime() - orphanGraceMs).toISOString();
  const candidates = await sql.query(
    `SELECT b.sha256 FROM blobs b WHERE ${orphanCondition} ORDER BY b.created_at, b.sha256 LIMIT $2`,
    [cutoff, batch],
  );
  const summary: OrphanPurgeSummary = { blobs: 0, bytes: 0 };
  for (const raw of candidates.rows) {
    const { sha256 } = CandidateRow.parse(raw);
    const size = await sql.transaction(async (tx) => {
      await lockBlob(tx, sha256);
      const still = await tx.query(`SELECT b.size FROM blobs b WHERE b.sha256 = $2 AND ${orphanCondition}`, [
        cutoff,
        sha256,
      ]);
      const row = still.rows[0] ? SizeRow.parse(still.rows[0]) : null;
      if (!row) return null;
      await tx.query("DELETE FROM blob_uploads WHERE sha256 = $1", [sha256]);
      await tx.query("DELETE FROM blobs WHERE sha256 = $1", [sha256]);
      await store.delete(sha256);
      await appendAudit(tx, {
        actorId: null,
        deviceId: null,
        action: "blob.purged",
        itemId: null,
        details: { sha256, size: row.size },
      });
      return row.size;
    });
    if (size === null) continue;
    summary.blobs += 1;
    summary.bytes += size;
  }
  return summary;
}
