import type { ProxyToken } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { CompanyUnavailable, type CompanyClient } from "../../../company/client.ts";
import { companyLimitReached, ProviderError } from "../../../providers/types.ts";

export type CompanyAccess = {
  client: CompanyClient;
  orgConnectionId: string;
  smallModelId: string | null;
  limitedUntil?: string | null;
};

const providerVariables = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "POLEN_COMPANY_KEY",
];

export async function companyToken(
  access: CompanyAccess,
  engine: "claude_code" | "codex",
  conversationId: string,
): Promise<ProxyToken> {
  if (access.limitedUntil !== undefined) throw new ProviderError("limit_reached", { resetsAt: access.limitedUntil });
  try {
    return await access.client.proxyToken({
      engine,
      connectionId: access.orgConnectionId,
      sessionId: conversationId.slice(0, 100),
    });
  } catch (error) {
    if (error instanceof CompanyUnavailable && (error.status === 403 || error.status === 404)) {
      access.client.forget();
      throw new ProviderError("auth");
    }
    throw new ProviderError("unreachable");
  }
}

export function returnToken(access: CompanyAccess, token: ProxyToken): void {
  void access.client.revokeToken(token.id).catch(() => undefined);
}

function withoutProviderVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = { ...env };
  for (const name of providerVariables) delete next[name];
  return next;
}

export function claudeCompanyEnv(
  env: NodeJS.ProcessEnv,
  token: ProxyToken,
  modelId: string,
  smallModelId: string | null,
): NodeJS.ProcessEnv {
  const small = smallModelId ?? modelId;
  return {
    ...withoutProviderVariables(env),
    ANTHROPIC_BASE_URL: token.baseUrl,
    ANTHROPIC_AUTH_TOKEN: token.token,
    ANTHROPIC_MODEL: modelId,
    ANTHROPIC_SMALL_FAST_MODEL: small,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: small,
  };
}

export function codexCompanyEnv(env: NodeJS.ProcessEnv, token: ProxyToken): NodeJS.ProcessEnv {
  return { ...withoutProviderVariables(env), POLEN_COMPANY_KEY: token.token };
}

export function codexCompanyConfig(token: ProxyToken): string[] {
  if (!/^https?:\/\/[^\s"'\\]+$/.test(token.baseUrl)) throw new ProviderError("unreachable");
  return [
    "--config",
    'model_provider="polen"',
    "--config",
    `model_providers.polen.name="${brand.name}"`,
    "--config",
    `model_providers.polen.base_url="${token.baseUrl}"`,
    "--config",
    'model_providers.polen.env_key="POLEN_COMPANY_KEY"',
    "--config",
    'model_providers.polen.wire_api="responses"',
  ];
}

export function companyRefusal(text: string): ProviderError | null {
  if (companyLimitReached(text)) return new ProviderError("limit_reached");
  const refused = /(?:polen|moss)_(?:model|engine|connection)_not_allowed/.exec(text);
  return refused ? new ProviderError("auth", { detail: refused[0] }) : null;
}
