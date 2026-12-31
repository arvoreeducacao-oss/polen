import { z } from "zod";
import { auditLog, type AuditDetails, type Sql } from "@polen/service";
import type { CompanyAuditAction, CompanyAuditCategory, CompanyAuditEvent } from "@polen/shared";
import { orgAuditLockKey } from "./migrations.ts";

const orgAudit = auditLog<CompanyAuditAction>({ table: "org_audit_events", lockKey: orgAuditLockKey });

export const verifyOrgAudit = orgAudit.verify;

const accessActions: ReadonlySet<CompanyAuditAction> = new Set([
  "role_changed",
  "access_removed",
  "access_restored",
  "device_removed",
  "chat_viewed",
  "audit_exported",
  "usage_exported",
  "connector_tool_called",
  "connector_resource_read",
  "agent_computer_changed",
  "agent_drive_folder_changed",
  "phone_widget_kept",
  "phone_widget_removed",
]);

export function categoryOf(action: CompanyAuditAction): CompanyAuditCategory {
  return accessActions.has(action) ? "access" : "settings";
}

export type AuditSource = {
  actorId: string | null;
  deviceId: string | null;
  from: { kind: "desktop" | "computer" | "automatic"; name: string | null };
};

export type AuditFact = {
  action: CompanyAuditAction;
  object: { kind: string; id: string | null; label: string };
  detail?: Record<string, string | number | boolean>;
};

const detailPrefix = "detail.";

export async function recordEvent(sql: Sql, source: AuditSource, fact: AuditFact): Promise<void> {
  const details: AuditDetails = {
    category: categoryOf(fact.action),
    object_kind: fact.object.kind,
    object_label: fact.object.label,
    from_kind: source.from.kind,
    from_name: source.from.name,
  };
  for (const [key, value] of Object.entries(fact.detail ?? {})) details[`${detailPrefix}${key}`] = value;
  await orgAudit.append(sql, {
    actorId: source.actorId,
    deviceId: source.deviceId,
    action: fact.action,
    itemId: fact.object.id,
    details,
  });
}

const EventRow = z.object({
  seq: z.coerce.number().int(),
  at: z.coerce.date(),
  actor_id: z.string().nullable(),
  action: z.string(),
  item_id: z.string().nullable(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  actor_name: z.string().nullable(),
  actor_email: z.string().nullable(),
});

export type EventFilter = {
  category?: CompanyAuditCategory | undefined;
  query?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  actorId?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
};

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function text(value: string | number | boolean | null | undefined): string | null {
  return typeof value === "string" ? value : null;
}

export async function listEvents(
  sql: Sql,
  filter: EventFilter,
): Promise<{ events: CompanyAuditEvent[]; nextCursor: string | null }> {
  const limit = filter.limit ?? 50;
  const conditions: string[] = [];
  const params: unknown[] = [];
  const add = (condition: (index: number) => string, value: unknown) => {
    params.push(value);
    conditions.push(condition(params.length));
  };
  if (filter.category) add((i) => `e.details->>'category' = $${i}`, filter.category);
  if (filter.query) {
    add(
      (i) =>
        `(e.details->>'object_label' ILIKE $${i} OR e.action ILIKE $${i} OR p.name ILIKE $${i} OR p.email ILIKE $${i})`,
      `%${escapeLike(filter.query)}%`,
    );
  }
  if (filter.from) add((i) => `e.at >= $${i}`, filter.from);
  if (filter.to) add((i) => `e.at <= $${i}`, filter.to);
  if (filter.actorId) add((i) => `e.actor_id = $${i}`, filter.actorId);
  const cursor = filter.cursor ? Number(filter.cursor) : null;
  if (cursor !== null && Number.isSafeInteger(cursor)) add((i) => `e.seq < $${i}`, cursor);
  params.push(limit + 1);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await sql.query(
    `SELECT e.seq, e.at, e.actor_id, e.action, e.item_id, e.details, p.name AS actor_name, p.email AS actor_email
     FROM org_audit_events e LEFT JOIN org_people p ON p.id = e.actor_id
     ${where} ORDER BY e.seq DESC LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.map((row) => EventRow.parse(row));
  const page = rows.slice(0, limit);
  return {
    events: page.map((row) => {
      const detail: Record<string, string | number | boolean> = {};
      for (const [key, value] of Object.entries(row.details)) {
        if (key.startsWith(detailPrefix) && value !== null) detail[key.slice(detailPrefix.length)] = value;
      }
      const fromKind = text(row.details.from_kind);
      return {
        seq: row.seq,
        at: row.at.toISOString(),
        category: row.details.category === "access" ? "access" : "settings",
        actor: row.actor_id
          ? { kind: "person", id: row.actor_id, name: row.actor_name ?? row.actor_email ?? row.actor_id }
          : { kind: "system", id: null, name: "system" },
        action: row.action as CompanyAuditAction,
        object: {
          kind: text(row.details.object_kind) ?? "unknown",
          id: row.item_id,
          label: text(row.details.object_label) ?? "",
        },
        detail,
        from: {
          kind: fromKind === "desktop" || fromKind === "computer" ? fromKind : "automatic",
          name: text(row.details.from_name),
        },
      };
    }),
    nextCursor: rows.length > limit ? String(page.at(-1)?.seq ?? "") : null,
  };
}
