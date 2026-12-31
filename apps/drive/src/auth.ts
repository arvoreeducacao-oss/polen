import { randomBytes } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { z } from "zod";
import { deviceLabel, type DeviceCallVerifier, type DeviceRef } from "@polen/identity/device";
import { deviceAuth as signedDeviceAuth, type ComputerOwners, type Sql } from "@polen/service";
import { agentIdOf, isAgentSubject } from "@polen/shared";
import { appendAudit } from "./audit.ts";

export type DriveCallerApp = { grantId: string; clientId: string; name: string; scopes: readonly string[] };

export type DriveCallerAgent = { configuredBy: string };

export type DriveCaller = {
  personId: string;
  email: string;
  name: string | null;
  deviceId: string;
  app?: DriveCallerApp;
  agent?: DriveCallerAgent;
};

export type DriveEnv = { Variables: { caller: DriveCaller } };

export type DriveAuthDeps = {
  sql: Sql;
  verifier: DeviceCallVerifier;
  owners: ComputerOwners;
  allowedDomains: readonly string[];
  agentsDomain?: string | null;
};

const PersonRow = z.object({ id: z.string(), active: z.boolean() });
const AgentRow = z.object({ id: z.string(), name: z.string().nullable(), configured_by: z.string().nullable() });
const DeviceRow = z.object({
  id: z.string(),
  person_id: z.string(),
  revoked_at: z.coerce.date().nullable(),
  inserted: z.boolean(),
});

export function newDriveId(): string {
  return randomBytes(12).toString("base64url");
}

function deviceId(device: DeviceRef): string {
  return `${device.kind}:${deviceLabel(device)}`;
}

export function inAllowedDomain(email: string, domains: readonly string[]): boolean {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return domains.includes(domain);
}

export function deviceAuth(deps: DriveAuthDeps): MiddlewareHandler<DriveEnv> {
  return signedDeviceAuth<DriveEnv>({
    verifier: deps.verifier,
    owners: deps.owners,
    admit: async (c, { device, owner }) => {
      const email = owner.email.toLowerCase();
      const agentsDomain = deps.agentsDomain ?? null;
      const inAgentsDomain = agentsDomain !== null && inAllowedDomain(email, [agentsDomain]);
      if (isAgentSubject(owner.sub) || inAgentsDomain) {
        const agentId = agentIdOf(owner.sub);
        if (!inAgentsDomain || !agentId || device.kind !== "computer") return c.json({ error: "forbidden" }, 403);
        const found = await deps.sql.query(
          `SELECT p.id, p.name, c.id AS configured_by FROM people p
           LEFT JOIN people c ON c.id = p.agent_configured_by AND c.active AND NOT c.is_agent
           WHERE p.org_id = $1 AND p.email = $2 AND p.is_agent AND p.active`,
          [agentId, email],
        );
        const agent = found.rows[0] ? AgentRow.parse(found.rows[0]) : null;
        if (!agent?.configured_by) return c.json({ error: "forbidden" }, 403);
        c.set("caller", {
          personId: agent.id,
          email,
          name: agent.name,
          deviceId: deviceId(device),
          agent: { configuredBy: agent.configured_by },
        });
        return null;
      }
      if (!inAllowedDomain(email, deps.allowedDomains)) return c.json({ error: "forbidden" }, 403);

      const person = PersonRow.parse(
        (
          await deps.sql.query(
            `INSERT INTO people (id, email, name) VALUES ($1, $2, $3)
           ON CONFLICT (email) DO UPDATE SET name = COALESCE(EXCLUDED.name, people.name), seen_at = now()
           RETURNING id, active`,
            [newDriveId(), email, owner.name],
          )
        ).rows[0],
      );
      const id = deviceId(device);
      const row = DeviceRow.parse(
        (
          await deps.sql.query(
            `INSERT INTO devices (id, kind, name, person_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (kind, name) DO UPDATE SET last_seen_at = now()
           RETURNING id, person_id, revoked_at, (xmax = 0) AS inserted`,
            [id, device.kind, deviceLabel(device), person.id],
          )
        ).rows[0],
      );
      if (row.inserted) {
        await appendAudit(deps.sql, {
          actorId: person.id,
          deviceId: row.id,
          action: "device.first_seen",
          itemId: null,
          details: { kind: device.kind },
        });
      }
      if (row.person_id !== person.id || row.revoked_at !== null || !person.active) {
        await appendAudit(deps.sql, {
          actorId: person.id,
          deviceId: row.id,
          action: "device.refused",
          itemId: null,
          details: {
            reason: row.person_id !== person.id ? "owner_changed" : person.active ? "revoked" : "inactive",
          },
        });
        return c.json({ error: "device_revoked" }, 401);
      }
      c.set("caller", { personId: person.id, email, name: owner.name, deviceId: row.id });
      return null;
    },
  });
}
