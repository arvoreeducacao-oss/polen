import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type { Sql } from "@polen/service";
import { canUse, type ManagedCompanyConnector, type ManagedConnectorTokenBody } from "@polen/shared";
import type { OrgCaller } from "./auth.ts";
import { OrgFailure, groupsOf } from "./directory.ts";
import { getManagedConnector, managedConnectorOAuthClient } from "./managed-connectors.ts";
import { ManagedAddressRefused, assertManagedAddress, managedFetch } from "./managed-mcp.ts";
import type { HostLookup } from "./upstream.ts";

const endpointFreshMs = 10 * 60_000;
const exchangeTimeoutMs = 20_000;
const maxAnswerBytes = 64 * 1024;

export type TokenExchangeDeps = {
  sql: Sql;
  secretKey: Buffer;
  lookup: HostLookup;
  fetch?: typeof fetch;
  now?: () => number;
};

export type TokenExchangeAnswer = { status: number; body: Record<string, unknown> };

function resourceOfConnector(connectorUrl: string, resource: string): boolean {
  try {
    return checkResourceAllowed({ requestedResource: connectorUrl, configuredResource: resource });
  } catch {
    return false;
  }
}

export class ManagedOAuthExchange {
  private readonly deps: TokenExchangeDeps;
  private readonly endpoints = new Map<string, { at: number; url: URL }>();

  constructor(deps: TokenExchangeDeps) {
    this.deps = deps;
  }

  async exchange(id: string, caller: OrgCaller, form: ManagedConnectorTokenBody): Promise<TokenExchangeAnswer> {
    const connector = await getManagedConnector(this.deps.sql, id);
    const groups = (await groupsOf(this.deps.sql, caller.personId)).map((group) => group.id);
    if (caller.agentId !== null || !canUse(connector.audience, groups) || connector.identity !== "person") {
      throw new OrgFailure("not_found", 404);
    }
    const client = await managedConnectorOAuthClient(this.deps.sql, this.deps.secretKey, id);
    if (!client || !connector.url) throw new OrgFailure("not_found", 404);
    if (form.resource !== undefined && !resourceOfConnector(connector.url, form.resource)) {
      return { status: 400, body: { error: "invalid_target" } };
    }
    const endpoint = await this.tokenEndpoint(connector);
    const response = await this.safeFetch(endpoint, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams([
        ...Object.entries(form).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
        ["client_id", client.clientId],
        ["client_secret", client.clientSecret],
      ]).toString(),
    }).catch(() => {
      throw new OrgFailure("unavailable", 503);
    });
    const text = (await response.text().catch(() => "")).slice(0, maxAnswerBytes);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new OrgFailure("unavailable", 503);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new OrgFailure("unavailable", 503);
    return { status: response.status >= 500 ? 502 : response.status, body: body as Record<string, unknown> };
  }

  private async tokenEndpoint(connector: ManagedCompanyConnector): Promise<URL> {
    const now = (this.deps.now ?? Date.now)();
    const known = this.endpoints.get(connector.id);
    if (known && now - known.at < endpointFreshMs) return known.url;
    if (!connector.url) throw new OrgFailure("not_found", 404);
    const fetchFn = (url: string | URL, init?: RequestInit) => this.safeFetch(url, init);
    const resource = await discoverOAuthProtectedResourceMetadata(connector.url, undefined, fetchFn).catch(() => null);
    const server = resource?.authorization_servers?.[0] ?? new URL("/", connector.url).toString();
    const metadata = await discoverAuthorizationServerMetadata(server, { fetchFn }).catch(() => undefined);
    if (!metadata?.token_endpoint) throw new OrgFailure("unavailable", 503);
    const url = await this.safeAddress(metadata.token_endpoint);
    this.endpoints.set(connector.id, { at: now, url });
    return url;
  }

  private async safeAddress(text: string): Promise<URL> {
    try {
      return await assertManagedAddress(text, this.deps.lookup);
    } catch (error) {
      if (error instanceof ManagedAddressRefused) throw new OrgFailure("forbidden", 403);
      throw new OrgFailure("unavailable", 503);
    }
  }

  private async safeFetch(url: string | URL, init?: RequestInit): Promise<Response> {
    const target = await this.safeAddress(url.toString());
    return (this.deps.fetch ?? managedFetch(this.deps.lookup))(target, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(exchangeTimeoutMs),
    });
  }
}
