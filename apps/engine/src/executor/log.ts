import { desc, lt } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ExecutorLogEntry, ExecutorRefusal } from "@polen/shared";
import type { Database } from "../db/client.ts";

export const executorLog = sqliteTable("executor_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  at: text("at").notNull(),
  op: text("op").notNull(),
  outcome: text("outcome").notNull(),
  detail: text("detail"),
});

export const executorLogLimit = 2000;
const maxDetailChars = 500;

export class ExecutorLog {
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly keep: number;

  constructor(db: Database, options: { now?: () => Date; keep?: number } = {}) {
    this.db = db;
    this.now = options.now ?? (() => new Date());
    this.keep = options.keep ?? executorLogLimit;
  }

  async record(entry: { op: string; outcome: "done" | ExecutorRefusal; detail?: string | null }): Promise<void> {
    const [row] = await this.db
      .insert(executorLog)
      .values({
        at: this.now().toISOString(),
        op: entry.op.slice(0, 64),
        outcome: entry.outcome,
        detail: entry.detail ? entry.detail.slice(0, maxDetailChars) : null,
      })
      .returning({ id: executorLog.id });
    if (row && row.id > this.keep) await this.db.delete(executorLog).where(lt(executorLog.id, row.id - this.keep + 1));
  }

  async list(limit = 200): Promise<ExecutorLogEntry[]> {
    const rows = await this.db
      .select()
      .from(executorLog)
      .orderBy(desc(executorLog.id))
      .limit(Math.max(1, Math.min(limit, this.keep)));
    return rows.map((row) => ({
      id: row.id,
      at: row.at,
      op: row.op,
      outcome: row.outcome as ExecutorLogEntry["outcome"],
      detail: row.detail,
    }));
  }
}
