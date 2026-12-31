import { z } from "zod";
import type { Sql } from "@polen/service";
import { type DrivePolicy, type DriveAuditEvent, type DriveAuditPage, type DriveAuditQuery } from "@polen/shared";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { readPolicy } from "./policy.ts";
import { StoredPicture, pictureField } from "./readers.ts";

const RoleRow = z.object({ role: z.enum(["admin", "member"]), active: z.boolean() });
const AuditRow = z.object({
  seq: z.coerce.number().int(),
  at: z.coerce.date(),
  actor_id: z.string().nullable(),
  actor_name: z.string().nullable(),
  actor_email: z.string().nullable(),
  actor_picture: StoredPicture,
  action: z.string(),
  item_id: z.string().nullable(),
  item_title: z.string().nullable(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
});

export async function requireAdmin(sql: Sql, caller: DriveCaller): Promise<void> {
  const found = await sql.query("SELECT role, active FROM people WHERE id = $1", [caller.personId]);
  const row = found.rows[0] ? RoleRow.parse(found.rows[0]) : null;
  if (!row || !row.active || row.role !== "admin") throw new DriveFailure("forbidden", 403);
}

export { readPolicy };

export async function writePolicy(sql: Sql, caller: DriveCaller, next: DrivePolicy): Promise<DrivePolicy> {
  await sql.transaction(async (tx) => {
    await requireAdmin(tx, caller);
    const previous = await readPolicy(tx);
    const changed = (Object.keys(next) as (keyof DrivePolicy)[]).filter((key) => previous[key] !== next[key]);
    if (changed.length === 0) return;
    await tx.query(
      `INSERT INTO drive_policy (id, policy, updated_by, updated_at) VALUES (1, $1, $2, now())
       ON CONFLICT (id) DO UPDATE SET policy = EXCLUDED.policy, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), caller.personId],
    );
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "policy.changed",
      itemId: null,
      details: Object.fromEntries(changed.map((key) => [key, next[key]])),
    });
  });
  return readPolicy(sql);
}

export async function auditPage(sql: Sql, caller: DriveCaller, query: DriveAuditQuery): Promise<DriveAuditPage> {
  await requireAdmin(sql, caller);
  const filters: string[] = [];
  const params: unknown[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    filters.push(clause.replace("?", `$${params.length}`));
  };
  if (query.before !== undefined) add("e.seq < ?", query.before);
  if (query.action) add("e.action = ?", query.action);
  if (query.personId) add("e.actor_id = ?", query.personId);
  if (query.itemId) add("e.item_id = ?", query.itemId);
  params.push(query.limit + 1);
  const result = await sql.query(
    `SELECT e.seq, e.at, e.actor_id, p.name AS actor_name, p.email AS actor_email,
       p.picture AS actor_picture, e.action, e.item_id, i.title AS item_title, e.details
     FROM audit_events e
     LEFT JOIN people p ON p.id = e.actor_id
     LEFT JOIN items i ON i.id = e.item_id
     ${filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : ""}
     ORDER BY e.seq DESC
     LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.map((raw) => AuditRow.parse(raw));
  const page = rows.slice(0, query.limit);
  const events: DriveAuditEvent[] = page.map((row) => ({
    seq: row.seq,
    at: row.at.toISOString(),
    actor:
      row.actor_id && row.actor_email
        ? { id: row.actor_id, name: row.actor_name, email: row.actor_email, ...pictureField(row.actor_picture) }
        : null,
    action: row.action,
    item: row.item_id && row.item_title !== null ? { id: row.item_id, title: row.item_title } : null,
    details: row.details,
  }));
  return { events, next: rows.length > query.limit ? (page.at(-1)?.seq ?? null) : null };
}
