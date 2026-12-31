import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema.ts";
import { migrations } from "./migrations.ts";

export type Database = LibSQLDatabase<typeof schema>;

export type DatabaseHandle = {
  db: Database;
  client: Client;
  close: () => void;
};

export async function openDatabase(location: { dataDir: string } | { memory: true }): Promise<DatabaseHandle> {
  let url: string;
  if ("memory" in location) {
    url = ":memory:";
  } else {
    mkdirSync(location.dataDir, { recursive: true, mode: 0o700 });
    url = `file:${join(location.dataDir, "moss.db")}`;
  }
  const client = createClient({ url });
  await client.execute("PRAGMA journal_mode = WAL");
  await client.execute("PRAGMA foreign_keys = ON");
  await migrate(client);
  return { db: drizzle(client, { schema }), client, close: () => client.close() };
}

async function migrate(client: Client): Promise<void> {
  await client.execute("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = await client.execute("SELECT id FROM schema_migrations");
  const done = new Set(applied.rows.map((row) => String(row.id)));
  for (const migration of migrations) {
    if (done.has(migration.id)) continue;
    await client.batch(
      [
        ...migration.statements,
        {
          sql: "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
          args: [migration.id, new Date().toISOString()],
        },
      ],
      "write",
    );
  }
}
