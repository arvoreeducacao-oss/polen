import type { Sql } from "@polen/service";
import { canDo, type DriveItem, type DriveTeamFolders, maxDriveTeamFolders } from "@polen/shared";
import { readPolicy, requireAdmin } from "./admin.ts";
import { appendAudit } from "./audit.ts";
import { newDriveId, type DriveCaller } from "./auth.ts";
import { DriveFailure, ItemRow, accessOf, forbidAgent, getItem, selectItemWithAccess, toDriveItem } from "./items.ts";
import { withReaders, withTeamNames } from "./readers.ts";

async function mayCreateTeamFolders(sql: Sql, caller: DriveCaller): Promise<boolean> {
  if ((await readPolicy(sql)).teamFolders === "everyone") return true;
  return requireAdmin(sql, caller).then(
    () => true,
    (error: unknown) => {
      if (error instanceof DriveFailure) return false;
      throw error;
    },
  );
}

export async function createTeamFolder(
  sql: Sql,
  caller: DriveCaller,
  input: { title: string; groupId: string },
): Promise<DriveItem> {
  forbidAgent(caller);
  const id = await sql.transaction(async (tx) => {
    if (!(await mayCreateTeamFolders(tx, caller))) throw new DriveFailure("forbidden", 403);
    const group = await tx.query("SELECT 1 FROM groups WHERE id = $1", [input.groupId]);
    if (group.rows.length === 0) throw new DriveFailure("unknown_principal", 400);
    const created = newDriveId();
    await tx.query(
      "INSERT INTO items (id, kind, title, parent_id, owner_id, team_folder) VALUES ($1, 'folder', $2, NULL, NULL, true)",
      [created, input.title],
    );
    await tx.query("INSERT INTO item_ancestors (item_id, ancestor_id, depth) VALUES ($1, $1, 0)", [created]);
    await tx.query(
      "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ($1, 'group', $2, 'editor', $3)",
      [created, input.groupId, caller.personId],
    );
    const member = await tx.query("SELECT 1 FROM group_members WHERE group_id = $1 AND person_id = $2", [
      input.groupId,
      caller.personId,
    ]);
    if (member.rows.length === 0) {
      await tx.query(
        "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ($1, 'person', $2, 'editor', $2)",
        [created, caller.personId],
      );
    }
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "item.created",
      itemId: created,
      details: { kind: "folder", teamFolder: true, groupId: input.groupId },
    });
    return created;
  });
  return getItem(sql, caller, id);
}

export async function listTeamFolders(sql: Sql, caller: DriveCaller): Promise<DriveTeamFolders> {
  const result = await sql.query(
    `${selectItemWithAccess} WHERE i.team_folder AND i.trashed_at IS NULL ORDER BY lower(i.title), i.id LIMIT $2`,
    [caller.personId, maxDriveTeamFolders],
  );
  const items = await withTeamNames(
    sql,
    await withReaders(
      sql,
      result.rows
        .map((raw) => ItemRow.parse(raw))
        .filter((row) => canDo(accessOf(row), "read", row.kind))
        .map(toDriveItem),
    ),
  );
  return { items, canCreate: await mayCreateTeamFolders(sql, caller) };
}
