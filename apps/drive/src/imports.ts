import { z } from "zod";
import {
  DriveItemStatus,
  drivePageAddress,
  statusOfLabel,
  statusRank,
  type DriveAlias,
  type DriveItem,
  type DrivePageImported,
  type DriveStatusLabel,
  type ImportPageBody,
  type ImportPageEntry,
  type PublishPageBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { requireAdmin } from "./admin.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure, getItem, requireAccess } from "./items.ts";
import { publishPage } from "./pages.ts";
import { applyStatus } from "./statuses.ts";

const AliasRow = z.object({ item_id: z.string() });
const RefRow = z.object({ ref: z.string() });
const StatusRow = z.object({ status: DriveItemStatus.nullable() });

async function aliasedItem(sql: Sql, alias: DriveAlias): Promise<string | null> {
  const found = await sql.query("SELECT item_id FROM item_aliases WHERE alias = $1", [alias]);
  return found.rows[0] ? AliasRow.parse(found.rows[0]).item_id : null;
}

async function importedRefs(sql: Sql, itemId: string): Promise<Set<string>> {
  const found = await sql.query("SELECT ref FROM item_import_refs WHERE item_id = $1", [itemId]);
  return new Set(found.rows.map((row) => RefRow.parse(row).ref));
}

async function reopensFrom(sql: Sql, itemId: string, label: DriveStatusLabel): Promise<boolean> {
  const found = await sql.query("SELECT status FROM items WHERE id = $1", [itemId]);
  const current = found.rows[0] ? StatusRow.parse(found.rows[0]).status : null;
  return current !== null && statusRank(statusOfLabel(label)) < statusRank(current);
}

function contentOf(entry: ImportPageEntry): Pick<PublishPageBody, "html" | "blob" | "link"> {
  if (entry.html !== undefined) return { html: entry.html };
  if (entry.blob !== undefined) return { blob: entry.blob };
  if (entry.link !== undefined) return { link: entry.link };
  throw new DriveFailure("invalid", 400);
}

export async function importPage(
  sql: Sql,
  blobs: BlobStore,
  caller: DriveCaller,
  input: ImportPageBody,
): Promise<DrivePageImported> {
  await requireAdmin(sql, caller);
  const folder = await requireAccess(sql, caller, input.folderId, "write");
  if (folder.kind !== "folder") throw new DriveFailure("invalid", 400);
  let itemId = await aliasedItem(sql, input.alias);
  if (itemId === null) {
    const taken = await sql.query(
      `SELECT 1 FROM items WHERE kind = 'page' AND parent_id = $1 AND address = $2 AND trashed_at IS NULL LIMIT 1`,
      [input.folderId, drivePageAddress(input.title)],
    );
    if (taken.rows.length > 0) throw new DriveFailure("page_exists", 409);
  }
  const done = itemId === null ? new Set<string>() : await importedRefs(sql, itemId);
  const entries = [...input.entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const imported: string[] = [];
  const skipped: string[] = [];
  let created = false;
  for (const entry of entries) {
    if (done.has(entry.ref)) {
      skipped.push(entry.ref);
      continue;
    }
    const reopen = itemId !== null && entry.label !== undefined && (await reopensFrom(sql, itemId, entry.label));
    const published = await publishPage(
      sql,
      blobs,
      caller,
      {
        title: input.title,
        folderId: input.folderId,
        tab: entry.tab,
        ...contentOf(entry),
        ...(entry.label !== undefined ? { label: entry.label } : {}),
        reopen,
        ...(input.madeBy ? { madeBy: input.madeBy } : {}),
      },
      { at: new Date(entry.at), ...(itemId !== null ? { itemId } : {}) },
    );
    if (itemId === null) {
      itemId = published.item.id;
      created = true;
      await sql.query(
        `INSERT INTO item_aliases (alias, item_id, source_owner, source_seat, created_by)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (alias) DO NOTHING`,
        [input.alias, itemId, input.source?.owner || null, input.source?.seat || null, caller.personId],
      );
    }
    await sql.query("INSERT INTO item_import_refs (item_id, ref) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      itemId,
      entry.ref,
    ]);
    done.add(entry.ref);
    imported.push(entry.ref);
  }
  if (itemId === null) throw new DriveFailure("not_found", 404);
  const status = input.status;
  if (status) {
    const reopen = await reopensFrom(sql, itemId, status.label);
    const target = itemId;
    await sql.transaction((tx) =>
      applyStatus(tx, caller, { id: target, kind: "page" }, status.label, reopen, new Date(status.at)),
    );
  }
  return { item: await getItem(sql, caller, itemId), created, imported, skipped };
}

export async function openAlias(sql: Sql, caller: DriveCaller, alias: DriveAlias): Promise<DriveItem> {
  const itemId = await aliasedItem(sql, alias);
  if (itemId === null) throw new DriveFailure("not_found", 404);
  return getItem(sql, caller, itemId);
}
