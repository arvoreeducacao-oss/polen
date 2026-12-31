import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { DriveBlobDigest, DriveId, maxDriveFileBytes, type DriveBlobUpload } from "@polen/shared";
import type { DriveCaller, DriveEnv } from "./auth.ts";
import type { BlobStore, StoredBlob } from "./blob-store.ts";
import type { Sql } from "@polen/service";
import { DriveFailure, requireAccess } from "./items.ts";

const blobLockClass = 7_301_442;

export async function lockBlob(tx: Sql, sha256: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [blobLockClass, sha256]);
}

export async function uploadBlob(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  sha256: string,
  bytes: Uint8Array,
): Promise<DriveBlobUpload> {
  if (bytes.byteLength > maxDriveFileBytes) throw new DriveFailure("invalid", 400);
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new DriveFailure("invalid", 400);
  await sql.transaction(async (tx) => {
    await lockBlob(tx, sha256);
    const known = await tx.query("SELECT 1 FROM blobs WHERE sha256 = $1", [sha256]);
    if (known.rows.length === 0) {
      await store.put(sha256, bytes);
      await tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2)", [sha256, bytes.byteLength]);
    }
    await tx.query(
      `INSERT INTO blob_uploads (sha256, person_id) VALUES ($1, $2)
       ON CONFLICT (sha256, person_id) DO UPDATE SET created_at = now()`,
      [sha256, caller.personId],
    );
  });
  return { sha256, size: bytes.byteLength };
}

const UploadedRow = z.object({ size: z.coerce.number().int().nonnegative() });

export async function uploadedSize(sql: Sql, caller: DriveCaller, sha256: string): Promise<number | null> {
  const found = await sql.query(
    `SELECT b.size FROM blobs b
     WHERE b.sha256 = $1 AND EXISTS (SELECT 1 FROM blob_uploads u WHERE u.sha256 = b.sha256 AND u.person_id = $2)`,
    [sha256, caller.personId],
  );
  return found.rows[0] ? UploadedRow.parse(found.rows[0]).size : null;
}

const AdoptedRow = z.object({ sha256: z.string() });

export async function adoptReadableBlobs(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  digests: readonly string[],
): Promise<void> {
  const wanted = [...new Set(digests)];
  if (wanted.length === 0) return;
  await requireAccess(sql, caller, itemId, "read");
  const attached = await sql.query(
    `SELECT sha256 FROM version_blobs WHERE item_id = $1 AND sha256 = ANY($2::text[])
     UNION SELECT sha256 FROM document_room_files WHERE item_id = $1 AND sha256 = ANY($2::text[])`,
    [itemId, wanted],
  );
  const found = new Set(attached.rows.map((raw) => AdoptedRow.parse(raw).sha256));
  if (wanted.some((digest) => !found.has(digest))) throw new DriveFailure("not_found", 404);
  await sql.query(
    `INSERT INTO blob_uploads (sha256, person_id) SELECT unnest($1::text[]), $2
     ON CONFLICT (sha256, person_id) DO UPDATE SET created_at = now()`,
    [wanted, caller.personId],
  );
}

export async function readBlob(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  sha256: string,
): Promise<StoredBlob> {
  await requireAccess(sql, caller, itemId, "read");
  const attached = await sql.query(
    `SELECT 1 FROM version_blobs WHERE item_id = $1 AND sha256 = $2
     UNION ALL SELECT 1 FROM document_room_files WHERE item_id = $1 AND sha256 = $2 LIMIT 1`,
    [itemId, sha256],
  );
  if (attached.rows.length === 0) throw new DriveFailure("not_found", 404);
  const blob = await store.get(sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  return blob;
}

export function blobRoutes(sql: Sql, store: BlobStore): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.put("/blobs/:sha256", async (c) => {
    const digest = DriveBlobDigest.safeParse(c.req.param("sha256"));
    if (!digest.success) throw new DriveFailure("invalid", 400);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    return c.json(await uploadBlob(sql, store, c.get("caller"), digest.data, bytes), 201);
  });

  routes.get("/items/:id/blobs/:sha256", async (c) => {
    const itemId = DriveId.safeParse(c.req.param("id"));
    const digest = DriveBlobDigest.safeParse(c.req.param("sha256"));
    if (!itemId.success || !digest.success) throw new DriveFailure("not_found", 404);
    const blob = await readBlob(sql, store, c.get("caller"), itemId.data, digest.data);
    return new Response(blob.body, {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "content-length": String(blob.size),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
      },
    });
  });

  return routes;
}
