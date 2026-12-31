import type { Sql } from "@polen/service";
import {
  limitState,
  type CompanyLimitState,
  type CompanyModel,
  type CompanyModelPrice,
  type CompanyModelRate,
} from "@polen/shared";
import { recordEvent } from "./audit.ts";
import { monthAndDay } from "./month.ts";
import type { Notifier } from "./notifications.ts";
import type { PersonLimit } from "./rules.ts";

export type MeteredUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type MeterPrice = { base: CompanyModelRate; above: readonly CompanyModelRate[] };

function sameRate(price: CompanyModelPrice, other: CompanyModelPrice | null | undefined): boolean {
  return (
    other !== null &&
    other !== undefined &&
    price.inputMicrosPerMillion === other.inputMicrosPerMillion &&
    price.outputMicrosPerMillion === other.outputMicrosPerMillion
  );
}

export function meterPrice(price: CompanyModelPrice | null, listed: CompanyModel | undefined): MeterPrice | null {
  if (!price) return null;
  const rates = listed?.rates;
  const [first, ...rest] = rates ?? [];
  if (first && sameRate(price, listed?.price)) return { base: { ...first, fromPromptTokens: 0 }, above: rest };
  return {
    base: { fromPromptTokens: 0, ...price, cacheReadMicrosPerMillion: null, cacheWriteMicrosPerMillion: null },
    above: [],
  };
}

export function promptTokensOf(usage: MeteredUsage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

export function rateFor(price: MeterPrice, promptTokens: number): CompanyModelRate {
  return price.above.reduce((chosen, rate) => (rate.fromPromptTokens <= promptTokens ? rate : chosen), price.base);
}

export function priceOf(price: MeterPrice | null, usage: MeteredUsage): number | null {
  if (!price) return null;
  const rate = rateFor(price, promptTokensOf(usage));
  const cacheRead = rate.cacheReadMicrosPerMillion ?? rate.inputMicrosPerMillion;
  const cacheWrite = rate.cacheWriteMicrosPerMillion ?? rate.inputMicrosPerMillion;
  return Math.round(
    (usage.inputTokens * rate.inputMicrosPerMillion +
      usage.cacheReadTokens * cacheRead +
      usage.cacheWriteTokens * cacheWrite +
      usage.outputTokens * rate.outputMicrosPerMillion) /
      1_000_000,
  );
}

export type SpendWhen = { month: string; day: string };

async function sumSpend(
  sql: Sql,
  column: "person_id" | "billing_group_id",
  id: string,
  limit: PersonLimit,
  when: SpendWhen,
  reservedAt: number | null,
): Promise<number> {
  const daily = limit.period === "day";
  const usageWindow = daily ? "day = $2::date" : "month = $2";
  const usage = `SELECT coalesce(sum(cost_micros), 0) FROM org_usage WHERE ${column} = $1 AND ${usageWindow}`;
  const params: unknown[] = [id, daily ? when.day : when.month];
  if (reservedAt === null) {
    const result = await sql.query<{ total: string | null }>(`SELECT (${usage}) AS total`, params);
    return Number(result.rows[0]?.total ?? 0);
  }
  params.push(new Date(reservedAt).toISOString());
  const reservationWindow = daily ? "" : "AND month = $2";
  const result = await sql.query<{ total: string | null }>(
    `SELECT (${usage})
       + (SELECT coalesce(sum(cost_micros), 0) FROM org_spend_reservations
          WHERE ${column} = $1 ${reservationWindow} AND expires_at > $3) AS total`,
    params,
  );
  return Number(result.rows[0]?.total ?? 0);
}

export type SpendState = { personSpent: number; groupSpent: number; state: CompanyLimitState };

export async function spendState(
  sql: Sql,
  personId: string,
  limit: PersonLimit,
  when: SpendWhen,
  reservedAt: number | null = null,
): Promise<SpendState> {
  const personSpent = await sumSpend(sql, "person_id", personId, limit, when, reservedAt);
  const groupSpent = limit.groupId
    ? await sumSpend(sql, "billing_group_id", limit.groupId, limit, when, reservedAt)
    : 0;
  const states = [limitState(personSpent, limit.limitMicros), limitState(groupSpent, limit.groupTotalMicros)];
  const state = states.includes("blocked") ? "blocked" : states.includes("warning") ? "warning" : "ok";
  return { personSpent, groupSpent, state };
}

export async function recordUsage(
  sql: Sql,
  input: {
    personId: string;
    personLabel: string;
    limit: PersonLimit;
    connectionId: string;
    price: MeterPrice | null;
    model: string;
    engine: string;
    incognitoId: string | null;
    tokenId: string;
    usage: MeteredUsage;
    costMicros?: number;
    estimated: boolean;
    timeZone: string;
    now: number;
    notifier?: Notifier | null;
  },
): Promise<void> {
  const { month, day } = monthAndDay(input.now, input.timeZone);
  const before = await spendState(sql, input.personId, input.limit, { month, day });
  const cost = input.costMicros ?? priceOf(input.price, input.usage);
  await sql.query(
    `INSERT INTO org_usage (at, month, day, person_id, billing_group_id, connection_id, model, engine, incognito_id,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micros, priced, token_id, estimated)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      new Date(input.now).toISOString(),
      month,
      day,
      input.personId,
      input.limit.groupId,
      input.connectionId,
      input.model,
      input.engine,
      input.incognitoId,
      input.usage.inputTokens,
      input.usage.outputTokens,
      input.usage.cacheReadTokens,
      input.usage.cacheWriteTokens,
      cost ?? 0,
      cost !== null,
      input.tokenId,
      input.estimated,
    ],
  );
  const after = await spendState(sql, input.personId, input.limit, { month, day });
  if (after.state === before.state || after.state === "ok") return;
  await recordEvent(
    sql,
    { actorId: null, deviceId: null, from: { kind: "automatic", name: null } },
    {
      action: after.state === "blocked" ? "limit_reached" : "limit_warning",
      object: { kind: "person", id: input.personId, label: input.personLabel },
      detail: {
        ...(input.limit.period === "day" ? { day } : { month }),
        spent: after.personSpent,
        limit: input.limit.limitMicros ?? 0,
      },
    },
  );
  if (!input.notifier || input.limit.period === "day") return;
  try {
    await input.notifier.spendCrossed({ personId: input.personId, state: after.state, month });
  } catch {
    process.stderr.write("polen-org: the limit e-mail could not be queued\n");
  }
}
