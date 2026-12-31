import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InvalidIamDatabaseUrl,
  InvalidIdentifier,
  migrate,
  postgresPoolConfig,
  sqlIdentifier,
  type Database,
} from "./db.ts";
import { RdsRegionMissing, rdsCertificateAuthorities } from "./rds-auth.ts";
import { openMemoryDatabase } from "./testing.ts";

const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

function open(): Database {
  const database = openMemoryDatabase();
  databases.push(database);
  return database;
}

const first = { id: "people_0001", statements: ["CREATE TABLE people (id text PRIMARY KEY)"] };
const second = { id: "people_0002", statements: ["ALTER TABLE people ADD COLUMN name text"] };

describe("migrate", () => {
  it("applies each migration once and records it in the service's own table", async () => {
    const database = open();
    const plan = { lockKey: 101, table: "org_schema_migrations", migrations: [first] };
    await migrate(database, plan);
    await migrate(database, { ...plan, migrations: [first, second] });
    await migrate(database, { ...plan, migrations: [first, second] });
    const applied = await database.query<{ id: string }>("SELECT id FROM org_schema_migrations ORDER BY id");
    expect(applied.rows.map((row) => row.id)).toEqual(["people_0001", "people_0002"]);
    await database.query("INSERT INTO people (id, name) VALUES ('p1', 'Ada')");
  });

  it("lets two services share a database with their own tables and locks", async () => {
    const database = open();
    await Promise.all([
      migrate(database, { lockKey: 101, table: "org_schema_migrations", migrations: [first] }),
      migrate(database, {
        lockKey: 202,
        table: "drive_schema_migrations",
        migrations: [{ id: "items_0001", statements: ["CREATE TABLE items (id text PRIMARY KEY)"] }],
      }),
    ]);
    expect((await database.query("SELECT id FROM org_schema_migrations")).rows).toHaveLength(1);
    expect((await database.query("SELECT id FROM drive_schema_migrations")).rows).toHaveLength(1);
  });

  it("refuses a table name that is not a plain identifier", async () => {
    const database = open();
    await expect(
      migrate(database, { lockKey: 1, table: "x; DROP TABLE people", migrations: [first] }),
    ).rejects.toBeInstanceOf(InvalidIdentifier);
    expect(sqlIdentifier("audit_events")).toBe("audit_events");
    expect(() => sqlIdentifier("Audit")).toThrow(InvalidIdentifier);
    expect(() => sqlIdentifier("a".repeat(64))).toThrow(InvalidIdentifier);
  });
});

describe("postgresPoolConfig", () => {
  const url = "postgres://moss_org@tools.db.example.internal:5433/moss_org";
  const env = { AWS_REGION: "us-east-1" };

  it("keeps the URL with its password when IAM authentication is off", () => {
    const withPassword = "postgres://moss_org:secret@db.example.internal/moss_org";
    expect(postgresPoolConfig(withPassword)).toEqual({ connectionString: withPassword, max: 10 });
    expect(postgresPoolConfig(withPassword, { iamAuth: false })).toEqual({ connectionString: withPassword, max: 10 });
  });

  it("signs a new token for each new connection and verifies the RDS certificate", async () => {
    let issued = 0;
    const tokenSource = vi.fn(async () => `token-${++issued}`);
    const config = postgresPoolConfig(url, { iamAuth: true, env, tokenSource });
    expect(config).toMatchObject({
      host: "tools.db.example.internal",
      port: 5433,
      user: "moss_org",
      database: "moss_org",
      max: 10,
      ssl: { rejectUnauthorized: true },
    });
    expect(config.connectionString).toBeUndefined();
    expect(rdsCertificateAuthorities.length).toBeGreaterThan(0);
    expect(config.ssl).toEqual({ ca: [...rdsCertificateAuthorities], rejectUnauthorized: true });
    const password = config.password;
    if (typeof password !== "function") throw new Error("the password must be signed on each connection");
    expect(tokenSource).not.toHaveBeenCalled();
    expect(await password()).toBe("token-1");
    expect(await password()).toBe("token-2");
    expect(tokenSource).toHaveBeenCalledTimes(2);
    expect(tokenSource).toHaveBeenCalledWith({
      host: "tools.db.example.internal",
      port: 5433,
      user: "moss_org",
      region: "us-east-1",
    });
  });

  it("uses the default port and AWS_DEFAULT_REGION when nothing else is set", () => {
    const tokenSource = vi.fn(async () => "token");
    const config = postgresPoolConfig("postgresql://drive@tools.db.example.internal/drive", {
      iamAuth: true,
      env: { AWS_DEFAULT_REGION: "sa-east-1" },
      tokenSource,
    });
    expect(config.port).toBe(5432);
    if (typeof config.password === "function") void config.password();
    expect(tokenSource).toHaveBeenCalledWith(expect.objectContaining({ port: 5432, region: "sa-east-1" }));
  });

  it("refuses a URL with a password or without a user, and a missing region", () => {
    expect(() =>
      postgresPoolConfig("postgres://moss_org:secret@db.example.internal/moss_org", { iamAuth: true, env }),
    ).toThrow(InvalidIamDatabaseUrl);
    expect(() => postgresPoolConfig("postgres://db.example.internal/moss_org", { iamAuth: true, env })).toThrow(
      InvalidIamDatabaseUrl,
    );
    expect(() => postgresPoolConfig(url, { iamAuth: true, env: {} })).toThrow(RdsRegionMissing);
  });
});
