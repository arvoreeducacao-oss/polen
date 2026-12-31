import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlIdentifier, type Sql } from "./db.ts";

export const genesisHash = "0".repeat(64);

export type AuditDetails = Record<string, string | number | boolean | null>;

export type AuditEntry<Action extends string = string> = {
  actorId: string | null;
  deviceId: string | null;
  action: Action;
  itemId: string | null;
  details: AuditDetails;
};

export type AuditChainCheck = { ok: true; events: number } | { ok: false; brokenAt: number };

export type AuditLog<Action extends string> = {
  append: (sql: Sql, entry: AuditEntry<Action>, now?: () => Date) => Promise<void>;
  verify: (sql: Sql) => Promise<AuditChainCheck>;
};

const AuditRow = z.object({
  seq: z.coerce.number().int(),
  at: z.coerce.date(),
  actor_id: z.string().nullable(),
  device_id: z.string().nullable(),
  action: z.string(),
  item_id: z.string().nullable(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  previous_hash: z.string(),
  hash: z.string(),
});

function canonical(details: AuditDetails): string {
  return JSON.stringify(Object.fromEntries(Object.entries(details).sort(([a], [b]) => a.localeCompare(b))));
}

export function auditHash(previousHash: string, at: string, entry: AuditEntry): string {
  return createHash("sha256")
    .update(
      [
        previousHash,
        at,
        entry.actorId ?? "",
        entry.deviceId ?? "",
        entry.action,
        entry.itemId ?? "",
        canonical(entry.details),
      ].join("\n"),
    )
    .digest("hex");
}

export function auditTableStatements(table: string): string[] {
  const name = sqlIdentifier(table);
  const guard = sqlIdentifier(`${name}_append_only`);
  return [
    `CREATE TABLE ${name} (
        seq bigserial PRIMARY KEY,
        at timestamptz NOT NULL,
        actor_id text,
        device_id text,
        action text NOT NULL,
        item_id text,
        details jsonb NOT NULL,
        previous_hash text NOT NULL,
        hash text NOT NULL UNIQUE
      )`,
    `CREATE FUNCTION ${guard}() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION '${name} is append only';
      END
      $$ LANGUAGE plpgsql`,
    `CREATE TRIGGER ${guard}
        BEFORE UPDATE OR DELETE ON ${name}
        FOR EACH ROW EXECUTE FUNCTION ${guard}()`,
    `CREATE TRIGGER ${sqlIdentifier(`${name}_no_truncate`)}
        BEFORE TRUNCATE ON ${name}
        FOR EACH STATEMENT EXECUTE FUNCTION ${guard}()`,
  ];
}

export function auditLog<Action extends string>(options: { table: string; lockKey: number }): AuditLog<Action> {
  const table = sqlIdentifier(options.table);
  return {
    async append(sql, entry, now = () => new Date()) {
      await sql.transaction(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock($1)", [options.lockKey]);
        const last = await tx.query<{ hash: string }>(`SELECT hash FROM ${table} ORDER BY seq DESC LIMIT 1`);
        const previousHash = last.rows[0]?.hash ?? genesisHash;
        const at = now().toISOString();
        await tx.query(
          `INSERT INTO ${table} (at, actor_id, device_id, action, item_id, details, previous_hash, hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            at,
            entry.actorId,
            entry.deviceId,
            entry.action,
            entry.itemId,
            JSON.stringify(entry.details),
            previousHash,
            auditHash(previousHash, at, entry),
          ],
        );
      });
    },
    async verify(sql) {
      const result = await sql.query(`SELECT * FROM ${table} ORDER BY seq ASC`);
      let previousHash = genesisHash;
      for (const raw of result.rows) {
        const row = AuditRow.parse(raw);
        const expected = auditHash(previousHash, row.at.toISOString(), {
          actorId: row.actor_id,
          deviceId: row.device_id,
          action: row.action,
          itemId: row.item_id,
          details: row.details,
        });
        if (row.previous_hash !== previousHash || row.hash !== expected) return { ok: false, brokenAt: row.seq };
        previousHash = row.hash;
      }
      return { ok: true, events: result.rows.length };
    },
  };
}
