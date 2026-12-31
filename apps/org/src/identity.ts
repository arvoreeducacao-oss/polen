import { createECDH, createHash, createPrivateKey, hkdfSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { identityTokenSeconds, workloadIdentityTokenSeconds } from "@polen/shared";
import { brand } from "@polen/shared/brand";

const curveOrder = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
const keyLabel = "moss-org-identity-signing-key.v1";
const maxDerivationTries = 16;

export const identityWellKnownPath = "/org/.well-known";

export type IdentityPublicKey = {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  kid: string;
  use: "sig";
  alg: "ES256";
};

export type IdentityKey = { kid: string; privateKey: KeyObject; publicJwk: IdentityPublicKey };

export type IdentityClaims = {
  audience: string;
  subject: string;
  email: string;
  name: string | null;
  groups: readonly { id: string; name: string }[];
  computer: string | null;
};

export type IssuedIdentityToken = { token: string; expiresAt: Date };

export type WorkloadClaims = { audience: string; subject: string };

export class IdentityKeyError extends Error {
  constructor() {
    super("identity_key_failed");
  }
}

function scalarFor(secretKey: Buffer, attempt: number): Buffer | null {
  const scalar = Buffer.from(hkdfSync("sha256", secretKey, Buffer.alloc(0), `${keyLabel}\n${attempt}`, 32));
  const value = BigInt(`0x${scalar.toString("hex")}`);
  return value === 0n || value >= curveOrder ? null : scalar;
}

export function jwkThumbprint(jwk: { crv: string; kty: string; x: string; y: string }): string {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  return createHash("sha256").update(canonical).digest("base64url");
}

export function deriveIdentityKey(secretKey: Buffer): IdentityKey {
  if (secretKey.length < 32) throw new IdentityKeyError();
  for (let attempt = 0; attempt < maxDerivationTries; attempt += 1) {
    const scalar = scalarFor(secretKey, attempt);
    if (!scalar) continue;
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(scalar);
    const point = ecdh.getPublicKey();
    const x = point.subarray(1, 33).toString("base64url");
    const y = point.subarray(33, 65).toString("base64url");
    const privateKey = createPrivateKey({
      key: { kty: "EC", crv: "P-256", x, y, d: scalar.toString("base64url") },
      format: "jwk",
    });
    const kid = jwkThumbprint({ crv: "P-256", kty: "EC", x, y });
    return { kid, privateKey, publicJwk: { kty: "EC", crv: "P-256", x, y, kid, use: "sig", alg: "ES256" } };
  }
  throw new IdentityKeyError();
}

function encodePart(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export class IdentityIssuer {
  readonly issuer: string;
  private readonly key: IdentityKey;
  private readonly now: () => number;

  constructor(options: { issuer: string; key: IdentityKey; now?: () => number }) {
    this.issuer = options.issuer;
    this.key = options.key;
    this.now = options.now ?? Date.now;
  }

  jwks(): { keys: IdentityPublicKey[] } {
    return { keys: [this.key.publicJwk] };
  }

  discovery(): Record<string, unknown> {
    return {
      issuer: this.issuer,
      jwks_uri: `${this.issuer}/.well-known/jwks.json`,
      id_token_signing_alg_values_supported: ["ES256"],
      response_types_supported: ["token"],
      subject_types_supported: ["public"],
      claims_supported: [
        "iss",
        "aud",
        "sub",
        "email",
        "email_verified",
        "name",
        "groups",
        "group_ids",
        "computer",
        "client_id",
      ],
    };
  }

  issueWorkload(claims: WorkloadClaims): IssuedIdentityToken {
    const issuedAt = Math.floor(this.now() / 1000);
    const expiresAt = issuedAt + workloadIdentityTokenSeconds;
    return this.signed(
      { alg: "ES256", typ: "JWT", kid: this.key.kid },
      {
        iss: this.issuer,
        aud: claims.audience,
        sub: claims.subject,
        iat: issuedAt,
        nbf: issuedAt,
        exp: expiresAt,
        jti: randomBytes(16).toString("base64url"),
      },
    );
  }

  issue(claims: IdentityClaims): IssuedIdentityToken {
    const issuedAt = Math.floor(this.now() / 1000);
    const expiresAt = issuedAt + identityTokenSeconds;
    const header = { alg: "ES256", typ: "at+jwt", kid: this.key.kid };
    return this.signed(header, {
      iss: this.issuer,
      aud: claims.audience,
      sub: claims.subject,
      email: claims.email,
      email_verified: true,
      ...(claims.name ? { name: claims.name } : {}),
      groups: claims.groups.map((group) => group.name),
      group_ids: claims.groups.map((group) => group.id),
      ...(claims.computer ? { computer: claims.computer } : {}),
      client_id: brand.slug,
      iat: issuedAt,
      nbf: issuedAt,
      exp: expiresAt,
      jti: randomBytes(16).toString("base64url"),
    });
  }

  private signed(
    header: Record<string, unknown>,
    payload: Record<string, unknown> & { exp: number },
  ): IssuedIdentityToken {
    const signingInput = `${encodePart(header)}.${encodePart(payload)}`;
    const signature = sign("sha256", Buffer.from(signingInput, "utf8"), {
      key: this.key.privateKey,
      dsaEncoding: "ieee-p1363",
    });
    return { token: `${signingInput}.${signature.toString("base64url")}`, expiresAt: new Date(payload.exp * 1000) };
  }
}

export function identityIssuerFor(options: {
  secretKey: Buffer;
  publicUrl: string | null;
  internalUrl: string | null;
  now?: () => number;
}): IdentityIssuer | null {
  const origin = options.publicUrl ?? options.internalUrl;
  if (!origin) return null;
  return new IdentityIssuer({
    issuer: `${origin}/org`,
    key: deriveIdentityKey(options.secretKey),
    ...(options.now ? { now: options.now } : {}),
  });
}
