import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  canUse,
  changesAgent,
  companyModelRuleKey,
  CompanyAgentReads,
  CompanyAgentRole,
  CompanyAgentStatus,
  CompanyAgentWrites,
  defaultCompanyAgentPolicy,
  agentSubject,
  maxDirectoryAgents,
  type DirectoryAgents,
  fitsAnAgent,
  guessModelKind,
  type AgentModelChoice,
  type AgentPrincipal,
  type CompanyAgent,
  type CompanyAgentSkill,
  type CompanyAgentMemberView,
  type MyCompanyAgent,
  type CompanyAgentMembersBody,
  type CompanyAgentPolicy,
  type CompanyAudience,
  type CompanyModelRule,
  type CreateCompanyAgentBody,
  type UpdateCompanyAgentBody,
} from "@polen/shared";
import { companyTimeZone } from "./company.ts";
import { listConnections } from "./connections.ts";
import { OrgFailure, newOrgId } from "./directory.ts";
import { monthAndDay } from "./month.ts";
import { placesOf } from "./agent-places.ts";
import { allowedFor, ruleRows, storedRules, type PersonLimit } from "./rules.ts";

const AgentRow = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  instructions_version: z.coerce.number().int(),
  status: CompanyAgentStatus,
  daily_cap_micros: z.coerce.number().int(),
  browser: z.boolean(),
  commands: z.boolean(),
  connector_reads: CompanyAgentReads,
  connector_writes: CompanyAgentWrites,
  connection_id: z.string().nullable(),
  model_id: z.string().nullable(),
  drive_folder_id: z.string().nullable().default(null),
  email: z.string(),
  picture: z.string().nullable().default(null),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});
export type AgentRow = z.infer<typeof AgentRow>;

const MemberRow = z.object({
  agent_id: z.string(),
  email: z.string(),
  role: CompanyAgentRole,
  name: z.string().nullable(),
});

const selectAgents = `SELECT a.id, a.slug, a.name, a.description, a.instructions, a.instructions_version, a.status,
  a.daily_cap_micros, a.browser, a.commands, a.connector_reads, a.connector_writes, a.connection_id, a.model_id,
  a.drive_folder_id, p.email, p.picture, a.created_at, a.updated_at
  FROM org_agents a JOIN org_people p ON p.id = a.id`;

export function agentEmail(slug: string, agentsDomain: string): string {
  return `${slug}@${agentsDomain}`;
}

export function agentPrincipal(agent: Pick<AgentRow, "id" | "email" | "name">): AgentPrincipal {
  return { sub: agentSubject(agent.id), email: agent.email, name: agent.name };
}

async function readAgents(sql: Sql, where: string, params: unknown[]): Promise<AgentRow[]> {
  const result = await sql.query(`${selectAgents} ${where}`, params);
  return result.rows.map((row) => AgentRow.parse(row));
}

export async function agentById(sql: Sql, id: string): Promise<AgentRow | null> {
  return (await readAgents(sql, "WHERE a.id = $1", [id]))[0] ?? null;
}

export async function agentBySlug(sql: Sql, slug: string): Promise<AgentRow | null> {
  return (await readAgents(sql, "WHERE a.slug = $1", [slug]))[0] ?? null;
}

async function membersOf(sql: Sql, ids: readonly string[]): Promise<Map<string, CompanyAgentMemberView[]>> {
  const byAgent = new Map<string, CompanyAgentMemberView[]>();
  if (ids.length === 0) return byAgent;
  const result = await sql.query(
    `SELECT m.agent_id, m.email, m.role, p.name FROM org_agent_members m
     LEFT JOIN org_people p ON p.email = m.email
       AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)
     WHERE m.agent_id = ANY($1) ORDER BY m.email`,
    [[...ids]],
  );
  for (const raw of result.rows) {
    const row = MemberRow.parse(raw);
    const member = { email: row.email, role: row.role, name: row.name };
    byAgent.set(row.agent_id, [...(byAgent.get(row.agent_id) ?? []), member]);
  }
  return byAgent;
}

async function rolesOf(sql: Sql, email: string, agentId?: string): Promise<Map<string, CompanyAgentRole>> {
  const memberships = await sql.query<{ agent_id: string; role: string }>(
    agentId === undefined
      ? "SELECT agent_id, role FROM org_agent_members WHERE email = $1"
      : "SELECT agent_id, role FROM org_agent_members WHERE email = $1 AND agent_id = $2",
    agentId === undefined ? [email.toLowerCase()] : [email.toLowerCase(), agentId],
  );
  return new Map(memberships.rows.map((row) => [row.agent_id, CompanyAgentRole.parse(row.role)]));
}

export async function agentRoleOf(sql: Sql, agentId: string, email: string): Promise<CompanyAgentRole | null> {
  return (await rolesOf(sql, email, agentId)).get(agentId) ?? null;
}

async function viewsFor(
  sql: Sql,
  agents: readonly AgentRow[],
  roles: Map<string, CompanyAgentRole>,
  now: () => number,
): Promise<MyCompanyAgent[]> {
  return (await views(sql, agents, now)).map((agent) => {
    const myRole = roles.get(agent.id) ?? "operator";
    return { ...agent, instructions: changesAgent(myRole) ? agent.instructions : null, myRole };
  });
}

export async function myAgents(sql: Sql, email: string, now: () => number = Date.now): Promise<MyCompanyAgent[]> {
  const roles = await rolesOf(sql, email);
  if (roles.size === 0) return [];
  const agents = await readAgents(sql, "WHERE a.id = ANY($1) ORDER BY a.slug", [[...roles.keys()]]);
  return viewsFor(sql, agents, roles, now);
}

export async function myAgentView(
  sql: Sql,
  agentId: string,
  email: string,
  now: () => number = Date.now,
): Promise<MyCompanyAgent> {
  const roles = await rolesOf(sql, email, agentId);
  const agent = roles.has(agentId) ? await agentById(sql, agentId) : null;
  if (!agent) throw new OrgFailure("not_found", 404);
  const [view] = await viewsFor(sql, [agent], roles, now);
  if (!view) throw new OrgFailure("not_found", 404);
  return view;
}

export function agentPolicy(
  agent: Pick<AgentRow, "browser" | "commands" | "connector_reads" | "connector_writes">,
): CompanyAgentPolicy {
  return {
    browser: agent.browser,
    commands: agent.commands,
    reads: agent.connector_reads,
    writes: agent.connector_writes,
  };
}

async function assertConnection(sql: Sql, connectionId: string | null): Promise<void> {
  if (connectionId === null) return;
  const known = await sql.query("SELECT 1 FROM org_connections WHERE id = $1", [connectionId]);
  if (known.rows.length === 0) throw new OrgFailure("invalid", 400);
}

async function modelChoices(
  sql: Sql,
  choice: { connectionId: string | null; groupIds: readonly string[] },
): Promise<AgentModelChoice[]> {
  const { connectionId } = choice;
  if (connectionId === null) return [];
  const connections = await listConnections(sql);
  const offered = connections.find((connection) => connection.id === connectionId)?.models ?? [];
  const access = modelAccess(ruleRows(connections, await storedRules(sql)), choice.groupIds, connectionId);
  return offered
    .filter((model) => (model.kind ?? guessModelKind(model.id)) === "chat")
    .filter((model) => fitsAnAgent(model) && access.model(connectionId, model.id))
    .map((model) => ({ id: model.id, label: model.label || model.id }));
}

export async function agentModelChoices(sql: Sql, agent: Pick<AgentRow, "id" | "connection_id">) {
  return modelChoices(sql, { connectionId: agent.connection_id, groupIds: await groupIdsOf(sql, agent.id) });
}

async function assertModel(
  sql: Sql,
  choice: { connectionId: string | null; modelId: string | null; groupIds: readonly string[] },
): Promise<void> {
  const { connectionId, modelId } = choice;
  if (modelId === null) return;
  if (connectionId === null) throw new OrgFailure("invalid", 400);
  if (!(await modelChoices(sql, choice)).some((model) => model.id === modelId)) throw new OrgFailure("invalid", 400);
}

export type ModelAccess = {
  connection: (connection: { id: string; audience: CompanyAudience }) => boolean;
  model: (connectionId: string, modelId: string) => boolean;
  rule: (key: string) => boolean;
};

export function modelAccess(
  rules: readonly CompanyModelRule[],
  groupIds: readonly string[],
  ownConnectionId: string | null,
): ModelAccess {
  const allowed = allowedFor(rules, groupIds);
  return {
    connection: (connection) => canUse(connection.audience, groupIds) || connection.id === ownConnectionId,
    model: (connectionId, modelId) => {
      const key = companyModelRuleKey(connectionId, modelId);
      if (allowed(key)) return true;
      return (
        connectionId === ownConnectionId &&
        rules.some((rule) => rule.key === key && (rule.price !== null || rule.mediaPrice !== undefined))
      );
    },
    rule: allowed,
  };
}

export function agentLimit(agent: Pick<AgentRow, "daily_cap_micros">): PersonLimit {
  return {
    limitMicros: agent.daily_cap_micros,
    source: "person",
    groupId: null,
    groupTotalMicros: null,
    period: "day",
  };
}

async function todaySpend(sql: Sql, ids: readonly string[], now: () => number): Promise<Map<string, number>> {
  const spent = new Map<string, number>();
  if (ids.length === 0) return spent;
  const { day } = monthAndDay(now(), await companyTimeZone(sql));
  const result = await sql.query<{ person_id: string; total: string | number }>(
    `SELECT person_id, sum(cost_micros) AS total FROM org_usage
     WHERE person_id = ANY($1) AND day = $2::date GROUP BY person_id`,
    [[...ids], day],
  );
  for (const row of result.rows) spent.set(row.person_id, Number(row.total));
  return spent;
}

export type AgentAvailability = "ok" | "paused" | "over_cap";

export async function agentAvailability(
  sql: Sql,
  agent: Pick<AgentRow, "id" | "status" | "daily_cap_micros">,
  now: () => number = Date.now,
): Promise<AgentAvailability> {
  if (agent.status !== "active") return "paused";
  const spent = (await todaySpend(sql, [agent.id], now)).get(agent.id) ?? 0;
  return spent >= agent.daily_cap_micros ? "over_cap" : "ok";
}

async function groupsOfAgents(sql: Sql, ids: readonly string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const byAgent = new Map<string, { id: string; name: string }[]>();
  if (ids.length === 0) return byAgent;
  const result = await sql.query<{ agent_id: string; id: string; name: string }>(
    `SELECT a.agent_id, g.id, g.name FROM org_agent_groups a JOIN org_groups g ON g.id = a.group_id
     WHERE a.agent_id = ANY($1) ORDER BY g.name`,
    [[...ids]],
  );
  for (const row of result.rows) {
    byAgent.set(row.agent_id, [...(byAgent.get(row.agent_id) ?? []), { id: row.id, name: row.name }]);
  }
  return byAgent;
}

async function skillsOfAgents(sql: Sql, ids: readonly string[]): Promise<Map<string, CompanyAgentSkill[]>> {
  const byAgent = new Map<string, CompanyAgentSkill[]>();
  if (ids.length === 0) return byAgent;
  const result = await sql.query<{ agent_id: string; id: string; name: string; description: string }>(
    `SELECT l.agent_id, s.id, s.name, s.description FROM org_agent_skills l JOIN org_skills s ON s.id = l.skill_id
     WHERE l.agent_id = ANY($1) ORDER BY s.name, s.id`,
    [[...ids]],
  );
  for (const row of result.rows) {
    const skill = { id: row.id, name: row.name, description: row.description };
    byAgent.set(row.agent_id, [...(byAgent.get(row.agent_id) ?? []), skill]);
  }
  return byAgent;
}

export type LinkedSkillRow = { id: string; name: string; description: string; version: number };

export async function linkedSkills(sql: Sql, agentId: string): Promise<LinkedSkillRow[]> {
  const result = await sql.query<{ id: string; name: string; description: string; version: number }>(
    `SELECT s.id, s.name, s.description, s.version FROM org_agent_skills l JOIN org_skills s ON s.id = l.skill_id
     WHERE l.agent_id = $1 ORDER BY s.name, s.id`,
    [agentId],
  );
  return result.rows.map((row) => ({ ...row, version: Number(row.version) }));
}

export async function putAgentSkills(
  sql: Sql,
  agentId: string,
  skillIds: readonly string[],
  options: { addable?: (skillId: string) => boolean } = {},
): Promise<{ agent: AgentRow; added: string[]; removed: string[] }> {
  const ids = [...new Set(skillIds)];
  return sql.transaction(async (tx) => {
    const found = await tx.query(`${selectAgents} WHERE a.id = $1 FOR UPDATE OF a`, [agentId]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const agent = AgentRow.parse(found.rows[0]);
    if (ids.length > 0) {
      const known = await tx.query("SELECT id FROM org_skills WHERE id = ANY($1)", [ids]);
      if (known.rows.length !== ids.length) throw new OrgFailure("invalid", 400);
    }
    const before = (
      await tx.query<{ skill_id: string }>("SELECT skill_id FROM org_agent_skills WHERE agent_id = $1", [agentId])
    ).rows.map((row) => row.skill_id);
    const added = ids.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !ids.includes(id));
    const { addable } = options;
    if (addable && added.some((id) => !addable(id))) throw new OrgFailure("forbidden", 403);
    await tx.query("DELETE FROM org_agent_skills WHERE agent_id = $1 AND NOT (skill_id = ANY($2))", [agentId, ids]);
    for (const skillId of ids) {
      await tx.query("INSERT INTO org_agent_skills (agent_id, skill_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
        agentId,
        skillId,
      ]);
    }
    if (added.length > 0 || removed.length > 0) {
      await tx.query("UPDATE org_agents SET updated_at = now() WHERE id = $1", [agentId]);
    }
    return { agent, added, removed };
  });
}

async function setGroups(tx: Sql, agentId: string, groupIds: readonly string[]): Promise<void> {
  const ids = [...new Set(groupIds)];
  if (ids.length > 0) {
    const known = await tx.query("SELECT id FROM org_groups WHERE id = ANY($1)", [ids]);
    if (known.rows.length !== ids.length) throw new OrgFailure("invalid", 400);
  }
  await tx.query("DELETE FROM org_agent_groups WHERE agent_id = $1 AND NOT (group_id = ANY($2))", [agentId, ids]);
  for (const groupId of ids) {
    await tx.query("INSERT INTO org_agent_groups (agent_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      agentId,
      groupId,
    ]);
  }
}

async function groupIdsOf(sql: Sql, agentId: string): Promise<string[]> {
  const result = await sql.query<{ group_id: string }>(
    "SELECT group_id FROM org_agent_groups WHERE agent_id = $1 ORDER BY group_id",
    [agentId],
  );
  return result.rows.map((row) => row.group_id);
}

async function views(sql: Sql, agents: readonly AgentRow[], now: () => number): Promise<CompanyAgent[]> {
  const ids = agents.map((agent) => agent.id);
  const [members, spent, groups, skills, places] = await Promise.all([
    membersOf(sql, ids),
    todaySpend(sql, ids, now),
    groupsOfAgents(sql, ids),
    skillsOfAgents(sql, ids),
    placesOf(sql, ids),
  ]);
  return agents.map((agent) => ({
    id: agent.id,
    slug: agent.slug,
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    status: agent.status,
    dailyCapMicros: agent.daily_cap_micros,
    email: agent.email,
    members: members.get(agent.id) ?? [],
    groups: groups.get(agent.id) ?? [],
    skills: skills.get(agent.id) ?? [],
    policy: agentPolicy(agent),
    connectionId: agent.connection_id,
    modelId: agent.model_id,
    picture: agent.picture,
    todaySpendMicros: spent.get(agent.id) ?? 0,
    places: places.get(agent.id) ?? { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
    driveFolderId: agent.drive_folder_id,
    createdAt: agent.created_at.toISOString(),
    updatedAt: agent.updated_at.toISOString(),
  }));
}

export async function listAgents(sql: Sql, now: () => number = Date.now): Promise<CompanyAgent[]> {
  return views(sql, await readAgents(sql, "ORDER BY a.slug", []), now);
}

export async function agentView(sql: Sql, id: string, now: () => number = Date.now): Promise<CompanyAgent> {
  const agent = await agentById(sql, id);
  if (!agent) throw new OrgFailure("not_found", 404);
  const [view] = await views(sql, [agent], now);
  if (!view) throw new OrgFailure("not_found", 404);
  return view;
}

export async function createAgent(
  sql: Sql,
  input: CreateCompanyAgentBody,
  options: { agentsDomain: string | null; createdBy: string },
): Promise<AgentRow> {
  if (!options.agentsDomain) throw new OrgFailure("unavailable", 503);
  const email = agentEmail(input.slug, options.agentsDomain);
  const id = newOrgId();
  return insertAgent(sql, { id, email, input, createdBy: options.createdBy }).catch((error: unknown) => {
    if (uniqueViolation(error)) throw new OrgFailure("slug_taken", 409);
    throw error;
  });
}

function uniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

function insertAgent(
  sql: Sql,
  values: { id: string; email: string; input: CreateCompanyAgentBody; createdBy: string },
): Promise<AgentRow> {
  const { id, email, input } = values;
  return sql.transaction(async (tx) => {
    const taken = await tx.query(
      "SELECT 1 FROM org_agents WHERE slug = $1 UNION SELECT 1 FROM org_people WHERE email = $2",
      [input.slug, email],
    );
    if (taken.rows.length > 0) throw new OrgFailure("slug_taken", 409);
    await tx.query(
      `INSERT INTO org_people (id, email, sub, name, role, active) VALUES ($1, $2, $3, $4, 'member', true)`,
      [id, email, agentSubject(id), input.name],
    );
    await assertConnection(tx, input.connectionId);
    await assertModel(tx, { connectionId: input.connectionId, modelId: input.modelId, groupIds: input.groupIds });
    const policy = { ...defaultCompanyAgentPolicy, ...input.policy };
    await tx.query(
      `INSERT INTO org_agents (id, slug, name, description, instructions, daily_cap_micros, created_by, browser,
         connector_reads, connector_writes, connection_id, model_id, commands)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        input.slug,
        input.name,
        input.description,
        input.instructions,
        input.dailyCapMicros,
        values.createdBy,
        policy.browser,
        policy.reads,
        policy.writes,
        input.connectionId,
        input.modelId,
        policy.commands,
      ],
    );
    await setGroups(tx, id, input.groupIds);
    const created = (await readAgents(tx, "WHERE a.id = $1", [id]))[0];
    if (!created) throw new OrgFailure("not_found", 404);
    return created;
  });
}

export async function updateAgent(
  sql: Sql,
  id: string,
  change: UpdateCompanyAgentBody,
): Promise<{ before: AgentRow; after: AgentRow; groupsChanged: boolean }> {
  return sql.transaction(async (tx) => {
    const found = await tx.query(`${selectAgents} WHERE a.id = $1 FOR UPDATE OF a`, [id]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const before = AgentRow.parse(found.rows[0]);
    const groupsBefore = await groupIdsOf(tx, id);
    if (change.groupIds !== undefined) await setGroups(tx, id, change.groupIds);
    const groupsChanged =
      change.groupIds !== undefined && (await groupIdsOf(tx, id)).join(",") !== groupsBefore.join(",");
    const instructionsChanged = change.instructions !== undefined && change.instructions !== before.instructions;
    const policy = { ...agentPolicy(before), ...change.policy };
    const connectionId = change.connectionId === undefined ? before.connection_id : change.connectionId;
    await assertConnection(tx, connectionId);
    const modelId =
      change.modelId !== undefined ? change.modelId : connectionId === before.connection_id ? before.model_id : null;
    if (change.modelId !== undefined || change.connectionId !== undefined) {
      await assertModel(tx, { connectionId, modelId, groupIds: await groupIdsOf(tx, id) });
    }
    await tx.query(
      `UPDATE org_agents SET name = $2, description = $3, instructions = $4, daily_cap_micros = $5, status = $6,
         instructions_version = instructions_version + $7, browser = $8, connector_reads = $9, connector_writes = $10,
         connection_id = $11, model_id = $12, commands = $13, updated_at = now()
       WHERE id = $1`,
      [
        id,
        change.name ?? before.name,
        change.description ?? before.description,
        change.instructions ?? before.instructions,
        change.dailyCapMicros ?? before.daily_cap_micros,
        change.status ?? before.status,
        instructionsChanged ? 1 : 0,
        policy.browser,
        policy.reads,
        policy.writes,
        connectionId,
        modelId,
        policy.commands,
      ],
    );
    await tx.query("UPDATE org_people SET name = $2, active = $3, picture = $4 WHERE id = $1", [
      id,
      change.name ?? before.name,
      (change.status ?? before.status) === "active",
      change.picture === undefined ? before.picture : change.picture,
    ]);
    const after = (await readAgents(tx, "WHERE a.id = $1", [id]))[0];
    if (!after) throw new OrgFailure("not_found", 404);
    return { before, after, groupsChanged };
  });
}

function inDomains(email: string, domains: readonly string[]): boolean {
  return domains.includes(email.slice(email.lastIndexOf("@") + 1));
}

export async function changeAgentMembers(
  sql: Sql,
  id: string,
  change: CompanyAgentMembersBody,
  allowedDomains: readonly string[],
): Promise<{ agent: AgentRow; changed: number }> {
  if (change.put.some((member) => !inDomains(member.email, allowedDomains))) throw new OrgFailure("invalid", 400);
  return sql.transaction(async (tx) => {
    const found = await tx.query(`${selectAgents} WHERE a.id = $1 FOR UPDATE OF a`, [id]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const agent = AgentRow.parse(found.rows[0]);
    let changed = 0;
    for (const member of new Map(change.put.map((item) => [item.email, item])).values()) {
      const written = await tx.query(
        `INSERT INTO org_agent_members (agent_id, email, role) VALUES ($1, $2, $3)
         ON CONFLICT (agent_id, email) DO UPDATE SET role = EXCLUDED.role
         WHERE org_agent_members.role <> EXCLUDED.role
         RETURNING email`,
        [id, member.email, member.role],
      );
      changed += written.rows.length;
    }
    for (const email of new Set(change.remove)) {
      const removed = await tx.query(
        "DELETE FROM org_agent_members WHERE agent_id = $1 AND email = $2 RETURNING email",
        [id, email],
      );
      changed += removed.rows.length;
    }
    if (changed > 0) await tx.query("UPDATE org_agents SET updated_at = now() WHERE id = $1", [id]);
    return { agent, changed };
  });
}

export async function setAgentDriveFolder(
  sql: Sql,
  agentId: string,
  folderId: string | null,
  chosenBy: string,
): Promise<{ agent: AgentRow; changed: boolean }> {
  return sql.transaction(async (tx) => {
    const found = await tx.query(`${selectAgents} WHERE a.id = $1 FOR UPDATE OF a`, [agentId]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const agent = AgentRow.parse(found.rows[0]);
    if (agent.drive_folder_id === folderId) return { agent, changed: false };
    await tx.query(
      "UPDATE org_agents SET drive_folder_id = $2, drive_folder_by = $3, updated_at = now() WHERE id = $1",
      [agentId, folderId, folderId === null ? null : chosenBy],
    );
    return { agent: { ...agent, drive_folder_id: folderId }, changed: true };
  });
}

const DirectoryAgentRow = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  status: CompanyAgentStatus,
  created_by: z.string().nullable(),
  drive_folder_id: z.string().nullable(),
  drive_folder_by: z.string().nullable(),
});

export async function directoryAgents(sql: Sql): Promise<DirectoryAgents> {
  const result = await sql.query(
    `SELECT a.id, p.email, a.name, a.status, a.created_by, a.drive_folder_id, a.drive_folder_by
     FROM org_agents a JOIN org_people p ON p.id = a.id
     ORDER BY a.id LIMIT $1`,
    [maxDirectoryAgents],
  );
  return {
    agents: result.rows.map((raw) => {
      const row = DirectoryAgentRow.parse(raw);
      const folder = row.drive_folder_id !== null && row.drive_folder_by !== null;
      return {
        id: row.id,
        email: row.email,
        name: row.name,
        active: row.status === "active",
        configuredBy: folder ? row.drive_folder_by : row.created_by,
        driveFolderId: folder ? row.drive_folder_id : null,
      };
    }),
  };
}
