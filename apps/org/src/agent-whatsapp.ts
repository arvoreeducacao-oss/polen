import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  AgentWhatsappPhoneNumberId,
  AgentWhatsappSender,
  agentWhatsappSignaturePattern,
  agentWhatsappWebhookPath,
  maxSlackRequestChars,
  type AgentWhatsapp,
  type AgentWhatsappSummary,
  type PutAgentWhatsappBody,
} from "@polen/shared";
import { OrgFailure } from "./directory.ts";
import { openSecret, sealSecret } from "./secret-box.ts";

export const defaultGraphBaseUrl = "https://graph.facebook.com/v21.0";
export const whatsappMessageLimit = 4096;

const whatsappMessagesPerMinute = 10;
const graphTimeoutMs = 15_000;
const unsupportedTypes: ReadonlySet<string> = new Set([
  "image",
  "audio",
  "video",
  "document",
  "sticker",
  "location",
  "contacts",
]);

const accessTokenContext = (agentId: string) => `org_agent_whatsapp_token:${agentId}`;
const appSecretContext = (agentId: string) => `org_agent_whatsapp_secret:${agentId}`;

export function whatsappThreadKey(agentId: string, sender: string): string {
  return `agent:${agentId}:wa:${sender}`;
}

export function lastFour(sender: string): string {
  return sender.slice(-4);
}

function uniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

const Row = z.object({
  agent_id: z.string(),
  phone_number_id: z.string(),
  display_phone: z.string(),
  allowed_senders: z.array(z.string()),
  anyone: z.boolean(),
  enabled: z.boolean(),
  verify_token: z.string(),
  last_inbound_at: z.coerce.date().nullable(),
  last_error: z.string().nullable(),
});
type Row = z.infer<typeof Row>;

const columns =
  "agent_id, phone_number_id, display_phone, allowed_senders, anyone, enabled, verify_token, last_inbound_at, last_error";

const SealedRow = Row.extend({
  access_token_ciphertext: z.instanceof(Uint8Array),
  access_token_nonce: z.instanceof(Uint8Array),
  app_secret_ciphertext: z.instanceof(Uint8Array),
  app_secret_nonce: z.instanceof(Uint8Array),
});

const sealedColumns = `${columns}, access_token_ciphertext, access_token_nonce, app_secret_ciphertext, app_secret_nonce`;

export function whatsappWebhookUrl(publicUrl: string | null): string | null {
  return publicUrl ? `${publicUrl}${agentWhatsappWebhookPath}` : null;
}

function view(row: Row, publicUrl: string | null): AgentWhatsapp {
  return {
    phoneNumberId: AgentWhatsappPhoneNumberId.parse(row.phone_number_id),
    displayPhone: row.display_phone,
    hasAccessToken: true,
    hasAppSecret: true,
    allowedSenders: row.allowed_senders.flatMap((sender) => {
      const parsed = AgentWhatsappSender.safeParse(sender);
      return parsed.success ? [parsed.data] : [];
    }),
    anyone: row.anyone,
    enabled: row.enabled,
    lastInboundAt: row.last_inbound_at?.toISOString() ?? null,
    lastError: row.last_error,
    webhookUrl: whatsappWebhookUrl(publicUrl),
    verifyToken: row.verify_token,
  };
}

export async function readAgentWhatsapp(
  sql: Sql,
  agentId: string,
  publicUrl: string | null,
): Promise<AgentWhatsapp | null> {
  const result = await sql.query(`SELECT ${columns} FROM org_agent_whatsapp WHERE agent_id = $1`, [agentId]);
  return result.rows[0] ? view(Row.parse(result.rows[0]), publicUrl) : null;
}

export async function putAgentWhatsapp(
  sql: Sql,
  secretKey: Buffer,
  agentId: string,
  input: PutAgentWhatsappBody,
  publicUrl: string | null,
): Promise<{ whatsapp: AgentWhatsapp; created: boolean }> {
  try {
    return await sql.transaction(async (tx) => {
      const before = await tx.query("SELECT 1 FROM org_agent_whatsapp WHERE agent_id = $1 FOR UPDATE", [agentId]);
      const created = before.rows.length === 0;
      const token = input.accessToken ? sealSecret(secretKey, accessTokenContext(agentId), input.accessToken) : null;
      const secret = input.appSecret ? sealSecret(secretKey, appSecretContext(agentId), input.appSecret) : null;
      if (created) {
        if (!token || !secret) throw new OrgFailure("invalid", 400);
        const inserted = await tx.query(
          `INSERT INTO org_agent_whatsapp (agent_id, phone_number_id, display_phone, access_token_ciphertext,
             access_token_nonce, app_secret_ciphertext, app_secret_nonce, verify_token, allowed_senders, anyone, enabled)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING ${columns}`,
          [
            agentId,
            input.phoneNumberId,
            input.displayPhone,
            token.ciphertext,
            token.nonce,
            secret.ciphertext,
            secret.nonce,
            `wvt_${randomBytes(24).toString("base64url")}`,
            input.allowedSenders,
            input.anyone,
            input.enabled,
          ],
        );
        return { whatsapp: view(Row.parse(inserted.rows[0]), publicUrl), created };
      }
      const updated = await tx.query(
        `UPDATE org_agent_whatsapp SET phone_number_id = $2, display_phone = $3,
           access_token_ciphertext = COALESCE($4, access_token_ciphertext),
           access_token_nonce = COALESCE($5, access_token_nonce),
           app_secret_ciphertext = COALESCE($6, app_secret_ciphertext),
           app_secret_nonce = COALESCE($7, app_secret_nonce),
           allowed_senders = $8, anyone = $9, enabled = $10,
           last_error = CASE WHEN $4::bytea IS NOT NULL OR phone_number_id <> $2 THEN NULL ELSE last_error END,
           updated_at = now()
         WHERE agent_id = $1
         RETURNING ${columns}`,
        [
          agentId,
          input.phoneNumberId,
          input.displayPhone,
          token?.ciphertext ?? null,
          token?.nonce ?? null,
          secret?.ciphertext ?? null,
          secret?.nonce ?? null,
          input.allowedSenders,
          input.anyone,
          input.enabled,
        ],
      );
      return { whatsapp: view(Row.parse(updated.rows[0]), publicUrl), created };
    });
  } catch (error) {
    if (uniqueViolation(error)) throw new OrgFailure("channel_taken", 409);
    throw error;
  }
}

export async function deleteAgentWhatsapp(sql: Sql, agentId: string): Promise<void> {
  const result = await sql.query("DELETE FROM org_agent_whatsapp WHERE agent_id = $1 RETURNING agent_id", [agentId]);
  if (result.rows.length === 0) throw new OrgFailure("not_found", 404);
}

export async function whatsappSummaries(
  sql: Sql,
  agentIds: readonly string[],
): Promise<Map<string, AgentWhatsappSummary>> {
  const summaries = new Map<string, AgentWhatsappSummary>();
  if (agentIds.length === 0) return summaries;
  const result = await sql.query(`SELECT ${columns} FROM org_agent_whatsapp WHERE agent_id = ANY($1)`, [[...agentIds]]);
  for (const raw of result.rows) {
    const row = Row.parse(raw);
    summaries.set(row.agent_id, {
      displayPhone: row.display_phone,
      enabled: row.enabled,
      anyone: row.anyone,
      allowedSenders: row.allowed_senders.length,
      lastInboundAt: row.last_inbound_at?.toISOString() ?? null,
      lastError: row.last_error,
    });
  }
  return summaries;
}

export type WhatsappPlace = {
  agentId: string;
  phoneNumberId: string;
  allowedSenders: readonly string[];
  anyone: boolean;
  enabled: boolean;
  accessToken: string;
  appSecret: string;
};

function openPlace(secretKey: Buffer, raw: unknown): WhatsappPlace {
  const row = SealedRow.parse(raw);
  return {
    agentId: row.agent_id,
    phoneNumberId: row.phone_number_id,
    allowedSenders: row.allowed_senders,
    anyone: row.anyone,
    enabled: row.enabled,
    accessToken: openSecret(secretKey, accessTokenContext(row.agent_id), {
      ciphertext: Buffer.from(row.access_token_ciphertext),
      nonce: Buffer.from(row.access_token_nonce),
    }),
    appSecret: openSecret(secretKey, appSecretContext(row.agent_id), {
      ciphertext: Buffer.from(row.app_secret_ciphertext),
      nonce: Buffer.from(row.app_secret_nonce),
    }),
  };
}

export async function whatsappPlaceOfAgent(
  sql: Sql,
  secretKey: Buffer,
  agentId: string,
): Promise<WhatsappPlace | null> {
  const result = await sql.query(`SELECT ${sealedColumns} FROM org_agent_whatsapp WHERE agent_id = $1`, [agentId]);
  return result.rows[0] ? openPlace(secretKey, result.rows[0]) : null;
}

export async function whatsappPlaceOfNumber(
  sql: Sql,
  secretKey: Buffer,
  phoneNumberId: string,
): Promise<WhatsappPlace | null> {
  const result = await sql.query(`SELECT ${sealedColumns} FROM org_agent_whatsapp WHERE phone_number_id = $1`, [
    phoneNumberId,
  ]);
  return result.rows[0] ? openPlace(secretKey, result.rows[0]) : null;
}

export async function whatsappVerifyTokenKnown(sql: Sql, token: string): Promise<boolean> {
  const result = await sql.query("SELECT 1 FROM org_agent_whatsapp WHERE verify_token = $1", [token]);
  return result.rows.length > 0;
}

export function senderAllowed(place: Pick<WhatsappPlace, "anyone" | "allowedSenders">, sender: string): boolean {
  return place.anyone || place.allowedSenders.includes(sender);
}

export function verifyWhatsappSignature(appSecret: string, rawBody: Buffer, header: string | null): boolean {
  if (header === null || !agentWhatsappSignaturePattern.test(header)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const WhatsappMessage = z.object({
  from: z.string().max(40),
  id: z.string().min(1).max(200),
  type: z.string().max(40),
  text: z.object({ body: z.string() }).optional(),
});

const WhatsappChange = z.object({
  field: z.string().optional(),
  value: z.object({
    metadata: z.object({ phone_number_id: z.string().max(40) }),
    messages: z.array(WhatsappMessage).max(100).optional(),
  }),
});

export const WhatsappPayload = z.object({
  object: z.string().optional(),
  entry: z
    .array(z.object({ changes: z.array(WhatsappChange).max(100).optional() }))
    .max(100)
    .optional(),
});

export type InboundWhatsapp = {
  phoneNumberId: string;
  sender: string;
  messageId: string;
  text: string;
  unsupported: string | null;
};

export function phoneNumberIdsOf(payload: z.infer<typeof WhatsappPayload>): string[] {
  const ids = (payload.entry ?? []).flatMap((entry) =>
    (entry.changes ?? []).map((change) => change.value.metadata.phone_number_id),
  );
  return [...new Set(ids)].filter((id) => AgentWhatsappPhoneNumberId.safeParse(id).success);
}

export function inboundMessagesOf(
  payload: z.infer<typeof WhatsappPayload>,
  verifiedNumbers: ReadonlySet<string>,
): InboundWhatsapp[] {
  const found: InboundWhatsapp[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== undefined && change.field !== "messages") continue;
      const phoneNumberId = change.value.metadata.phone_number_id;
      if (!verifiedNumbers.has(phoneNumberId)) continue;
      for (const message of change.value.messages ?? []) {
        const sender = AgentWhatsappSender.safeParse(`+${message.from}`);
        if (!sender.success) continue;
        const base = { phoneNumberId, sender: sender.data, messageId: message.id };
        const body = message.text?.body.trim() ?? "";
        if (message.type === "text" && body) {
          found.push({ ...base, text: body.slice(0, maxSlackRequestChars), unsupported: null });
        } else if (unsupportedTypes.has(message.type)) {
          found.push({ ...base, text: "", unsupported: message.type });
        }
      }
    }
  }
  return found;
}

export async function touchWhatsappInbound(sql: Sql, agentId: string, at: Date): Promise<void> {
  await sql.query("UPDATE org_agent_whatsapp SET last_inbound_at = $2 WHERE agent_id = $1", [
    agentId,
    at.toISOString(),
  ]);
}

export async function recordWhatsappError(sql: Sql, agentId: string, error: string | null): Promise<void> {
  await sql.query("UPDATE org_agent_whatsapp SET last_error = $2 WHERE agent_id = $1", [
    agentId,
    error === null ? null : error.slice(0, 300),
  ]);
}

export type WhatsappEnqueue = "queued" | "duplicate" | "limited";

export async function enqueueWhatsappMessage(
  sql: Sql,
  input: { agentId: string; message: InboundWhatsapp; id: string; at: Date },
): Promise<WhatsappEnqueue> {
  const { agentId, message, at } = input;
  const recent = await sql.query<{ total: string | number }>(
    "SELECT count(*) AS total FROM org_agent_direct_messages WHERE agent_id = $1 AND sender = $2 AND created_at > $3",
    [agentId, message.sender, new Date(at.getTime() - 60_000).toISOString()],
  );
  if (Number(recent.rows[0]?.total ?? 0) >= whatsappMessagesPerMinute) return "limited";
  const inserted = await sql.query(
    `INSERT INTO org_agent_direct_messages (id, agent_id, source, thread_key, external_thread_key, text, metadata,
       sender, external_message_id, created_at, next_attempt_at)
     VALUES ($1, $2, 'whatsapp', $3, $4, $5, $6, $7, $8, $9, $9)
     ON CONFLICT (agent_id, external_message_id) WHERE external_message_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      input.id,
      agentId,
      whatsappThreadKey(agentId, message.sender),
      message.sender,
      message.text,
      JSON.stringify(message.unsupported ? { unsupported: message.unsupported } : {}),
      message.sender,
      message.messageId,
      at.toISOString(),
    ],
  );
  return inserted.rows.length > 0 ? "queued" : "duplicate";
}

export class WhatsappApiError extends Error {
  readonly status: number;
  readonly retriable: boolean;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(`whatsapp_${status}`);
    this.status = status;
    this.detail = detail;
    this.retriable = status === 0 || status === 429 || status >= 500;
  }
}

const GraphError = z.object({
  error: z.object({ message: z.string().optional(), code: z.number().optional() }),
});

export type GraphClient = { fetch: typeof fetch; baseUrl: string };

export async function sendWhatsappText(
  graph: GraphClient,
  place: Pick<WhatsappPlace, "phoneNumberId" | "accessToken">,
  to: string,
  text: string,
): Promise<void> {
  let response: Response;
  try {
    response = await graph.fetch(`${graph.baseUrl}/${place.phoneNumberId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${place.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.replace(/^\+/, ""),
        type: "text",
        text: { preview_url: false, body: text },
      }),
      redirect: "error",
      signal: AbortSignal.timeout(graphTimeoutMs),
    });
  } catch {
    throw new WhatsappApiError(0, "unreachable");
  }
  if (response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return;
  }
  const parsed = GraphError.safeParse(await response.json().catch(() => null));
  const code = parsed.success && parsed.data.error.code !== undefined ? ` ${parsed.data.error.code}` : "";
  const message = parsed.success ? (parsed.data.error.message ?? "") : "";
  const safe = message.split(place.accessToken).join("[redacted]").slice(0, 200);
  throw new WhatsappApiError(response.status, `graph ${response.status}${code}${safe ? `: ${safe}` : ""}`);
}

function plainLink(label: string, url: string): string {
  try {
    const parsed = new URL(url);
    if (!["https:", "http:", "mailto:"].includes(parsed.protocol)) return label;
    return label === url ? url : `${label}: ${url}`;
  } catch {
    return label;
  }
}

export function markdownToWhatsapp(markdown: string): string {
  let fenced = false;
  return markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return "```";
      }
      if (fenced) return line;
      const kept: string[] = [];
      const hold = (value: string) => {
        kept.push(value);
        return `${kept.length - 1}`;
      };
      const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line.replace(//g, ""));
      const plain = heading ? `**${heading[1] ?? ""}**` : line.replace(//g, "");
      let text = plain
        .replace(/`[^`\n]+`/g, (code) => hold(code))
        .replace(/\[([^\]\n]{1,300})\]\(((?:[^()\s]|\([^()\s]*\)){1,2000})\)/g, (_match, label: string, url: string) =>
          hold(plainLink(label, url)),
        )
        .replace(/^(\s*)[-*+]\s+/, "$1- ")
        .replace(/\*\*([^*\n]+)\*\*/g, (_match, inner: string) => hold(`*${inner}*`))
        .replace(/__([^_\n]+)__/g, (_match, inner: string) => hold(`*${inner}*`))
        .replace(/(?<![*\w])\*([^*\n]+)\*(?![*\w])/g, "_$1_")
        .replace(/~~([^~\n]+)~~/g, "~$1~");
      for (let pass = 0; pass < 3; pass += 1) {
        text = text.replace(/(\d+)/g, (_match, index: string) => kept[Number(index)] ?? "");
      }
      return text;
    })
    .join("\n");
}

export function splitWhatsappText(text: string, limit: number = whatsappMessageLimit): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    let cut = -1;
    for (const separator of ["\n\n", "\n", " "]) {
      const at = rest.lastIndexOf(separator, limit);
      if (at >= limit * 0.3) {
        cut = at;
        break;
      }
    }
    const end = cut === -1 ? limit : cut;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter((chunk) => chunk.length > 0);
}
