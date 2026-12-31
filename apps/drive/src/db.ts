import { migrate as runMigrations, type Sql } from "@polen/service";
import { driveMigrations } from "./migrations.ts";

export const migrationLockKey = 7_301_442;

export function migrate(sql: Sql): Promise<void> {
  return runMigrations(sql, {
    lockKey: migrationLockKey,
    table: "drive_schema_migrations",
    migrations: driveMigrations,
  });
}
