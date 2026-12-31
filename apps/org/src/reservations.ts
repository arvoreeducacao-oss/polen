import type { Sql } from "@polen/service";
import { orgSpendLockKey } from "./migrations.ts";
import type { PersonLimit } from "./rules.ts";
import { spendState, type SpendState, type SpendWhen } from "./usage.ts";

export const reservationLifetimeMs = 15 * 60_000;

export type ReservationPlan<T> = { micros: number; value: T };

export type Reserved<T> = { id: string | null; value: T };

function hasLimit(limit: PersonLimit): boolean {
  return limit.limitMicros !== null || limit.groupTotalMicros !== null;
}

async function lock(sql: Sql, subject: string): Promise<void> {
  await sql.query("SELECT pg_advisory_xact_lock($1::int, hashtext($2::text))", [orgSpendLockKey, subject]);
}

export async function reserveSpend<T>(
  sql: Sql,
  input: { personId: string; limit: PersonLimit; when: SpendWhen; at: number; hold: boolean },
  plan: (spend: SpendState) => ReservationPlan<T> | null,
): Promise<Reserved<T> | null> {
  if (!input.hold || !hasLimit(input.limit)) {
    const decided = plan(await spendState(sql, input.personId, input.limit, input.when, input.at));
    return decided ? { id: null, value: decided.value } : null;
  }
  return sql.transaction(async (tx) => {
    if (input.limit.groupId && input.limit.groupTotalMicros !== null) await lock(tx, `group:${input.limit.groupId}`);
    await lock(tx, `person:${input.personId}`);
    const at = new Date(input.at).toISOString();
    await tx.query("DELETE FROM org_spend_reservations WHERE person_id = $1 AND expires_at <= $2", [
      input.personId,
      at,
    ]);
    const decided = plan(await spendState(tx, input.personId, input.limit, input.when, input.at));
    if (!decided) return null;
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO org_spend_reservations (person_id, billing_group_id, month, cost_micros, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text AS id`,
      [
        input.personId,
        input.limit.groupId,
        input.when.month,
        Math.max(0, Math.ceil(decided.micros)),
        at,
        new Date(input.at + reservationLifetimeMs).toISOString(),
      ],
    );
    return { id: inserted.rows[0]?.id ?? null, value: decided.value };
  });
}

export async function releaseReservation(sql: Sql, id: string | null): Promise<void> {
  if (id === null) return;
  await sql.query("DELETE FROM org_spend_reservations WHERE id = $1", [id]);
}
