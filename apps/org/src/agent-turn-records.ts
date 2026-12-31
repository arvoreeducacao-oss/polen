import { createHash } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { SlackTurnTool, type SlackTurnReport, type SlackTurnStatus } from "@polen/shared";
import { newOrgId } from "./directory.ts";
import { chatTraceId } from "./llm-traces.ts";

export const maxTurnsListed = 200;

export type TurnMessage = {
  id: string;
  agent_id: string;
  source: "slack" | "api" | "whatsapp";
  external_thread_key: string | null;
  created_at: Date;
  started_at: Date | null;
};

export type TurnEngineFacts = { conversationId: string; report: SlackTurnReport | null };

export type TurnEnd = {
  endedAt: Date;
  outcome: string;
  errorCode: string | null;
  engine: TurnEngineFacts | null;
};

const instructionsHashSql = "encode(sha256(convert_to(a.instructions, 'UTF8')), 'hex')";

export function instructionsHash(instructions: string): string {
  return createHash("sha256").update(instructions, "utf8").digest("hex");
}

export function engineConversationOf(status: SlackTurnStatus): string {
  return status.conversationPath.slice("/c/".length);
}

export function engineFactsOf(status: SlackTurnStatus): TurnEngineFacts {
  return { conversationId: engineConversationOf(status), report: status.report ?? null };
}

function conversationKeyOf(message: TurnMessage): string | null {
  return message.source === "whatsapp" ? null : message.external_thread_key;
}

export async function recordTurnStart(
  sql: Sql,
  message: TurnMessage,
  startedAt: Date,
  engineConversationId: string,
): Promise<void> {
  await sql.query(
    `INSERT INTO org_agent_turns (id, agent_id, message_id, source, conversation_key, received_at, started_at,
       instructions_version, instructions_hash, engine_conversation_id)
     SELECT $1, a.id, $3, $4, $5, $6, $7, a.instructions_version, ${instructionsHashSql}, $8
     FROM org_agents a WHERE a.id = $2
     ON CONFLICT (message_id) DO NOTHING`,
    [
      newOrgId(),
      message.agent_id,
      message.id,
      message.source,
      conversationKeyOf(message),
      message.created_at.toISOString(),
      startedAt.toISOString(),
      engineConversationId,
    ],
  );
}

export async function recordTurnEnd(sql: Sql, message: TurnMessage, end: TurnEnd): Promise<void> {
  const report = end.engine?.report ?? null;
  const ran = message.started_at !== null;
  await sql.query(
    `INSERT INTO org_agent_turns (id, agent_id, message_id, source, conversation_key, received_at, started_at,
       ended_at, instructions_version, instructions_hash, engine_conversation_id, model, tools, outcome, error_code,
       input_tokens, output_tokens, cost_micros)
     SELECT $1, a.id, $3, $4, $5, $6, $7, $8,
       CASE WHEN $9::boolean THEN a.instructions_version END,
       CASE WHEN $9::boolean THEN ${instructionsHashSql} END,
       $10, $11, $12, $13, $14, $15, $16, $17
     FROM org_agents a WHERE a.id = $2
     ON CONFLICT (message_id) DO UPDATE SET
       ended_at = EXCLUDED.ended_at,
       engine_conversation_id = COALESCE(EXCLUDED.engine_conversation_id, org_agent_turns.engine_conversation_id),
       model = EXCLUDED.model,
       tools = EXCLUDED.tools,
       outcome = EXCLUDED.outcome,
       error_code = EXCLUDED.error_code,
       input_tokens = EXCLUDED.input_tokens,
       output_tokens = EXCLUDED.output_tokens,
       cost_micros = EXCLUDED.cost_micros
     WHERE org_agent_turns.ended_at IS NULL`,
    [
      newOrgId(),
      message.agent_id,
      message.id,
      message.source,
      conversationKeyOf(message),
      message.created_at.toISOString(),
      message.started_at?.toISOString() ?? null,
      end.endedAt.toISOString(),
      ran,
      end.engine?.conversationId ?? null,
      report?.model ?? null,
      JSON.stringify(report?.tools ?? []),
      end.outcome.slice(0, 64),
      end.errorCode?.slice(0, 64) ?? null,
      report?.inputTokens ?? null,
      report?.outputTokens ?? null,
      report?.costMicros ?? null,
    ],
  );
}

const StoredTools = z.preprocess(
  (value) => (typeof value === "string" ? JSON.parse(value) : value),
  z.array(SlackTurnTool).catch([]),
);

const nullableCount = z.coerce.number().int().nullable();

const TurnRow = z.object({
  id: z.string(),
  message_id: z.string(),
  source: z.enum(["slack", "api", "whatsapp"]),
  conversation_key: z.string().nullable(),
  received_at: z.coerce.date(),
  started_at: z.coerce.date().nullable(),
  ended_at: z.coerce.date().nullable(),
  instructions_version: nullableCount,
  instructions_hash: z.string().nullable(),
  engine_conversation_id: z.string().nullable(),
  model: z.string().nullable(),
  tools: StoredTools,
  outcome: z.string().nullable(),
  error_code: z.string().nullable(),
  input_tokens: nullableCount,
  output_tokens: nullableCount,
  cost_micros: nullableCount,
  audit_chat_id: z.string().nullable(),
});

export type AgentTurnView = {
  id: string;
  messageId: string;
  responseId: string | null;
  source: "slack" | "api" | "whatsapp";
  conversationKey: string | null;
  receivedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  instructions: { version: number; hash: string } | null;
  model: string | null;
  tools: SlackTurnTool[];
  outcome: string | null;
  errorCode: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null; costMicros: number | null } | null;
  engineConversationId: string | null;
  langfuseTraceId: string | null;
};

export type TurnsQuery = {
  agentId: string;
  conversationKey?: string | undefined;
  messageId?: string | undefined;
  before?: Date | undefined;
  limit: number;
  traced: boolean;
};

function viewOf(row: z.infer<typeof TurnRow>, traced: boolean): AgentTurnView {
  const counted = row.input_tokens !== null || row.output_tokens !== null || row.cost_micros !== null;
  return {
    id: row.id,
    messageId: row.message_id,
    responseId: row.source === "api" ? `resp_${row.message_id}` : null,
    source: row.source,
    conversationKey: row.conversation_key,
    receivedAt: row.received_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    endedAt: row.ended_at?.toISOString() ?? null,
    durationMs: row.started_at && row.ended_at ? row.ended_at.getTime() - row.started_at.getTime() : null,
    instructions:
      row.instructions_version !== null && row.instructions_hash !== null
        ? { version: row.instructions_version, hash: row.instructions_hash }
        : null,
    model: row.model,
    tools: row.tools,
    outcome: row.outcome,
    errorCode: row.error_code,
    usage: counted
      ? { inputTokens: row.input_tokens, outputTokens: row.output_tokens, costMicros: row.cost_micros }
      : null,
    engineConversationId: row.engine_conversation_id,
    langfuseTraceId: traced && row.audit_chat_id ? chatTraceId(row.audit_chat_id) : null,
  };
}

export async function listAgentTurns(sql: Sql, query: TurnsQuery): Promise<AgentTurnView[]> {
  const params: unknown[] = [query.agentId];
  const filters = ["t.agent_id = $1"];
  if (query.conversationKey !== undefined) {
    params.push(query.conversationKey);
    filters.push(`t.conversation_key = $${params.length}`);
  }
  if (query.messageId !== undefined) {
    params.push(query.messageId);
    filters.push(`t.message_id = $${params.length}`);
  }
  if (query.before !== undefined) {
    params.push(query.before.toISOString());
    filters.push(`t.received_at < $${params.length}`);
  }
  params.push(Math.min(Math.max(query.limit, 1), maxTurnsListed));
  const result = await sql.query(
    `SELECT t.id, t.message_id, t.source, t.conversation_key, t.received_at, t.started_at, t.ended_at,
       t.instructions_version, t.instructions_hash, t.engine_conversation_id, t.model, t.tools, t.outcome,
       t.error_code, t.input_tokens, t.output_tokens, t.cost_micros,
       (SELECT c.id FROM org_audit_chats c
        WHERE c.person_id = t.agent_id AND c.chat_id = t.engine_conversation_id
        ORDER BY c.started_at LIMIT 1) AS audit_chat_id
     FROM org_agent_turns t
     WHERE ${filters.join(" AND ")}
     ORDER BY t.received_at DESC, t.id DESC
     LIMIT $${params.length}`,
    params,
  );
  return result.rows.map((row) => viewOf(TurnRow.parse(row), query.traced));
}
