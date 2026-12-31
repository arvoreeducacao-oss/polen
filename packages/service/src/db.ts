import pg from "pg";
import { rdsAuthToken, rdsCertificateAuthorities, rdsRegion, type RdsTokenSource } from "./rds-auth.ts";

export type QueryResult<Row> = { rows: Row[] };

export type Sql = {
  query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<Row>>;
  transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T>;
};

export type Database = Sql & { close: () => Promise<void> };

export type Migration = { id: string; statements: string[] };

export type MigrationPlan = { lockKey: number; table: string; migrations: readonly Migration[] };

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };

const identifier = /^[a-z_][a-z0-9_]{0,62}$/;

export class InvalidIdentifier extends Error {
  constructor(name: string) {
    super(`not a safe SQL identifier: ${name}`);
  }
}

export function sqlIdentifier(name: string): string {
  if (!identifier.test(name)) throw new InvalidIdentifier(name);
  return name;
}

function queryWith(client: Queryable): Sql["query"] {
  return async <Row>(text: string, params: unknown[] = []) => {
    const result = await client.query(text, params);
    return { rows: result.rows as Row[] };
  };
}

export type PostgresOptions = {
  iamAuth?: boolean;
  env?: NodeJS.ProcessEnv;
  tokenSource?: RdsTokenSource;
};

export class InvalidIamDatabaseUrl extends Error {
  constructor() {
    super("with RDS IAM authentication the database URL names a user and carries no password");
  }
}

const poolSize = 10;

export function postgresPoolConfig(connectionString: string, options: PostgresOptions = {}): pg.PoolConfig {
  if (!options.iamAuth) return { connectionString, max: poolSize };
  const url = new URL(connectionString);
  const user = decodeURIComponent(url.username);
  if (!user || url.password) throw new InvalidIamDatabaseUrl();
  const target = {
    host: url.hostname,
    port: url.port ? Number(url.port) : 5432,
    user,
    region: rdsRegion(options.env),
  };
  const tokenSource = options.tokenSource ?? rdsAuthToken;
  return {
    host: target.host,
    port: target.port,
    user,
    database: decodeURIComponent(url.pathname.slice(1)),
    password: () => tokenSource(target),
    ssl: { ca: [...rdsCertificateAuthorities], rejectUnauthorized: true },
    max: poolSize,
  };
}

export function openPostgres(connectionString: string, options: PostgresOptions = {}): Database {
  const pool = new pg.Pool(postgresPoolConfig(connectionString, options));
  return {
    query: queryWith(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const scoped: Sql = {
          query: queryWith(client),
          transaction: (nested) => nested(scoped),
        };
        const result = await work(scoped);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

export async function migrate(sql: Sql, plan: MigrationPlan): Promise<void> {
  const table = sqlIdentifier(plan.table);
  await sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [plan.lockKey]);
    await tx.query(
      `CREATE TABLE IF NOT EXISTS ${table} (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const applied = await tx.query<{ id: string }>(`SELECT id FROM ${table}`);
    const done = new Set(applied.rows.map((row) => row.id));
    for (const migration of plan.migrations) {
      if (done.has(migration.id)) continue;
      for (const statement of migration.statements) await tx.query(statement);
      await tx.query(`INSERT INTO ${table} (id) VALUES ($1)`, [migration.id]);
    }
  });
}
