import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  companyWarningPercent,
  effectiveLimit,
  modelDisplayName,
  type CompanyProvider,
  type CompanyUsage,
} from "@polen/shared";
import { listConnections } from "./connections.ts";

type LimitBook = {
  defaultMicros: number | null;
  people: Map<string, number>;
  groups: Map<string, { perPersonMicros: number | null; totalMicros: number | null }>;
  memberships: Map<string, string[]>;
};

const LimitRow = z.object({
  subject_kind: z.enum(["default", "group", "person"]),
  subject_id: z.string(),
  per_person_micros: z.coerce.number().nullable(),
  total_micros: z.coerce.number().nullable(),
});

async function limitBook(sql: Sql): Promise<LimitBook> {
  const [limits, members] = await Promise.all([
    sql.query("SELECT subject_kind, subject_id, per_person_micros, total_micros FROM org_limits"),
    sql.query<{ group_id: string; person_id: string }>("SELECT group_id, person_id FROM org_group_members"),
  ]);
  const book: LimitBook = { defaultMicros: null, people: new Map(), groups: new Map(), memberships: new Map() };
  for (const raw of limits.rows) {
    const row = LimitRow.parse(raw);
    if (row.subject_kind === "default") book.defaultMicros = row.per_person_micros;
    if (row.subject_kind === "person" && row.per_person_micros !== null)
      book.people.set(row.subject_id, row.per_person_micros);
    if (row.subject_kind === "group") {
      book.groups.set(row.subject_id, { perPersonMicros: row.per_person_micros, totalMicros: row.total_micros });
    }
  }
  for (const row of members.rows)
    book.memberships.set(row.person_id, [...(book.memberships.get(row.person_id) ?? []), row.group_id]);
  return book;
}

export async function withLimitShares<T extends { id: string; monthSpendMicros: number; limitShare: number | null }>(
  sql: Sql,
  people: T[],
): Promise<T[]> {
  const book = await limitBook(sql);
  return people.map((person) => {
    const limit = limitOf(book, person.id);
    return { ...person, limitShare: limit === null ? null : limit === 0 ? 1 : person.monthSpendMicros / limit };
  });
}

export function limitOf(book: LimitBook, personId: string): number | null {
  return effectiveLimit({
    personMicros: book.people.get(personId) ?? null,
    groups: (book.memberships.get(personId) ?? []).map((groupId) => ({
      groupId,
      perPersonMicros: book.groups.get(groupId)?.perPersonMicros ?? null,
    })),
    defaultMicros: book.defaultMicros,
  }).limitMicros;
}

function daysOf(month: string): string[] {
  const [year = 1970, monthNumber = 1] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

const total = (value: unknown) => Number(value ?? 0);

export async function companyUsage(sql: Sql, month: string): Promise<CompanyUsage> {
  const [book, people, byPerson, byDay, byModel, byGroup, groups, incognito, connections] = await Promise.all([
    limitBook(sql),
    sql.query<{ id: string; name: string | null; email: string }>(
      "SELECT id, name, email FROM org_people WHERE active AND NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)",
    ),
    sql.query<{ person_id: string; total: unknown }>(
      "SELECT person_id, sum(cost_micros) AS total FROM org_usage WHERE month = $1 GROUP BY person_id",
      [month],
    ),
    sql.query<{ day: unknown; total: unknown }>(
      "SELECT to_char(day, 'YYYY-MM-DD') AS day, sum(cost_micros) AS total FROM org_usage WHERE month = $1 GROUP BY day",
      [month],
    ),
    sql.query<{ connection_id: string; model: string; total: unknown }>(
      `SELECT connection_id, model, sum(cost_micros) AS total FROM org_usage WHERE month = $1
       GROUP BY connection_id, model ORDER BY total DESC LIMIT 1`,
      [month],
    ),
    sql.query<{ billing_group_id: string; total: unknown }>(
      `SELECT billing_group_id, sum(cost_micros) AS total FROM org_usage
       WHERE month = $1 AND billing_group_id IS NOT NULL GROUP BY billing_group_id`,
      [month],
    ),
    sql.query<{ id: string; name: string }>("SELECT id, name FROM org_groups ORDER BY name"),
    sql.query<{ chats: unknown; people: unknown; total: unknown }>(
      `SELECT count(DISTINCT incognito_id) AS chats, count(DISTINCT person_id) AS people, sum(cost_micros) AS total
       FROM org_usage WHERE month = $1 AND incognito_id IS NOT NULL`,
      [month],
    ),
    listConnections(sql),
  ]);
  const spent = new Map(byPerson.rows.map((row) => [row.person_id, total(row.total)]));
  const spentMicros = [...spent.values()].reduce((sum, value) => sum + value, 0);
  const limits = people.rows.map((person) => limitOf(book, person.id));
  const daySpend = new Map(byDay.rows.map((row) => [String(row.day), total(row.total)]));
  const top = byModel.rows[0];
  const topConnection = top ? connections.find((connection) => connection.id === top.connection_id) : undefined;
  const groupSpend = new Map(byGroup.rows.map((row) => [row.billing_group_id, total(row.total)]));
  const ranked = people.rows
    .map((person) => ({ ...person, spentMicros: spent.get(person.id) ?? 0, limitMicros: limitOf(book, person.id) }))
    .filter((person) => person.spentMicros > 0)
    .sort((a, b) => b.spentMicros - a.spentMicros)
    .slice(0, 50);
  return {
    month,
    spentMicros,
    limitsMicros:
      limits.length > 0 && limits.every((limit) => limit !== null)
        ? limits.reduce<number>((sum, limit) => sum + (limit ?? 0), 0)
        : null,
    reach: {
      using: [...spent.keys()].filter((id) => people.rows.some((person) => person.id === id)).length,
      total: people.rows.length,
    },
    topModel:
      top && spentMicros > 0
        ? {
            label: modelDisplayName(
              topConnection?.models.find((model) => model.id === top.model)?.label ?? null,
              top.model,
            ),
            provider: (topConnection?.provider ?? null) as CompanyProvider | null,
            share: Math.min(1, total(top.total) / spentMicros),
          }
        : null,
    nearLimit: people.rows.filter((person, index) => {
      const limit = limits[index];
      return (
        limit !== null && limit !== undefined && (spent.get(person.id) ?? 0) * 100 >= limit * companyWarningPercent
      );
    }).length,
    days: daysOf(month).map((day) => ({ day, spentMicros: daySpend.get(day) ?? 0 })),
    groups: groups.rows.map((group) => ({
      id: group.id,
      name: group.name,
      spentMicros: groupSpend.get(group.id) ?? 0,
      limitMicros: book.groups.get(group.id)?.totalMicros ?? null,
    })),
    people: ranked.map((person) => ({
      id: person.id,
      name: person.name ?? person.email,
      spentMicros: person.spentMicros,
      limitMicros: person.limitMicros,
    })),
    incognito: {
      chats: total(incognito.rows[0]?.chats),
      people: total(incognito.rows[0]?.people),
      spentMicros: total(incognito.rows[0]?.total),
    },
  };
}

function csvField(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const UsageLine = z.object({
  day: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  group_name: z.string().nullable(),
  connection_label: z.string().nullable(),
  model: z.string(),
  engine: z.string(),
  incognito: z.boolean(),
  requests: z.coerce.number(),
  input_tokens: z.coerce.number(),
  output_tokens: z.coerce.number(),
  cost_micros: z.coerce.number(),
  estimated_requests: z.coerce.number(),
});

export async function usageCsv(sql: Sql, month: string): Promise<string> {
  const result = await sql.query(
    `SELECT to_char(u.day, 'YYYY-MM-DD') AS day, p.email, p.name, g.name AS group_name, c.label AS connection_label,
       u.model, u.engine, (u.incognito_id IS NOT NULL) AS incognito, count(*) AS requests,
       sum(u.input_tokens + u.cache_read_tokens + u.cache_write_tokens) AS input_tokens,
       sum(u.output_tokens) AS output_tokens, sum(u.cost_micros) AS cost_micros,
       count(*) FILTER (WHERE u.estimated) AS estimated_requests
     FROM org_usage u
     JOIN org_people p ON p.id = u.person_id
     LEFT JOIN org_groups g ON g.id = u.billing_group_id
     LEFT JOIN org_connections c ON c.id = u.connection_id
     WHERE u.month = $1
     GROUP BY u.day, p.email, p.name, g.name, c.label, u.model, u.engine, (u.incognito_id IS NOT NULL)
     ORDER BY u.day, p.email, u.model`,
    [month],
  );
  const header = [
    "day",
    "person_email",
    "person_name",
    "group",
    "connection",
    "model",
    "engine",
    "incognito",
    "requests",
    "input_tokens",
    "output_tokens",
    "cost_usd",
    "estimated_requests",
  ];
  const lines = result.rows.map((raw) => {
    const row = UsageLine.parse(raw);
    return [
      row.day,
      row.email,
      row.name ?? "",
      row.group_name ?? "",
      row.connection_label ?? "",
      row.model,
      row.engine,
      row.incognito ? "yes" : "no",
      row.requests,
      row.input_tokens,
      row.output_tokens,
      (row.cost_micros / 1_000_000).toFixed(6),
      row.estimated_requests,
    ]
      .map(csvField)
      .join(",");
  });
  return `${[header.join(","), ...lines].join("\n")}\n`;
}
