import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import {
  OAuthClientInformationFullSchema,
  OAuthTokensSchema,
  type OAuthClientInformationMixed,
  type OAuthClientMetadata,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { KeyStore } from "../../../keystore/key-store.ts";
import { newSecretToken } from "../../../ids.ts";
import { brand } from "@polen/shared/brand";

export function connectorKey(connectorId: string, part: "tokens" | "client" | "verifier" | "token" | "env"): string {
  return `mcp:${connectorId}:${part}`;
}

export function forgetConnectorSecrets(keys: KeyStore, connectorId: string): void {
  for (const part of ["tokens", "client", "verifier", "token", "env"] as const)
    keys.delete(connectorKey(connectorId, part));
}

const pendingLifetimeMs = 10 * 60 * 1000;
const googleAuthorizationHosts = new Set(["accounts.google.com"]);

const googleServiceScopes: Record<string, readonly string[]> = {
  "drivemcp.googleapis.com": ["drive.readonly", "drive.file"],
  "gmailmcp.googleapis.com": ["gmail.readonly", "gmail.compose"],
  "calendarmcp.googleapis.com": ["calendar.readonly", "calendar.events"],
  "docsmcp.googleapis.com": ["documents"],
  "sheetsmcp.googleapis.com": ["spreadsheets"],
  "slidesmcp.googleapis.com": ["presentations"],
};

const googleWiderScopes: Record<string, readonly string[]> = {
  "drivemcp.googleapis.com": ["drive"],
};

export type ConnectorAccess = "usual" | "wider";

function scopesOf(table: Record<string, readonly string[]>, serverUrl: string | null): readonly string[] {
  if (!serverUrl || !URL.canParse(serverUrl)) return [];
  return table[new URL(serverUrl).hostname] ?? [];
}

export function offersWiderAccess(serverUrl: string | null): boolean {
  return scopesOf(googleWiderScopes, serverUrl).length > 0;
}

function googleScopeName(scope: string): string {
  return scope.replace(/^https:\/\/www\.googleapis\.com\/auth\//, "");
}

function serviceScopes(requested: readonly string[], serverUrl: string | null, access: ConnectorAccess): string[] {
  const chosen = scopesOf(access === "wider" ? googleWiderScopes : googleServiceScopes, serverUrl);
  return requested.filter((scope) => chosen.includes(googleScopeName(scope)));
}

export function authorizationUrlFor(url: URL, serverUrl: string | null = null, access: ConnectorAccess = "usual"): URL {
  if (!googleAuthorizationHosts.has(url.hostname)) return url;
  const adjusted = new URL(url);
  adjusted.searchParams.set("access_type", "offline");
  adjusted.searchParams.set("prompt", "consent");
  const requested = (adjusted.searchParams.get("scope") ?? "").split(" ").filter(Boolean);
  const forService = serviceScopes(requested, serverUrl, access);
  const narrowest = requested.filter((scope) => !requested.some((other) => other.startsWith(`${scope}.`)));
  const scopes = forService.length > 0 ? forService : narrowest;
  if (scopes.length > 0) adjusted.searchParams.set("scope", scopes.join(" "));
  return adjusted;
}

export type PendingSignIn = { connectorId: string; conversationId: string | null; returned: boolean };

export class PendingSignIns {
  private readonly byState = new Map<string, PendingSignIn & { expiresAt: number }>();

  create(
    connectorId: string,
    conversationId: string | null = null,
    returnState: ((nonce: string) => string) | null = null,
  ): string {
    for (const [state, entry] of this.byState) if (entry.expiresAt < Date.now()) this.byState.delete(state);
    const nonce = newSecretToken();
    const state = returnState ? returnState(nonce) : nonce;
    this.byState.set(state, {
      connectorId,
      conversationId,
      returned: returnState !== null,
      expiresAt: Date.now() + pendingLifetimeMs,
    });
    return state;
  }

  take(state: string): PendingSignIn | null {
    const entry = this.byState.get(state);
    this.byState.delete(state);
    if (!entry || entry.expiresAt < Date.now()) return null;
    return { connectorId: entry.connectorId, conversationId: entry.conversationId, returned: entry.returned };
  }
}

function readJson<T>(keys: KeyStore, name: string, parse: (value: unknown) => T | null): T | undefined {
  const raw = keys.get(name);
  if (!raw) return undefined;
  try {
    return parse(JSON.parse(raw)) ?? undefined;
  } catch {
    return undefined;
  }
}

export class ConnectorOAuthProvider implements OAuthClientProvider {
  authorizationUrl: URL | null = null;
  private readonly keys: KeyStore;
  private readonly connectorId: string;
  private readonly redirect: string | null;
  private readonly pending: PendingSignIns;
  private readonly conversationId: string | null;
  private readonly companyClientId: string | null;
  private readonly serverUrl: string | null;
  private readonly returnState: ((nonce: string) => string) | null;
  private readonly access: ConnectorAccess;

  constructor(options: {
    keys: KeyStore;
    connectorId: string;
    redirectUrl: string | null;
    pending: PendingSignIns;
    conversationId?: string | null;
    companyClientId?: string | null;
    serverUrl?: string | null;
    returnState?: ((nonce: string) => string) | null;
    access?: ConnectorAccess;
  }) {
    this.keys = options.keys;
    this.connectorId = options.connectorId;
    this.redirect = options.redirectUrl;
    this.pending = options.pending;
    this.conversationId = options.conversationId ?? null;
    this.companyClientId = options.companyClientId ?? null;
    this.serverUrl = options.serverUrl ?? null;
    this.returnState = options.returnState ?? null;
    this.access = options.access ?? "usual";
  }

  get redirectUrl(): string | undefined {
    return this.redirect ?? undefined;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: brand.name,
      redirect_uris: this.redirect ? [this.redirect] : [],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state(): string {
    return this.pending.create(this.connectorId, this.conversationId, this.returnState);
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    if (this.companyClientId) return { client_id: this.companyClientId };
    const stored = readJson(this.keys, connectorKey(this.connectorId, "client"), (value) => {
      const parsed = OAuthClientInformationFullSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    });
    if (stored && this.redirect && stored.redirect_uris && !stored.redirect_uris.includes(this.redirect))
      return undefined;
    return stored;
  }

  saveClientInformation(information: OAuthClientInformationMixed): void {
    if (this.companyClientId) return;
    this.keys.set(
      connectorKey(this.connectorId, "client"),
      JSON.stringify({ redirect_uris: this.redirect ? [this.redirect] : [], ...information }),
    );
  }

  tokens(): OAuthTokens | undefined {
    if (this.access === "wider") return undefined;
    return readJson(this.keys, connectorKey(this.connectorId, "tokens"), (value) => {
      const parsed = OAuthTokensSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    });
  }

  saveTokens(tokens: OAuthTokens): void {
    this.keys.set(connectorKey(this.connectorId, "tokens"), JSON.stringify(tokens));
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.authorizationUrl = authorizationUrlFor(authorizationUrl, this.serverUrl, this.access);
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.keys.set(connectorKey(this.connectorId, "verifier"), codeVerifier);
  }

  codeVerifier(): string {
    const verifier = this.keys.get(connectorKey(this.connectorId, "verifier"));
    if (!verifier) throw new Error("No sign-in is in progress for this connector.");
    return verifier;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all" || scope === "client") this.keys.delete(connectorKey(this.connectorId, "client"));
    if (scope === "all" || scope === "tokens") this.keys.delete(connectorKey(this.connectorId, "tokens"));
    if (scope === "all" || scope === "verifier") this.keys.delete(connectorKey(this.connectorId, "verifier"));
  }
}
