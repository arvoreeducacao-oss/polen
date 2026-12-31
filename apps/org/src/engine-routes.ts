import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Sql } from "@polen/service";
import {
  AgentVoiceTokenBody,
  CompanyChatUploadBody,
  CompanyIncognitoUploadBody,
  DecisionsBody,
  ManagedConnectorCallBody,
  ManagedConnectorResourceBody,
  ManagedConnectorTokenBody,
  ProxyTokenBody,
  agentVoiceSetup,
  companyEngineRuleKeys,
  proxyFamily,
  type AgentVoiceToken,
  type LiveTokenMinter,
  type ManagedConnectorLiveTools,
  type ManagedConnectorWidgetTool,
  type ProxyToken,
} from "@polen/shared";
import type { OrgEnv } from "./auth.ts";
import type { FeatureFlags } from "./feature-flags.ts";
import { uploadChats, uploadIncognito } from "./chats.ts";
import { DecisionService } from "./decisions.ts";
import { getConnection, listConnections } from "./connections.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import { body, idParam } from "./http.ts";
import type { LlmTraces } from "./llm-traces.ts";
import type { IdentityIssuer } from "./identity.ts";
import {
  callManagedConnector,
  canFeedWidget,
  liveManagedTools,
  readManagedConnectorResource,
} from "./managed-connector-calls.ts";
import { workloadTokensFor } from "./agent-computers.ts";
import { ManagedOAuthExchange } from "./managed-connector-oauth.ts";
import { managedId } from "./managed-connector-routes.ts";
import type { HostLookup } from "./upstream.ts";
import { agentById, modelAccess } from "./agents.ts";
import { ruleRows, storedRules } from "./rules.ts";
import { issueToken, revokeToken } from "./tokens.ts";
import { deviceLabel } from "@polen/identity/device";

export const agentVoiceTokensPerHour = 20;
const agentVoiceWindowMs = 60 * 60_000;

export type EngineDeps = {
  sql: Sql;
  internalUrl: string | null;
  publicUrl: string | null;
  identity: IdentityIssuer | null;
  secretKey: Buffer;
  lookup: HostLookup;
  traces?: LlmTraces | null;
  featureFlags: FeatureFlags;
  agentVoice: { apiKey: string; mint: LiveTokenMinter } | null;
  fetch?: typeof fetch;
  now?: () => number;
};

export function engineRoutes(deps: EngineDeps): Hono<OrgEnv> {
  const { sql } = deps;
  const app = new Hono<OrgEnv>();
  const calls = {
    sql,
    secretKey: deps.secretKey,
    identity: deps.identity,
    lookup: deps.lookup,
    ...(deps.fetch ? { apiFetch: deps.fetch } : {}),
  };
  const decisions = new DecisionService({
    sql,
    secretKey: deps.secretKey,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const oauth = new ManagedOAuthExchange({
    sql,
    secretKey: deps.secretKey,
    lookup: deps.lookup,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  });

  app.post("/proxy-tokens", async (c) => {
    const input = await body(c, ProxyTokenBody);
    const caller = c.get("caller");
    const proxyBase =
      caller.device.kind === "desktop" ? (deps.publicUrl ? `${deps.publicUrl}/gateway` : null) : deps.internalUrl;
    if (!proxyBase) throw new OrgFailure("unavailable", 503);
    const connection = await getConnection(sql, input.connectionId);
    const groupIds = (await groupsOf(sql, caller.personId)).map((group) => group.id);
    const [connections, stored, agent] = await Promise.all([
      listConnections(sql),
      storedRules(sql),
      caller.agentId ? agentById(sql, caller.agentId) : null,
    ]);
    const access = modelAccess(ruleRows(connections, stored), groupIds, agent?.connection_id ?? null);
    if (!access.connection(connection)) throw new OrgFailure("forbidden", 403);
    const allowed = access.rule;
    const family = proxyFamily(connection.provider);
    if (input.engine === "claude_code" && !(family === "anthropic" && allowed(companyEngineRuleKeys.claude_code))) {
      throw new OrgFailure("forbidden", 403);
    }
    if (input.engine === "codex" && !(connection.provider === "openai" && allowed(companyEngineRuleKeys.codex))) {
      throw new OrgFailure("forbidden", 403);
    }
    const issued = await issueToken(
      sql,
      {
        personId: caller.personId,
        deviceId: `${caller.device.kind}:${deviceLabel(caller.device)}`,
        engine: input.engine,
        connectionId: connection.id,
        sessionId: input.sessionId,
        incognitoId: input.incognitoId ?? null,
      },
      deps.now,
    );
    const answer: ProxyToken = {
      id: issued.id,
      token: issued.token,
      expiresAt: issued.expiresAt.toISOString(),
      baseUrl: `${proxyBase}/org/v1/connections/${connection.id}/${family}${family === "openai" ? "/v1" : ""}`,
      family,
    };
    return c.json(answer, 201);
  });

  app.post("/identity-tokens", async (c) => {
    const caller = c.get("caller");
    if (!caller.agentId || caller.device.kind !== "computer") throw new OrgFailure("not_found", 404);
    if (!deps.identity) throw new OrgFailure("unavailable", 503);
    c.header("cache-control", "no-store");
    return c.json(await workloadTokensFor(sql, deps.identity, caller.agentId));
  });

  app.get("/managed-connectors/:id/tools", async (c) => {
    const tools = await liveManagedTools(calls, managedId(c), c.get("caller"));
    return c.json({ tools } satisfies ManagedConnectorLiveTools);
  });

  app.get("/managed-connectors/:id/widget-tools/:tool", async (c) => {
    const reads = await canFeedWidget(calls, managedId(c), c.get("caller"), c.req.param("tool"));
    return c.json({ reads } satisfies ManagedConnectorWidgetTool);
  });

  app.post("/managed-connectors/:id/call", async (c) => {
    const id = managedId(c);
    const call = await body(c, ManagedConnectorCallBody);
    return c.json(await callManagedConnector(calls, id, c.get("caller"), call));
  });

  app.post("/managed-connectors/:id/resources/read", async (c) => {
    const id = managedId(c);
    const read = await body(c, ManagedConnectorResourceBody);
    return c.json(await readManagedConnectorResource(calls, id, c.get("caller"), read.uri));
  });

  app.post("/managed-connectors/:id/oauth/token", async (c) => {
    const id = managedId(c);
    const form = await body(c, ManagedConnectorTokenBody);
    const answer = await oauth.exchange(id, c.get("caller"), form);
    return c.json(answer.body, answer.status as ContentfulStatusCode);
  });

  app.post("/decisions", async (c) => {
    const input = await body(c, DecisionsBody);
    return c.json(await decisions.decide(c.get("caller"), input));
  });

  app.post("/chats", async (c) => {
    const { chats } = await body(c, CompanyChatUploadBody);
    return c.json({ accepted: await uploadChats(sql, c.get("caller"), chats, deps.traces ?? null) });
  });

  app.post("/incognito", async (c) => {
    const { sessions } = await body(c, CompanyIncognitoUploadBody);
    return c.json({ accepted: await uploadIncognito(sql, c.get("caller"), sessions) });
  });

  const voiceTokens = new Map<string, { windowStart: number; count: number }>();
  app.post("/agent-voice/token", async (c) => {
    const input = await body(c, AgentVoiceTokenBody);
    const caller = c.get("caller");
    if (caller.agentId !== null) throw new OrgFailure("forbidden", 403);
    const features = await deps.featureFlags.enabledFor({ email: caller.email });
    if (!features.includes("agent-voice")) throw new OrgFailure("forbidden", 403);
    const voice = deps.agentVoice;
    if (!voice) throw new OrgFailure("unavailable", 503);
    const at = (deps.now ?? Date.now)();
    const window = voiceTokens.get(caller.personId);
    if (!window || at - window.windowStart >= agentVoiceWindowMs) {
      voiceTokens.set(caller.personId, { windowStart: at, count: 1 });
    } else if (window.count >= agentVoiceTokensPerHour) {
      throw new OrgFailure("rate_limited", 429);
    } else {
      window.count += 1;
    }
    const token = await voice.mint({ apiKey: voice.apiKey, setup: agentVoiceSetup(input.instructions) }).catch(() => {
      throw new OrgFailure("unavailable", 503);
    });
    return c.json({ token } satisfies AgentVoiceToken);
  });

  app.delete("/proxy-tokens/:id", async (c) => {
    const caller = c.get("caller");
    await revokeToken(sql, idParam(c), caller.personId, `${caller.device.kind}:${deviceLabel(caller.device)}`);
    return c.body(null, 204);
  });

  return app;
}
