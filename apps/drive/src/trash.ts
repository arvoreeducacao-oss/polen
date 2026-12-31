import { z } from "zod";
import type { Sql } from "@polen/service";
import { maxDriveTrashList, type DriveItem, type DriveTrash, type DriveTrashed } from "@polen/shared";
import { readPolicy } from "./admin.ts";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import { heldCondition } from "./held-sql.ts";
import { StoredPicture, pictureField } from "./readers.ts";
import {
  DriveFailure,
  ItemRow,
  forbidAgent,
  getItem,
  relinkSubtree,
  requireAccess,
  selectItemWithAccess,
  toDriveItem,
} from "./items.ts";

export const trashPurgeLockKey = 7_301_445;
export const maxTrashPurgeBatch = 100;

const dayMs = 24 * 60 * 60 * 1000;

const IdRow = z.object({ id: z.string() });
const MovedOutRow = z.object({ id: z.string(), parent_id: z.string().nullable() });
const ExpiredRow = z.object({ id: z.string(), title: z.string() });

async function moveOthersItemsOut(tx: Sql, caller: DriveCaller, rootId: string): Promise<void> {
  const others = await tx.query(
    `SELECT d.id, d.parent_id
     FROM item_ancestors s JOIN items d ON d.id = s.item_id
     WHERE s.ancestor_id = $1 AND s.depth > 0 AND d.trashed_at IS NULL
       AND d.owner_id IS DISTINCT FROM $2
       AND NOT EXISTS (SELECT 1 FROM screens_files p WHERE p.item_id = d.id AND p.proposal_of IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM item_ancestors up
         JOIN item_ancestors scope ON scope.item_id = up.ancestor_id AND scope.ancestor_id = $1 AND scope.depth > 0
         JOIN items f ON f.id = up.ancestor_id
         WHERE up.item_id = d.id AND up.depth > 0 AND f.owner_id IS DISTINCT FROM $2)
     ORDER BY s.depth, d.id`,
    [rootId, caller.personId],
  );
  for (const raw of others.rows) {
    const item = MovedOutRow.parse(raw);
    await relinkSubtree(tx, item.id, null);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.moved",
      itemId: item.id,
      details: { from: item.parent_id, to: null, reason: "trash" },
    });
  }
}

export async function trashItems(sql: Sql, caller: DriveCaller, itemIds: string[]): Promise<DriveTrashed> {
  forbidAgent(caller);
  return sql.transaction(async (tx) => {
    const ids = [...new Set(itemIds)];
    for (const id of ids) await requireAccess(tx, caller, id, "delete");
    const proposals = await tx.query(
      "SELECT 1 FROM screens_files WHERE item_id = ANY($1::text[]) AND proposal_of IS NOT NULL LIMIT 1",
      [ids],
    );
    if (proposals.rows.length > 0) throw new DriveFailure("invalid", 400);
    const nested = await tx.query(
      `SELECT DISTINCT item_id AS id FROM item_ancestors
       WHERE item_id = ANY($1::text[]) AND ancestor_id = ANY($1::text[]) AND depth > 0`,
      [ids],
    );
    const insideAnother = new Set(nested.rows.map((raw) => IdRow.parse(raw).id));
    const roots = ids.filter((id) => !insideAnother.has(id));
    for (const rootId of roots) {
      await moveOthersItemsOut(tx, caller, rootId);
      const held = await tx.query(
        `SELECT 1 FROM item_ancestors s JOIN items i ON i.id = s.item_id
         WHERE s.ancestor_id = $1 AND i.trashed_at IS NULL AND ${heldCondition("i")} LIMIT 1`,
        [rootId],
      );
      if (held.rows.length > 0) throw new DriveFailure("held", 409);
      const marked = await tx.query(
        `UPDATE items SET trashed_at = now(), trash_root = $1
         WHERE trashed_at IS NULL AND id IN (SELECT item_id FROM item_ancestors WHERE ancestor_id = $1)
         RETURNING id`,
        [rootId],
      );
      await appendAudit(tx, {
        actorId: caller.personId,
        deviceId: caller.deviceId,
        action: "item.trashed",
        itemId: rootId,
        details: { items: marked.rows.length },
      });
    }
    return { trashed: roots.length };
  });
}

async function keepsParent(tx: Sql, caller: DriveCaller, parentId: string | null): Promise<boolean> {
  if (parentId === null) return false;
  return requireAccess(tx, caller, parentId, "write").then(
    (parent) => parent.kind === "folder",
    (error: unknown) => {
      if (error instanceof DriveFailure) return false;
      throw error;
    },
  );
}

export async function restoreItem(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveItem> {
  forbidAgent(caller);
  await sql.transaction(async (tx) => {
    const found = await tx.query(`${selectItemWithAccess} WHERE i.id = $2 AND i.trash_root = i.id`, [
      caller.personId,
      itemId,
    ]);
    const row = found.rows[0] ? ItemRow.parse(found.rows[0]) : null;
    if (!row || !row.is_owner) throw new DriveFailure("not_found", 404);
    const backInPlace = await keepsParent(tx, caller, row.parent_id);
    if (!backInPlace && row.parent_id !== null) await relinkSubtree(tx, row.id, null);
    const restored = await tx.query(
      "UPDATE items SET trashed_at = NULL, trash_root = NULL WHERE trash_root = $1 RETURNING id",
      [row.id],
    );
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.restored",
      itemId: row.id,
      details: { items: restored.rows.length, to: backInPlace ? row.parent_id : null },
    });
  });
  return getItem(sql, caller, itemId);
}

const TrasherRow = z.object({ item_id: z.string(), id: z.string(), name: z.string(), picture: StoredPicture });

async function trashedBy(
  sql: Sql,
  itemIds: string[],
): Promise<Map<string, { id: string; name: string; picture?: string }>> {
  if (itemIds.length === 0) return new Map();
  const result = await sql.query(
    `SELECT DISTINCT ON (a.item_id) a.item_id, p.id, COALESCE(p.name, p.email) AS name, p.picture
     FROM audit_events a JOIN people p ON p.id = a.actor_id
     WHERE a.item_id = ANY($1::text[]) AND a.action = 'item.trashed'
     ORDER BY a.item_id, a.seq DESC`,
    [itemIds],
  );
  return new Map(
    result.rows.map((raw) => {
      const row = TrasherRow.parse(raw);
      return [row.item_id, { id: row.id, name: row.name, ...pictureField(row.picture) }];
    }),
  );
}

export async function listTrash(sql: Sql, caller: DriveCaller): Promise<DriveTrash> {
  const policy = await readPolicy(sql);
  const result = await sql.query(
    `${selectItemWithAccess} WHERE i.owner_id = $1 AND i.trash_root = i.id ORDER BY i.trashed_at DESC, i.id LIMIT $2`,
    [caller.personId, maxDriveTrashList],
  );
  const items = result.rows.map((raw) => toDriveItem(ItemRow.parse(raw)));
  const trashers = await trashedBy(
    sql,
    items.map((item) => item.id),
  );
  return {
    items: items.map((item) => {
      const by = trashers.get(item.id);
      return by ? { ...item, trashedBy: by } : item;
    }),
    trashDays: policy.trashDays,
  };
}

export type PurgeSummary = { roots: number; items: number };

export async function purgeExpiredTrash(
  sql: Sql,
  now: () => Date = () => new Date(),
  batch: number = maxTrashPurgeBatch,
): Promise<PurgeSummary> {
  return sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [trashPurgeLockKey]);
    const policy = await readPolicy(tx);
    const cutoff = new Date(now().getTime() - policy.trashDays * dayMs).toISOString();
    const expired = await tx.query(
      `SELECT r.id, r.title FROM items r
       WHERE r.trash_root IS NOT NULL AND r.trash_root = r.id AND r.trashed_at <= $1
         AND NOT EXISTS (
           SELECT 1 FROM item_ancestors s JOIN items d ON d.id = s.item_id
           WHERE s.ancestor_id = r.id AND ${heldCondition("d")})
       ORDER BY r.trashed_at, r.id LIMIT $2`,
      [cutoff, batch],
    );
    const summary: PurgeSummary = { roots: 0, items: 0 };
    for (const raw of expired.rows) {
      const root = ExpiredRow.parse(raw);
      const subtree = await tx.query("SELECT item_id AS id FROM item_ancestors WHERE ancestor_id = $1", [root.id]);
      const ids = subtree.rows.map((row) => IdRow.parse(row).id);
      if (ids.length === 0) continue;
      for (const table of ["access_requests", "grants", "version_blobs", "versions", "item_ancestors"]) {
        await tx.query(`DELETE FROM ${table} WHERE item_id = ANY($1::text[])`, [ids]);
      }
      await tx.query("DELETE FROM items WHERE id = ANY($1::text[])", [ids]);
      summary.roots += 1;
      summary.items += ids.length;
      await appendAudit(tx, {
        actorId: null,
        deviceId: null,
        action: "item.purged",
        itemId: root.id,
        details: { items: ids.length, title: root.title, trashDays: policy.trashDays },
      });
    }
    return summary;
  });
}
