import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  ComputerChoiceKey,
  WorkloadIdentityAudience,
  agentSubject,
  defaultAgentComputerSpec,
  isDefaultComputerSpec,
  type AgentComputer,
  type AgentComputerChoices,
  type AgentComputerSpec,
  type PutAgentComputerBody,
  type WorkloadIdentityTokens,
} from "@polen/shared";
import { OrgFailure } from "./directory.ts";
import type { IdentityIssuer } from "./identity.ts";

const Row = z.object({
  identity_audiences: z.array(z.string()),
  image_key: z.string().nullable(),
  disk_gi: z.number().int().nullable(),
  network_profile: z.string().nullable(),
});

const columns = "identity_audiences, image_key, disk_gi, network_profile";

const emptyComputer: AgentComputer = { ...defaultAgentComputerSpec, identityAudiences: [] };

function choiceKey(value: string | null): string | null {
  if (value === null) return null;
  const parsed = ComputerChoiceKey.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function view(row: z.infer<typeof Row>): AgentComputer {
  return {
    imageKey: choiceKey(row.image_key),
    diskGi: row.disk_gi,
    networkProfile: choiceKey(row.network_profile),
    identityAudiences: row.identity_audiences.flatMap((audience) => {
      const parsed = WorkloadIdentityAudience.safeParse(audience);
      return parsed.success ? [parsed.data] : [];
    }),
  };
}

export async function readAgentComputer(sql: Sql, agentId: string): Promise<AgentComputer> {
  const result = await sql.query(`SELECT ${columns} FROM org_agent_computers WHERE agent_id = $1`, [agentId]);
  const row = result.rows[0];
  return row ? view(Row.parse(row)) : emptyComputer;
}

export function computerSpecOf(computer: AgentComputer): AgentComputerSpec {
  return { imageKey: computer.imageKey, diskGi: computer.diskGi, networkProfile: computer.networkProfile };
}

export async function agentComputerSpec(sql: Sql, agentId: string): Promise<AgentComputerSpec | undefined> {
  const spec = computerSpecOf(await readAgentComputer(sql, agentId));
  return isDefaultComputerSpec(spec) ? undefined : spec;
}

function assertFits(input: PutAgentComputerBody, before: AgentComputer, choices: AgentComputerChoices): void {
  if (input.imageKey !== null && input.imageKey !== before.imageKey && !choices.images.includes(input.imageKey)) {
    throw new OrgFailure("invalid", 400);
  }
  if (
    input.networkProfile !== null &&
    input.networkProfile !== before.networkProfile &&
    !choices.networkProfiles.includes(input.networkProfile)
  ) {
    throw new OrgFailure("invalid", 400);
  }
  if (input.diskGi === null) {
    if (before.diskGi !== null) throw new OrgFailure("disk_cannot_shrink", 400);
    return;
  }
  if (input.diskGi > choices.maxDiskGi && input.diskGi !== before.diskGi) throw new OrgFailure("invalid", 400);
  if (before.diskGi !== null && input.diskGi < before.diskGi) throw new OrgFailure("disk_cannot_shrink", 400);
  if (choices.defaultDiskGi !== null && input.diskGi < choices.defaultDiskGi) {
    throw new OrgFailure("disk_cannot_shrink", 400);
  }
}

export async function putAgentComputer(
  sql: Sql,
  agentId: string,
  input: PutAgentComputerBody,
  choices: AgentComputerChoices,
  onChange: (tx: Sql, before: AgentComputer, after: AgentComputer) => Promise<void>,
): Promise<AgentComputer> {
  return sql.transaction(async (tx) => {
    const agent = await tx.query("SELECT id FROM org_agents WHERE id = $1 FOR UPDATE", [agentId]);
    if (agent.rows.length === 0) throw new OrgFailure("not_found", 404);
    const current = await tx.query(`SELECT ${columns} FROM org_agent_computers WHERE agent_id = $1 FOR UPDATE`, [
      agentId,
    ]);
    const before = current.rows[0] ? view(Row.parse(current.rows[0])) : emptyComputer;
    assertFits(input, before, choices);
    const saved = await tx.query(
      `INSERT INTO org_agent_computers (agent_id, identity_audiences, image_key, disk_gi, network_profile, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (agent_id) DO UPDATE SET identity_audiences = EXCLUDED.identity_audiences,
         image_key = EXCLUDED.image_key, disk_gi = EXCLUDED.disk_gi, network_profile = EXCLUDED.network_profile,
         updated_at = now()
       RETURNING ${columns}`,
      [agentId, input.identityAudiences, input.imageKey, input.diskGi, input.networkProfile],
    );
    const computer = view(Row.parse(saved.rows[0]));
    await onChange(tx, before, computer);
    return computer;
  });
}

export function computerChanges(before: AgentComputer, after: AgentComputer): Record<string, string | number> {
  const added = after.identityAudiences.filter((audience) => !before.identityAudiences.includes(audience));
  const removed = before.identityAudiences.filter((audience) => !after.identityAudiences.includes(audience));
  return {
    ...(added.length > 0 || removed.length > 0
      ? { audiencesAdded: added.join(","), audiencesRemoved: removed.join(",") }
      : {}),
    ...(before.imageKey !== after.imageKey ? { image: after.imageKey ?? "default" } : {}),
    ...(before.diskGi !== after.diskGi ? { diskGi: after.diskGi ?? 0 } : {}),
    ...(before.networkProfile !== after.networkProfile ? { networkProfile: after.networkProfile ?? "default" } : {}),
  };
}

export async function workloadTokensFor(
  sql: Sql,
  identity: IdentityIssuer,
  agentId: string,
): Promise<WorkloadIdentityTokens> {
  const computer = await readAgentComputer(sql, agentId);
  return {
    tokens: computer.identityAudiences.map((audience) => {
      const issued = identity.issueWorkload({ audience, subject: agentSubject(agentId) });
      return { audience, token: issued.token, expiresAt: issued.expiresAt.toISOString() };
    }),
  };
}
