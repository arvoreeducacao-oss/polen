import { z } from "zod";
import type { Sql } from "@polen/service";
import { CompanyPolicies, defaultCompanyPolicies, type CompanyInfo } from "@polen/shared";

const CompanyRow = z.object({ name: z.string(), time_zone: z.string() });

export type CompanyDefaults = { name: string; domains: readonly string[] };

export async function readCompany(sql: Sql, defaults: CompanyDefaults): Promise<CompanyInfo> {
  const result = await sql.query("SELECT name, time_zone FROM org_company WHERE id = 1");
  const row = result.rows[0] ? CompanyRow.parse(result.rows[0]) : null;
  return { name: row?.name ?? defaults.name, timeZone: row?.time_zone ?? "UTC", domains: [...defaults.domains] };
}

export async function updateCompany(
  sql: Sql,
  defaults: CompanyDefaults,
  change: { name?: string | undefined; timeZone?: string | undefined },
): Promise<{ before: CompanyInfo; after: CompanyInfo }> {
  const before = await readCompany(sql, defaults);
  const name = change.name ?? before.name;
  const timeZone = change.timeZone ?? before.timeZone;
  await sql.query(
    `INSERT INTO org_company (id, name, time_zone) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, time_zone = EXCLUDED.time_zone`,
    [name, timeZone],
  );
  return { before, after: { ...before, name, timeZone } };
}

export async function readPolicies(sql: Sql): Promise<{ version: string; policies: CompanyPolicies }> {
  const result = await sql.query("SELECT version, body FROM org_policies WHERE id = 1");
  const row = result.rows[0];
  if (!row) return { version: "0", policies: defaultCompanyPolicies };
  const parsed = z.object({ version: z.coerce.number().int(), body: CompanyPolicies }).parse(row);
  return { version: String(parsed.version), policies: parsed.body };
}

export async function companyTimeZone(sql: Sql): Promise<string> {
  const result = await sql.query<{ time_zone: string }>("SELECT time_zone FROM org_company WHERE id = 1");
  return result.rows[0]?.time_zone ?? "UTC";
}
