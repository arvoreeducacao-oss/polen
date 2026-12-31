import { createHash } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { storedCompanyPolicies, type CompanyPolicies } from "@polen/shared";
import {
  CompanyAudience,
  CompanyConnectorWrites,
  CompanyCustomConnectors,
  canUse,
  connectorCatalog,
  type CompanyAudience as Audience,
  type CompanyConnector,
  type CompanyConnectors,
  type CompanyPoliciesView,
  CompanySkillFile,
  type CompanySkill,
  type CompanySkillBody,
  type CompanySkillPackageSettings,
  type MyCompany,
} from "@polen/shared";
import { readPolicies } from "./company.ts";
import { OrgFailure, newOrgId } from "./directory.ts";
import { orgPoliciesLockKey } from "./migrations.ts";
import { assertGroups } from "./rules.ts";
import { replaceSkillFiles, skillFileBytes, skillFileManifest, type CompanySkillPackage } from "./skill-files.ts";

const everyone: Audience = { everyone: true };

export class PolicyConflict extends Error {
  readonly current: CompanyPoliciesView;

  constructor(current: CompanyPoliciesView) {
    super("conflict");
    this.current = current;
  }
}

export async function policiesView(sql: Sql): Promise<CompanyPoliciesView> {
  const [stored, people] = await Promise.all([
    readPolicies(sql),
    sql.query<{ count: string | number }>(
      "SELECT count(*) AS count FROM org_people WHERE active AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)",
    ),
  ]);
  return { version: stored.version, people: Number(people.rows[0]?.count ?? 0), policies: stored.policies };
}

export async function putPolicies(
  sql: Sql,
  version: string,
  policies: CompanyPolicies,
): Promise<{ before: CompanyPolicies; after: CompanyPoliciesView }> {
  return sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [orgPoliciesLockKey]);
    const current = await policiesView(tx);
    if (current.version !== version) throw new PolicyConflict(current);
    const next = Number(current.version) + 1;
    const stored = storedCompanyPolicies(policies);
    await tx.query(
      `INSERT INTO org_policies (id, version, body) VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, body = EXCLUDED.body`,
      [next, JSON.stringify(stored)],
    );
    return { before: current.policies, after: { ...current, version: String(next), policies: stored } };
  });
}

export function changedPolicyAreas(before: CompanyPolicies, after: CompanyPolicies): string {
  const areas = (Object.keys(after) as (keyof CompanyPolicies)[]).filter(
    (area) => JSON.stringify(before[area]) !== JSON.stringify(after[area]),
  );
  return areas.length > 0 ? areas.join(",") : "none";
}

const ConnectorRuleRow = z.object({
  id: z.string(),
  audience: CompanyAudience.nullable(),
  writes: CompanyConnectorWrites.nullable(),
});

const SettingsRow = z.object({ custom_connectors: CompanyCustomConnectors, own_skills: z.boolean() });

async function readSettings(sql: Sql): Promise<z.infer<typeof SettingsRow>> {
  const result = await sql.query("SELECT custom_connectors, own_skills FROM org_settings WHERE id = 1");
  return result.rows[0] ? SettingsRow.parse(result.rows[0]) : { custom_connectors: "blocked", own_skills: true };
}

const AddressRow = z.object({ id: z.string(), name: z.string(), url: z.string() });

export function connectorAddressId(url: string): string {
  return `address-${createHash("sha256").update(new URL(url).toString()).digest("hex").slice(0, 16)}`;
}

export async function connectorsView(sql: Sql): Promise<CompanyConnectors> {
  const [rules, settings, addresses] = await Promise.all([
    sql.query("SELECT id, audience, writes FROM org_connector_rules"),
    readSettings(sql),
    sql.query("SELECT id, name, url FROM org_connector_addresses ORDER BY added_at, id"),
  ]);
  const stored = new Map(
    rules.rows.map((row) => {
      const parsed = ConnectorRuleRow.parse(row);
      return [parsed.id, parsed];
    }),
  );
  const connectors: CompanyConnector[] = [
    ...connectorCatalog
      .filter((entry) => !entry.companyClientOnly)
      .map((entry) => ({ id: entry.id, name: entry.name, url: null })),
    ...addresses.rows.map((row) => AddressRow.parse(row)),
  ].map((entry) => ({
    id: entry.id,
    name: entry.name,
    description: "",
    audience: stored.get(entry.id)?.audience ?? everyone,
    writes: stored.get(entry.id)?.writes ?? "ask",
    readOnly: false,
    url: entry.url,
  }));
  return { connectors, custom: settings.custom_connectors, ownSkills: settings.own_skills };
}

export async function updateConnector(
  sql: Sql,
  id: string,
  change: { audience?: Audience | undefined; writes?: z.infer<typeof CompanyConnectorWrites> | undefined },
): Promise<CompanyConnector> {
  const current = (await connectorsView(sql)).connectors.find((connector) => connector.id === id);
  if (!current) throw new OrgFailure("not_found", 404);
  if (change.audience) await assertGroups(sql, change.audience);
  const audience = change.audience ?? current.audience;
  const writes = change.writes ?? current.writes;
  await sql.query(
    `INSERT INTO org_connector_rules (id, audience, writes) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET audience = EXCLUDED.audience, writes = EXCLUDED.writes`,
    [id, JSON.stringify(audience), writes],
  );
  return { ...current, audience, writes };
}

export async function addConnectorAddress(
  sql: Sql,
  input: { name: string; url: string },
  addedBy: string | null,
): Promise<{ connector: CompanyConnector; added: boolean }> {
  const url = new URL(input.url).toString();
  const id = connectorAddressId(url);
  const inserted = await sql.query(
    `INSERT INTO org_connector_addresses (id, name, url, added_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (url) DO NOTHING RETURNING id`,
    [id, input.name, url, addedBy],
  );
  const connector = (await connectorsView(sql)).connectors.find((item) => item.url === url);
  if (!connector) throw new OrgFailure("not_found", 404);
  return { connector, added: inserted.rows.length > 0 };
}

export async function removeConnectorAddress(sql: Sql, id: string): Promise<CompanyConnector> {
  const current = (await connectorsView(sql)).connectors.find((item) => item.id === id && item.url);
  if (!current) throw new OrgFailure("not_found", 404);
  await sql.query("DELETE FROM org_connector_addresses WHERE id = $1", [id]);
  await sql.query("DELETE FROM org_connector_rules WHERE id = $1", [id]);
  return current;
}

export async function updateConnectorSettings(
  sql: Sql,
  change: { custom?: z.infer<typeof CompanyCustomConnectors> | undefined; ownSkills?: boolean | undefined },
): Promise<CompanyConnectors> {
  const current = await readSettings(sql);
  await sql.query(
    `INSERT INTO org_settings (id, custom_connectors, own_skills) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET custom_connectors = EXCLUDED.custom_connectors, own_skills = EXCLUDED.own_skills`,
    [change.custom ?? current.custom_connectors, change.ownSkills ?? current.own_skills],
  );
  return connectorsView(sql);
}

const SkillRow = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  mode: z.enum(["always", "optional"]),
  audience: CompanyAudience,
  published_at: z.coerce.date(),
  published_by: z.string(),
  published_by_name: z.string().nullable(),
  published_by_email: z.string(),
  version: z.number().int(),
  files: z.array(CompanySkillFile),
  managed_by: z.string().nullable(),
});

const selectSkills = `SELECT s.id, s.name, s.description, s.mode, s.audience, s.published_at, s.published_by,
    p.name AS published_by_name, p.email AS published_by_email, s.version, s.managed_by,
    COALESCE(
      (SELECT json_agg(json_build_object('path', f.path, 'sha256', f.sha256, 'size', f.size) ORDER BY f.path)
        FROM org_skill_files f WHERE f.skill_id = s.id),
      '[]'::json
    ) AS files
  FROM org_skills s JOIN org_people p ON p.id = s.published_by`;

function toSkill(raw: unknown): CompanySkill {
  const row = SkillRow.parse(raw);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    mode: row.mode,
    audience: row.audience,
    publishedAt: row.published_at.toISOString(),
    publishedBy: { id: row.published_by, name: row.published_by_name ?? row.published_by_email },
    version: row.version,
    files: row.files,
    managed: row.managed_by !== null,
  };
}

export async function listSkills(sql: Sql): Promise<CompanySkill[]> {
  return (await sql.query(`${selectSkills} ORDER BY s.name`)).rows.map(toSkill);
}

export async function getSkill(sql: Sql, id: string): Promise<CompanySkill> {
  const result = await sql.query(`${selectSkills} WHERE s.id = $1`, [id]);
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return toSkill(result.rows[0]);
}

export async function publishSkill(
  sql: Sql,
  input: { name: string; description: string; body: string; mode: "always" | "optional"; audience: Audience },
  publishedBy: string,
): Promise<CompanySkill> {
  await assertGroups(sql, input.audience);
  const id = newOrgId();
  await sql.query(
    `INSERT INTO org_skills (id, name, description, body, mode, audience, published_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, input.name, input.description, input.body, input.mode, JSON.stringify(input.audience), publishedBy],
  );
  return getSkill(sql, id);
}

export async function updateSkill(
  sql: Sql,
  id: string,
  change: {
    name?: string | undefined;
    description?: string | undefined;
    body?: string | undefined;
    mode?: "always" | "optional" | undefined;
    audience?: Audience | undefined;
  },
): Promise<CompanySkill> {
  if (change.audience) await assertGroups(sql, change.audience);
  const result = await sql.query(
    `UPDATE org_skills SET name = COALESCE($2, name), description = COALESCE($3, description),
       body = COALESCE($4, body), mode = COALESCE($5, mode), audience = COALESCE($6::jsonb, audience),
       version = version + 1
     WHERE id = $1 RETURNING id`,
    [
      id,
      change.name ?? null,
      change.description ?? null,
      change.body ?? null,
      change.mode ?? null,
      change.audience ? JSON.stringify(change.audience) : null,
    ],
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return getSkill(sql, id);
}

export async function publishSkillPackage(
  sql: Sql,
  input: { package: CompanySkillPackage; settings: CompanySkillPackageSettings },
  publishedBy: string,
): Promise<CompanySkill> {
  await assertGroups(sql, input.settings.audience);
  const id = newOrgId();
  await sql.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO org_skills (id, name, description, body, mode, audience, published_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        input.settings.name ?? input.package.name,
        input.package.description,
        input.package.body,
        input.settings.mode,
        JSON.stringify(input.settings.audience),
        publishedBy,
      ],
    );
    await replaceSkillFiles(tx, id, input.package.files);
  });
  return getSkill(sql, id);
}

export async function replaceSkillPackage(sql: Sql, id: string, input: CompanySkillPackage): Promise<CompanySkill> {
  await sql.transaction(async (tx) => {
    const result = await tx.query(
      "UPDATE org_skills SET description = $2, body = $3, version = version + 1 WHERE id = $1 RETURNING id",
      [id, input.description, input.body],
    );
    if (!result.rows[0]) throw new OrgFailure("not_found", 404);
    await replaceSkillFiles(tx, id, input.files);
  });
  return getSkill(sql, id);
}

export async function removeSkill(sql: Sql, id: string): Promise<CompanySkill> {
  const skill = await getSkill(sql, id);
  await sql.query("DELETE FROM org_skills WHERE id = $1", [id]);
  return skill;
}

const SkillBodyRow = z.object({
  id: z.string(),
  name: z.string(),
  body: z.string(),
  audience: CompanyAudience,
  version: z.number().int(),
});

async function usableSkill(sql: Sql, id: string, groupIds: readonly string[]) {
  const result = await sql.query("SELECT id, name, body, audience, version FROM org_skills WHERE id = $1", [id]);
  const row = result.rows[0] ? SkillBodyRow.parse(result.rows[0]) : null;
  if (!row || !canUse(row.audience, groupIds)) throw new OrgFailure("not_found", 404);
  return row;
}

export async function mySkillBody(sql: Sql, id: string, groupIds: readonly string[]): Promise<CompanySkillBody> {
  const row = await usableSkill(sql, id, groupIds);
  return { id: row.id, name: row.name, body: row.body, version: row.version, files: await skillFileManifest(sql, id) };
}

export async function mySkillFile(
  sql: Sql,
  id: string,
  sha256: string,
  groupIds: readonly string[],
): Promise<Uint8Array> {
  await usableSkill(sql, id, groupIds);
  const bytes = await skillFileBytes(sql, id, sha256);
  if (!bytes) throw new OrgFailure("not_found", 404);
  return bytes;
}

export type MyConnectorsAndSkills = Pick<MyCompany, "connectors" | "skills" | "ownSkills">;

export async function myConnectorsAndSkills(sql: Sql, groupIds: readonly string[]): Promise<MyConnectorsAndSkills> {
  const [view, skills] = await Promise.all([connectorsView(sql), listSkills(sql)]);
  return {
    connectors: {
      allowed: view.connectors
        .filter((connector) => canUse(connector.audience, groupIds))
        .map((connector) => ({
          id: connector.id,
          writes: connector.writes,
          ...(connector.url ? { url: connector.url } : {}),
        })),
      custom: view.custom,
    },
    skills: skills
      .filter((skill) => canUse(skill.audience, groupIds))
      .map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        mode: skill.mode,
        version: skill.version,
      })),
    ownSkills: view.ownSkills,
  };
}
