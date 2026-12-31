import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  DriveAppWriteSummary,
  driveAppApprovalsPath,
  type DriveAppApprovalAnswer,
  type DriveAppApprovalDecision,
  type DriveAppPerson,
  type DrivePolicy,
} from "@polen/shared";
import { readPolicy } from "./admin.ts";
import { appendAudit } from "./audit.ts";
import { inAllowedDomain, type DriveCaller } from "./auth.ts";

export const driveAppApprovalMinutes = 15;

export type WriteGateResult = { ok: true } | { ok: false; reason: string };

export function writeDigest(tool: string, args: Record<string, unknown>): string {
  const kept = Object.keys(args)
    .filter((key) => key !== "approvalId")
    .sort()
    .map((key) => [key, args[key] ?? null]);
  return createHash("sha256")
    .update(JSON.stringify([tool, kept]))
    .digest("hex");
}

const RequestRow = z.object({
  id: z.string(),
  digest: z.string(),
  status: z.enum(["pending", "allowed", "denied", "used"]),
  expired: z.boolean(),
});

function approvalLink(publicUrl: string, id: string): string {
  return `${publicUrl}${driveAppApprovalsPath}${id}`;
}

function waiting(publicUrl: string, id: string): WriteGateResult {
  return {
    ok: false,
    reason: `The company asks the person to approve this save. Give them this link to approve it: ${approvalLink(publicUrl, id)} . Once they allow it, call this tool again with exactly the same arguments and approvalId "${id}".`,
  };
}

export async function appWritePolicy(
  sql: Sql,
  caller: DriveCaller,
): Promise<{ ok: true; appWrites: DrivePolicy["appWrites"] } | { ok: false; reason: string }> {
  if (caller.app && !caller.app.scopes.includes("drive:write")) {
    return { ok: false, reason: "This connection may only read. Connect again and allow saving to save." };
  }
  const policy = await readPolicy(sql);
  if (policy.appWrites === "deny") {
    return { ok: false, reason: "The company does not let other AI tools save to the Drive." };
  }
  return { ok: true, appWrites: policy.appWrites };
}

export async function passWriteGate(
  sql: Sql,
  caller: DriveCaller,
  input: {
    publicUrl: string;
    tool: string;
    args: Record<string, unknown>;
    describe: () => Promise<DriveAppWriteSummary>;
    approvalId: string | undefined;
  },
): Promise<WriteGateResult> {
  const app = caller.app;
  if (!app) return { ok: true };
  const allowed = await appWritePolicy(sql, caller);
  if (!allowed.ok) return allowed;
  if (allowed.appWrites === "allow") return { ok: true };
  const rule = await sql.query("SELECT 1 FROM app_write_rules WHERE person_id = $1 AND client_id = $2", [
    caller.personId,
    app.clientId,
  ]);
  if (rule.rows.length > 0) return { ok: true };
  const digest = writeDigest(input.tool, input.args);
  if (input.approvalId) {
    const outcome = await sql.transaction(async (tx): Promise<WriteGateResult | null> => {
      const found = await tx.query(
        `SELECT id, digest, status, expires_at <= now() AS expired FROM app_write_requests
         WHERE id = $1 AND person_id = $2 AND client_id = $3 FOR UPDATE`,
        [input.approvalId, caller.personId, app.clientId],
      );
      const row = found.rows[0] ? RequestRow.parse(found.rows[0]) : null;
      if (!row || row.expired || row.digest !== digest || row.status === "used") return null;
      if (row.status === "denied") return { ok: false, reason: "The person did not allow this save." };
      if (row.status === "pending") return waiting(input.publicUrl, row.id);
      await tx.query("UPDATE app_write_requests SET status = 'used' WHERE id = $1", [row.id]);
      return { ok: true };
    });
    if (outcome) return outcome;
  }
  const id = `pdw_${randomBytes(18).toString("base64url")}`;
  const summary = DriveAppWriteSummary.parse(await input.describe());
  await sql.query(
    `INSERT INTO app_write_requests (id, person_id, client_id, digest, summary, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))`,
    [id, caller.personId, app.clientId, digest, JSON.stringify(summary), driveAppApprovalMinutes],
  );
  return waiting(input.publicUrl, id);
}

const ApprovalRow = z.object({
  id: z.string(),
  person_id: z.string(),
  client_id: z.string(),
  client_name: z.string(),
  summary: z.unknown(),
  status: z.enum(["pending", "allowed", "denied", "used"]),
  expired: z.boolean(),
});

export async function answerApproval(
  sql: Sql,
  input: {
    person: DriveAppPerson;
    approvalId: string;
    decision: DriveAppApprovalDecision;
    allowedDomains: readonly string[];
  },
): Promise<DriveAppApprovalAnswer> {
  const email = input.person.email.toLowerCase();
  if (!inAllowedDomain(email, input.allowedDomains)) return { ok: false };
  return sql.transaction(async (tx) => {
    const found = await tx.query(
      `SELECT r.id, r.person_id, r.client_id, c.name AS client_name, r.summary, r.status,
         r.expires_at <= now() AS expired
       FROM app_write_requests r
       JOIN app_clients c ON c.id = r.client_id
       JOIN people p ON p.id = r.person_id
       WHERE r.id = $1 AND p.email = $2 AND p.active
       FOR UPDATE OF r`,
      [input.approvalId, email],
    );
    const row = found.rows[0] ? ApprovalRow.parse(found.rows[0]) : null;
    if (!row || row.expired || row.status === "used") return { ok: false };
    const summary = DriveAppWriteSummary.safeParse(row.summary);
    if (!summary.success) return { ok: false };
    const view = (status: "pending" | "allowed" | "denied") => ({
      ok: true as const,
      app: row.client_name,
      summary: summary.data,
      status,
    });
    if (input.decision === "view" || row.status !== "pending") return view(row.status);
    const allowed = input.decision !== "deny";
    await tx.query("UPDATE app_write_requests SET status = $2, decided_at = now() WHERE id = $1", [
      row.id,
      allowed ? "allowed" : "denied",
    ]);
    if (input.decision === "allow_always") {
      await tx.query("INSERT INTO app_write_rules (person_id, client_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
        row.person_id,
        row.client_id,
      ]);
    }
    await appendAudit(tx, {
      actorId: row.person_id,
      deviceId: null,
      action:
        input.decision === "allow_always" ? "app.always_allowed" : allowed ? "app.write_allowed" : "app.write_denied",
      itemId: null,
      details: { client: row.client_name, tool: summary.data.tool },
    });
    return view(allowed ? "allowed" : "denied");
  });
}

export async function purgeExpiredWriteRequests(sql: Sql): Promise<void> {
  await sql.query("DELETE FROM app_write_requests WHERE expires_at < now() - interval '1 day'");
}
