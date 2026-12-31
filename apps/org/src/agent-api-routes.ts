import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Sql } from "@polen/service";
import {
  AgentIdempotencyKey,
  AgentMessageBody,
  OrgId,
  agentApiKeyPattern,
  agentIdempotencyHeader,
  type AgentMessageAccepted,
} from "@polen/shared";
import { apiMessageStatus, enqueueApiMessage, findIdempotentMessage } from "./agent-direct.ts";
import { authenticateAgentApiKey, type AuthenticatedKey } from "./agent-places.ts";
import { agentAvailability, agentBySlug } from "./agents.ts";
import { OrgFailure } from "./directory.ts";
import { body } from "./http.ts";

export type AgentApiDeps = { sql: Sql; onMessage?: () => void; now?: () => number };

type ApiEnv = { Variables: { key: AuthenticatedKey } };

const maxAgentApiBodyBytes = 64 * 1024;
const readsPerMinute = 240;
const windowMs = 60_000;

function bearerToken(c: Context): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
  return match?.[1] && agentApiKeyPattern.test(match[1]) ? match[1] : null;
}

export function agentApiRoutes(deps: AgentApiDeps): Hono<ApiEnv> {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono<ApiEnv>();
  const reads = new Map<string, { windowStart: number; count: number }>();

  app.use("*", bodyLimit({ maxSize: maxAgentApiBodyBytes, onError: (c) => c.json({ error: "invalid" }, 413) }));
  app.use("*", async (c, next) => {
    const token = bearerToken(c);
    const key = token ? await authenticateAgentApiKey(sql, token, new Date(now())) : null;
    if (!key) return c.json({ error: "signed_out" }, 401);
    c.set("key", key);
    await next();
  });

  async function agentOfKey(c: Context<ApiEnv>) {
    const agent = await agentBySlug(sql, c.req.param("slug") ?? "");
    if (!agent || agent.id !== c.get("key").agentId) throw new OrgFailure("forbidden", 403);
    return agent;
  }

  app.post("/:slug/messages", async (c) => {
    const agent = await agentOfKey(c);
    const input = await body(c, AgentMessageBody);
    const header = c.req.header(agentIdempotencyHeader);
    const idempotency = header === undefined ? null : AgentIdempotencyKey.safeParse(header);
    if (idempotency && !idempotency.success) throw new OrgFailure("invalid", 400);
    const idempotencyKey = idempotency?.success ? idempotency.data : null;
    if (idempotencyKey) {
      const known = await findIdempotentMessage(sql, agent.id, idempotencyKey, new Date(now()));
      if (known) return c.json({ messageId: known, status: "working" } satisfies AgentMessageAccepted, 202);
    }
    const availability = await agentAvailability(sql, agent, now);
    if (availability !== "ok") throw new OrgFailure(availability === "paused" ? "agent_paused" : "agent_over_cap", 409);
    const messageId = await enqueueApiMessage(sql, {
      agentId: agent.id,
      keyId: c.get("key").keyId,
      text: input.text,
      threadKey: input.threadKey ?? null,
      metadata: input.metadata ?? {},
      idempotencyKey,
      at: new Date(now()),
    });
    deps.onMessage?.();
    const accepted: AgentMessageAccepted = { messageId, status: "working" };
    return c.json(accepted, 202);
  });

  app.get("/:slug/messages/:messageId", async (c) => {
    const agent = await agentOfKey(c);
    const at = now();
    const keyId = c.get("key").keyId;
    const window = reads.get(keyId);
    if (!window || at - window.windowStart >= windowMs) reads.set(keyId, { windowStart: at, count: 1 });
    else if (window.count >= readsPerMinute) throw new OrgFailure("rate_limited", 429);
    else window.count += 1;
    const messageId = OrgId.safeParse(c.req.param("messageId"));
    if (!messageId.success) throw new OrgFailure("not_found", 404);
    const status = await apiMessageStatus(sql, agent.id, messageId.data);
    if (!status) throw new OrgFailure("not_found", 404);
    return c.json(status);
  });

  return app;
}
