import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Sql } from "@polen/service";
import {
  companyEngineRuleKeys,
  companyModelRuleKey,
  mediaPaths,
  proxyFamily,
  proxyRefusalHeader,
  type CompanyConnection,
  type CompanyProvider,
  type ProxyRefusal,
} from "@polen/shared";
import { readCompany, type CompanyDefaults } from "./company.ts";
import { connectionKey, getConnection, listConnections, markConnection } from "./connections.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import { isMediaPath, mediaCall, type MediaCall } from "./media.ts";
import { UsageMeter, chargedUsage, meteredStream, worstCaseUsage, type Family } from "./meter.ts";
import { monthAndDay } from "./month.ts";
import type { Notifier } from "./notifications.ts";
import { affordableOutputTokens, outputField, remainingMicros, requestedChoices, withOutputCap } from "./output-cap.ts";
import { releaseReservation, reserveSpend, type ReservationPlan } from "./reservations.ts";
import { agentById, agentLimit, modelAccess, type AgentRow } from "./agents.ts";
import { personLimit, ruleRows, storedRules, type PersonLimit } from "./rules.ts";
import type { LlmTraces, ModelCallOutcome } from "./llm-traces.ts";
import { liveToken, type LiveToken } from "./tokens.ts";
import { assertPublicHttps, authHeaders, upstreamBase, upstreamFetch, type KeyCheckDeps } from "./upstream.ts";
import { meterPrice, priceOf, recordUsage, type MeterPrice, type MeteredUsage, type SpendState } from "./usage.ts";
import { brand } from "@polen/shared/brand";

export const maxProxyRequestBytes = 32 * 1024 * 1024;
const upstreamTimeoutMs = 10 * 60_000;
const mediaTimeoutMs = 4 * 60_000;
const forwardedRequestHeaders = ["content-type", "accept", "anthropic-version", "anthropic-beta", "openai-beta"];

type Refusal = ProxyRefusal | "invalid" | "token_expired" | "not_found" | "not_metered" | "upstream_unreachable";

const noUsage: MeteredUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

const refusalText: Record<Refusal, string> = {
  limit_reached: "This month's company AI limit is reached until the 1st.",
  model_not_allowed: "This model is not available to you on the company key.",
  engine_not_allowed: "This coding agent is not available to you on the company key.",
  connection_not_allowed: "This company connection is not available to you.",
  invalid: "The company key does not take this request.",
  token_expired: `This ${brand.name} token expired or was revoked.`,
  not_found: `${brand.name} does not forward this path.`,
  not_metered: "The company key takes only calls it can price, and this model has no price.",
  upstream_unreachable: "The provider did not answer.",
};

const proxyRefusals: ReadonlySet<string> = new Set([
  "limit_reached",
  "model_not_allowed",
  "engine_not_allowed",
  "connection_not_allowed",
]);

export function refusal(family: Family, status: number, reason: Refusal): Response {
  const type = `polen_${reason}`;
  const message = `${type}: ${refusalText[reason]}`;
  const body =
    family === "anthropic" ? { type: "error", error: { type, message } } : { error: { type, code: type, message } };
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (proxyRefusals.has(reason)) headers[proxyRefusalHeader] = reason;
  return new Response(JSON.stringify(body), { status, headers });
}

type Route = { metered: boolean; method: "GET" | "POST" };

const routes: Record<Family, Record<string, Route>> = {
  anthropic: {
    "/v1/messages": { metered: true, method: "POST" },
    "/v1/messages/count_tokens": { metered: false, method: "POST" },
  },
  openai: {
    "/v1/chat/completions": { metered: true, method: "POST" },
    "/v1/responses": { metered: true, method: "POST" },
    "/v1/images/generations": { metered: true, method: "POST" },
    "/v1/audio/transcriptions": { metered: true, method: "POST" },
    "/v1/models": { metered: false, method: "GET" },
    ...Object.fromEntries(Object.values(mediaPaths).map((path) => [path, { metered: true, method: "POST" as const }])),
  },
};

function bearer(c: Context): string | null {
  const authorization = c.req.header("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) return authorization.slice(7).trim();
  return c.req.header("x-api-key")?.trim() ?? null;
}

async function requestedModel(
  contentType: string,
  bytes: Uint8Array,
): Promise<{ model: string | null; json: unknown }> {
  if (contentType.includes("application/json")) {
    try {
      const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
      const model = typeof json === "object" && json !== null ? (json as { model?: unknown }).model : undefined;
      return { model: typeof model === "string" ? model : null, json };
    } catch {
      return { model: null, json: null };
    }
  }
  if (contentType.includes("multipart/form-data")) {
    try {
      const form = await new Response(bytes, { headers: { "content-type": contentType } }).formData();
      const model = form.get("model");
      return { model: typeof model === "string" ? model : null, json: null };
    } catch {
      return { model: null, json: null };
    }
  }
  return { model: null, json: null };
}

function withStreamUsage(suffix: string, json: unknown, bytes: Uint8Array): Uint8Array {
  if (suffix !== "/v1/chat/completions" || typeof json !== "object" || json === null) return bytes;
  const body = json as { stream?: unknown; stream_options?: unknown };
  if (body.stream !== true) return bytes;
  const options = typeof body.stream_options === "object" && body.stream_options !== null ? body.stream_options : {};
  return new TextEncoder().encode(JSON.stringify({ ...body, stream_options: { ...options, include_usage: true } }));
}

function objectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function withGatewayCaching(provider: CompanyProvider, suffix: string, json: unknown, sessionId: string): unknown {
  if (provider !== "vercel" || suffix !== "/v1/chat/completions") return json;
  const body = objectOf(json);
  if (!body) return json;
  const options = objectOf(body.providerOptions) ?? {};
  const gateway = objectOf(options.gateway) ?? {};
  const added = {
    ...(gateway.caching === undefined ? { caching: "auto" } : {}),
    ...(gateway.sessionId === undefined && body.session_id === undefined && sessionId ? { sessionId } : {}),
  };
  if (Object.keys(added).length === 0) return json;
  return { ...body, providerOptions: { ...options, gateway: { ...gateway, ...added } } };
}

type ForwardRequest = {
  suffix: string;
  metered: boolean;
  provider: CompanyProvider;
  json: unknown;
  bytes: Uint8Array;
  limit: PersonLimit;
  price: MeterPrice | null;
  sessionId: string;
};

function timedOut(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

type Forward = { body: Uint8Array; worstCase: MeteredUsage };

function planForward(request: ForwardRequest, spend: SpendState): ReservationPlan<Forward> | null {
  if (spend.state === "blocked") return null;
  const remaining = remainingMicros(request.limit, spend);
  const field = outputField(request.suffix, request.provider, request.json);
  const promptTokens = Math.ceil(request.bytes.byteLength / 4);
  const affordable = field ? affordableOutputTokens(remaining, request.price, promptTokens) : null;
  const perChoice = affordable === null ? null : Math.floor(affordable / requestedChoices(request.json));
  if (perChoice !== null && perChoice < 1) return null;
  const capped = field && perChoice !== null ? withOutputCap(request.json, field, perChoice) : request.json;
  const sentJson = withGatewayCaching(request.provider, request.suffix, capped, request.sessionId);
  const sentBytes = sentJson === request.json ? request.bytes : new TextEncoder().encode(JSON.stringify(sentJson));
  const forwarded = withStreamUsage(request.suffix, sentJson, sentBytes);
  const worstCase = worstCaseUsage(request.suffix, sentJson, forwarded.byteLength);
  if (!request.metered) return { micros: 0, value: { body: forwarded, worstCase } };
  const worstOutput = priceOf(request.price, { ...worstCase, inputTokens: 0 }) ?? 0;
  if (remaining !== null && worstOutput > remaining) return null;
  return { micros: priceOf(request.price, worstCase) ?? 0, value: { body: forwarded, worstCase } };
}

export type ProxyDeps = {
  sql: Sql;
  secretKey: Buffer;
  upstream: KeyCheckDeps;
  company: CompanyDefaults;
  notifier?: Notifier | null;
  traces?: LlmTraces | null;
  now?: () => number;
};

export function proxyRoutes(deps: ProxyDeps): Hono {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const publicHosts = new Map<string, number>();
  const app = new Hono();

  app.use("*", bodyLimit({ maxSize: maxProxyRequestBytes, onError: (c) => c.json({ error: "invalid" }, 413) }));

  const assertCustomBase = async (base: string) => {
    const host = new URL(base).host;
    if ((publicHosts.get(host) ?? 0) > now()) return;
    await assertPublicHttps(base, deps.upstream.lookup);
    publicHosts.set(host, now() + 60_000);
  };

  const limitFor = async (personId: string, groupIds: string[], agent: AgentRow | null) =>
    agent ? agentLimit(agent) : personLimit(sql, personId, groupIds);

  const sendMedia = async ({
    call,
    connection,
    token,
    suffix,
    limit,
  }: {
    call: MediaCall;
    connection: CompanyConnection;
    token: LiveToken;
    suffix: string;
    limit: PersonLimit;
  }): Promise<Response> => {
    const company = await readCompany(sql, deps.company);
    const at = now();
    const paid = call.micros > 0;
    const reservation = await reserveSpend(
      sql,
      { personId: token.person_id, limit, when: monthAndDay(at, company.timeZone), at, hold: paid },
      (spend) => {
        const remaining = remainingMicros(limit, spend);
        const covered = !paid || (spend.state !== "blocked" && (remaining === null || call.micros <= remaining));
        return covered ? { micros: call.micros, value: null } : null;
      },
    );
    if (!reservation) return refusal("openai", 403, "limit_reached");
    const release = () => releaseReservation(sql, reservation.id).catch(() => undefined);
    let failure: string | null = null;
    let answer: unknown = null;
    let status = 502;
    let spent = false;
    try {
      const key = await connectionKey(sql, deps.secretKey, connection.id);
      const upstream = await upstreamFetch(deps.upstream, connection.provider)(call.url, {
        method: "POST",
        headers: { ...authHeaders(connection.provider, key), ...call.headers },
        body: call.body,
        redirect: "error",
        signal: AbortSignal.timeout(mediaTimeoutMs),
      });
      if (upstream.ok) {
        spent = paid;
        answer = call.read(await upstream.json());
      } else {
        const said = (await upstream.text().catch(() => "")).slice(0, 500);
        failure = `The provider answered ${upstream.status}${said ? `: ${said}` : ""}`;
        status = upstream.status === 429 ? 429 : upstream.status < 500 ? 422 : 502;
      }
    } catch (error) {
      spent ||= paid && timedOut(error);
      failure = timedOut(error) ? "The provider ran past the time limit" : "The provider did not answer";
    }
    try {
      const person = (
        await sql.query<{ name: string | null; email: string }>("SELECT name, email FROM org_people WHERE id = $1", [
          token.person_id,
        ])
      ).rows[0];
      if (spent) {
        await recordUsage(sql, {
          personId: token.person_id,
          personLabel: person?.name ?? person?.email ?? token.person_id,
          limit,
          connectionId: connection.id,
          price: null,
          model: call.model,
          engine: token.engine,
          incognitoId: token.incognito_id,
          tokenId: token.id,
          usage: noUsage,
          costMicros: call.micros,
          estimated: failure !== null,
          timeZone: company.timeZone,
          now: now(),
          notifier: deps.notifier ?? null,
        });
      }
      if (paid && deps.traces && !token.incognito_id) {
        deps.traces.modelCall({
          userEmail: person?.email ?? token.person_id,
          engine: token.engine,
          connectionId: connection.id,
          provider: connection.provider,
          route: suffix,
          model: call.model,
          startedAt: at,
          endedAt: now(),
          usage: spent ? noUsage : null,
          costMicros: spent ? call.micros : null,
          estimated: spent && failure !== null,
          outcome: failure === null ? "ok" : "failed",
          failure,
          servedBy: null,
        });
      }
    } finally {
      await release();
    }
    if (failure === null) return Response.json(answer);
    return Response.json({ error: { type: "polen_media_failed", message: failure } }, { status });
  };

  app.all("/connections/:id/:family/*", async (c) => {
    const family = c.req.param("family");
    if (family !== "anthropic" && family !== "openai") return c.json({ error: "not_found" }, 404);
    const prefix = `/org/v1/connections/${c.req.param("id")}/${family}`;
    const suffix = c.req.path.slice(prefix.length);
    const route = routes[family][suffix];
    if (!route || route.method !== c.req.method) return refusal(family, 404, "not_found");

    const token = await liveToken(sql, bearer(c) ?? "");
    if (!token) return refusal(family, 401, "token_expired");
    if (token.connection_id !== c.req.param("id")) return refusal(family, 403, "connection_not_allowed");

    let connection: CompanyConnection;
    try {
      connection = await getConnection(sql, token.connection_id);
    } catch (error) {
      if (error instanceof OrgFailure) return refusal(family, 403, "connection_not_allowed");
      throw error;
    }
    const groups = await groupsOf(sql, token.person_id);
    const groupIds = groups.map((group) => group.id);
    const [connections, stored, agent] = await Promise.all([
      listConnections(sql),
      storedRules(sql),
      agentById(sql, token.person_id),
    ]);
    const rules = ruleRows(connections, stored);
    const access = modelAccess(rules, groupIds, agent?.connection_id ?? null);
    if (proxyFamily(connection.provider) !== family || !access.connection(connection)) {
      return refusal(family, 403, "connection_not_allowed");
    }
    const allowed = access.rule;
    if (
      token.engine === "claude_code" &&
      !(connection.provider === "anthropic" && allowed(companyEngineRuleKeys.claude_code))
    ) {
      return refusal(family, 403, "engine_not_allowed");
    }
    if (token.engine === "codex" && !(connection.provider === "openai" && allowed(companyEngineRuleKeys.codex))) {
      return refusal(family, 403, "engine_not_allowed");
    }

    const allowedModels = connection.models.filter((model) => access.model(connection.id, model.id));
    if (suffix === "/v1/models") {
      return c.json({
        object: "list",
        data: allowedModels.map((model) => ({ id: model.id, object: "model", owned_by: connection.provider })),
      });
    }

    if (isMediaPath(suffix)) {
      const call = mediaCall(connection.provider, suffix, await c.req.json().catch(() => null));
      if (!call) return refusal(family, 400, "invalid");
      if (!access.model(connection.id, call.model)) return refusal(family, 403, "model_not_allowed");
      return sendMedia({ call, connection, token, suffix, limit: await limitFor(token.person_id, groupIds, agent) });
    }

    const contentType = c.req.header("content-type") ?? "";
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const { model, json } = await requestedModel(contentType, bytes);
    if (!model || !allowedModels.some((item) => item.id === model)) return refusal(family, 403, "model_not_allowed");

    const company = await readCompany(sql, deps.company);
    const limit = await limitFor(token.person_id, groupIds, agent);
    const at = now();
    const when = monthAndDay(at, company.timeZone);
    const price = meterPrice(
      rules.find((rule) => rule.key === companyModelRuleKey(connection.id, model))?.price ?? null,
      connection.models.find((item) => item.id === model),
    );
    if (route.metered && !price) return refusal(family, 403, "not_metered");
    const request = {
      suffix,
      metered: route.metered,
      provider: connection.provider,
      json,
      bytes,
      limit,
      price,
      sessionId: token.session_id,
    };
    const reservation = await reserveSpend(
      sql,
      { personId: token.person_id, limit, when, at, hold: route.metered },
      (spend) => planForward(request, spend),
    );
    if (!reservation) return refusal(family, 403, "limit_reached");
    const release = () => releaseReservation(sql, reservation.id).catch(() => undefined);

    let base: string;
    try {
      base = upstreamBase(connection.provider, connection.baseUrl);
      if (connection.provider === "custom") await assertCustomBase(base);
    } catch {
      await release();
      return refusal(family, 502, "upstream_unreachable");
    }
    const key = await connectionKey(sql, deps.secretKey, connection.id);
    const headers: Record<string, string> = { ...authHeaders(connection.provider, key) };
    for (const name of forwardedRequestHeaders) {
      const value = c.req.header(name);
      if (value) headers[name] = value;
    }
    const upstreamPath = family === "openai" ? suffix.replace(/^\/v1/, "") : suffix;
    const { worstCase } = reservation.value;

    const personOf = async () =>
      (
        await sql.query<{ name: string | null; email: string }>("SELECT name, email FROM org_people WHERE id = $1", [
          token.person_id,
        ])
      ).rows[0];
    const traceCall = (
      email: string,
      call: {
        usage: MeteredUsage | null;
        estimated: boolean;
        outcome: ModelCallOutcome;
        failure: string | null;
        servedBy?: string | null;
      },
    ) => {
      if (!deps.traces || token.incognito_id) return;
      try {
        deps.traces.modelCall({
          userEmail: email,
          engine: token.engine,
          connectionId: connection.id,
          provider: connection.provider,
          route: suffix,
          model,
          startedAt: at,
          endedAt: now(),
          usage: call.usage,
          costMicros: call.usage ? priceOf(price, call.usage) : null,
          estimated: call.estimated,
          outcome: call.outcome,
          failure: call.failure,
          servedBy: call.servedBy ?? null,
        });
      } catch {
        return;
      }
    };
    const traceFailure = async (failure: string) => {
      if (!deps.traces || token.incognito_id || !route.metered) return;
      try {
        const person = await personOf();
        traceCall(person?.email ?? token.person_id, { usage: null, estimated: false, outcome: "failed", failure });
      } catch {
        return;
      }
    };

    const meterCall = async (
      usage: MeteredUsage,
      estimated: boolean,
      outcome: ModelCallOutcome,
      failure: string | null,
      servedBy: string | null = null,
    ) => {
      const person = await personOf();
      await recordUsage(sql, {
        personId: token.person_id,
        personLabel: person?.name ?? person?.email ?? token.person_id,
        limit,
        connectionId: connection.id,
        price,
        model,
        engine: token.engine,
        incognitoId: token.incognito_id,
        tokenId: token.id,
        usage,
        estimated,
        timeZone: company.timeZone,
        now: now(),
        notifier: deps.notifier ?? null,
      });
      traceCall(person?.email ?? token.person_id, { usage, estimated, outcome, failure, servedBy });
    };
    const meterThenRelease = async (
      usage: MeteredUsage,
      estimated: boolean,
      outcome: ModelCallOutcome = "ok",
      failure: string | null = null,
      servedBy: string | null = null,
    ) => {
      try {
        await meterCall(usage, estimated, outcome, failure, servedBy);
      } finally {
        await release();
      }
    };

    let upstream: Response;
    try {
      upstream = await upstreamFetch(deps.upstream, connection.provider)(`${base}${upstreamPath}`, {
        method: "POST",
        headers,
        body: reservation.value.body,
        redirect: "error",
        signal: AbortSignal.timeout(upstreamTimeoutMs),
      });
    } catch (error) {
      if (route.metered && timedOut(error)) {
        await meterThenRelease(worstCase, true, "failed", "The provider ran past the time limit").catch(
          () => undefined,
        );
      } else {
        await release();
        await traceFailure("The provider did not answer");
      }
      return refusal(family, 502, "upstream_unreachable");
    }
    if (upstream.status === 401 || upstream.status === 403)
      await markConnection(sql, connection.id, { reason: "key_refused" });
    else if (upstream.ok && connection.status !== "working") await markConnection(sql, connection.id, null);

    const outHeaders: Record<string, string> = {};
    const upstreamType = upstream.headers.get("content-type");
    if (upstreamType) outHeaders["content-type"] = upstreamType;
    if (!route.metered || !upstream.ok) {
      await release();
      if (!upstream.ok) await traceFailure(`The provider answered ${upstream.status}`);
      return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
    }
    if (!upstream.body) {
      await meterThenRelease(worstCase, true, "failed", "The provider answered with no body").catch(() => undefined);
      return new Response(null, { status: upstream.status, headers: outHeaders });
    }
    const meter = new UsageMeter(family, upstreamType);
    const metered = meteredStream(upstream.body, meter, (usage, cutShort) => {
      const charged = chargedUsage({
        usage,
        cutShort,
        streaming: meter.streaming,
        streamedOutputTokens: meter.streamedOutputTokens(),
        worstCase,
      });
      return meterThenRelease(charged.usage, charged.estimated, cutShort ? "cut_short" : "ok", null, meter.servedBy());
    });
    return new Response(metered, { status: upstream.status, headers: outHeaders });
  });

  return app;
}
