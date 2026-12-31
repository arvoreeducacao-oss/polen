import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  DriveAppScope,
  driveAppScopeList,
  driveAppScopes,
  maxDriveAppNameLength,
  type DriveAppAuthorizeAnswer,
  type DriveAppAuthorizeParams,
  type DriveAppPerson,
  type DriveAppScope as DriveAppScopeType,
} from "@polen/shared";
import { appendAudit } from "./audit.ts";
import { inAllowedDomain, newDriveId } from "./auth.ts";

export const driveAppAccessSeconds = 15 * 60;
export const driveAppRefreshSeconds = 30 * 24 * 60 * 60;
export const driveAppCodeSeconds = 2 * 60;
const accessPrefix = "pda_";
const refreshPrefix = "pdr_";
const codePrefix = "pdc_";
const clientPrefix = "pdapp_";
const maxRedirectUris = 10;
const unusedClientHours = 24;

export type DriveAppGrant = {
  grantId: string;
  clientId: string;
  clientName: string;
  scopes: DriveAppScopeType[];
  person: { id: string; email: string; name: string | null };
};

export type DriveAppTokens = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
  refresh_token?: string;
};

export type DriveAppTokenError =
  "invalid_request" | "invalid_client" | "invalid_grant" | "unsupported_grant_type" | "invalid_scope";

type Exchange = { ok: false; error: DriveAppTokenError } | { ok: true; tokens: DriveAppTokens };

export class DriveAppFailure extends Error {
  readonly code: DriveAppTokenError | "invalid_redirect_uri" | "invalid_client_metadata";

  constructor(code: DriveAppTokenError | "invalid_redirect_uri" | "invalid_client_metadata") {
    super(code);
    this.code = code;
  }
}

function hashSecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function newSecret(prefix: string): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parsedUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function acceptableRedirectUri(value: string): boolean {
  if (value.length > 2048) return false;
  const url = parsedUrl(value);
  if (!url || url.username !== "" || url.password !== "" || url.hash !== "" || value.includes("#")) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && loopbackHosts.has(url.hostname);
}

export function redirectMatches(registered: string, requested: string): boolean {
  if (registered === requested) return true;
  const known = parsedUrl(registered);
  const asked = parsedUrl(requested);
  if (!known || !asked || known.protocol !== "http:" || asked.protocol !== "http:") return false;
  if (!loopbackHosts.has(known.hostname) || known.hostname !== asked.hostname) return false;
  return known.pathname === asked.pathname && known.search === asked.search;
}

function cleanName(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  const printable = Array.from(text.normalize("NFC"))
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0);
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxDriveAppNameLength);
  return printable.length > 0 ? printable : "MCP client";
}

const RegistrationBody = z
  .object({
    redirect_uris: z.array(z.string()).min(1).max(maxRedirectUris),
    client_name: z.unknown().optional(),
    token_endpoint_auth_method: z.string().optional(),
    grant_types: z.array(z.string()).max(10).optional(),
    response_types: z.array(z.string()).max(10).optional(),
    scope: z.string().max(400).optional(),
  })
  .loose();

const supportedGrants = new Set(["authorization_code", "refresh_token"]);

export async function registerApp(sql: Sql, body: unknown): Promise<Record<string, unknown>> {
  const parsed = RegistrationBody.safeParse(body);
  if (!parsed.success) throw new DriveAppFailure("invalid_client_metadata");
  const value = parsed.data;
  if (!value.redirect_uris.every(acceptableRedirectUri)) throw new DriveAppFailure("invalid_redirect_uri");
  if (value.token_endpoint_auth_method !== undefined && value.token_endpoint_auth_method !== "none") {
    throw new DriveAppFailure("invalid_client_metadata");
  }
  if (value.grant_types && !value.grant_types.every((grant) => supportedGrants.has(grant))) {
    throw new DriveAppFailure("invalid_client_metadata");
  }
  if (value.response_types && !value.response_types.every((type) => type === "code")) {
    throw new DriveAppFailure("invalid_client_metadata");
  }
  const id = `${clientPrefix}${randomBytes(18).toString("base64url")}`;
  const name = cleanName(value.client_name);
  const redirectUris = [...new Set(value.redirect_uris)];
  const issued = await sql.query<{ created_at: Date }>(
    "INSERT INTO app_clients (id, name, redirect_uris) VALUES ($1, $2, $3) RETURNING created_at",
    [id, name, JSON.stringify(redirectUris)],
  );
  const createdAt = issued.rows[0]?.created_at ?? new Date();
  return {
    client_id: id,
    client_id_issued_at: Math.floor(new Date(createdAt).getTime() / 1000),
    client_name: name,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

const ClientRow = z.object({ id: z.string(), name: z.string(), redirect_uris: z.array(z.string()) });

async function clientById(sql: Sql, id: string): Promise<z.infer<typeof ClientRow> | null> {
  const result = await sql.query("SELECT id, name, redirect_uris FROM app_clients WHERE id = $1", [id]);
  return result.rows[0] ? ClientRow.parse(result.rows[0]) : null;
}

function requestedScopes(scope: string | null): DriveAppScopeType[] | null {
  const asked = driveAppScopeList(scope);
  if (asked.length === 0) return [...driveAppScopes];
  const known: DriveAppScopeType[] = [];
  for (const part of asked) {
    const checked = DriveAppScope.safeParse(part);
    if (!checked.success) return null;
    if (!known.includes(checked.data)) known.push(checked.data);
  }
  return known.some((scope) => scope !== "offline_access") ? known : null;
}

function sameResource(resource: string | null, expected: string): boolean {
  if (resource === null) return true;
  return resource.replace(/\/+$/, "") === expected.replace(/\/+$/, "");
}

type Checked =
  | { ok: true; client: z.infer<typeof ClientRow>; scopes: DriveAppScopeType[] }
  | Extract<DriveAppAuthorizeAnswer, { ok: false }>;

async function checkAuthorize(sql: Sql, params: DriveAppAuthorizeParams, resourceUrl: string): Promise<Checked> {
  const client = await clientById(sql, params.clientId);
  if (!client) return { ok: false, error: "invalid_client", redirectable: false };
  if (!client.redirect_uris.some((registered) => redirectMatches(registered, params.redirectUri))) {
    return { ok: false, error: "invalid_redirect_uri", redirectable: false };
  }
  if (params.responseType !== "code") return { ok: false, error: "unsupported_response_type", redirectable: true };
  if (params.codeChallengeMethod !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(params.codeChallenge)) {
    return { ok: false, error: "invalid_request", redirectable: true };
  }
  if (!sameResource(params.resource, resourceUrl)) return { ok: false, error: "invalid_request", redirectable: true };
  const scopes = requestedScopes(params.scope);
  if (!scopes) return { ok: false, error: "invalid_scope", redirectable: true };
  return { ok: true, client, scopes };
}

const PersonRow = z.object({ id: z.string(), active: z.boolean() });

async function admitPerson(
  sql: Sql,
  person: DriveAppPerson,
  allowedDomains: readonly string[],
): Promise<string | null> {
  const email = person.email.toLowerCase();
  if (!inAllowedDomain(email, allowedDomains)) return null;
  const row = PersonRow.parse(
    (
      await sql.query(
        `INSERT INTO people (id, email, name) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET name = COALESCE(EXCLUDED.name, people.name), seen_at = now()
         RETURNING id, active`,
        [newDriveId(), email, person.name],
      )
    ).rows[0],
  );
  return row.active ? row.id : null;
}

export async function authorizeApp(
  sql: Sql,
  input: {
    person: DriveAppPerson;
    params: DriveAppAuthorizeParams;
    decision: "check" | "allow";
    allowedDomains: readonly string[];
    resourceUrl: string;
  },
): Promise<DriveAppAuthorizeAnswer> {
  const checked = await checkAuthorize(sql, input.params, input.resourceUrl);
  if (!checked.ok) return checked;
  const personId = await admitPerson(sql, input.person, input.allowedDomains);
  if (!personId) return { ok: false, error: "access_denied", redirectable: true };
  const summary = { id: checked.client.id, name: checked.client.name };
  if (input.decision === "check") return { ok: true, client: summary, scopes: checked.scopes, code: null };
  const code = newSecret(codePrefix);
  await sql.query(
    `INSERT INTO app_codes (hash, client_id, person_id, redirect_uri, challenge, scopes, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))`,
    [
      hashSecret(code),
      checked.client.id,
      personId,
      input.params.redirectUri,
      input.params.codeChallenge,
      checked.scopes,
      driveAppCodeSeconds,
    ],
  );
  return { ok: true, client: summary, scopes: checked.scopes, code };
}

const CodeRow = z.object({
  client_id: z.string(),
  person_id: z.string(),
  redirect_uri: z.string(),
  challenge: z.string(),
  scopes: z.array(DriveAppScope),
  expired: z.boolean(),
  used_at: z.coerce.date().nullable(),
  grant_id: z.string().nullable(),
});

function challengeOf(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

async function issueTokens(tx: Sql, grantId: string, scopes: readonly DriveAppScopeType[]): Promise<DriveAppTokens> {
  const access = newSecret(accessPrefix);
  await tx.query(
    `INSERT INTO app_tokens (hash, grant_id, kind, expires_at)
     VALUES ($1, $2, 'access', now() + make_interval(secs => $3))`,
    [hashSecret(access), grantId, driveAppAccessSeconds],
  );
  const tokens: DriveAppTokens = {
    access_token: access,
    token_type: "Bearer",
    expires_in: driveAppAccessSeconds,
    scope: scopes.join(" "),
  };
  if (!scopes.includes("offline_access")) return tokens;
  const refresh = newSecret(refreshPrefix);
  await tx.query(
    `INSERT INTO app_tokens (hash, grant_id, kind, expires_at)
     VALUES ($1, $2, 'refresh', now() + make_interval(secs => $3))`,
    [hashSecret(refresh), grantId, driveAppRefreshSeconds],
  );
  return { ...tokens, refresh_token: refresh };
}

async function revokeGrant(tx: Sql, grantId: string): Promise<void> {
  await tx.query("UPDATE app_grants SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1", [grantId]);
  await tx.query("DELETE FROM app_tokens WHERE grant_id = $1", [grantId]);
}

const CodeExchange = z.object({
  grant_type: z.literal("authorization_code"),
  code: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2048),
  client_id: z.string().min(1).max(100),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});

const RefreshExchange = z.object({
  grant_type: z.literal("refresh_token"),
  refresh_token: z.string().min(1).max(200),
  client_id: z.string().min(1).max(100),
  scope: z.string().max(400).optional(),
});

async function exchangeCode(sql: Sql, body: z.infer<typeof CodeExchange>): Promise<DriveAppTokens> {
  const outcome = await sql.transaction(async (tx): Promise<Exchange> => {
    const found = await tx.query(
      `SELECT client_id, person_id, redirect_uri, challenge, scopes, expires_at <= now() AS expired, used_at, grant_id
       FROM app_codes WHERE hash = $1 FOR UPDATE`,
      [hashSecret(body.code)],
    );
    if (!found.rows[0]) return { ok: false, error: "invalid_grant" };
    const code = CodeRow.parse(found.rows[0]);
    if (code.used_at !== null) {
      if (code.grant_id) await revokeGrant(tx, code.grant_id);
      return { ok: false, error: "invalid_grant" };
    }
    if (
      code.expired ||
      code.client_id !== body.client_id ||
      code.redirect_uri !== body.redirect_uri ||
      !sameText(challengeOf(body.code_verifier), code.challenge)
    ) {
      return { ok: false, error: "invalid_grant" };
    }
    const person = await tx.query<{ active: boolean }>("SELECT active FROM people WHERE id = $1", [code.person_id]);
    if (!person.rows[0]?.active) return { ok: false, error: "invalid_grant" };
    const earlier = await tx.query<{ id: string }>(
      "SELECT id FROM app_grants WHERE client_id = $1 AND person_id = $2 AND revoked_at IS NULL",
      [code.client_id, code.person_id],
    );
    for (const row of earlier.rows) await revokeGrant(tx, row.id);
    const grantId = newDriveId();
    await tx.query("INSERT INTO app_grants (id, client_id, person_id, scopes) VALUES ($1, $2, $3, $4)", [
      grantId,
      code.client_id,
      code.person_id,
      code.scopes,
    ]);
    await tx.query("UPDATE app_codes SET used_at = now(), grant_id = $2 WHERE hash = $1", [
      hashSecret(body.code),
      grantId,
    ]);
    const client = await clientById(tx, code.client_id);
    await appendAudit(tx, {
      actorId: code.person_id,
      deviceId: `app:${grantId}`,
      action: "app.authorized",
      itemId: null,
      details: { client: client?.name ?? "", scopes: code.scopes.join(" ") },
    });
    return { ok: true, tokens: await issueTokens(tx, grantId, code.scopes) };
  });
  if (!outcome.ok) throw new DriveAppFailure(outcome.error);
  return outcome.tokens;
}

const RefreshRow = z.object({
  grant_id: z.string(),
  expired: z.boolean(),
  replaced_at: z.coerce.date().nullable(),
  client_id: z.string(),
  person_id: z.string(),
  scopes: z.array(DriveAppScope),
  revoked_at: z.coerce.date().nullable(),
  active: z.boolean(),
});

async function exchangeRefresh(sql: Sql, body: z.infer<typeof RefreshExchange>): Promise<DriveAppTokens> {
  const outcome = await sql.transaction(async (tx): Promise<Exchange> => {
    const found = await tx.query(
      `SELECT t.grant_id, t.expires_at <= now() AS expired, t.replaced_at, g.client_id, g.person_id, g.scopes,
         g.revoked_at, p.active
       FROM app_tokens t JOIN app_grants g ON g.id = t.grant_id JOIN people p ON p.id = g.person_id
       WHERE t.hash = $1 AND t.kind = 'refresh' FOR UPDATE OF t`,
      [hashSecret(body.refresh_token)],
    );
    if (!found.rows[0]) return { ok: false, error: "invalid_grant" };
    const token = RefreshRow.parse(found.rows[0]);
    if (token.client_id !== body.client_id) return { ok: false, error: "invalid_grant" };
    if (token.replaced_at !== null) {
      await revokeGrant(tx, token.grant_id);
      await appendAudit(tx, {
        actorId: token.person_id,
        deviceId: `app:${token.grant_id}`,
        action: "app.refresh_reused",
        itemId: null,
        details: {},
      });
      return { ok: false, error: "invalid_grant" };
    }
    if (token.expired || token.revoked_at !== null || !token.active) return { ok: false, error: "invalid_grant" };
    let scopes = token.scopes;
    if (body.scope !== undefined && body.scope.trim() !== "") {
      const asked = driveAppScopeList(body.scope);
      if (!asked.every((scope) => (token.scopes as string[]).includes(scope)))
        return { ok: false, error: "invalid_scope" };
      scopes = token.scopes.filter((scope) => asked.includes(scope));
    }
    await tx.query("UPDATE app_tokens SET replaced_at = now() WHERE hash = $1", [hashSecret(body.refresh_token)]);
    await tx.query("UPDATE app_grants SET last_used_at = now() WHERE id = $1", [token.grant_id]);
    return {
      ok: true,
      tokens: await issueTokens(tx, token.grant_id, [...new Set([...scopes, "offline_access" as const])]),
    };
  });
  if (!outcome.ok) throw new DriveAppFailure(outcome.error);
  return outcome.tokens;
}

export async function exchangeToken(sql: Sql, body: Record<string, unknown>): Promise<DriveAppTokens> {
  if (body.grant_type === "authorization_code") {
    const parsed = CodeExchange.safeParse(body);
    if (!parsed.success) throw new DriveAppFailure("invalid_request");
    return exchangeCode(sql, parsed.data);
  }
  if (body.grant_type === "refresh_token") {
    const parsed = RefreshExchange.safeParse(body);
    if (!parsed.success) throw new DriveAppFailure("invalid_request");
    return exchangeRefresh(sql, parsed.data);
  }
  if (typeof body.grant_type !== "string") throw new DriveAppFailure("invalid_request");
  throw new DriveAppFailure("unsupported_grant_type");
}

const RevokedRow = z.object({ grant_id: z.string(), kind: z.enum(["access", "refresh"]), person_id: z.string() });

export async function revokeAppToken(sql: Sql, body: Record<string, unknown>): Promise<void> {
  const token = typeof body.token === "string" ? body.token : "";
  if (token.length === 0 || token.length > 200) return;
  await sql.transaction(async (tx) => {
    const found = await tx.query(
      `SELECT t.grant_id, t.kind, g.person_id FROM app_tokens t JOIN app_grants g ON g.id = t.grant_id
       WHERE t.hash = $1`,
      [hashSecret(token)],
    );
    if (!found.rows[0]) return;
    const row = RevokedRow.parse(found.rows[0]);
    if (row.kind === "access") {
      await tx.query("DELETE FROM app_tokens WHERE hash = $1", [hashSecret(token)]);
      return;
    }
    await revokeGrant(tx, row.grant_id);
    await appendAudit(tx, {
      actorId: row.person_id,
      deviceId: `app:${row.grant_id}`,
      action: "app.revoked",
      itemId: null,
      details: {},
    });
  });
}

const BearerRow = z.object({
  grant_id: z.string(),
  client_id: z.string(),
  client_name: z.string(),
  scopes: z.array(DriveAppScope),
  person_id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  stale: z.boolean(),
});

const grantColumns = `g.id AS grant_id, g.client_id, c.name AS client_name, g.scopes, p.id AS person_id, p.email, p.name,
       g.last_used_at < now() - interval '1 minute' AS stale`;

export async function appForBearer(
  sql: Sql,
  token: string,
  allowedDomains: readonly string[],
): Promise<DriveAppGrant | null> {
  if (!token.startsWith(accessPrefix) || token.length > 200) return null;
  const found = await sql.query(
    `SELECT ${grantColumns}
     FROM app_tokens t
     JOIN app_grants g ON g.id = t.grant_id
     JOIN app_clients c ON c.id = g.client_id
     JOIN people p ON p.id = g.person_id
     WHERE t.hash = $1 AND t.kind = 'access' AND t.expires_at > now() AND g.revoked_at IS NULL AND p.active`,
    [hashSecret(token)],
  );
  return liveGrant(sql, found.rows[0], allowedDomains);
}

export async function appForGrant(
  sql: Sql,
  input: { grantId: string; personId: string },
  allowedDomains: readonly string[],
): Promise<DriveAppGrant | null> {
  const found = await sql.query(
    `SELECT ${grantColumns}
     FROM app_grants g
     JOIN app_clients c ON c.id = g.client_id
     JOIN people p ON p.id = g.person_id
     WHERE g.id = $1 AND g.person_id = $2 AND g.revoked_at IS NULL AND p.active`,
    [input.grantId, input.personId],
  );
  return liveGrant(sql, found.rows[0], allowedDomains);
}

async function liveGrant(sql: Sql, found: unknown, allowedDomains: readonly string[]): Promise<DriveAppGrant | null> {
  if (!found) return null;
  const row = BearerRow.parse(found);
  if (!inAllowedDomain(row.email, allowedDomains)) return null;
  if (row.stale) await sql.query("UPDATE app_grants SET last_used_at = now() WHERE id = $1", [row.grant_id]);
  return {
    grantId: row.grant_id,
    clientId: row.client_id,
    clientName: row.client_name,
    scopes: row.scopes,
    person: { id: row.person_id, email: row.email, name: row.name },
  };
}

export async function purgeExpiredAppSecrets(sql: Sql): Promise<void> {
  await sql.query("DELETE FROM app_codes WHERE expires_at < now() - interval '1 day'");
  await sql.query("DELETE FROM app_tokens WHERE expires_at < now() - interval '1 day'");
  await sql.query(
    `DELETE FROM app_clients c WHERE c.created_at < now() - make_interval(hours => $1)
       AND NOT EXISTS (SELECT 1 FROM app_grants g WHERE g.client_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM app_codes k WHERE k.client_id = c.id)`,
    [unusedClientHours],
  );
}
