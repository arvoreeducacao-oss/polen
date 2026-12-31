import { z } from "zod";
import {
  DriveItemStatus,
  DriveStatusLabel,
  hasDriveStatus,
  maxDriveStatusHistory,
  statusOfLabel,
  statusRank,
  type DriveStatusHistory,
  type DriveStatusSet,
} from "@polen/shared";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure, getItem, requireAccess, type ItemRow } from "./items.ts";
import type { Sql } from "@polen/service";

const proposalOnlyStatuses: readonly DriveItemStatus[] = ["delivered", "closed"];

export async function isScreensProposal(tx: Sql, itemId: string): Promise<boolean> {
  const result = await tx.query("SELECT 1 FROM screens_files WHERE item_id = $1 AND proposal_of IS NOT NULL", [itemId]);
  return result.rows.length > 0;
}

export type StatusChange = { status: DriveItemStatus; label: DriveStatusLabel; moved: boolean };

const CurrentRow = z.object({ status: DriveItemStatus.nullable(), status_label: DriveStatusLabel.nullable() });

const ChangeRow = z.object({
  status: DriveItemStatus,
  label: DriveStatusLabel,
  previous: DriveItemStatus.nullable(),
  reopened: z.boolean(),
  changed_by: z.string(),
  changed_at: z.coerce.date(),
  name: z.string().nullable(),
  email: z.string().nullable(),
});

export function nextStatus(
  current: { status: DriveItemStatus; label: DriveStatusLabel } | null,
  label: DriveStatusLabel,
  reopen: boolean,
): StatusChange {
  const status = statusOfLabel(label);
  if (current === null) return { status, label, moved: true };
  if (current.label === label) return { ...current, moved: false };
  if (!reopen && statusRank(status) < statusRank(current.status)) return { ...current, moved: false };
  return { status, label, moved: true };
}

export async function applyStatus(
  tx: Sql,
  caller: DriveCaller,
  item: Pick<ItemRow, "id" | "kind">,
  label: DriveStatusLabel,
  reopen: boolean,
  at: Date | null = null,
): Promise<StatusChange> {
  if (!hasDriveStatus(item.kind)) throw new DriveFailure("invalid", 400);
  if (item.kind === "screens" && !(await isScreensProposal(tx, item.id))) throw new DriveFailure("invalid", 400);
  const locked = await tx.query("SELECT status, status_label FROM items WHERE id = $1 FOR UPDATE", [item.id]);
  const row = CurrentRow.parse(locked.rows[0] ?? { status: null, status_label: null });
  const current = row.status && row.status_label ? { status: row.status, label: row.status_label } : null;
  const change = nextStatus(current, label, reopen);
  if (!change.moved) return change;
  const reopened = reopen && current !== null && statusRank(change.status) < statusRank(current.status);
  await tx.query(
    "UPDATE items SET status = $2, status_label = $3, updated_at = GREATEST(updated_at, COALESCE($4::timestamptz, now())) WHERE id = $1",
    [item.id, change.status, change.label, at?.toISOString() ?? null],
  );
  await tx.query(
    `INSERT INTO item_status_changes (item_id, seq, status, label, previous, reopened, changed_by, changed_at)
     SELECT $1, COALESCE(max(seq), 0) + 1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now()) FROM item_status_changes WHERE item_id = $1`,
    [
      item.id,
      change.status,
      change.label,
      current?.status ?? null,
      reopened,
      caller.personId,
      at?.toISOString() ?? null,
    ],
  );
  await appendAudit(tx, {
    actorId: caller.personId,
    deviceId: caller.deviceId,
    action: "item.status_changed",
    itemId: item.id,
    details: {
      status: change.status,
      label: change.label,
      ...(current ? { previous: current.status } : {}),
      ...(reopened ? { reopened: true } : {}),
    },
  });
  return change;
}

export async function setStatus(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: { label: DriveStatusLabel; reopen: boolean },
): Promise<DriveStatusSet> {
  const change = await sql.transaction(async (tx) => {
    const row = await requireAccess(tx, caller, itemId, "write");
    if (row.kind === "screens" && proposalOnlyStatuses.includes(statusOfLabel(input.label))) {
      throw new DriveFailure("invalid", 400);
    }
    return applyStatus(tx, caller, row, input.label, input.reopen);
  });
  return { item: await getItem(sql, caller, itemId), moved: change.moved };
}

export async function statusHistory(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveStatusHistory> {
  const row = await requireAccess(sql, caller, itemId, "read");
  if (!hasDriveStatus(row.kind) || !row.status || !row.status_label) throw new DriveFailure("invalid", 400);
  const result = await sql.query(
    `SELECT c.status, c.label, c.previous, c.reopened, c.changed_by, c.changed_at, p.name, p.email
     FROM item_status_changes c LEFT JOIN people p ON p.id = c.changed_by
     WHERE c.item_id = $1 ORDER BY c.seq DESC LIMIT $2`,
    [itemId, maxDriveStatusHistory],
  );
  return {
    status: row.status,
    label: row.status_label,
    history: result.rows.map((raw) => {
      const change = ChangeRow.parse(raw);
      return {
        status: change.status,
        label: change.label,
        previous: change.previous,
        reopened: change.reopened,
        by: change.email ? { id: change.changed_by, name: change.name, email: change.email } : null,
        at: change.changed_at.toISOString(),
      };
    }),
  };
}
