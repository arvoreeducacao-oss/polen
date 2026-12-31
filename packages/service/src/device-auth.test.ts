import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { deriveOrgKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader, signDeviceCall, type NonceStore } from "@polen/identity/device";
import type { Database } from "./db.ts";
import { deviceAuth, nonceTableStatements, postgresNonceStore, type SignedDevice } from "./device-auth.ts";
import { OwnerLookupUnavailable, StaticComputerOwners, type ComputerOwners } from "./owners.ts";
import { openMemoryDatabase } from "./testing.ts";

const master = randomBytes(32);
const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

function memoryNonceStore(): NonceStore {
  const seen = new Set<string>();
  return async (nonce) => {
    if (seen.has(nonce)) return false;
    seen.add(nonce);
    return true;
  };
}

async function postgresNonces(): Promise<NonceStore> {
  const database = openMemoryDatabase();
  databases.push(database);
  for (const statement of nonceTableStatements("org_device_nonces")) await database.query(statement);
  return postgresNonceStore(database, "org_device_nonces");
}

function setup(
  owners: ComputerOwners,
  options: { refuse?: (signed: SignedDevice) => boolean; nonces?: NonceStore } = {},
) {
  const refuse = options.refuse ?? (() => false);
  const admitted: SignedDevice[] = [];
  type TestEnv = { Variables: { who: string } };
  const app = new Hono<TestEnv>();
  app.use(
    "/org/api/*",
    deviceAuth<TestEnv>({
      verifier: new DeviceCallVerifier({
        keyFor: (device) => (device.kind === "computer" ? deriveOrgKey(master, device.name) : null),
        firstUse: options.nonces ?? memoryNonceStore(),
      }),
      owners,
      admit: async (c, signed) => {
        if (refuse(signed)) return c.json({ error: "forbidden" }, 403);
        admitted.push(signed);
        c.set("who", signed.owner.email);
        return null;
      },
    }),
  );
  app.post("/org/api/echo", async (c) => c.json({ who: c.get("who"), body: await c.req.json() }));
  const call = (computer: string, body: string, header?: string) =>
    app.request("http://org.test/org/api/echo", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        [deviceHeader]:
          header ??
          signDeviceCall({
            key: deriveOrgKey(master, computer),
            device: { kind: "computer", name: computer },
            method: "POST",
            target: "/org/api/echo",
            body,
          }),
      },
    });
  return { call, admitted };
}

describe("signed device calls", () => {
  it("lets in a signed call from a computer with an owner, and still hands the body to the route", async () => {
    const { call, admitted } = setup(new StaticComputerOwners(new Map([["moss-ada", "ada@example.com"]])));
    const response = await call("moss-ada", '{"hello":"Northwind"}');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ who: "ada@example.com", body: { hello: "Northwind" } });
    expect(admitted[0]?.device).toEqual({ kind: "computer", name: "moss-ada" });
  });

  it("refuses an unsigned or replayed call, and a computer without an owner", async () => {
    const { call } = setup(new StaticComputerOwners(new Map([["moss-ada", "ada@example.com"]])), {
      nonces: await postgresNonces(),
    });
    expect((await call("moss-ada", "{}", "v1.not.signed")).status).toBe(401);
    const header = signDeviceCall({
      key: deriveOrgKey(master, "moss-ada"),
      device: { kind: "computer", name: "moss-ada" },
      method: "POST",
      target: "/org/api/echo",
      body: "{}",
    });
    expect((await call("moss-ada", "{}", header)).status).toBe(200);
    expect((await call("moss-ada", "{}", header)).status).toBe(401);
    const orphan = await call("moss-gone", "{}");
    expect(orphan.status).toBe(401);
    expect(await orphan.json()).toEqual({ error: "signed_out" });
  });

  it("says unavailable while the gateway cannot answer, and passes the service's own refusal through", async () => {
    const down: ComputerOwners = {
      ownerOf: async () => {
        throw new OwnerLookupUnavailable();
      },
    };
    const unavailable = setup(down);
    expect((await unavailable.call("moss-ada", "{}")).status).toBe(503);

    const refusing = setup(new StaticComputerOwners(new Map([["moss-ada", "ada@example.com"]])), {
      refuse: () => true,
    });
    const refused = await refusing.call("moss-ada", "{}");
    expect(refused.status).toBe(403);
    expect(refusing.admitted).toHaveLength(0);
  });
});
