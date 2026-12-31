import type { CompanyEngine, ProviderId, ProxyToken } from "@polen/shared";
import { AnthropicAdapter } from "../providers/anthropic.ts";
import { OpenAiCompatibleAdapter } from "../providers/openai-compatible.ts";
import {
  ProviderError,
  type CheckResult,
  type DiscoveredModel,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRequest,
} from "../providers/types.ts";
import { CompanyUnavailable, type CompanyClient } from "./client.ts";
import { deviceRevoked } from "./revoked.ts";

export const companyConnectionPrefix = "company-";

export function companyConnectionId(orgConnectionId: string): string {
  return `${companyConnectionPrefix}${orgConnectionId}`;
}

export function orgConnectionIdOf(connectionId: string): string | null {
  return connectionId.startsWith(companyConnectionPrefix) ? connectionId.slice(companyConnectionPrefix.length) : null;
}

export function proxiedAdapter(token: ProxyToken): ProviderAdapter {
  return token.family === "anthropic"
    ? new AnthropicAdapter({ apiKey: token.token, baseUrl: token.baseUrl })
    : new OpenAiCompatibleAdapter({ provider: "custom", apiKey: token.token, baseUrl: token.baseUrl });
}

export class CompanyAdapter implements ProviderAdapter {
  readonly runsOwnTools = false;
  readonly placesTurnContext = true;
  private readonly client: CompanyClient;
  private readonly orgConnectionId: string;
  private readonly models: DiscoveredModel[];
  private readonly engine: CompanyEngine;
  private readonly adapterFor: (token: ProxyToken) => ProviderAdapter;
  private readonly isIncognito: (conversationId: string) => Promise<boolean>;

  constructor(options: {
    client: CompanyClient;
    orgConnectionId: string;
    provider: ProviderId;
    models: DiscoveredModel[];
    engine?: CompanyEngine;
    adapterFor?: (token: ProxyToken) => ProviderAdapter;
    isIncognito?: (conversationId: string) => Promise<boolean>;
  }) {
    this.client = options.client;
    this.orgConnectionId = options.orgConnectionId;
    this.models = options.models;
    this.engine = options.engine ?? "chat";
    this.adapterFor = options.adapterFor ?? proxiedAdapter;
    this.isIncognito = options.isIncognito ?? (async () => false);
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
    let token: ProxyToken;
    try {
      const incognito = await this.isIncognito(request.conversationId);
      token = await this.client.proxyToken({
        engine: this.engine,
        connectionId: this.orgConnectionId,
        sessionId: request.conversationId.slice(0, 100),
        ...(incognito ? { incognitoId: request.conversationId } : {}),
      });
    } catch (error) {
      if (error instanceof CompanyUnavailable && error.code === deviceRevoked) {
        this.client.forget();
        throw new ProviderError("company_removed");
      }
      if (error instanceof CompanyUnavailable && (error.status === 403 || error.status === 404)) {
        this.client.forget();
        throw new ProviderError("auth");
      }
      throw new ProviderError("unreachable");
    }
    try {
      yield* this.adapterFor(token).stream(request);
    } finally {
      void this.client.revokeToken(token.id).catch(() => undefined);
    }
  }

  async listModels(): Promise<DiscoveredModel[]> {
    return this.models;
  }

  async check(): Promise<CheckResult> {
    return { ok: true, account: null };
  }
}
