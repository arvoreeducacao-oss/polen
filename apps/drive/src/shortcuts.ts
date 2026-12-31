import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  ArtifactKind,
  canDo,
  driveFrequentDays,
  driveFrequentMinOpens,
  driveOpensKeptDays,
  driveSameOpenWindowMs,
  maxDriveFrequent,
  maxDriveKeptOpens,
  maxDrivePins,
  maxDriveRecent,
  type DriveOpened,
  type DrivePin,
  type DriveShortcut,
  type DriveShortcutList,
} from "@polen/shared";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure, ItemRow, accessOf, forbidAgent, requireAccess, selectItemWithAccess } from "./items.ts";
import { companySharedItemIds } from "./readers.ts";

export const shortcutLockClass = 7_301_448;

const dayMs = 24 * 60 * 60 * 1000;
const futureToleranceMs = 5 * 60 * 1000;
const pageSize = 100;

const CountRow = z.object({ count: z.coerce.number().int() });
const ItemIdRow = z.object({ item_id: z.string() });
const PinRow = z.object({ item_id: z.string(), pinned_at: z.coerce.date() });
const LastOpenRow = z.object({ id: z.coerce.number(), opened_at: z.coerce.date() });
const InsertedRow = z.object({ id: z.coerce.number() });
const OpenedRow = z.object({
  item_id: z.string(),
  last_opened: z.coerce.date(),
  recent_opens: z.coerce.number().int(),
});
const VersionRow = z.object({
  item_id: z.string(),
  made_by: z.enum(["person", "ai"]),
  made_by_model: z.string().nullable(),
  manifest_kind: z.string().nullable(),
  artifact_kind: z.string().nullable(),
});

type OpenImport = { itemId: string; openedAt: string };

async function lockPerson(tx: Sql, personId: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [shortcutLockClass, personId]);
}

async function readableRows(sql: Sql, personId: string, ids: string[]): Promise<Map<string, ItemRow>> {
  const rows = new Map<string, ItemRow>();
  if (ids.length === 0) return rows;
  const found = await sql.query(`${selectItemWithAccess} WHERE i.id = ANY($2::text[]) AND i.trashed_at IS NULL`, [
    personId,
    ids,
  ]);
  for (const raw of found.rows) {
    const row = ItemRow.parse(raw);
    if (canDo(accessOf(row), "read", row.kind)) rows.set(row.id, row);
  }
  return rows;
}

async function describeItems(sql: Sql, personId: string, ids: string[]): Promise<Map<string, DriveShortcut>> {
  const items = await readableRows(sql, personId, ids);
  const described = new Map<string, DriveShortcut>();
  if (items.size === 0) return described;
  const itemIds = [...items.keys()];
  const parentIds = [...new Set([...items.values()].flatMap((row) => (row.parent_id ? [row.parent_id] : [])))];
  const [parents, versions, company] = await Promise.all([
    readableRows(sql, personId, parentIds),
    sql.query(
      `SELECT v.item_id, v.made_by, v.made_by_model, v.manifest->>'kind' AS manifest_kind,
         v.manifest->>'artifactKind' AS artifact_kind
       FROM versions v JOIN items i ON i.id = v.item_id AND v.number = i.current_version
       WHERE i.id = ANY($1::text[])`,
      [itemIds],
    ),
    companySharedItemIds(sql, itemIds),
  ]);
  const versionOf = new Map(
    versions.rows.map((raw) => {
      const version = VersionRow.parse(raw);
      return [version.item_id, version] as const;
    }),
  );
  for (const row of items.values()) {
    const version = versionOf.get(row.id);
    const artifactKind =
      row.kind === "artifact" && version?.manifest_kind === "artifact"
        ? (ArtifactKind.safeParse(version.artifact_kind).data ?? null)
        : null;
    described.set(row.id, {
      itemId: row.id,
      title: row.title,
      kind: row.kind,
      artifactKind,
      parentId: row.parent_id,
      parentTitle: row.parent_id ? (parents.get(row.parent_id)?.title ?? null) : null,
      owner: row.is_owner,
      company: company.has(row.id),
      made: version?.made_by === "ai" && version.made_by_model !== null,
    });
  }
  return described;
}

async function forgetItem(sql: Sql, personId: string, itemId: string): Promise<void> {
  await sql.transaction(async (tx) => {
    await lockPerson(tx, personId);
    await tx.query("DELETE FROM item_pins WHERE person_id = $1 AND item_id = $2", [personId, itemId]);
    await tx.query("DELETE FROM item_open_events WHERE person_id = $1 AND item_id = $2", [personId, itemId]);
  });
}

async function pruneOpens(tx: Sql, personId: string, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - driveOpensKeptDays * dayMs).toISOString();
  await tx.query("DELETE FROM item_open_events WHERE person_id = $1 AND opened_at < $2", [personId, cutoff]);
  await tx.query(
    `DELETE FROM item_open_events WHERE id IN (
       SELECT id FROM item_open_events WHERE person_id = $1 ORDER BY opened_at DESC, id DESC OFFSET $2
     )`,
    [personId, maxDriveKeptOpens],
  );
}

export async function recordOpen(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  now: Date = new Date(),
): Promise<DriveShortcut> {
  forbidAgent(caller);
  try {
    await sql.transaction(async (tx) => {
      await lockPerson(tx, caller.personId);
      await requireAccess(tx, caller, itemId, "read");
      const [last] = (
        await tx.query(
          `SELECT id, opened_at FROM item_open_events WHERE person_id = $1 AND item_id = $2
           ORDER BY opened_at DESC, id DESC LIMIT 1`,
          [caller.personId, itemId],
        )
      ).rows.map((raw) => LastOpenRow.parse(raw));
      const elapsed = last ? now.getTime() - last.opened_at.getTime() : null;
      if (last && elapsed !== null && elapsed >= 0 && elapsed < driveSameOpenWindowMs) {
        await tx.query("UPDATE item_open_events SET opened_at = $2 WHERE id = $1", [last.id, now.toISOString()]);
      } else {
        await tx.query(
          "INSERT INTO item_open_events (person_id, item_id, opened_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [caller.personId, itemId, now.toISOString()],
        );
      }
      await pruneOpens(tx, caller.personId, now);
    });
  } catch (error) {
    if (error instanceof DriveFailure && (error.code === "not_found" || error.code === "forbidden")) {
      await forgetItem(sql, caller.personId, itemId);
    }
    throw error;
  }
  const described = (await describeItems(sql, caller.personId, [itemId])).get(itemId);
  if (!described) throw new DriveFailure("not_found", 404);
  return described;
}

export async function importOpens(
  sql: Sql,
  caller: DriveCaller,
  opens: readonly OpenImport[],
  now: Date = new Date(),
): Promise<number> {
  forbidAgent(caller);
  return sql.transaction(async (tx) => {
    await lockPerson(tx, caller.personId);
    const readable = await readableRows(tx, caller.personId, [...new Set(opens.map((open) => open.itemId))]);
    const oldest = now.getTime() - driveOpensKeptDays * dayMs;
    const newest = now.getTime() + futureToleranceMs;
    const itemIds: string[] = [];
    const openedAt: string[] = [];
    for (const open of opens) {
      const time = Date.parse(open.openedAt);
      if (!readable.has(open.itemId) || time < oldest || time > newest) continue;
      itemIds.push(open.itemId);
      openedAt.push(new Date(Math.min(time, now.getTime())).toISOString());
    }
    if (itemIds.length === 0) return 0;
    const inserted = await tx.query(
      `INSERT INTO item_open_events (person_id, item_id, opened_at)
       SELECT $1, t.item_id, t.opened_at FROM unnest($2::text[], $3::timestamptz[]) AS t(item_id, opened_at)
       ON CONFLICT DO NOTHING RETURNING id`,
      [caller.personId, itemIds, openedAt],
    );
    await pruneOpens(tx, caller.personId, now);
    return inserted.rows.map((raw) => InsertedRow.parse(raw)).length;
  });
}

async function freeDeadPins(tx: Sql, personId: string): Promise<void> {
  const held = (await tx.query("SELECT item_id FROM item_pins WHERE person_id = $1", [personId])).rows.map(
    (raw) => ItemIdRow.parse(raw).item_id,
  );
  const live = await readableRows(tx, personId, held);
  const dead = held.filter((id) => !live.has(id));
  if (dead.length > 0) {
    await tx.query("DELETE FROM item_pins WHERE person_id = $1 AND item_id = ANY($2::text[])", [personId, dead]);
  }
}

export async function pinItem(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  now: Date = new Date(),
): Promise<DrivePin> {
  forbidAgent(caller);
  const pinnedAt = await sql.transaction(async (tx) => {
    await lockPerson(tx, caller.personId);
    await requireAccess(tx, caller, itemId, "read");
    const existing = (
      await tx.query("SELECT item_id, pinned_at FROM item_pins WHERE person_id = $1 AND item_id = $2", [
        caller.personId,
        itemId,
      ])
    ).rows.map((raw) => PinRow.parse(raw))[0];
    if (existing) return existing.pinned_at;
    const count = async () =>
      CountRow.parse(
        (await tx.query("SELECT count(*) AS count FROM item_pins WHERE person_id = $1", [caller.personId])).rows[0],
      ).count;
    if ((await count()) >= maxDrivePins) {
      await freeDeadPins(tx, caller.personId);
      if ((await count()) >= maxDrivePins) throw new DriveFailure("storage_full", 413);
    }
    const created = await tx.query(
      "INSERT INTO item_pins (person_id, item_id, pinned_at) VALUES ($1, $2, $3) RETURNING item_id, pinned_at",
      [caller.personId, itemId, now.toISOString()],
    );
    return PinRow.parse(created.rows[0]).pinned_at;
  });
  const described = (await describeItems(sql, caller.personId, [itemId])).get(itemId);
  if (!described) throw new DriveFailure("not_found", 404);
  return { ...described, pinnedAt: pinnedAt.toISOString() };
}

export async function unpinItem(sql: Sql, caller: DriveCaller, itemId: string): Promise<boolean> {
  forbidAgent(caller);
  return sql.transaction(async (tx) => {
    await lockPerson(tx, caller.personId);
    const removed = await tx.query("DELETE FROM item_pins WHERE person_id = $1 AND item_id = $2 RETURNING item_id", [
      caller.personId,
      itemId,
    ]);
    return removed.rows.length > 0;
  });
}

async function listPins(sql: Sql, caller: DriveCaller): Promise<DrivePin[]> {
  const rows = (
    await sql.query(
      "SELECT item_id, pinned_at FROM item_pins WHERE person_id = $1 ORDER BY pinned_at, item_id LIMIT $2",
      [caller.personId, maxDrivePins],
    )
  ).rows.map((raw) => PinRow.parse(raw));
  const described = await describeItems(
    sql,
    caller.personId,
    rows.map((row) => row.item_id),
  );
  return rows.flatMap((row) => {
    const shortcut = described.get(row.item_id);
    return shortcut ? [{ ...shortcut, pinnedAt: row.pinned_at.toISOString() }] : [];
  });
}

type OpenedOrder = "recent" | "frequent";

const orderSql: Record<OpenedOrder, string> = {
  recent: "ORDER BY last_opened DESC, item_id",
  frequent: "ORDER BY recent_opens DESC, last_opened DESC, item_id",
};

async function listOpened(
  sql: Sql,
  caller: DriveCaller,
  order: OpenedOrder,
  limit: number,
  now: Date,
): Promise<DriveOpened[]> {
  const kept = new Date(now.getTime() - driveOpensKeptDays * dayMs).toISOString();
  const counted = new Date(now.getTime() - driveFrequentDays * dayMs).toISOString();
  const minimum = order === "frequent" ? driveFrequentMinOpens : 0;
  const opened: DriveOpened[] = [];
  for (let offset = 0; opened.length < limit; offset += pageSize) {
    const page = (
      await sql.query(
        `SELECT item_id, last_opened, recent_opens FROM (
           SELECT item_id, max(opened_at) AS last_opened, count(*) FILTER (WHERE opened_at >= $3) AS recent_opens
           FROM item_open_events WHERE person_id = $1 AND opened_at >= $2
           GROUP BY item_id
         ) grouped
         WHERE recent_opens >= $4
         ${orderSql[order]}
         LIMIT $5 OFFSET $6`,
        [caller.personId, kept, counted, minimum, pageSize, offset],
      )
    ).rows.map((raw) => OpenedRow.parse(raw));
    if (page.length === 0) break;
    const described = await describeItems(
      sql,
      caller.personId,
      page.map((row) => row.item_id),
    );
    for (const row of page) {
      const shortcut = described.get(row.item_id);
      if (shortcut && opened.length < limit) {
        opened.push({
          ...shortcut,
          openedAt: row.last_opened.toISOString(),
          opens: Math.max(1, row.recent_opens),
        });
      }
    }
    if (page.length < pageSize) break;
  }
  return opened;
}

export async function listShortcuts(sql: Sql, caller: DriveCaller, now: Date = new Date()): Promise<DriveShortcutList> {
  forbidAgent(caller);
  const [pins, recent, frequent] = await Promise.all([
    listPins(sql, caller),
    listOpened(sql, caller, "recent", maxDriveRecent, now),
    listOpened(sql, caller, "frequent", maxDriveFrequent, now),
  ]);
  return { pins, recent, frequent };
}
