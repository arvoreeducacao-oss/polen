import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  CompanyAuditMessage,
  CompanyChatPlace,
  CompanyCodeAgent,
  CompanyModelSource,
  type CompanyChatEntry,
  type CompanyChatUpload,
} from "@polen/shared";
import { deviceLabel } from "@polen/identity/device";
import { recordEvent } from "./audit.ts";
import type { OrgCaller } from "./auth.ts";
import { OrgFailure, newOrgId } from "./directory.ts";
import type { LlmTraces } from "./llm-traces.ts";

const ModelLabel = z.object({ label: z.string(), source: CompanyModelSource });

function deviceIdOf(caller: OrgCaller): string {
  return `${caller.device.kind}:${deviceLabel(caller.device)}`;
}

function traceChat(
  traces: LlmTraces,
  caller: OrgCaller,
  chatId: string,
  chat: CompanyChatUpload,
  inserted: ReadonlySet<string>,
): void {
  const messages = chat.messages.filter((message) => inserted.has(message.id));
  if (messages.length === 0) return;
  traces.chat({
    chatId,
    userEmail: caller.email,
    engine: chat.engine,
    device: caller.device.kind,
    messages: messages.map((message) => ({
      id: message.id,
      role: message.role,
      at: message.at,
      toolKinds: message.steps.map((step) => step.kind),
      files: message.files.length,
      model: message.model,
      costMicros: message.costMicros,
    })),
  });
}

export async function uploadChats(
  sql: Sql,
  caller: OrgCaller,
  chats: readonly CompanyChatUpload[],
  traces: LlmTraces | null = null,
): Promise<number> {
  const deviceId = deviceIdOf(caller);
  for (const chat of chats) {
    const saved = await sql.transaction(async (tx) => {
      const row = await tx.query<{ id: string; incognito: boolean; person_id: string }>(
        `INSERT INTO org_audit_chats (id, device_id, chat_id, person_id, title, place, engine, started_at, last_at, incognito)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, false)
         ON CONFLICT (device_id, chat_id) DO UPDATE SET
           title = COALESCE(EXCLUDED.title, org_audit_chats.title),
           place = COALESCE(EXCLUDED.place, org_audit_chats.place),
           engine = EXCLUDED.engine
         RETURNING id, incognito, person_id`,
        [
          newOrgId(),
          deviceId,
          chat.chatId,
          caller.personId,
          chat.title,
          chat.place ? JSON.stringify(chat.place) : null,
          chat.engine,
          chat.startedAt,
        ],
      );
      const chatRow = row.rows[0];
      if (!chatRow || chatRow.incognito || chatRow.person_id !== caller.personId)
        throw new OrgFailure("forbidden", 403);
      const inserted = new Set<string>();
      for (const message of chat.messages) {
        const added = await tx.query<{ message_id: string }>(
          `INSERT INTO org_audit_messages (chat_row_id, message_id, role, at, text, steps, files, model, cost_micros)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING RETURNING message_id`,
          [
            chatRow.id,
            message.id,
            message.role,
            message.at,
            message.text,
            JSON.stringify(message.steps),
            JSON.stringify(message.files),
            message.model ? JSON.stringify(message.model) : null,
            message.costMicros,
          ],
        );
        for (const addedRow of added.rows) inserted.add(addedRow.message_id);
      }
      await tx.query(
        `UPDATE org_audit_chats c SET
           messages = (SELECT count(*) FROM org_audit_messages m WHERE m.chat_row_id = c.id) + c.messages_removed,
           files = (SELECT COALESCE(sum(jsonb_array_length(m.files)), 0) FROM org_audit_messages m WHERE m.chat_row_id = c.id),
           last_at = GREATEST(c.last_at, COALESCE((SELECT max(m.at) FROM org_audit_messages m WHERE m.chat_row_id = c.id), c.last_at)),
           model = COALESCE((SELECT m.model FROM org_audit_messages m WHERE m.chat_row_id = c.id AND m.model IS NOT NULL
                             ORDER BY m.at DESC LIMIT 1), c.model),
           reported_cost_micros = (SELECT sum(m.cost_micros) FROM org_audit_messages m WHERE m.chat_row_id = c.id)
         WHERE c.id = $1`,
        [chatRow.id],
      );
      return { chatId: chatRow.id, inserted };
    });
    if (traces) traceChat(traces, caller, saved.chatId, chat, saved.inserted);
  }
  return chats.length;
}

export type IncognitoSession = {
  id: string;
  startedAt: string;
  endedAt: string;
  messages: number;
  engine: z.infer<typeof CompanyCodeAgent>;
  models: { label: string; source: z.infer<typeof CompanyModelSource> }[];
  costMicros: number | null;
};

export async function uploadIncognito(
  sql: Sql,
  caller: OrgCaller,
  sessions: readonly IncognitoSession[],
): Promise<number> {
  const deviceId = deviceIdOf(caller);
  for (const session of sessions) {
    const result = await sql.query<{ person_id: string; incognito: boolean }>(
      `INSERT INTO org_audit_chats (id, device_id, chat_id, person_id, engine, started_at, last_at, messages, model,
         reported_cost_micros, incognito)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true)
       ON CONFLICT (device_id, chat_id) DO UPDATE SET
         last_at = GREATEST(org_audit_chats.last_at, EXCLUDED.last_at),
         messages = GREATEST(org_audit_chats.messages, EXCLUDED.messages),
         model = EXCLUDED.model, reported_cost_micros = EXCLUDED.reported_cost_micros
       RETURNING person_id, incognito`,
      [
        newOrgId(),
        deviceId,
        session.id,
        caller.personId,
        session.engine,
        session.startedAt,
        session.endedAt,
        session.messages,
        session.models[0] ? JSON.stringify(session.models[0]) : null,
        session.costMicros,
      ],
    );
    const saved = result.rows[0];
    if (!saved || !saved.incognito || saved.person_id !== caller.personId) throw new OrgFailure("forbidden", 403);
  }
  return sessions.length;
}

const EntryRow = z.object({
  id: z.string(),
  chat_id: z.string(),
  device_id: z.string(),
  started_at: z.coerce.date(),
  last_at: z.coerce.date(),
  person_id: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  title: z.string().nullable(),
  place: CompanyChatPlace.nullable(),
  engine: CompanyCodeAgent,
  messages: z.coerce.number(),
  files: z.coerce.number(),
  model: ModelLabel.nullable(),
  reported_cost_micros: z.coerce.number().nullable(),
  metered_cost_micros: z.coerce.number().nullable(),
  incognito: z.boolean(),
  content_removed_at: z.coerce.date().nullable(),
});
type EntryRow = z.infer<typeof EntryRow>;

const selectEntries = `SELECT c.id, c.chat_id, c.device_id, c.started_at, c.last_at, c.person_id, p.name, p.email, c.title,
    c.place, c.engine, c.messages, c.files, c.model, c.reported_cost_micros, c.incognito, c.content_removed_at,
    (SELECT sum(u.cost_micros) FROM org_usage u
       WHERE u.person_id = c.person_id AND (
         (c.incognito AND u.incognito_id = c.chat_id) OR
         (NOT c.incognito AND u.token_id IN (SELECT t.id FROM org_proxy_tokens t
            WHERE t.person_id = c.person_id AND t.session_id = c.chat_id))
       )) AS metered_cost_micros
  FROM org_audit_chats c JOIN org_people p ON p.id = c.person_id`;

function toEntry(row: EntryRow): CompanyChatEntry {
  const separator = row.device_id.indexOf(":");
  const kind = row.device_id.slice(0, separator) === "desktop" ? "desktop" : "computer";
  const cost =
    row.metered_cost_micros === null && row.reported_cost_micros === null
      ? null
      : (row.metered_cost_micros ?? 0) + (row.reported_cost_micros ?? 0);
  return {
    id: row.id,
    startedAt: row.started_at.toISOString(),
    at: row.last_at.toISOString(),
    person: { id: row.person_id, name: row.name, email: row.email },
    device: { kind, name: row.device_id.slice(separator + 1) },
    title: row.incognito ? null : row.title,
    place: row.incognito ? null : row.place,
    messages: row.messages,
    files: row.files,
    engine: row.engine,
    model: row.model,
    costMicros: cost,
    incognito: row.incognito,
    content: row.incognito ? "none" : row.content_removed_at ? "expired" : "kept",
  };
}

export type ChatFilter = {
  query?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  personId?: string | undefined;
  incognito?: "true" | "false" | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
};

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

export async function listChats(
  sql: Sql,
  filter: ChatFilter,
): Promise<{ entries: CompanyChatEntry[]; nextCursor: string | null }> {
  const limit = filter.limit ?? 50;
  const conditions: string[] = [];
  const params: unknown[] = [];
  const add = (condition: (index: number) => string, value: unknown) => {
    params.push(value);
    conditions.push(condition(params.length));
  };
  if (filter.query) {
    add((i) => `(c.title ILIKE $${i} OR p.name ILIKE $${i} OR p.email ILIKE $${i})`, `%${escapeLike(filter.query)}%`);
  }
  if (filter.from) add((i) => `c.last_at >= $${i}`, filter.from);
  if (filter.to) add((i) => `c.last_at <= $${i}`, filter.to);
  if (filter.personId) add((i) => `c.person_id = $${i}`, filter.personId);
  if (filter.incognito === "false") conditions.push("NOT c.incognito");
  if (filter.cursor) {
    const [at, id] = filter.cursor.split("|");
    if (at && id && !Number.isNaN(Date.parse(at))) {
      params.push(at, id);
      conditions.push(`(c.last_at, c.id) < ($${params.length - 1}, $${params.length})`);
    }
  }
  params.push(limit + 1);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await sql.query(
    `${selectEntries} ${where} ORDER BY c.last_at DESC, c.id DESC LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.map((row) => EntryRow.parse(row));
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    entries: page.map(toEntry),
    nextCursor: rows.length > limit && last ? `${last.last_at.toISOString()}|${last.id}` : null,
  };
}

const MessageRow = z.object({
  message_id: z.string(),
  role: z.enum(["user", "assistant"]),
  at: z.coerce.date(),
  text: z.string(),
  steps: z.unknown(),
  files: z.unknown(),
  model: z.unknown(),
  cost_micros: z.coerce.number().nullable(),
});

export async function chatDetail(sql: Sql, id: string) {
  const result = await sql.query(`${selectEntries} WHERE c.id = $1`, [id]);
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  const entry = toEntry(EntryRow.parse(result.rows[0]));
  if (entry.incognito) throw new OrgFailure("not_found", 404);
  if (entry.content === "expired") throw new OrgFailure("expired", 410);
  const messages = await sql.query(
    `SELECT message_id, role, at, text, steps, files, model, cost_micros FROM org_audit_messages
     WHERE chat_row_id = $1 ORDER BY at, message_id`,
    [id],
  );
  return {
    entry,
    messages: messages.rows.map((raw) => {
      const row = MessageRow.parse(raw);
      return CompanyAuditMessage.parse({
        id: row.message_id,
        role: row.role,
        at: row.at.toISOString(),
        text: row.text,
        steps: row.steps,
        files: row.files,
        model: row.model ?? null,
        costMicros: row.cost_micros,
      });
    }),
  };
}

function csvField(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function chatsCsv(sql: Sql, filter: ChatFilter): Promise<string> {
  const header = [
    "started_at",
    "last_at",
    "person_email",
    "person_name",
    "title",
    "place",
    "engine",
    "model",
    "messages",
    "files",
    "cost_usd",
    "incognito",
    "content",
  ];
  const lines: string[] = [header.join(",")];
  let cursor: string | undefined;
  do {
    const page = await listChats(sql, { ...filter, cursor, limit: 100 });
    for (const entry of page.entries) {
      lines.push(
        [
          entry.startedAt,
          entry.at,
          entry.person.email,
          entry.person.name ?? "",
          entry.title ?? "",
          entry.place?.name ?? "",
          entry.engine,
          entry.model?.label ?? "",
          entry.messages,
          entry.files,
          entry.costMicros === null ? "" : (entry.costMicros / 1_000_000).toFixed(6),
          entry.incognito ? "yes" : "no",
          entry.content,
        ]
          .map(csvField)
          .join(","),
      );
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return `${lines.join("\n")}\n`;
}

export async function purgeExpiredContent(
  sql: Sql,
  retentionDays: number | null,
  now: () => number = Date.now,
): Promise<number> {
  if (retentionDays === null) return 0;
  const cutoff = new Date(now() - retentionDays * 86_400_000).toISOString();
  const removed = await sql.transaction(async (tx) => {
    const deleted = await tx.query<{ chat_row_id: string }>(
      "DELETE FROM org_audit_messages WHERE at < $1 RETURNING chat_row_id",
      [cutoff],
    );
    const counts = new Map<string, number>();
    for (const row of deleted.rows) counts.set(row.chat_row_id, (counts.get(row.chat_row_id) ?? 0) + 1);
    for (const [chatId, count] of counts) {
      await tx.query(
        `UPDATE org_audit_chats c SET messages_removed = c.messages_removed + $2,
           content_removed_at = CASE WHEN NOT EXISTS (SELECT 1 FROM org_audit_messages m WHERE m.chat_row_id = c.id)
             THEN now() ELSE c.content_removed_at END
         WHERE c.id = $1`,
        [chatId, count],
      );
    }
    return deleted.rows.length;
  });
  if (removed > 0) {
    await recordEvent(
      sql,
      { actorId: null, deviceId: null, from: { kind: "automatic", name: null } },
      {
        action: "retention_purged",
        object: { kind: "chats", id: null, label: `${retentionDays} days` },
        detail: { messages: removed },
      },
    );
  }
  return removed;
}
