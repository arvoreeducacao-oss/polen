import { afterEach, describe, expect, it } from "vitest";
import { auditLog, auditTableStatements, genesisHash } from "./audit.ts";
import type { Database } from "./db.ts";
import { nonceTableStatements } from "./device-auth.ts";
import { openMemoryDatabase } from "./testing.ts";

const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

async function withAuditTable(table: string): Promise<Database> {
  const database = openMemoryDatabase();
  databases.push(database);
  for (const statement of auditTableStatements(table)) await database.query(statement);
  return database;
}

type OrgAction = "group_created" | "role_changed";

describe("the audit log", () => {
  it("chains every entry to the one before it and checks the chain", async () => {
    const database = await withAuditTable("org_audit_events");
    const log = auditLog<OrgAction>({ table: "org_audit_events", lockKey: 303 });
    expect(await log.verify(database)).toEqual({ ok: true, events: 0 });
    await log.append(database, {
      actorId: "person-ada",
      deviceId: "computer:moss-ada",
      action: "group_created",
      itemId: "group-eng",
      details: { name: "Engineering" },
    });
    await log.append(database, {
      actorId: "person-ada",
      deviceId: null,
      action: "role_changed",
      itemId: "person-grace",
      details: { role: "admin" },
    });
    expect(await log.verify(database)).toEqual({ ok: true, events: 2 });
    const first = await database.query<{ previous_hash: string }>(
      "SELECT previous_hash FROM org_audit_events ORDER BY seq LIMIT 1",
    );
    expect(first.rows[0]?.previous_hash).toBe(genesisHash);
  });

  it("refuses updates, deletes and truncation", async () => {
    const database = await withAuditTable("org_audit_events");
    const log = auditLog<OrgAction>({ table: "org_audit_events", lockKey: 303 });
    await log.append(database, { actorId: null, deviceId: null, action: "group_created", itemId: null, details: {} });
    await expect(database.query("UPDATE org_audit_events SET action = 'role_changed'")).rejects.toThrow(/append only/);
    await expect(database.query("DELETE FROM org_audit_events")).rejects.toThrow(/append only/);
    await expect(database.query("TRUNCATE org_audit_events")).rejects.toThrow(/append only/);
  });

  it("finds an entry that was changed behind its back", async () => {
    const database = await withAuditTable("org_audit_events");
    const log = auditLog<OrgAction>({ table: "org_audit_events", lockKey: 303 });
    await log.append(database, { actorId: null, deviceId: null, action: "group_created", itemId: null, details: {} });
    await log.append(database, { actorId: null, deviceId: null, action: "role_changed", itemId: null, details: {} });
    await database.query("ALTER TABLE org_audit_events DISABLE TRIGGER USER");
    await database.query('UPDATE org_audit_events SET details = \'{"role":"admin"}\' WHERE seq = 2');
    expect(await log.verify(database)).toEqual({ ok: false, brokenAt: 2 });
  });

  it("writes the same tables the Drive already has", () => {
    expect(auditTableStatements("audit_events")).toEqual([
      `CREATE TABLE audit_events (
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
      `CREATE FUNCTION audit_events_append_only() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_events is append only';
      END
      $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER audit_events_append_only
        BEFORE UPDATE OR DELETE ON audit_events
        FOR EACH ROW EXECUTE FUNCTION audit_events_append_only()`,
      `CREATE TRIGGER audit_events_no_truncate
        BEFORE TRUNCATE ON audit_events
        FOR EACH STATEMENT EXECUTE FUNCTION audit_events_append_only()`,
    ]);
    expect(nonceTableStatements()).toEqual([
      `CREATE TABLE device_nonces (
        nonce text PRIMARY KEY,
        expires_at timestamptz NOT NULL
      )`,
      "CREATE INDEX device_nonces_expires_at ON device_nonces (expires_at)",
    ]);
  });
});
