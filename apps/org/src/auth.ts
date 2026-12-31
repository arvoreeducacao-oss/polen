import type { MiddlewareHandler } from "hono";
import { deviceLabel, type DeviceCallVerifier, type DeviceRef } from "@polen/identity/device";
import { deviceAuth, type ComputerOwners, type Sql } from "@polen/service";
import { agentIdOf, isAgentSubject, type CompanyRole } from "@polen/shared";
import { agentById } from "./agents.ts";
import type { AuditSource } from "./audit.ts";
import { signIn } from "./directory.ts";

export type OrgCaller = {
  personId: string;
  email: string;
  name: string | null;
  role: CompanyRole;
  device: DeviceRef;
  agentId: string | null;
};

export type OrgEnv = { Variables: { caller: OrgCaller } };

export type OrgAuthDeps = {
  sql: Sql;
  verifier: DeviceCallVerifier;
  owners: ComputerOwners;
  allowedDomains: readonly string[];
  fixedAdmins: readonly string[];
  agentsDomain?: string | null;
};

function inAllowedDomain(email: string, domains: readonly string[]): boolean {
  return domains.includes(email.slice(email.lastIndexOf("@") + 1));
}

export function orgDeviceAuth(deps: OrgAuthDeps): MiddlewareHandler<OrgEnv> {
  return deviceAuth<OrgEnv>({
    verifier: deps.verifier,
    owners: deps.owners,
    admit: async (c, { device, owner }) => {
      const email = owner.email.toLowerCase();
      const agentsDomain = deps.agentsDomain ?? null;
      const inAgentsDomain = agentsDomain !== null && inAllowedDomain(email, [agentsDomain]);
      if (isAgentSubject(owner.sub) || inAgentsDomain) {
        const agentId = agentIdOf(owner.sub);
        if (!inAgentsDomain || !agentId || device.kind !== "computer") return c.json({ error: "forbidden" }, 403);
        const agent = await agentById(deps.sql, agentId);
        if (!agent || agent.status !== "active" || agent.email !== email) return c.json({ error: "forbidden" }, 403);
        c.set("caller", { personId: agent.id, email, name: agent.name, role: "member", device, agentId: agent.id });
        return null;
      }
      if (!inAllowedDomain(email, deps.allowedDomains)) return c.json({ error: "forbidden" }, 403);
      const person = await signIn(deps.sql, { ...owner, email }, deps.fixedAdmins.includes(email));
      if (!person.active) return c.json({ error: "forbidden" }, 403);
      c.set("caller", { personId: person.id, email, name: person.name, role: person.role, device, agentId: null });
      return null;
    },
  });
}

export const requireAdmin: MiddlewareHandler<OrgEnv> = async (c, next) => {
  const caller = c.get("caller");
  if (caller.role !== "admin" || caller.agentId !== null) return c.json({ error: "forbidden" }, 403);
  await next();
};

export const requirePerson: MiddlewareHandler<OrgEnv> = async (c, next) => {
  if (c.get("caller").agentId !== null) return c.json({ error: "forbidden" }, 403);
  await next();
};

export function auditSource(caller: OrgCaller): AuditSource {
  return {
    actorId: caller.personId,
    deviceId: `${caller.device.kind}:${deviceLabel(caller.device)}`,
    from: { kind: caller.device.kind === "service" ? "automatic" : caller.device.kind, name: null },
  };
}
