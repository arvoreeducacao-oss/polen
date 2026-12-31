import { z } from "zod";
import {
  SharedDataValue,
  maxDriveReaderNameLength,
  maxSharedDataBytes,
  maxSharedDataKeys,
  maxSharedDataValueBytes,
  sharedDataValueBytes,
  type SharedDataKeyInfo,
  type SharedDataList,
  type SharedDataRead,
  type SharedDataRemoved,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure, requireAccess } from "./items.ts";
import { displayName } from "./readers.ts";

const KeyInfoRow = z.object({
  key: z.string(),
  size: z.coerce.number().int(),
  updated_at: z.coerce.date(),
  updated_by: z.string(),
  author_name: z.string().nullable(),
  author_email: z.string().nullable(),
});
const EntryRow = KeyInfoRow.extend({ value: z.string() });
const UsageRow = z.object({ keys: z.coerce.number().int(), bytes: z.coerce.number().int() });

const selectKeyInfo = `
  SELECT d.key, d.size, d.updated_at, d.updated_by, p.name AS author_name, p.email AS author_email
  FROM artifact_shared_data d LEFT JOIN people p ON p.id = d.updated_by`;

function toKeyInfo(row: z.infer<typeof KeyInfoRow>): SharedDataKeyInfo {
  return {
    key: row.key,
    size: row.size,
    updatedAt: row.updated_at.toISOString(),
    updatedBy:
      row.author_email === null
        ? null
        : {
            id: row.updated_by,
            name: displayName(row.author_name, row.author_email).slice(0, maxDriveReaderNameLength),
          },
  };
}

async function requireArtifact(sql: Sql, caller: DriveCaller, itemId: string): Promise<void> {
  const item = await requireAccess(sql, caller, itemId, "read");
  if (item.kind !== "artifact") throw new DriveFailure("invalid", 400);
}

export async function listSharedData(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  prefix: string,
): Promise<SharedDataList> {
  await requireArtifact(sql, caller, itemId);
  const listed = await sql.query(
    `${selectKeyInfo} WHERE d.item_id = $1 AND starts_with(d.key, $2) ORDER BY d.key LIMIT $3`,
    [itemId, prefix, maxSharedDataKeys],
  );
  const usage = UsageRow.parse(
    (
      await sql.query(
        "SELECT count(*) AS keys, COALESCE(sum(size), 0) AS bytes FROM artifact_shared_data WHERE item_id = $1",
        [itemId],
      )
    ).rows[0],
  );
  return { keys: listed.rows.map((raw) => toKeyInfo(KeyInfoRow.parse(raw))), bytes: usage.bytes };
}

export async function readSharedData(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  key: string,
): Promise<SharedDataRead> {
  await requireArtifact(sql, caller, itemId);
  const found = await sql.query(
    `SELECT d.key, d.value, d.size, d.updated_at, d.updated_by, p.name AS author_name, p.email AS author_email
     FROM artifact_shared_data d LEFT JOIN people p ON p.id = d.updated_by
     WHERE d.item_id = $1 AND d.key = $2`,
    [itemId, key],
  );
  if (!found.rows[0]) return { entry: null };
  const row = EntryRow.parse(found.rows[0]);
  return { entry: { ...toKeyInfo(row), value: SharedDataValue.parse(JSON.parse(row.value)) } };
}

export async function writeSharedData(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  key: string,
  value: SharedDataValue,
): Promise<SharedDataKeyInfo> {
  const size = sharedDataValueBytes(value);
  if (size > maxSharedDataValueBytes) throw new DriveFailure("value_too_large", 413);
  await sql.transaction(async (tx) => {
    await requireArtifact(tx, caller, itemId);
    await tx.query("SELECT 1 FROM items WHERE id = $1 FOR NO KEY UPDATE", [itemId]);
    const others = UsageRow.parse(
      (
        await tx.query(
          `SELECT count(*) AS keys, COALESCE(sum(size), 0) AS bytes FROM artifact_shared_data
           WHERE item_id = $1 AND key <> $2`,
          [itemId, key],
        )
      ).rows[0],
    );
    if (others.keys + 1 > maxSharedDataKeys || others.bytes + size > maxSharedDataBytes) {
      throw new DriveFailure("storage_full", 413);
    }
    await tx.query(
      `INSERT INTO artifact_shared_data (item_id, key, value, size, updated_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (item_id, key) DO UPDATE
       SET value = EXCLUDED.value, size = EXCLUDED.size, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [itemId, key, JSON.stringify(value), size, caller.personId],
    );
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "shared_data.set",
      itemId,
      details: { key, bytes: size },
    });
  });
  const written = await sql.query(`${selectKeyInfo} WHERE d.item_id = $1 AND d.key = $2`, [itemId, key]);
  return toKeyInfo(KeyInfoRow.parse(written.rows[0]));
}

export async function removeSharedData(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  key: string,
): Promise<SharedDataRemoved> {
  return sql.transaction(async (tx) => {
    await requireArtifact(tx, caller, itemId);
    const removed = await tx.query("DELETE FROM artifact_shared_data WHERE item_id = $1 AND key = $2 RETURNING key", [
      itemId,
      key,
    ]);
    if (removed.rows.length === 0) return { removed: false };
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "shared_data.removed",
      itemId,
      details: { key },
    });
    return { removed: true };
  });
}
