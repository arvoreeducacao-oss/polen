import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { PersonPicture, type Person } from "@polen/identity";
import { isAgentSubject } from "@polen/shared";

const Discovery = z
  .object({
    issuer: z.string(),
    authorization_endpoint: z.url(),
    token_endpoint: z.url(),
    jwks_uri: z.url(),
  })
  .loose();
type Discovery = z.infer<typeof Discovery>;

const TokenResponse = z.object({ id_token: z.string().min(1) }).loose();

const IdTokenClaims = z
  .object({
    sub: z.string().min(1).max(255),
    email: z.email().max(320),
    email_verified: z.union([z.boolean(), z.literal("true"), z.literal("false")]),
    name: z.string().max(200).optional(),
    picture: z.unknown().optional(),
    hd: z.string().optional(),
    nonce: z.string(),
  })
  .loose();
const AppIdTokenClaims = IdTokenClaims.extend({ nonce: z.string().optional() });
type IdTokenClaims = z.infer<typeof AppIdTokenClaims>;

export type LoginStart = { url: string; state: string; nonce: string; verifier: string };

export type SignInResult =
  { ok: true; person: Person; picture: string | null } | { ok: false; reason: "refused" | "failed" };

export class OidcError extends Error {}

const maxNextInState = 1024;
const appCredentialMaxAge = "10m";

export function stateWithNext(next: string): string {
  const token = randomToken();
  return next.length > maxNextInState ? token : `${token}.${Buffer.from(next, "utf8").toString("base64url")}`;
}

export function nextInState(state: string): string | null {
  const separator = state.indexOf(".");
  if (separator < 0) return null;
  const encoded = state.slice(separator + 1);
  if (!encoded || encoded.length > maxNextInState * 2 || !/^[\w-]+$/.test(encoded)) return null;
  return Buffer.from(encoded, "base64url").toString("utf8");
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export function allowedPerson(
  claims: IdTokenClaims,
  policy: { domains: string[]; requireHostedDomain: boolean },
): Person | null {
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (!verified || isAgentSubject(claims.sub)) return null;
  const email = claims.email.toLowerCase();
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (!policy.domains.includes(domain)) return null;
  if (policy.requireHostedDomain && (!claims.hd || !policy.domains.includes(claims.hd.toLowerCase()))) return null;
  return { sub: claims.sub, email, name: claims.name?.slice(0, 200) ?? null };
}

export function allowedPicture(value: unknown, hosts: readonly string[]): string | null {
  const checked = PersonPicture.safeParse(value);
  if (!checked.success) return null;
  const { hostname } = new URL(checked.data);
  return hosts.includes(hostname) && checked.data.startsWith(`https://${hostname}/`) ? checked.data : null;
}

export class OidcClient {
  private readonly issuer: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly redirectUri: string;
  private readonly domains: string[];
  private readonly requireHostedDomain: boolean;
  private readonly pictureHosts: readonly string[];
  private readonly appClientIds: readonly string[];
  private discovery: Promise<{ document: Discovery; keys: JWTVerifyGetKey }> | null = null;

  constructor(options: {
    issuer: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    domains: string[];
    requireHostedDomain: boolean;
    pictureHosts?: readonly string[];
    appClientIds?: readonly string[];
  }) {
    this.issuer = options.issuer;
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.redirectUri = options.redirectUri;
    this.domains = options.domains;
    this.requireHostedDomain = options.requireHostedDomain;
    this.pictureHosts = options.pictureHosts ?? [];
    this.appClientIds = options.appClientIds ?? [];
  }

  private discover(): Promise<{ document: Discovery; keys: JWTVerifyGetKey }> {
    this.discovery ??= (async () => {
      const response = await fetch(`${this.issuer}/.well-known/openid-configuration`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new OidcError("discovery_failed");
      const document = Discovery.parse(await response.json());
      if (document.issuer.replace(/\/$/, "") !== this.issuer) throw new OidcError("issuer_mismatch");
      return { document, keys: createRemoteJWKSet(new URL(document.jwks_uri)) };
    })();
    this.discovery.catch(() => {
      this.discovery = null;
    });
    return this.discovery;
  }

  async start(next = "/"): Promise<LoginStart> {
    const { document } = await this.discover();
    const state = stateWithNext(next);
    const nonce = randomToken();
    const verifier = randomToken();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const url = new URL(document.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: "openid email profile",
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
      ...(this.domains.length === 1 && this.domains[0] ? { hd: this.domains[0] } : {}),
    }).toString();
    return { url: url.toString(), state, nonce, verifier };
  }

  async finish(input: { code: string; verifier: string; nonce: string }): Promise<SignInResult> {
    let claims: IdTokenClaims;
    try {
      const { document, keys } = await this.discover();
      const response = await fetch(document.token_endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: input.code,
          redirect_uri: this.redirectUri,
          client_id: this.clientId,
          client_secret: this.clientSecret,
          code_verifier: input.verifier,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return { ok: false, reason: "failed" };
      const tokens = TokenResponse.parse(await response.json());
      const { payload } = await jwtVerify(tokens.id_token, keys, {
        ...this.trust(document),
        audience: this.clientId,
      });
      claims = IdTokenClaims.parse(payload);
    } catch {
      return { ok: false, reason: "failed" };
    }
    if (claims.nonce !== input.nonce) return { ok: false, reason: "failed" };
    return this.admit(claims);
  }

  get appSignInOn(): boolean {
    return this.appClientIds.length > 0;
  }

  async acceptAppCredential(idToken: string): Promise<SignInResult> {
    if (!this.appSignInOn) return { ok: false, reason: "failed" };
    try {
      const { document, keys } = await this.discover();
      const { payload } = await jwtVerify(idToken, keys, {
        ...this.trust(document),
        audience: [...this.appClientIds],
        maxTokenAge: appCredentialMaxAge,
      });
      return this.admit(AppIdTokenClaims.parse(payload));
    } catch {
      return { ok: false, reason: "failed" };
    }
  }

  private trust(document: Discovery) {
    return {
      issuer: [document.issuer, this.issuer, this.issuer.replace(/^https:\/\//, "")],
      algorithms: ["RS256", "ES256"],
    };
  }

  private admit(claims: IdTokenClaims): SignInResult {
    const person = allowedPerson(claims, { domains: this.domains, requireHostedDomain: this.requireHostedDomain });
    if (!person) return { ok: false, reason: "refused" };
    return { ok: true, person, picture: allowedPicture(claims.picture, this.pictureHosts) };
  }
}
