import { z } from "zod";
import { auditLog, type AuditEntry as ServiceAuditEntry, type Sql } from "@polen/service";

export const AuditAction = z.enum([
  "device.first_seen",
  "device.refused",
  "item.created",
  "item.renamed",
  "item.version_added",
  "item.moved",
  "item.shared",
  "item.unshared",
  "group.removed",
  "access.requested",
  "access.request_dismissed",
  "item.transferred",
  "policy.changed",
  "item.trashed",
  "item.restored",
  "item.purged",
  "item.read_by_ai",
  "hold.created",
  "hold.released",
  "comment.added",
  "comment.deleted",
  "comment.edited",
  "comment.resolved",
  "comment.reopened",
  "blob.purged",
  "shared_data.set",
  "shared_data.removed",
  "app.authorized",
  "app.revoked",
  "app.refresh_reused",
  "app.write_allowed",
  "app.write_denied",
  "app.always_allowed",
  "item.status_changed",
  "screen.created",
  "screen.version_added",
  "screen.updated",
  "screen.official_set",
  "screen.archived",
  "screen.restored",
  "screens.arranged",
  "screens.head_changed",
  "screen.part_changed",
  "screen.parts_updated",
  "screen.parts_kept",
  "screen.parts_linked",
  "proposal.approved",
  "proposal.archived",
  "proposal.reopened",
  "proposal.restored",
  "screen.amended",
  "screens.imported",
  "screens.guide_changed",
  "screens.pages_changed",
]);
export type AuditAction = z.infer<typeof AuditAction>;

export type AuditEntry = ServiceAuditEntry<AuditAction>;

const driveAudit = auditLog<AuditAction>({ table: "audit_events", lockKey: 7_301_441 });

const OnBehalfRow = z.object({ email: z.string() });

export async function appendAudit(sql: Sql, entry: AuditEntry): Promise<void> {
  if (entry.actorId === null) return driveAudit.append(sql, entry);
  const configurer = await sql.query(
    `SELECT c.email FROM people p JOIN people c ON c.id = p.agent_configured_by WHERE p.id = $1 AND p.is_agent`,
    [entry.actorId],
  );
  const onBehalf = configurer.rows[0] ? OnBehalfRow.parse(configurer.rows[0]).email : null;
  return driveAudit.append(
    sql,
    onBehalf === null ? entry : { ...entry, details: { ...entry.details, agent: true, onBehalfOf: onBehalf } },
  );
}
export const verifyAuditChain = driveAudit.verify;
