import { and, gte, lt } from "drizzle-orm";
import {
  AiJobs,
  SpendLimits,
  formatUsd,
  spendState,
  type AiJob,
  type ModelSelection,
  type NoticePart,
  type SpendState,
  type UpdateSpendLimitsBody,
  type UsageReport,
} from "@polen/shared";
import type { TurnGuardVerdict } from "../../../chat/turn-runner.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import type { Database } from "../../../db/client.ts";
import { usageEvents } from "../../../db/schema.ts";
import type { SettingsService } from "../../../settings/service.ts";
import { lastChatModelKey } from "../../../chat/new-chat-model.ts";

export const spendLimitsKey = "spend_limits";
export const aiJobsKey = "ai_jobs";

type UsageRow = typeof usageEvents.$inferSelect;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function localDay(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function monthDays(month: string): string[] {
  const [year, monthNumber] = month.split("-").map(Number);
  if (!year || !monthNumber) return [];
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

function monthWindow(month: string): { from: string; to: string } {
  const [year, monthNumber] = month.split("-").map(Number);
  const start = Date.UTC(year ?? 1970, (monthNumber ?? 1) - 1, 1) - 36 * 3_600_000;
  const end = Date.UTC(year ?? 1970, monthNumber ?? 1, 1) + 36 * 3_600_000;
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() };
}

const spendSeverity: Record<SpendState, number> = { none: 0, ok: 1, warning: 2, blocked: 3 };

export function worstSpendState(a: SpendState, b: SpendState): SpendState {
  return spendSeverity[a] >= spendSeverity[b] ? a : b;
}

export class UsageService {
  private readonly db: Database;
  private readonly settings: SettingsService;
  private readonly connections: ConnectionService;
  private readonly warned = new Set<string>();

  constructor(options: { db: Database; settings: SettingsService; connections: ConnectionService }) {
    this.db = options.db;
    this.settings = options.settings;
    this.connections = options.connections;
  }

  async limits(): Promise<SpendLimits> {
    return this.settings.read(spendLimitsKey, SpendLimits);
  }

  async updateLimits(body: UpdateSpendLimitsBody): Promise<SpendLimits> {
    const current = await this.limits();
    const next: SpendLimits = {
      monthlyMicros: body.monthlyMicros === undefined ? current.monthlyMicros : body.monthlyMicros,
      perConnection: { ...current.perConnection },
      timeZone: body.timeZone && isTimeZone(body.timeZone) ? body.timeZone : current.timeZone,
    };
    if (body.connection) {
      if (body.connection.micros === null) delete next.perConnection[body.connection.connectionId];
      else next.perConnection[body.connection.connectionId] = body.connection.micros;
    }
    await this.settings.write(spendLimitsKey, next);
    return next;
  }

  async jobs(): Promise<AiJobs> {
    return this.settings.read(aiJobsKey, AiJobs);
  }

  async setJob(job: AiJob, model: ModelSelection | null): Promise<AiJobs> {
    const next = { ...(await this.jobs()), [job]: model };
    await this.settings.write(aiJobsKey, next);
    if (job === "chat") await this.settings.write(lastChatModelKey, { model });
    return next;
  }

  async report(month: string, timeZone: string): Promise<UsageReport> {
    const limits = await this.limits();
    const rows = await this.monthRows(month, timeZone);
    const keyIds = await this.keyConnectionIds();
    const days = new Map(monthDays(month).map((day) => [day, { day, costMicros: 0, inputTokens: 0, outputTokens: 0 }]));
    const connections = new Map<string, { costMicros: number; inputTokens: number; outputTokens: number }>();
    const models = new Map<string, UsageReport["models"][number]>();
    let keysSpent = 0;
    for (const row of rows) {
      const cost = row.costMicros ?? 0;
      const day = days.get(localDay(row.createdAt, timeZone));
      if (day) {
        day.costMicros += cost;
        day.inputTokens += row.inputTokens;
        day.outputTokens += row.outputTokens;
      }
      const connection = connections.get(row.connectionId) ?? { costMicros: 0, inputTokens: 0, outputTokens: 0 };
      connection.costMicros += cost;
      connection.inputTokens += row.inputTokens;
      connection.outputTokens += row.outputTokens;
      connections.set(row.connectionId, connection);
      const modelKey = `${row.connectionId}\u0000${row.modelId}`;
      const model = models.get(modelKey) ?? {
        connectionId: row.connectionId,
        modelId: row.modelId,
        costMicros: null,
        replies: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      model.replies += 1;
      model.inputTokens += row.inputTokens;
      model.outputTokens += row.outputTokens;
      if (row.costMicros !== null) model.costMicros = (model.costMicros ?? 0) + row.costMicros;
      models.set(modelKey, model);
      if (keyIds.has(row.connectionId)) keysSpent += cost;
    }
    const allConnections = await this.connections.list();
    return {
      month,
      timeZone,
      keys: {
        spentMicros: keysSpent,
        limitMicros: limits.monthlyMicros,
        state: spendState(keysSpent, limits.monthlyMicros),
      },
      days: [...days.values()],
      connections: allConnections.map((item) => {
        const totals = connections.get(item.id) ?? { costMicros: 0, inputTokens: 0, outputTokens: 0 };
        const limit = item.kind === "api_key" ? (limits.perConnection[item.id] ?? null) : null;
        return { connectionId: item.id, ...totals, limitMicros: limit, state: spendState(totals.costMicros, limit) };
      }),
      models: [...models.values()].sort(
        (a, b) => (b.costMicros ?? 0) - (a.costMicros ?? 0) || b.outputTokens - a.outputTokens,
      ),
    };
  }

  async spendStates(): Promise<Map<string, SpendState>> {
    const states = new Map<string, SpendState>();
    const limits = await this.limits();
    const keys = (await this.connections.list()).filter((item) => item.kind === "api_key");
    const anyLimit = limits.monthlyMicros !== null || keys.some((key) => limits.perConnection[key.id] !== undefined);
    if (keys.length === 0 || !anyLimit) return states;
    const month = localDay(new Date().toISOString(), limits.timeZone).slice(0, 7);
    const rows = await this.monthRows(month, limits.timeZone);
    const keyIds = new Set(keys.map((key) => key.id));
    const spentOn = (ids: ReadonlySet<string>) =>
      rows.reduce((sum, row) => sum + (ids.has(row.connectionId) ? (row.costMicros ?? 0) : 0), 0);
    const keysState = spendState(spentOn(keyIds), limits.monthlyMicros);
    for (const key of keys) {
      const own = spendState(spentOn(new Set([key.id])), limits.perConnection[key.id] ?? null);
      states.set(key.id, worstSpendState(keysState, own));
    }
    return states;
  }

  async blocks(model: ModelSelection): Promise<boolean> {
    const spend = await this.spendChecks(model.connectionId);
    return spend !== null && spend.checks.some((check) => spendState(check.spent, check.limit) === "blocked");
  }

  async guard(input: { conversationId: string; model: ModelSelection }): Promise<TurnGuardVerdict> {
    const spend = await this.spendChecks(input.model.connectionId);
    if (!spend) return null;
    const { month, checks } = spend;
    for (const check of checks) if (spendState(check.spent, check.limit) === "blocked") return { block: "spend_limit" };
    for (const check of checks) {
      if (spendState(check.spent, check.limit) !== "warning" || check.limit === null) continue;
      const warnKey = `${input.conversationId}\u0000${month}\u0000${check.scope}`;
      if (this.warned.has(warnKey)) continue;
      this.warned.add(warnKey);
      const notice: NoticePart = {
        type: "notice",
        code: "spend_warning",
        fromLabel: formatUsd(check.spent),
        toLabel: formatUsd(check.limit),
        resetsAt: null,
      };
      return { notice };
    }
    return null;
  }

  private async spendChecks(
    connectionId: string,
  ): Promise<{ month: string; checks: { scope: string; spent: number; limit: number | null }[] } | null> {
    const connection = await this.connections.get(connectionId);
    if (!connection || connection.kind !== "api_key") return null;
    const limits = await this.limits();
    const ownLimit = limits.perConnection[connection.id] ?? null;
    if (limits.monthlyMicros === null && ownLimit === null) return null;
    const month = localDay(new Date().toISOString(), limits.timeZone).slice(0, 7);
    const rows = await this.monthRows(month, limits.timeZone);
    const keyIds = await this.keyConnectionIds();
    const spentOnKeys = rows.reduce((sum, row) => sum + (keyIds.has(row.connectionId) ? (row.costMicros ?? 0) : 0), 0);
    const spentOnThis = rows.reduce(
      (sum, row) => sum + (row.connectionId === connection.id ? (row.costMicros ?? 0) : 0),
      0,
    );
    return {
      month,
      checks: [
        { scope: "keys", spent: spentOnKeys, limit: limits.monthlyMicros },
        { scope: connection.id, spent: spentOnThis, limit: ownLimit },
      ],
    };
  }

  private async keyConnectionIds(): Promise<Set<string>> {
    const all = await this.connections.list();
    return new Set(all.filter((item) => item.kind === "api_key").map((item) => item.id));
  }

  private async monthRows(month: string, timeZone: string): Promise<UsageRow[]> {
    const window = monthWindow(month);
    const rows = await this.db
      .select()
      .from(usageEvents)
      .where(and(gte(usageEvents.createdAt, window.from), lt(usageEvents.createdAt, window.to)));
    return rows.filter((row) => localDay(row.createdAt, timeZone).startsWith(month));
  }
}
