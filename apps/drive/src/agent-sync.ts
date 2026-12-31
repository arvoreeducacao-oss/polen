import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import { DirectoryAgents, type DirectoryAgent } from "@polen/shared";
import { inAllowedDomain, newDriveId } from "./auth.ts";
import { directoryLockKey } from "./directory-sync.ts";

export const agentsPath = "/org/internal/agents";

export type AgentSyncResult =
  { ok: true; agents: number } | { ok: false; reason: "unreachable" | "refused" | "invalid" };

export class AgentSync {
  private readonly sql: Sql;
  private readonly orgUrl: string;
  private readonly orgKey: Buffer;
  private readonly agentsDomain: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: {
    sql: Sql;
    orgUrl: string;
    orgKey: Buffer;
    agentsDomain: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
  }) {
    this.sql = options.sql;
    this.orgUrl = new URL(options.orgUrl).origin;
    this.orgKey = options.orgKey;
    this.agentsDomain = options.agentsDomain.toLowerCase();
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  async syncOnce(): Promise<AgentSyncResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.orgUrl}${agentsPath}`, {
        headers: {
          ...deviceHeaders(
            signDeviceCall({
              key: this.orgKey,
              device: { kind: "service", name: "drive" },
              method: "GET",
              target: agentsPath,
              body: "",
            }),
          ),
        },
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return { ok: false, reason: "unreachable" };
    }
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "refused" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return { ok: false, reason: "invalid" };
    }
    const parsed = DirectoryAgents.safeParse(json);
    if (!parsed.success) return { ok: false, reason: "invalid" };
    const agents = parsed.data.agents.filter((agent) => inAllowedDomain(agent.email, [this.agentsDomain]));
    await this.apply(agents);
    return { ok: true, agents: agents.length };
  }

  private apply(agents: readonly DirectoryAgent[]): Promise<void> {
    return this.sql.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [directoryLockKey]);
      for (const agent of agents) {
        const email = agent.email.toLowerCase();
        const known = await tx.query<{ id: string; is_agent: boolean }>(
          "SELECT id, is_agent FROM people WHERE org_id = $1 OR email = $2",
          [agent.id, email],
        );
        if (known.rows.some((row) => !row.is_agent)) continue;
        await tx.query(
          `UPDATE people SET email = 'retired-' || id || '@' || $3, active = false,
             inactive_since = COALESCE(inactive_since, now())
           WHERE is_agent AND email = $2 AND org_id IS DISTINCT FROM $1`,
          [agent.id, email, this.agentsDomain],
        );
        await tx.query(
          `INSERT INTO people (id, email, name, active, role, org_id, is_agent, agent_configured_by_org, agent_folder_id,
             inactive_since)
           VALUES ($1, $2, $3, $4, 'member', $5, true, $6, $7, CASE WHEN $4 THEN NULL ELSE now() END)
           ON CONFLICT (org_id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, active = EXCLUDED.active,
             agent_configured_by_org = EXCLUDED.agent_configured_by_org, agent_folder_id = EXCLUDED.agent_folder_id,
             inactive_since = CASE WHEN EXCLUDED.active THEN NULL ELSE COALESCE(people.inactive_since, now()) END
           WHERE people.is_agent`,
          [newDriveId(), email, agent.name, agent.active, agent.id, agent.configuredBy, agent.driveFolderId],
        );
      }
      await tx.query(
        `UPDATE people SET active = false, inactive_since = COALESCE(inactive_since, now())
         WHERE is_agent AND active AND NOT (org_id = ANY($1::text[]))`,
        [agents.map((agent) => agent.id)],
      );
      await tx.query(
        `UPDATE people agent SET agent_configured_by = (
           SELECT configurer.id FROM people configurer
           WHERE configurer.org_id = agent.agent_configured_by_org AND NOT configurer.is_agent)
         WHERE agent.is_agent`,
      );
    });
  }
}
