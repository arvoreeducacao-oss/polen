import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deriveComputerKey, deriveDriveKey, deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { createDriveApp } from "./app.ts";
import { MemoryBlobStore } from "./blob-store.ts";
import { appendAudit, verifyAuditChain } from "./audit.ts";
import { migrate } from "./db.ts";
import { driveMigrations } from "./migrations.ts";
import { driveKeyResolver } from "./keys.ts";
import {
  OwnerLookupUnavailable,
  StaticComputerOwners,
  postgresNonceStore,
  type ComputerOwners,
  type Database,
} from "@polen/service";
import { openTestDatabase } from "./test-database.ts";

const master = randomBytes(32);
const origin = "http://drive.test";
const owners = new Map([
  ["moss-ada", "Ada@Northwind.example.com"],
  ["moss-grace", "grace@northwind.example.com"],
  ["moss-revoked", "rui@northwind.example.com"],
  ["moss-outsider", "joe@outside.example"],
]);

let database: Database;

beforeAll(async () => {
  database = await openTestDatabase();
});

afterAll(async () => {
  await database.close();
});

function app(ownerList: ComputerOwners = new StaticComputerOwners(owners)) {
  return createDriveApp({
    sql: database,
    verifier: new DeviceCallVerifier({ keyFor: driveKeyResolver(master), firstUse: postgresNonceStore(database) }),
    owners: ownerList,
    allowedDomains: ["northwind.example.com"],
    blobs: new MemoryBlobStore(),
  });
}

function signedHeaders(computer: string, method: string, path: string, body = "") {
  return {
    ...deviceHeaders(
      signDeviceCall({
        key: deriveDriveKey(master, computer),
        device: { kind: "computer", name: computer },
        method,
        target: path,
        body,
      }),
    ),
  };
}

describe("migrations", () => {
  it("run once and can run again without changes", async () => {
    await migrate(database);
    const applied = await database.query<{ id: string }>("SELECT id FROM drive_schema_migrations");
    expect(applied.rows.map((row) => row.id)).toEqual(driveMigrations.map((migration) => migration.id));
  });

  it("run safely when two replicas start together", async () => {
    await Promise.all([migrate(database), migrate(database)]);
    const applied = await database.query<{ id: string }>("SELECT id FROM drive_schema_migrations");
    expect(applied.rows.map((row) => row.id)).toEqual(driveMigrations.map((migration) => migration.id));
  });
});

describe("audit log", () => {
  it("chains every event to the one before it", async () => {
    await appendAudit(database, {
      actorId: null,
      deviceId: null,
      action: "device.first_seen",
      itemId: null,
      details: { kind: "computer" },
    });
    await appendAudit(database, {
      actorId: null,
      deviceId: null,
      action: "device.refused",
      itemId: null,
      details: { reason: "revoked" },
    });
    const check = await verifyAuditChain(database);
    expect(check.ok).toBe(true);
  });

  it("refuses to change or delete an event, even straight in the database", async () => {
    await expect(database.query("UPDATE audit_events SET action = 'x'")).rejects.toThrow(/append only/);
    await expect(database.query("DELETE FROM audit_events")).rejects.toThrow(/append only/);
    await expect(database.query("TRUNCATE audit_events")).rejects.toThrow(/append only/);
  });
});

describe("device calls", () => {
  it("answers the health check without a signature", async () => {
    const response = await app().request(`${origin}/drive/health`);
    expect(response.status).toBe(200);
  });

  it("knows the person behind a signed computer, from the owner list and not from the call", async () => {
    const response = await app().request(`${origin}/drive/api/me`, {
      headers: signedHeaders("moss-ada", "GET", "/drive/api/me"),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ email: "ada@northwind.example.com" });
    const devices = await database.query<{ id: string }>("SELECT id FROM devices WHERE name = 'moss-ada'");
    expect(devices.rows).toHaveLength(1);
    const audit = await database.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE device_id = 'computer:moss-ada'",
    );
    expect(audit.rows.map((row) => row.action)).toEqual(["device.first_seen"]);
  });

  it("refuses an unsigned call and a replayed one", async () => {
    expect((await app().request(`${origin}/drive/api/me`)).status).toBe(401);
    const headers = signedHeaders("moss-grace", "GET", "/drive/api/me");
    expect((await app().request(`${origin}/drive/api/me`, { headers })).status).toBe(200);
    expect((await app().request(`${origin}/drive/api/me`, { headers })).status).toBe(401);
  });

  it("refuses a call signed with the gateway's identity key or as a service", async () => {
    const asComputer = signDeviceCall({
      key: deriveComputerKey(master, "moss-ada"),
      device: { kind: "computer", name: "moss-ada" },
      method: "GET",
      target: "/drive/api/me",
      body: "",
    });
    const asService = signDeviceCall({
      key: deriveServiceKey(master, "drive"),
      device: { kind: "service", name: "drive" },
      method: "GET",
      target: "/drive/api/me",
      body: "",
    });
    for (const header of [asComputer, asService]) {
      const response = await app().request(`${origin}/drive/api/me`, { headers: { ...deviceHeaders(header) } });
      expect(response.status).toBe(401);
    }
  });

  it("answers unavailable, not signed out, when it cannot ask who owns the computer", async () => {
    const down: ComputerOwners = {
      ownerOf: async () => {
        throw new OwnerLookupUnavailable();
      },
    };
    const response = await app(down).request(`${origin}/drive/api/me`, {
      headers: signedHeaders("moss-ada", "GET", "/drive/api/me"),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
  });

  it("refuses a computer with no known owner", async () => {
    const response = await app().request(`${origin}/drive/api/me`, {
      headers: signedHeaders("moss-nobody", "GET", "/drive/api/me"),
    });
    expect(response.status).toBe(401);
  });

  it("refuses anyone outside the company's domains", async () => {
    const response = await app().request(`${origin}/drive/api/me`, {
      headers: signedHeaders("moss-outsider", "GET", "/drive/api/me"),
    });
    expect(response.status).toBe(403);
    const people = await database.query("SELECT id FROM people WHERE email = 'joe@outside.example'");
    expect(people.rows).toHaveLength(0);
  });

  it("refuses a revoked computer and writes it to the audit log", async () => {
    expect(
      (
        await app().request(`${origin}/drive/api/me`, {
          headers: signedHeaders("moss-revoked", "GET", "/drive/api/me"),
        })
      ).status,
    ).toBe(200);
    await database.query("UPDATE devices SET revoked_at = now() WHERE name = 'moss-revoked'");
    const response = await app().request(`${origin}/drive/api/me`, {
      headers: signedHeaders("moss-revoked", "GET", "/drive/api/me"),
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "device_revoked" });
    const audit = await database.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE device_id = 'computer:moss-revoked' ORDER BY seq",
    );
    expect(audit.rows.map((row) => row.action)).toEqual(["device.first_seen", "device.refused"]);
    expect((await verifyAuditChain(database)).ok).toBe(true);
  });

  it("refuses a person the company turned off", async () => {
    await database.query("UPDATE people SET active = false WHERE email = 'grace@northwind.example.com'");
    const response = await app().request(`${origin}/drive/api/me`, {
      headers: signedHeaders("moss-grace", "GET", "/drive/api/me"),
    });
    expect(response.status).toBe(401);
  });

  it("refuses a body bigger than the limit before checking anything", async () => {
    const body = "x".repeat(1_000_001);
    const response = await app().request(`${origin}/drive/api/me`, {
      method: "POST",
      body,
      headers: signedHeaders("moss-ada", "POST", "/drive/api/me", body),
    });
    expect(response.status).toBe(413);
  });
});
