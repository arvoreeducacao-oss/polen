import { createHash } from "node:crypto";
import type { Sql } from "@polen/service";
import {
  MyCompany,
  companyEngineRuleKeys,
  companyWarningPercent,
  mediaModelsOf,
  modelTier,
  type CompanyConnection,
  type CompanyEngine,
  type CompanyPolicies,
  type CompanySkillBody,
} from "@polen/shared";
import { readAiTasks, usableAiTasks } from "./ai-tasks.ts";
import {
  agentById,
  agentLimit,
  agentPolicy,
  linkedSkills,
  modelAccess,
  type AgentRow,
  type ModelAccess,
} from "./agents.ts";
import type { OrgCaller } from "./auth.ts";
import { readCompany, readPolicies, type CompanyDefaults } from "./company.ts";
import { listConnections } from "./connections.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import { noFeatureFlags, type FeatureFlags } from "./feature-flags.ts";
import { dayStartAfter, monthAndDay, monthStartAfter } from "./month.ts";
import { listManagedConnectors, usableManagedFor, withManagedConnectors } from "./managed-connectors.ts";
import { myConnectorsAndSkills } from "./policies.ts";
import { personLimit, ruleRows, storedRules } from "./rules.ts";
import { skillFileBytes, skillFileManifest } from "./skill-files.ts";
import { spendState } from "./usage.ts";

type MyConnections = MyCompany["connections"];

function usableConnections(connections: readonly CompanyConnection[], access: ModelAccess): MyConnections {
  const allowed = access.rule;
  return connections
    .filter((connection) => access.connection(connection))
    .map((connection) => {
      const models = connection.models
        .filter((model) => access.model(connection.id, model.id))
        .map((model) => ({
          id: model.id,
          label: model.label,
          costly: modelTier(model.id) === "capable",
          ...(model.contextTokens ? { contextTokens: model.contextTokens } : {}),
        }));
      const engines: CompanyEngine[] = ["chat"];
      if (connection.provider === "anthropic" && allowed(companyEngineRuleKeys.claude_code))
        engines.push("claude_code");
      if (connection.provider === "openai" && allowed(companyEngineRuleKeys.codex)) engines.push("codex");
      return {
        id: connection.id,
        provider: connection.provider,
        label: connection.label,
        models,
        engines,
      };
    })
    .filter((connection) => connection.models.length > 0);
}

function usableMedia(connections: readonly CompanyConnection[], access: ModelAccess): MyCompany["media"] {
  const usable = connections
    .filter((connection) => access.connection(connection))
    .map((connection) => ({
      connectionId: connection.id,
      models: mediaModelsOf(connection.provider)
        .filter(({ id }) => access.model(connection.id, id))
        .map(({ id }) => id),
    }))
    .filter(({ models }) => models.length > 0);
  return usable.length > 0 ? usable : undefined;
}

function versioned(body: Omit<MyCompany, "version">): MyCompany {
  const version = createHash("sha256").update(JSON.stringify(body)).digest("base64url").slice(0, 22);
  return MyCompany.parse({ version, ...body });
}

export function agentPolicies(
  company: CompanyPolicies,
  agent: Pick<AgentRow, "browser" | "commands">,
): CompanyPolicies {
  return {
    bring: { ownPlans: false, ownApiKeys: false, localModels: false },
    privacy: { ...company.privacy, incognito: false, offlineChats: false },
    code: {
      where: { computer: false, cloud: agent.commands },
      agents: agent.commands ? ["moss"] : [],
      browser: agent.browser,
    },
    alwaysAsk: { publishCode: true, sendMessages: true, runCommands: !agent.commands },
  };
}

function instructionsSkill(agent: AgentRow): MyCompany["skills"] {
  if (!agent.instructions.trim()) return [];
  return [
    {
      id: agent.id,
      name: agent.name,
      description: agent.description,
      mode: "always",
      version: agent.instructions_version,
    },
  ];
}

export async function agentSkillBody(sql: Sql, caller: OrgCaller, id: string): Promise<CompanySkillBody> {
  const agent = caller.agentId ? await agentById(sql, caller.agentId) : null;
  if (!agent) throw new OrgFailure("not_found", 404);
  if (agent.id === id) {
    if (!agent.instructions.trim()) throw new OrgFailure("not_found", 404);
    return { id: agent.id, name: agent.name, body: agent.instructions, version: agent.instructions_version, files: [] };
  }
  const row = await linkedSkillBody(sql, agent.id, id);
  return { id: row.id, name: row.name, body: row.body, version: row.version, files: await skillFileManifest(sql, id) };
}

export async function agentSkillFile(sql: Sql, caller: OrgCaller, id: string, sha256: string): Promise<Uint8Array> {
  if (!caller.agentId) throw new OrgFailure("not_found", 404);
  await linkedSkillBody(sql, caller.agentId, id);
  const bytes = await skillFileBytes(sql, id, sha256);
  if (!bytes) throw new OrgFailure("not_found", 404);
  return bytes;
}

async function linkedSkillBody(
  sql: Sql,
  agentId: string,
  skillId: string,
): Promise<{ id: string; name: string; body: string; version: number }> {
  const result = await sql.query<{ id: string; name: string; body: string; version: number }>(
    `SELECT s.id, s.name, s.body, s.version FROM org_agent_skills l JOIN org_skills s ON s.id = l.skill_id
     WHERE l.agent_id = $1 AND l.skill_id = $2`,
    [agentId, skillId],
  );
  const row = result.rows[0];
  if (!row) throw new OrgFailure("not_found", 404);
  return { ...row, version: Number(row.version) };
}

async function agentCompany(
  sql: Sql,
  agentId: string,
  defaults: CompanyDefaults,
  now: () => number,
): Promise<MyCompany> {
  const agent = await agentById(sql, agentId);
  if (!agent || agent.status !== "active") throw new OrgFailure("forbidden", 403);
  const [company, policies, connections, stored, managed, aiTasks, groups, linked] = await Promise.all([
    readCompany(sql, defaults),
    readPolicies(sql),
    listConnections(sql),
    storedRules(sql),
    listManagedConnectors(sql),
    readAiTasks(sql),
    groupsOf(sql, agent.id),
    linkedSkills(sql, agent.id),
  ]);
  const groupIds = groups.map((group) => group.id);
  const limit = agentLimit(agent);
  const spend = await spendState(sql, agent.id, limit, monthAndDay(now(), company.timeZone));
  const access = modelAccess(ruleRows(connections, stored), groupIds, agent.connection_id);
  const myConnections = usableConnections(connections, access);
  const media = usableMedia(connections, access);
  return versioned({
    company,
    person: { id: agent.id, name: agent.name, email: agent.email, role: "member", groups },
    connections: myConnections,
    ...(media ? { media } : {}),
    limit: {
      spentMicros: spend.personSpent,
      limitMicros: limit.limitMicros,
      warnAtPercent: companyWarningPercent,
      state: spend.state,
      resetsAt: dayStartAfter(now(), company.timeZone).toISOString(),
      source: limit.source,
      groupId: null,
    },
    policies: agentPolicies(policies.policies, agent),
    connectors: withManagedConnectors(
      { allowed: [], custom: "blocked" },
      usableManagedFor(managed, groupIds, agent.id),
      agentPolicy(agent),
    ),
    skills: [
      ...instructionsSkill(agent),
      ...linked.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        mode: "always" as const,
        version: skill.version,
      })),
    ],
    ownSkills: false,
    aiTasks: usableAiTasks(aiTasks, myConnections),
    agentModel: agentModelOf(agent, myConnections),
    autonomous: true,
  });
}

function agentModelOf(
  agent: Pick<AgentRow, "connection_id" | "model_id">,
  connections: MyConnections,
): MyCompany["agentModel"] {
  const { connection_id: connectionId, model_id: modelId } = agent;
  if (!connectionId || !modelId) return null;
  const offered = connections.some(
    (connection) => connection.id === connectionId && connection.models.some((model) => model.id === modelId),
  );
  return offered ? { connectionId, modelId } : null;
}

export async function myCompany(
  sql: Sql,
  caller: OrgCaller,
  defaults: CompanyDefaults,
  now: () => number = Date.now,
  featureFlags: FeatureFlags = noFeatureFlags,
): Promise<MyCompany> {
  if (caller.agentId) return agentCompany(sql, caller.agentId, defaults, now);
  const [company, policies, groups, connections, stored] = await Promise.all([
    readCompany(sql, defaults),
    readPolicies(sql),
    groupsOf(sql, caller.personId),
    listConnections(sql),
    storedRules(sql),
  ]);
  const groupIds = groups.map((group) => group.id);
  const [limit, extras, managed, aiTasks, features] = await Promise.all([
    personLimit(sql, caller.personId, groupIds),
    myConnectorsAndSkills(sql, groupIds),
    listManagedConnectors(sql),
    readAiTasks(sql),
    featureFlags.enabledFor({ email: caller.email }),
  ]);
  const spend = await spendState(sql, caller.personId, limit, monthAndDay(now(), company.timeZone));
  const access = modelAccess(ruleRows(connections, stored), groupIds, null);
  const myConnections = usableConnections(connections, access);
  const media = usableMedia(connections, access);
  return versioned({
    company,
    person: { id: caller.personId, name: caller.name, email: caller.email, role: caller.role, groups },
    connections: myConnections,
    ...(media ? { media } : {}),
    limit: {
      spentMicros: spend.personSpent,
      limitMicros: limit.limitMicros,
      warnAtPercent: companyWarningPercent,
      state: spend.state,
      resetsAt: monthStartAfter(now(), company.timeZone).toISOString(),
      source: limit.source,
      groupId: limit.groupId,
    },
    policies: policies.policies,
    ...extras,
    connectors: withManagedConnectors(extras.connectors, usableManagedFor(managed, groupIds, null)),
    aiTasks: usableAiTasks(aiTasks, myConnections),
    ...(features.length > 0 ? { features } : {}),
  });
}
