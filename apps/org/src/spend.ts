import type { Sql } from "@polen/service";
import { companyTimeZone } from "./company.ts";
import { monthAndDay } from "./month.ts";

export async function currentMonth(sql: Sql, now: () => number = Date.now): Promise<string> {
  return monthAndDay(now(), await companyTimeZone(sql)).month;
}

type SpendColumn = "person_id" | "billing_group_id" | "connection_id";

export async function spendBy(sql: Sql, column: SpendColumn, month: string): Promise<Map<string, number>> {
  const result = await sql.query<{ id: string | null; total: string | number }>(
    `SELECT ${column} AS id, sum(cost_micros) AS total FROM org_usage WHERE month = $1 GROUP BY ${column}`,
    [month],
  );
  const spend = new Map<string, number>();
  for (const row of result.rows) if (row.id !== null) spend.set(row.id, Number(row.total));
  return spend;
}

export async function ungroupedSpend(sql: Sql, month: string): Promise<number> {
  const result = await sql.query<{ total: string | number | null }>(
    "SELECT sum(cost_micros) AS total FROM org_usage WHERE month = $1 AND billing_group_id IS NULL",
    [month],
  );
  return Number(result.rows[0]?.total ?? 0);
}
