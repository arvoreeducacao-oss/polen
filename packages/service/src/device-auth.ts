import type { Context, Env, MiddlewareHandler } from "hono";
import { requestTarget } from "@polen/identity";
import {
  deviceHeaderValue,
  ownerComputer,
  type DeviceCallVerifier,
  type DeviceRef,
  type NonceStore,
} from "@polen/identity/device";
import { sqlIdentifier, type Sql } from "./db.ts";
import { OwnerLookupUnavailable, type ComputerOwner, type ComputerOwners } from "./owners.ts";

export type SignedDevice = { device: DeviceRef; owner: ComputerOwner };

export type DeviceAuthDeps<E extends Env> = {
  verifier: DeviceCallVerifier;
  owners: ComputerOwners;
  admit: (c: Context<E>, signed: SignedDevice) => Promise<Response | null>;
};

export function deviceAuth<E extends Env>(deps: DeviceAuthDeps<E>): MiddlewareHandler<E> {
  return async (c, next) => {
    const body = new Uint8Array(await c.req.arrayBuffer());
    const result = await deps.verifier.verify({
      method: c.req.method,
      target: requestTarget(c.req.url),
      body,
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!result.ok) return c.json({ error: "signed_out" }, 401);
    const device = result.claims.device;
    const computer = ownerComputer(device);
    if (computer === null) return c.json({ error: "signed_out" }, 401);
    let owner: ComputerOwner | null;
    try {
      owner = await deps.owners.ownerOf(computer);
    } catch (error) {
      if (error instanceof OwnerLookupUnavailable) return c.json({ error: "unavailable" }, 503);
      throw error;
    }
    if (!owner) return c.json({ error: "signed_out" }, 401);
    const refusal = await deps.admit(c, { device, owner });
    if (refusal) return refusal;
    await next();
  };
}

export function postgresNonceStore(sql: Sql, table = "device_nonces"): NonceStore {
  const name = sqlIdentifier(table);
  let calls = 0;
  return async (nonce, expiresAtSeconds) => {
    calls += 1;
    if (calls % 200 === 0) await sql.query(`DELETE FROM ${name} WHERE expires_at < now() - interval '5 minutes'`);
    const inserted = await sql.query(
      `INSERT INTO ${name} (nonce, expires_at) VALUES ($1, to_timestamp($2)) ON CONFLICT DO NOTHING RETURNING nonce`,
      [nonce, expiresAtSeconds],
    );
    return inserted.rows.length === 1;
  };
}

export function nonceTableStatements(table = "device_nonces"): string[] {
  const name = sqlIdentifier(table);
  return [
    `CREATE TABLE ${name} (
        nonce text PRIMARY KEY,
        expires_at timestamptz NOT NULL
      )`,
    `CREATE INDEX ${sqlIdentifier(`${name}_expires_at`)} ON ${name} (expires_at)`,
  ];
}
