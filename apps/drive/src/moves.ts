import { z } from "zod";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import type { Sql } from "@polen/service";
import { DriveFailure, forbidAgent, relinkSubtree, requireAccess, type ItemRow } from "./items.ts";
import { mayShare } from "./sharing.ts";

async function inheritedAccess(sql: Sql, parentId: string | null): Promise<Set<string>> {
  if (parentId === null) return new Set();
  const result = await sql.query<{ entry: string }>(
    `SELECT g.principal_kind || ':' || g.principal_id || ':' || g.role AS entry
       FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id WHERE a.item_id = $1
     UNION
     SELECT 'owner:' || p.owner_id AS entry
       FROM item_ancestors a JOIN items p ON p.id = a.ancestor_id WHERE a.item_id = $1 AND p.owner_id IS NOT NULL`,
    [parentId],
  );
  return new Set(result.rows.map((row) => row.entry));
}

function sameEntries(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((entry) => b.has(entry));
}

const HeldFolderRow = z.object({ target_id: z.string() });

async function requireStaysInHeldFolders(tx: Sql, itemId: string, parentId: string | null): Promise<void> {
  const holding = await tx.query(
    `SELECT DISTINCT h.target_id FROM holds h
     JOIN item_ancestors a ON a.ancestor_id = h.target_id AND a.item_id = $1 AND a.depth > 0
     WHERE h.target_kind = 'folder' AND h.released_at IS NULL`,
    [itemId],
  );
  for (const raw of holding.rows) {
    const folderId = HeldFolderRow.parse(raw).target_id;
    const stays =
      parentId !== null &&
      (await tx.query("SELECT 1 FROM item_ancestors WHERE item_id = $1 AND ancestor_id = $2", [parentId, folderId]))
        .rows.length > 0;
    if (!stays) throw new DriveFailure("held", 409);
  }
}

export async function moveItems(
  sql: Sql,
  caller: DriveCaller,
  input: { itemIds: string[]; parentId: string | null; confirmAccessChange: boolean },
): Promise<{ moved: number }> {
  forbidAgent(caller);
  return sql.transaction(async (tx) => {
    if (input.parentId !== null) {
      const destination = await requireAccess(tx, caller, input.parentId, "write");
      if (destination.kind !== "folder") throw new DriveFailure("invalid", 400);
    }
    const destinationAccess = await inheritedAccess(tx, input.parentId);
    const rows: ItemRow[] = [];
    for (const itemId of new Set(input.itemIds)) {
      const row = await requireAccess(tx, caller, itemId, "move");
      if (row.team_folder) throw new DriveFailure("forbidden", 403);
      const proposal = await tx.query("SELECT 1 FROM screens_files WHERE item_id = $1 AND proposal_of IS NOT NULL", [
        itemId,
      ]);
      if (proposal.rows.length > 0) throw new DriveFailure("invalid", 400);
      await requireStaysInHeldFolders(tx, itemId, input.parentId);
      if (input.parentId === null && !row.is_owner) throw new DriveFailure("forbidden", 403);
      if (input.parentId !== null) {
        const cycle = await tx.query("SELECT 1 FROM item_ancestors WHERE item_id = $1 AND ancestor_id = $2", [
          input.parentId,
          itemId,
        ]);
        if (cycle.rows.length > 0) throw new DriveFailure("invalid", 400);
      }
      const changesAccess = !sameEntries(await inheritedAccess(tx, row.parent_id), destinationAccess);
      if (changesAccess && !(await mayShare(tx, row))) throw new DriveFailure("forbidden", 403);
      if (changesAccess && !input.confirmAccessChange) throw new DriveFailure("access_change_unconfirmed", 409);
      rows.push(row);
    }
    for (const row of rows) {
      if (row.parent_id === input.parentId) continue;
      await relinkSubtree(tx, row.id, input.parentId);
      await appendAudit(tx, {
        actorId: caller.personId,
        deviceId: caller.deviceId,
        action: "item.moved",
        itemId: row.id,
        details: { from: row.parent_id, to: input.parentId },
      });
    }
    return { moved: rows.length };
  });
}
