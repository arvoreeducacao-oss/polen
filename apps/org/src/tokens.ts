import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { companyProxyTokenHours, type CompanyEngine } from "@polen/shared";
import { OrgFailure, newOrgId } from "./directory.ts";

const tokenPrefix = "polenp_";
const legacyTokenPrefix = "mossp_";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type IssuedToken = { id: string; token: string; expiresAt: Date };

export async function issueToken(
  sql: Sql,
  input: {
    personId: string;
    deviceId: string;
    engine: CompanyEngine;
    connectionId: string;
    sessionId: string;
    incognitoId: string | null;
  },
  now: () => number = Date.now,
): Promise<IssuedToken> {
  const id = newOrgId();
  const token = `${tokenPrefix}${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(now() + companyProxyTokenHours * 3_600_000);
  await sql.query(
    `INSERT INTO org_proxy_tokens (id, token_hash, person_id, device_id, engine, connection_id, session_id, incognito_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      hashToken(token),
      input.personId,
      input.deviceId,
      input.engine,
      input.connectionId,
      input.sessionId,
      input.incognitoId,
      expiresAt.toISOString(),
    ],
  );
  return { id, token, expiresAt };
}

export async function revokeToken(sql: Sql, id: string, personId: string, deviceId: string): Promise<void> {
  const result = await sql.query(
    `UPDATE org_proxy_tokens SET revoked_at = COALESCE(revoked_at, now())
     WHERE id = $1 AND person_id = $2 AND device_id = $3 RETURNING id`,
    [id, personId, deviceId],
  );
  if (result.rows.length === 0) throw new OrgFailure("not_found", 404);
}

const LiveToken = z.object({
  id: z.string(),
  person_id: z.string(),
  engine: z.enum(["chat", "claude_code", "codex"]),
  connection_id: z.string(),
  session_id: z.string(),
  incognito_id: z.string().nullable(),
});
export type LiveToken = z.infer<typeof LiveToken>;

export async function liveToken(sql: Sql, token: string): Promise<LiveToken | null> {
  if (!(token.startsWith(tokenPrefix) || token.startsWith(legacyTokenPrefix)) || token.length > 200) return null;
  const result = await sql.query(
    `SELECT t.id, t.person_id, t.engine, t.connection_id, t.session_id, t.incognito_id FROM org_proxy_tokens t
     JOIN org_people p ON p.id = t.person_id
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > now() AND p.active`,
    [hashToken(token)],
  );
  return result.rows[0] ? LiveToken.parse(result.rows[0]) : null;
}
