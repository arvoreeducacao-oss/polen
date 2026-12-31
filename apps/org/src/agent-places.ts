import { createHash, createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  AgentSlackChannelMode,
  AgentWebhookEvent,
  AgentWebhookFormat,
  agentApiKeyPattern,
  agentApiKeyPrefix,
  agentWebhookSignatureHeader,
  agentWebhookTimestampHeader,
  maxAgentApiKeys,
  maxAgentSlackChannels,
  standardWebhookIdHeader,
  standardWebhookSignatureHeader,
  standardWebhookTimestampHeader,
  type AgentApiKey,
  type AgentPlaces,
  type AgentSlackChannel,
  type AgentWebhook,
  type CreatedAgentApiKey,
  type CreatedAgentWebhook,
  type LinkAgentSlackChannelBody,
  type PutAgentWebhookBody,
  type UpdateAgentSlackChannelBody,
} from "@polen/shared";
import { whatsappSummaries } from "./agent-whatsapp.ts";
import { OrgFailure, newOrgId } from "./directory.ts";
import { openSecret, sealSecret } from "./secret-box.ts";
import { ManagedAddressRefused, ManagedServerFailed, assertManagedAddress } from "./managed-mcp.ts";
import type { HostLookup } from "./upstream.ts";

const webhookSecretContext = (agentId: string) => `org_agent_webhook:${agentId}`;
const keyUseGraceMs = 60_000;
const webhookTimeoutMs = 10_000;
const webhookBackoffMs = [1_000, 5_000, 25_000] as const;

function uniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

const ChannelRow = z.object({
  agent_id: z.string(),
  channel_id: z.string(),
  name: z.string().nullable(),
  mode: AgentSlackChannelMode,
  enabled: z.boolean(),
});

function channelView(row: z.infer<typeof ChannelRow>): AgentSlackChannel {
  return { channelId: row.channel_id, name: row.name, mode: row.mode, enabled: row.enabled };
}

export async function listSlackChannels(sql: Sql, agentId: string): Promise<AgentSlackChannel[]> {
  const result = await sql.query(
    "SELECT agent_id, channel_id, name, mode, enabled FROM org_agent_slack_channels WHERE agent_id = $1 ORDER BY created_at, channel_id",
    [agentId],
  );
  return result.rows.map((row) => channelView(ChannelRow.parse(row)));
}

export async function linkSlackChannel(
  sql: Sql,
  agentId: string,
  input: LinkAgentSlackChannelBody,
  name: string | null,
): Promise<{ channel: AgentSlackChannel; created: boolean }> {
  return sql.transaction(async (tx) => {
    const known = await tx.query<{ agent_id: string }>(
      "SELECT agent_id FROM org_agent_slack_channels WHERE channel_id = $1 FOR UPDATE",
      [input.channelId],
    );
    const owner = known.rows[0]?.agent_id;
    if (owner !== undefined && owner !== agentId) throw new OrgFailure("channel_taken", 409);
    if (owner === undefined) {
      const count = await tx.query<{ total: string | number }>(
        "SELECT count(*) AS total FROM org_agent_slack_channels WHERE agent_id = $1",
        [agentId],
      );
      if (Number(count.rows[0]?.total ?? 0) >= maxAgentSlackChannels) throw new OrgFailure("conflict", 409);
    }
    try {
      const written = await tx.query(
        `INSERT INTO org_agent_slack_channels (agent_id, channel_id, name, mode, enabled)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (channel_id) DO UPDATE SET mode = EXCLUDED.mode, enabled = EXCLUDED.enabled,
           name = COALESCE(EXCLUDED.name, org_agent_slack_channels.name)
         RETURNING agent_id, channel_id, name, mode, enabled`,
        [agentId, input.channelId, name, input.mode, input.enabled],
      );
      return { channel: channelView(ChannelRow.parse(written.rows[0])), created: owner === undefined };
    } catch (error) {
      if (uniqueViolation(error)) throw new OrgFailure("channel_taken", 409);
      throw error;
    }
  });
}

export async function updateSlackChannel(
  sql: Sql,
  agentId: string,
  channelId: string,
  change: UpdateAgentSlackChannelBody,
): Promise<AgentSlackChannel> {
  const result = await sql.query(
    `UPDATE org_agent_slack_channels SET mode = COALESCE($3, mode), enabled = COALESCE($4, enabled)
     WHERE agent_id = $1 AND channel_id = $2
     RETURNING agent_id, channel_id, name, mode, enabled`,
    [agentId, channelId, change.mode ?? null, change.enabled ?? null],
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return channelView(ChannelRow.parse(result.rows[0]));
}

export async function setSlackChannelName(sql: Sql, channelId: string, name: string | null): Promise<void> {
  if (name === null) return;
  await sql.query("UPDATE org_agent_slack_channels SET name = $2 WHERE channel_id = $1", [channelId, name]);
}

export async function unlinkSlackChannel(sql: Sql, agentId: string, channelId: string): Promise<AgentSlackChannel> {
  const result = await sql.query(
    `DELETE FROM org_agent_slack_channels WHERE agent_id = $1 AND channel_id = $2
     RETURNING agent_id, channel_id, name, mode, enabled`,
    [agentId, channelId],
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return channelView(ChannelRow.parse(result.rows[0]));
}

export type DirectChannel = { agentId: string; mode: z.infer<typeof AgentSlackChannelMode> };

export async function agentForSlackChannel(sql: Sql, channelId: string): Promise<DirectChannel | null> {
  const result = await sql.query<{ agent_id: string; mode: string }>(
    "SELECT agent_id, mode FROM org_agent_slack_channels WHERE channel_id = $1 AND enabled",
    [channelId],
  );
  const row = result.rows[0];
  return row ? { agentId: row.agent_id, mode: AgentSlackChannelMode.parse(row.mode) } : null;
}

export async function channelBelongsToAgent(sql: Sql, channelId: string): Promise<boolean> {
  const result = await sql.query("SELECT 1 FROM org_agent_slack_channels WHERE channel_id = $1", [channelId]);
  return result.rows.length > 0;
}

const KeyRow = z.object({
  id: z.string(),
  agent_id: z.string(),
  name: z.string(),
  prefix: z.string(),
  created_by: z.string().nullable(),
  created_at: z.coerce.date(),
  last_used_at: z.coerce.date().nullable(),
  revoked_at: z.coerce.date().nullable(),
});

const keyColumns = "id, agent_id, name, prefix, created_by, created_at, last_used_at, revoked_at";

function keyView(row: z.infer<typeof KeyRow>): AgentApiKey {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
  };
}

export function hashAgentApiKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function listAgentApiKeys(sql: Sql, agentId: string): Promise<AgentApiKey[]> {
  const result = await sql.query(
    `SELECT ${keyColumns} FROM org_agent_api_keys WHERE agent_id = $1 ORDER BY created_at`,
    [agentId],
  );
  return result.rows.map((row) => keyView(KeyRow.parse(row)));
}

export async function createAgentApiKey(
  sql: Sql,
  agentId: string,
  input: { name: string; createdBy: string },
): Promise<CreatedAgentApiKey> {
  const token = `${agentApiKeyPrefix}${randomBytes(32).toString("base64url")}`;
  const row = await sql.transaction(async (tx) => {
    const live = await tx.query<{ total: string | number }>(
      "SELECT count(*) AS total FROM org_agent_api_keys WHERE agent_id = $1 AND revoked_at IS NULL",
      [agentId],
    );
    if (Number(live.rows[0]?.total ?? 0) >= maxAgentApiKeys) throw new OrgFailure("key_limit", 409);
    const inserted = await tx.query(
      `INSERT INTO org_agent_api_keys (id, agent_id, name, hash, prefix, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${keyColumns}`,
      [newOrgId(), agentId, input.name, hashAgentApiKey(token), token.slice(0, 8), input.createdBy],
    );
    return KeyRow.parse(inserted.rows[0]);
  });
  return { ...keyView(row), token };
}

export async function revokeAgentApiKey(sql: Sql, agentId: string, keyId: string, now: Date): Promise<AgentApiKey> {
  const result = await sql.query(
    `UPDATE org_agent_api_keys SET revoked_at = COALESCE(revoked_at, $3)
     WHERE agent_id = $1 AND id = $2 RETURNING ${keyColumns}`,
    [agentId, keyId, now.toISOString()],
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  return keyView(KeyRow.parse(result.rows[0]));
}

export type AuthenticatedKey = { keyId: string; agentId: string };

export async function authenticateAgentApiKey(sql: Sql, token: string, now: Date): Promise<AuthenticatedKey | null> {
  if (!agentApiKeyPattern.test(token)) return null;
  const result = await sql.query(
    `SELECT ${keyColumns} FROM org_agent_api_keys WHERE hash = $1 AND revoked_at IS NULL`,
    [hashAgentApiKey(token)],
  );
  if (!result.rows[0]) return null;
  const row = KeyRow.parse(result.rows[0]);
  if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > keyUseGraceMs) {
    await sql.query("UPDATE org_agent_api_keys SET last_used_at = $2 WHERE id = $1", [row.id, now.toISOString()]);
  }
  return { keyId: row.id, agentId: row.agent_id };
}

const WebhookRow = z.object({
  agent_id: z.string(),
  url: z.string(),
  events: z.array(AgentWebhookEvent),
  format: AgentWebhookFormat,
  has_secret: z.boolean(),
  last_delivery_at: z.coerce.date().nullable(),
  last_status: z.string().nullable(),
});

const webhookColumns =
  "agent_id, url, events, format, secret_ciphertext IS NOT NULL AS has_secret, last_delivery_at, last_status";

function webhookView(row: z.infer<typeof WebhookRow>): AgentWebhook {
  return {
    url: row.url,
    events: row.events,
    format: row.format,
    hasSecret: row.has_secret,
    lastDeliveryAt: row.last_delivery_at?.toISOString() ?? null,
    lastStatus: row.last_status,
  };
}

export async function readAgentWebhook(sql: Sql, agentId: string): Promise<AgentWebhook | null> {
  const result = await sql.query(`SELECT ${webhookColumns} FROM org_agent_webhooks WHERE agent_id = $1`, [agentId]);
  return result.rows[0] ? webhookView(WebhookRow.parse(result.rows[0])) : null;
}

function loopbackHost(host: string): boolean {
  const bare = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (bare === "localhost" || bare.endsWith(".localhost")) return true;
  if (isIP(bare) === 4) return bare.startsWith("127.") || bare === "0.0.0.0";
  return isIP(bare) === 6 && (bare === "::1" || bare === "::");
}

function clusterHost(host: string): boolean {
  const bare = host.toLowerCase();
  return bare.endsWith(".svc") || bare.endsWith(".svc.cluster.local");
}

export async function assertWebhookAddress(url: string, lookup: HostLookup): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new OrgFailure("invalid", 400);
  }
  if (loopbackHost(parsed.hostname)) throw new OrgFailure("invalid", 400);
  if (parsed.protocol !== "https:" && !clusterHost(parsed.hostname)) throw new OrgFailure("invalid", 400);
  try {
    await assertManagedAddress(url, lookup);
  } catch (error) {
    if (error instanceof ManagedAddressRefused || error instanceof ManagedServerFailed) {
      throw new OrgFailure("invalid", 400);
    }
    throw error;
  }
}

export async function putAgentWebhook(
  sql: Sql,
  secretKey: Buffer,
  agentId: string,
  input: PutAgentWebhookBody,
): Promise<{ webhook: CreatedAgentWebhook; replaced: boolean }> {
  const before = await sql.query<{ format: string }>("SELECT format FROM org_agent_webhooks WHERE agent_id = $1", [
    agentId,
  ]);
  const known = before.rows[0] ? AgentWebhookFormat.parse(before.rows[0].format) : null;
  const format = input.format ?? known ?? "standard";
  const secret =
    format === "standard"
      ? `whsec_${randomBytes(32).toString("base64")}`
      : `whsec_${randomBytes(32).toString("base64url")}`;
  const sealed = sealSecret(secretKey, webhookSecretContext(agentId), secret);
  const result = await sql.query(
    `INSERT INTO org_agent_webhooks (agent_id, url, secret_ciphertext, secret_nonce, events, format)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (agent_id) DO UPDATE SET url = EXCLUDED.url, secret_ciphertext = EXCLUDED.secret_ciphertext,
       secret_nonce = EXCLUDED.secret_nonce, events = EXCLUDED.events, format = EXCLUDED.format,
       last_delivery_at = NULL, last_status = NULL, updated_at = now()
     RETURNING ${webhookColumns}`,
    [agentId, input.url, sealed.ciphertext, sealed.nonce, input.events, format],
  );
  return { webhook: { ...webhookView(WebhookRow.parse(result.rows[0])), secret }, replaced: before.rows.length > 0 };
}

export async function deleteAgentWebhook(sql: Sql, agentId: string): Promise<void> {
  const result = await sql.query("DELETE FROM org_agent_webhooks WHERE agent_id = $1 RETURNING agent_id", [agentId]);
  if (result.rows.length === 0) throw new OrgFailure("not_found", 404);
}

const WebhookSecretRow = z.object({
  url: z.string(),
  events: z.array(AgentWebhookEvent),
  format: AgentWebhookFormat,
  secret_ciphertext: z.instanceof(Uint8Array),
  secret_nonce: z.instanceof(Uint8Array),
});

export type WebhookTarget = {
  url: string;
  events: readonly z.infer<typeof AgentWebhookEvent>[];
  format: AgentWebhookFormat;
  secret: string;
};

export async function readWebhookTarget(sql: Sql, secretKey: Buffer, agentId: string): Promise<WebhookTarget | null> {
  const result = await sql.query(
    "SELECT url, events, format, secret_ciphertext, secret_nonce FROM org_agent_webhooks WHERE agent_id = $1",
    [agentId],
  );
  if (!result.rows[0]) return null;
  const row = WebhookSecretRow.parse(result.rows[0]);
  return {
    url: row.url,
    events: row.events,
    format: row.format,
    secret: openSecret(secretKey, webhookSecretContext(agentId), {
      ciphertext: Buffer.from(row.secret_ciphertext),
      nonce: Buffer.from(row.secret_nonce),
    }),
  };
}

export function signWebhookBody(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export function signStandardWebhook(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret, "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

export type WebhookDelivery = { delivered: boolean; status: string };

export type WebhookMessage = { id: string; payload: unknown };

function signedHeaders(target: WebhookTarget, id: string, timestamp: string, body: string): Record<string, string> {
  if (target.format === "polen") {
    return {
      [agentWebhookSignatureHeader]: signWebhookBody(target.secret, timestamp, body),
      [agentWebhookTimestampHeader]: timestamp,
    };
  }
  return {
    [standardWebhookIdHeader]: id,
    [standardWebhookTimestampHeader]: timestamp,
    [standardWebhookSignatureHeader]: signStandardWebhook(target.secret, id, timestamp, body),
  };
}

export type WebhookSender = {
  fetch: typeof fetch;
  lookup: HostLookup;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

async function postOnce(
  sender: WebhookSender,
  target: WebhookTarget,
  id: string,
  body: string,
): Promise<WebhookDelivery> {
  try {
    await assertWebhookAddress(target.url, sender.lookup);
  } catch {
    return { delivered: false, status: "refused" };
  }
  const timestamp = String(Math.floor(sender.now() / 1000));
  try {
    const response = await sender.fetch(target.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedHeaders(target, id, timestamp, body) },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(webhookTimeoutMs),
    });
    await response.body?.cancel().catch(() => undefined);
    return { delivered: response.status >= 200 && response.status < 300, status: String(response.status) };
  } catch {
    return { delivered: false, status: "unreachable" };
  }
}

export async function sendWebhook(
  sender: WebhookSender,
  target: WebhookTarget,
  message: WebhookMessage,
  tries: number = webhookBackoffMs.length,
): Promise<WebhookDelivery> {
  const body = JSON.stringify(message.payload);
  let last: WebhookDelivery = { delivered: false, status: "unreachable" };
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0)
      await sender.sleep(webhookBackoffMs[attempt - 1] ?? webhookBackoffMs[webhookBackoffMs.length - 1]!);
    last = await postOnce(sender, target, message.id, body);
    if (last.delivered || last.status === "refused") return last;
  }
  return last;
}

export async function recordWebhookDelivery(
  sql: Sql,
  agentId: string,
  delivery: WebhookDelivery,
  at: Date,
): Promise<void> {
  await sql.query("UPDATE org_agent_webhooks SET last_delivery_at = $2, last_status = $3 WHERE agent_id = $1", [
    agentId,
    at.toISOString(),
    delivery.status,
  ]);
}

export async function placesOf(sql: Sql, agentIds: readonly string[]): Promise<Map<string, AgentPlaces>> {
  const places = new Map<string, AgentPlaces>();
  if (agentIds.length === 0) return places;
  const ids = [...agentIds];
  const [channels, keys, webhooks, whatsapp] = await Promise.all([
    sql.query(
      `SELECT agent_id, channel_id, name, mode, enabled FROM org_agent_slack_channels
       WHERE agent_id = ANY($1) ORDER BY created_at, channel_id`,
      [ids],
    ),
    sql.query<{ agent_id: string; total: string | number }>(
      `SELECT agent_id, count(*) AS total FROM org_agent_api_keys
       WHERE agent_id = ANY($1) AND revoked_at IS NULL GROUP BY agent_id`,
      [ids],
    ),
    sql.query(`SELECT ${webhookColumns} FROM org_agent_webhooks WHERE agent_id = ANY($1)`, [ids]),
    whatsappSummaries(sql, ids),
  ]);
  for (const id of ids)
    places.set(id, { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: whatsapp.get(id) ?? null });
  for (const raw of channels.rows) {
    const row = ChannelRow.parse(raw);
    places.get(row.agent_id)?.slackChannels.push(channelView(row));
  }
  for (const row of keys.rows) {
    const place = places.get(row.agent_id);
    if (place) place.api.keys = Number(row.total);
  }
  for (const raw of webhooks.rows) {
    const row = WebhookRow.parse(raw);
    const place = places.get(row.agent_id);
    if (place) {
      place.webhook = {
        url: row.url,
        lastStatus: row.last_status,
        lastDeliveryAt: row.last_delivery_at?.toISOString() ?? null,
      };
    }
  }
  return places;
}
