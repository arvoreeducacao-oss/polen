import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  canUse,
  CompanyAudience,
  companyEngineRuleKeys,
  companyModelKind,
  companyModelOwner,
  companyModelRuleKey,
  companyWarningPercent,
  effectiveLimit,
  knownModel,
  listPrice,
  mediaModelsOf,
  modelDisplayName,
  modelTier,
  type CompanyAudience as Audience,
  type CompanyConnection,
  type CompanyLimitSubject,
  type CompanyModelPrice,
  type CompanyModelRule,
  type CompanyModelRules,
  type CompanySpendLimit,
  type CompanySpendLimits,
  type EffectiveLimit,
} from "@polen/shared";
import { listConnections } from "./connections.ts";
import { OrgFailure, listGroups } from "./directory.ts";
import { currentMonth, spendBy, ungroupedSpend } from "./spend.ts";

const nobody: Audience = { everyone: false, groupIds: [] };

const engineRules = [
  { key: companyEngineRuleKeys.claude_code, label: "Claude Code", provider: "anthropic" as const },
  { key: companyEngineRuleKeys.codex, label: "Codex", provider: "openai" as const },
];

export type StoredRule = { audience: Audience | null; price: CompanyModelPrice | null };

const StoredRuleRow = z.object({
  key: z.string(),
  audience: CompanyAudience.nullable(),
  input_micros_per_million: z.coerce.number().int().nullable(),
  output_micros_per_million: z.coerce.number().int().nullable(),
});

export async function storedRules(sql: Sql): Promise<Map<string, StoredRule>> {
  const result = await sql.query(
    "SELECT key, audience, input_micros_per_million, output_micros_per_million FROM org_model_rules",
  );
  return new Map(
    result.rows.map((row) => {
      const parsed = StoredRuleRow.parse(row);
      const price =
        parsed.input_micros_per_million === null || parsed.output_micros_per_million === null
          ? null
          : {
              inputMicrosPerMillion: parsed.input_micros_per_million,
              outputMicrosPerMillion: parsed.output_micros_per_million,
            };
      return [parsed.key, { audience: parsed.audience, price }];
    }),
  );
}

export function tablePrice(
  connection: CompanyConnection,
  modelId: string,
): { price: CompanyModelPrice; tiered: boolean } | null {
  const listed = listPrice(connection.provider, modelId);
  if (!listed) return null;
  return {
    price: {
      inputMicrosPerMillion: Math.round(listed.inputPerMillionUsd * 1_000_000),
      outputMicrosPerMillion: Math.round(listed.outputPerMillionUsd * 1_000_000),
    },
    tiered: listed.tiered,
  };
}

export function ruleRows(
  connections: readonly CompanyConnection[],
  stored: ReadonlyMap<string, StoredRule>,
): CompanyModelRule[] {
  const rows: CompanyModelRule[] = [];
  for (const connection of connections) {
    const media = mediaModelsOf(connection.provider);
    for (const model of connection.models) {
      if (media.some(({ id }) => id === model.id)) continue;
      const key = companyModelRuleKey(connection.id, model.id);
      const saved = stored.get(key);
      const fromTable = tablePrice(connection, model.id);
      const known = fromTable?.price ?? model.price ?? null;
      const price = saved?.price ?? known;
      const startsOpen = knownModel(connection.provider, model.id) !== null || Boolean(saved?.price);
      rows.push({
        key,
        kind: "model",
        provider: connection.provider,
        connectionId: connection.id,
        modelId: model.id,
        label: modelDisplayName(model.label, model.id),
        costly: modelTier(model.id) === "capable",
        audience: price ? (saved?.audience ?? (startsOpen ? connection.audience : nobody)) : nobody,
        price,
        knownPrice: known,
        modelKind: companyModelKind(model),
        owner: companyModelOwner(model, connection.provider),
        tiered: !saved?.price && known !== null && (fromTable ? fromTable.tiered : Boolean(model.tiered)),
      });
    }
    for (const { id, label, kind, price } of media) {
      const key = companyModelRuleKey(connection.id, id);
      rows.push({
        key,
        kind: "model",
        provider: connection.provider,
        connectionId: connection.id,
        modelId: id,
        label,
        costly: false,
        audience: stored.get(key)?.audience ?? connection.audience,
        price: null,
        knownPrice: null,
        mediaPrice: price,
        modelKind: kind === "image" || kind === "clip" ? "image" : "other",
        owner: companyModelOwner({ id }, connection.provider),
      });
    }
  }
  for (const engine of engineRules) {
    if (!connections.some((connection) => connection.provider === engine.provider)) continue;
    rows.push({
      key: engine.key,
      kind: "engine",
      provider: engine.provider,
      connectionId: null,
      modelId: null,
      label: engine.label,
      costly: false,
      audience: stored.get(engine.key)?.audience ?? nobody,
      price: null,
      knownPrice: null,
    });
  }
  return rows;
}

export async function modelRules(sql: Sql): Promise<CompanyModelRules> {
  const [connections, stored, groups] = await Promise.all([listConnections(sql), storedRules(sql), listGroups(sql)]);
  return {
    rows: ruleRows(connections, stored),
    groups: groups.map((group) => ({ id: group.id, name: group.name })),
  };
}

export async function assertGroups(sql: Sql, audience: Audience): Promise<void> {
  if (audience.everyone || audience.groupIds.length === 0) return;
  const ids = [...new Set(audience.groupIds)];
  const known = await sql.query("SELECT id FROM org_groups WHERE id = ANY($1)", [ids]);
  if (known.rows.length !== ids.length) throw new OrgFailure("invalid", 400);
}

function isNobody(audience: Audience): boolean {
  return !audience.everyone && audience.groupIds.length === 0;
}

export async function setModelRule(
  sql: Sql,
  key: string,
  change: { audience?: Audience | undefined; price?: CompanyModelPrice | null | undefined },
): Promise<{ rule: CompanyModelRule; previous: CompanyModelRule }> {
  const [connections, stored] = await Promise.all([listConnections(sql), storedRules(sql)]);
  const current = ruleRows(connections, stored).find((row) => row.key === key);
  if (!current) throw new OrgFailure("not_found", 404);
  if (change.price !== undefined && (current.kind === "engine" || current.mediaPrice))
    throw new OrgFailure("invalid", 400);
  if (change.audience) await assertGroups(sql, change.audience);
  const saved = stored.get(key) ?? { audience: null, price: null };
  const next: StoredRule = {
    audience: change.audience ?? saved.audience,
    price: change.price === undefined ? saved.price : change.price,
  };
  const updated = ruleRows(connections, new Map([...stored, [key, next]])).find((row) => row.key === key);
  if (!updated) throw new OrgFailure("not_found", 404);
  const wantedAudience = change.audience ?? (current.price || current.mediaPrice ? current.audience : null);
  if (
    current.kind === "model" &&
    !updated.price &&
    !updated.mediaPrice &&
    wantedAudience &&
    !isNobody(wantedAudience)
  ) {
    throw new OrgFailure("price_required", 400);
  }
  await sql.query(
    `INSERT INTO org_model_rules (key, audience, input_micros_per_million, output_micros_per_million)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (key) DO UPDATE SET audience = EXCLUDED.audience,
       input_micros_per_million = EXCLUDED.input_micros_per_million,
       output_micros_per_million = EXCLUDED.output_micros_per_million`,
    [
      key,
      next.audience ? JSON.stringify(next.audience) : null,
      next.price?.inputMicrosPerMillion ?? null,
      next.price?.outputMicrosPerMillion ?? null,
    ],
  );
  return { rule: updated, previous: current };
}

const LimitRow = z.object({
  subject_kind: z.enum(["default", "group", "person"]),
  subject_id: z.string(),
  per_person_micros: z.coerce.number().int().nullable(),
  total_micros: z.coerce.number().int().nullable(),
  name: z.string().nullable(),
});

export async function spendLimits(sql: Sql): Promise<CompanySpendLimits> {
  const result = await sql.query(
    `SELECT l.subject_kind, l.subject_id, l.per_person_micros, l.total_micros,
       COALESCE(g.name, p.name, p.email) AS name
     FROM org_limits l
     LEFT JOIN org_groups g ON l.subject_kind = 'group' AND g.id = l.subject_id
     LEFT JOIN org_people p ON l.subject_kind = 'person' AND p.id = l.subject_id
     ORDER BY CASE l.subject_kind WHEN 'default' THEN 0 WHEN 'group' THEN 1 ELSE 2 END, name`,
  );
  const rows = result.rows.map((row) => LimitRow.parse(row));
  const month = await currentMonth(sql);
  const [byGroup, byPerson, ungrouped] = await Promise.all([
    spendBy(sql, "billing_group_id", month),
    spendBy(sql, "person_id", month),
    ungroupedSpend(sql, month),
  ]);
  const spendOf = (kind: string, id: string) =>
    kind === "default" ? ungrouped : ((kind === "group" ? byGroup : byPerson).get(id) ?? 0);
  const limits: CompanySpendLimit[] = rows.map((row) => ({
    subject: row.subject_kind === "default" ? { kind: "default" } : { kind: row.subject_kind, id: row.subject_id },
    name: row.subject_kind === "default" ? null : row.name,
    perPersonMicros: row.per_person_micros,
    totalMicros: row.total_micros,
    monthSpendMicros: spendOf(row.subject_kind, row.subject_id),
  }));
  if (!rows.some((row) => row.subject_kind === "default")) {
    limits.unshift({
      subject: { kind: "default" },
      name: null,
      perPersonMicros: null,
      totalMicros: null,
      monthSpendMicros: ungrouped,
    });
  }
  return { warnAtPercent: companyWarningPercent, limits };
}

async function subjectExists(sql: Sql, subject: CompanyLimitSubject): Promise<boolean> {
  if (subject.kind === "default") return true;
  const query =
    subject.kind === "group"
      ? "SELECT 1 FROM org_groups WHERE id = $1"
      : "SELECT 1 FROM org_people WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)";
  const result = await sql.query(query, [subject.id]);
  return result.rows.length > 0;
}

export async function putSpendLimit(
  sql: Sql,
  input: { subject: CompanyLimitSubject; perPersonMicros: number | null; totalMicros: number | null },
): Promise<CompanySpendLimit> {
  if (!(await subjectExists(sql, input.subject))) throw new OrgFailure("not_found", 404);
  const subjectId = input.subject.kind === "default" ? "" : input.subject.id;
  if (input.subject.kind === "person" && input.perPersonMicros === null) {
    throw new OrgFailure("invalid", 400);
  }
  await sql.query(
    `INSERT INTO org_limits (subject_kind, subject_id, per_person_micros, total_micros) VALUES ($1, $2, $3, $4)
     ON CONFLICT (subject_kind, subject_id) DO UPDATE SET
       per_person_micros = EXCLUDED.per_person_micros, total_micros = EXCLUDED.total_micros`,
    [input.subject.kind, subjectId, input.perPersonMicros, input.totalMicros],
  );
  const saved = (await spendLimits(sql)).limits.find(
    (limit) =>
      limit.subject.kind === input.subject.kind &&
      (limit.subject.kind === "default" || ("id" in limit.subject && limit.subject.id === subjectId)),
  );
  if (!saved) throw new OrgFailure("not_found", 404);
  return saved;
}

export async function removePersonLimit(sql: Sql, personId: string): Promise<boolean> {
  const result = await sql.query(
    "DELETE FROM org_limits WHERE subject_kind = 'person' AND subject_id = $1 RETURNING subject_id",
    [personId],
  );
  return result.rows.length > 0;
}

export type SpendPeriod = "month" | "day";

export type PersonLimit = EffectiveLimit & { groupTotalMicros: number | null; period?: SpendPeriod };

export async function personLimit(sql: Sql, personId: string, groupIds: readonly string[]): Promise<PersonLimit> {
  const result = await sql.query(
    `SELECT subject_kind, subject_id, per_person_micros, total_micros, NULL AS name FROM org_limits
     WHERE subject_kind = 'default' OR (subject_kind = 'person' AND subject_id = $1)
       OR (subject_kind = 'group' AND subject_id = ANY($2))`,
    [personId, [...groupIds]],
  );
  const rows = result.rows.map((row) => LimitRow.parse(row));
  const person = rows.find((row) => row.subject_kind === "person");
  const groups = rows.filter((row) => row.subject_kind === "group");
  const limit = effectiveLimit({
    personMicros: person?.per_person_micros ?? null,
    groups: groups.map((row) => ({ groupId: row.subject_id, perPersonMicros: row.per_person_micros })),
    defaultMicros: rows.find((row) => row.subject_kind === "default")?.per_person_micros ?? null,
  });
  const billing = limit.groupId ? groups.find((row) => row.subject_id === limit.groupId) : undefined;
  return { ...limit, groupTotalMicros: billing?.total_micros ?? null, period: "month" };
}

export function allowedFor(rules: readonly CompanyModelRule[], groupIds: readonly string[]) {
  return (key: string): boolean => {
    const rule = rules.find((row) => row.key === key);
    return rule ? canUse(rule.audience, groupIds) : false;
  };
}
