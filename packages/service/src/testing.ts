import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Database, Sql } from "./db.ts";

function scoped(tx: Transaction): Sql {
  const sql: Sql = {
    query: async <Row>(text: string, params: unknown[] = []) => {
      const result = await tx.query<Row>(text, params);
      return { rows: result.rows };
    },
    transaction: (work) => work(sql),
  };
  return sql;
}

function wrap(db: PGlite): Database {
  return {
    query: async <Row>(text: string, params: unknown[] = []) => {
      const result = await db.query<Row>(text, params);
      return { rows: result.rows };
    },
    transaction: (work) => db.transaction((tx) => work(scoped(tx))),
    close: () => db.close(),
  };
}

export function openMemoryDatabase(): Database {
  return wrap(new PGlite());
}

const migratedSnapshots = new Map<string, Promise<File | Blob>>();

async function snapshotOf(migrate: (sql: Sql) => Promise<void>): Promise<File | Blob> {
  const db = new PGlite();
  try {
    await migrate(wrap(db));
    return await db.dumpDataDir("none");
  } finally {
    await db.close();
  }
}

export async function openMigratedDatabase(name: string, migrate: (sql: Sql) => Promise<void>): Promise<Database> {
  let snapshot = migratedSnapshots.get(name);
  if (!snapshot) {
    snapshot = snapshotOf(migrate);
    migratedSnapshots.set(name, snapshot);
    snapshot.catch(() => migratedSnapshots.delete(name));
  }
  const db = new PGlite({ loadDataDir: await snapshot });
  await db.waitReady;
  return wrap(db);
}
