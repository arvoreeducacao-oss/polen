import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DriveConfigError, loadDriveConfig, takeDriveMasterKey, takeDriveOrgKey } from "./config.ts";

const base = {
  POLEN_DRIVE_DATABASE_URL: "postgres://drive@db.internal:5432/drive",
  POLEN_ALLOWED_DOMAINS: "northwind.example.com",
  POLEN_DRIVE_GATEWAY_URL: "http://moss-gateway.moss.svc:80/",
  POLEN_DRIVE_BLOB_BUCKET: "northwind-drive",
};

describe("loadDriveConfig", () => {
  it("reads the database, the company's domains and where the gateway is", () => {
    const config = loadDriveConfig(base);
    expect(config.port).toBe(8090);
    expect(config.allowedDomains).toEqual(["northwind.example.com"]);
    expect(config.gatewayUrl).toBe("http://moss-gateway.moss.svc");
  });

  it("signs in to the database with RDS IAM only when asked", () => {
    expect(loadDriveConfig(base).databaseIamAuth).toBe(false);
    expect(loadDriveConfig({ ...base, POLEN_DRIVE_DATABASE_IAM_AUTH: "true" }).databaseIamAuth).toBe(true);
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_DATABASE_IAM_AUTH: "yes" })).toThrow(DriveConfigError);
  });

  it("refuses a missing database, a bad domain or a missing or odd gateway address", () => {
    const { POLEN_DRIVE_GATEWAY_URL: _gateway, ...withoutGateway } = base;
    expect(() => loadDriveConfig({ POLEN_ALLOWED_DOMAINS: "northwind.example.com" })).toThrow(DriveConfigError);
    expect(() => loadDriveConfig({ ...base, POLEN_ALLOWED_DOMAINS: "not a domain" })).toThrow(DriveConfigError);
    expect(() => loadDriveConfig(withoutGateway)).toThrow(DriveConfigError);
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_GATEWAY_URL: "file:///etc/passwd" })).toThrow(DriveConfigError);
  });

  it("takes the company agents' domain only when it is not one of the people's domains", () => {
    expect(loadDriveConfig(base).agentsDomain).toBeNull();
    expect(loadDriveConfig({ ...base, POLEN_DRIVE_AGENTS_DOMAIN: "Agents.Northwind.example.com" }).agentsDomain).toBe(
      "agents.northwind.example.com",
    );
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_AGENTS_DOMAIN: "northwind.example.com" })).toThrow(
      DriveConfigError,
    );
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_AGENTS_DOMAIN: "not a domain" })).toThrow(DriveConfigError);
  });

  it("stores blobs in exactly one place, a bucket or a folder", () => {
    expect(loadDriveConfig({ ...base, POLEN_DRIVE_BLOB_PREFIX: "acme/" }).blobs).toEqual({
      kind: "s3",
      bucket: "northwind-drive",
      prefix: "acme/",
      endpoint: null,
      region: null,
    });
    const { POLEN_DRIVE_BLOB_BUCKET: _bucket, ...withoutBucket } = base;
    expect(loadDriveConfig({ ...withoutBucket, POLEN_DRIVE_BLOB_DIR: "/var/lib/moss-drive" }).blobs).toEqual({
      kind: "directory",
      path: "/var/lib/moss-drive",
    });
    expect(() => loadDriveConfig(withoutBucket)).toThrow(DriveConfigError);
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_BLOB_DIR: "/var/lib/moss-drive" })).toThrow(DriveConfigError);
    expect(() => loadDriveConfig({ ...withoutBucket, POLEN_DRIVE_BLOB_DIR: "relative/blobs" })).toThrow(
      DriveConfigError,
    );
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_BLOB_PREFIX: "../escape/" })).toThrow(DriveConfigError);
  });
});

describe("takeDriveMasterKey", () => {
  it("reads the key and removes it from the environment", () => {
    const env: NodeJS.ProcessEnv = { POLEN_DRIVE_MASTER_KEY: randomBytes(32).toString("base64") };
    expect(takeDriveMasterKey(env)).toHaveLength(32);
    expect(env.POLEN_DRIVE_MASTER_KEY).toBeUndefined();
  });

  it("refuses a missing or short key, and never reads the gateway's identity master key", () => {
    expect(() => takeDriveMasterKey({})).toThrow(DriveConfigError);
    expect(() => takeDriveMasterKey({ POLEN_DRIVE_MASTER_KEY: randomBytes(8).toString("base64") })).toThrow(
      DriveConfigError,
    );
    expect(() => takeDriveMasterKey({ POLEN_IDENTITY_MASTER_KEY: randomBytes(32).toString("base64") })).toThrow(
      DriveConfigError,
    );
  });
});

describe("the organization service settings", () => {
  it("reads the organization service address as an origin, and leaves it off by default", () => {
    expect(loadDriveConfig(base).orgUrl).toBeNull();
    expect(loadDriveConfig({ ...base, POLEN_DRIVE_ORG_URL: "http://moss-org.moss.svc:8100/org" }).orgUrl).toBe(
      "http://moss-org.moss.svc:8100",
    );
    expect(() => loadDriveConfig({ ...base, POLEN_DRIVE_ORG_URL: "file:///etc/passwd" })).toThrow(DriveConfigError);
  });

  it("takes the organization key out of the environment, and wants the address and the key together", () => {
    const env: NodeJS.ProcessEnv = { POLEN_DRIVE_ORG_KEY: randomBytes(32).toString("base64") };
    expect(takeDriveOrgKey("http://moss-org.moss.svc:8100", env)).toHaveLength(32);
    expect(env.POLEN_DRIVE_ORG_KEY).toBeUndefined();
    expect(takeDriveOrgKey(null, {})).toBeNull();
    expect(() => takeDriveOrgKey("http://moss-org.moss.svc:8100", {})).toThrow(DriveConfigError);
    expect(() => takeDriveOrgKey(null, { POLEN_DRIVE_ORG_KEY: randomBytes(32).toString("base64") })).toThrow(
      DriveConfigError,
    );
    expect(() =>
      takeDriveOrgKey("http://moss-org.moss.svc:8100", { POLEN_DRIVE_ORG_KEY: randomBytes(8).toString("base64") }),
    ).toThrow(DriveConfigError);
  });
});
