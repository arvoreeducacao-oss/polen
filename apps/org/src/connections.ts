import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  CompanyAudience,
  CompanyConnectionFailure,
  CompanyModel,
  CompanyProvider,
  providers,
  type CompanyConnection,
} from "@polen/shared";
import { OrgFailure, newOrgId } from "./directory.ts";
import { openSecret, sealSecret } from "./secret-box.ts";
import { currentMonth, spendBy } from "./spend.ts";

const ConnectionRow = z.object({
  id: z.string(),
  provider: CompanyProvider,
  label: z.string(),
  base_url: z.string().nullable(),
  audience: CompanyAudience,
  models: z.array(CompanyModel),
  status: z.enum(["working", "failing"]),
  failure: CompanyConnectionFailure.nullable(),
  added_by: z.string().nullable(),
  added_by_name: z.string().nullable(),
  added_by_email: z.string().nullable(),
  added_at: z.coerce.date(),
  key_replaced_at: z.coerce.date().nullable(),
});
type ConnectionRow = z.infer<typeof ConnectionRow>;

const selectConnection = `SELECT c.id, c.provider, c.label, c.base_url, c.audience, c.models, c.status, c.failure,
    c.added_by, p.name AS added_by_name, p.email AS added_by_email, c.added_at, c.key_replaced_at
  FROM org_connections c LEFT JOIN org_people p ON p.id = c.added_by`;

function toConnection(row: ConnectionRow, spend: ReadonlyMap<string, number>): CompanyConnection {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    baseUrl: row.base_url,
    addedAt: row.added_at.toISOString(),
    addedBy: row.added_by ? { id: row.added_by, name: row.added_by_name ?? row.added_by_email } : null,
    keyReplacedAt: row.key_replaced_at?.toISOString() ?? null,
    audience: row.audience,
    models: row.models,
    monthSpendMicros: spend.get(row.id) ?? 0,
    status: row.status,
    failure: row.failure,
  };
}

function keyContext(id: string): string {
  return `moss-org-connection.v1\n${id}`;
}

export async function listConnections(sql: Sql): Promise<CompanyConnection[]> {
  const result = await sql.query(`${selectConnection} ORDER BY c.added_at`);
  const spend = await spendBy(sql, "connection_id", await currentMonth(sql));
  return result.rows.map((row) => toConnection(ConnectionRow.parse(row), spend));
}

export async function getConnection(sql: Sql, id: string): Promise<CompanyConnection> {
  const result = await sql.query(`${selectConnection} WHERE c.id = $1`, [id]);
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  const spend = await spendBy(sql, "connection_id", await currentMonth(sql));
  return toConnection(ConnectionRow.parse(result.rows[0]), spend);
}

export async function createConnection(
  sql: Sql,
  secretKey: Buffer,
  input: {
    provider: CompanyProvider;
    label?: string | undefined;
    baseUrl?: string | undefined;
    key: string;
    audience: CompanyAudience;
    models: CompanyModel[];
    addedBy: string;
  },
): Promise<CompanyConnection> {
  const id = newOrgId();
  const sealed = sealSecret(secretKey, keyContext(id), input.key);
  await sql.query(
    `INSERT INTO org_connections (id, provider, label, base_url, key_ciphertext, key_nonce, audience, models, status, added_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'working', $9)`,
    [
      id,
      input.provider,
      input.label ?? providers[input.provider].name,
      input.baseUrl ? new URL(input.baseUrl).toString().replace(/\/+$/, "") : null,
      sealed.ciphertext,
      sealed.nonce,
      JSON.stringify(input.audience),
      JSON.stringify(input.models),
      input.addedBy,
    ],
  );
  return getConnection(sql, id);
}

export async function updateConnection(
  sql: Sql,
  id: string,
  change: { label?: string | undefined; audience?: CompanyAudience | undefined },
): Promise<CompanyConnection> {
  const current = await getConnection(sql, id);
  await sql.query("UPDATE org_connections SET label = $2, audience = $3 WHERE id = $1", [
    id,
    change.label ?? current.label,
    JSON.stringify(change.audience ?? current.audience),
  ]);
  return getConnection(sql, id);
}

export async function replaceKey(
  sql: Sql,
  secretKey: Buffer,
  id: string,
  key: string,
  models: CompanyModel[],
): Promise<CompanyConnection> {
  await getConnection(sql, id);
  const sealed = sealSecret(secretKey, keyContext(id), key);
  await sql.query(
    `UPDATE org_connections SET key_ciphertext = $2, key_nonce = $3, models = $4, status = 'working', failure = NULL,
       key_replaced_at = now() WHERE id = $1`,
    [id, sealed.ciphertext, sealed.nonce, JSON.stringify(models)],
  );
  return getConnection(sql, id);
}

export async function updateModels(sql: Sql, id: string, models: CompanyModel[]): Promise<CompanyConnection> {
  await getConnection(sql, id);
  await sql.query("UPDATE org_connections SET models = $2, status = 'working', failure = NULL WHERE id = $1", [
    id,
    JSON.stringify(models),
  ]);
  return getConnection(sql, id);
}

export async function removeConnection(sql: Sql, id: string): Promise<CompanyConnection> {
  const connection = await getConnection(sql, id);
  await sql.query("DELETE FROM org_connections WHERE id = $1", [id]);
  return connection;
}

const SealedRow = z.object({ key_ciphertext: z.instanceof(Uint8Array), key_nonce: z.instanceof(Uint8Array) });

export async function connectionKey(sql: Sql, secretKey: Buffer, id: string): Promise<string> {
  const result = await sql.query("SELECT key_ciphertext, key_nonce FROM org_connections WHERE id = $1", [id]);
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  const row = SealedRow.parse(result.rows[0]);
  return openSecret(secretKey, keyContext(id), {
    ciphertext: Buffer.from(row.key_ciphertext),
    nonce: Buffer.from(row.key_nonce),
  });
}

export async function markConnection(
  sql: Sql,
  id: string,
  failure: { reason: "key_refused" | "quota" | "unreachable" | "unknown" } | null,
): Promise<void> {
  if (failure) {
    await sql.query("UPDATE org_connections SET status = 'failing', failure = $2 WHERE id = $1", [
      id,
      JSON.stringify({ reason: failure.reason, at: new Date().toISOString() }),
    ]);
    return;
  }
  await sql.query(
    "UPDATE org_connections SET status = 'working', failure = NULL WHERE id = $1 AND status <> 'working'",
    [id],
  );
}
