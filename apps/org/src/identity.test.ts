import { createPublicKey, randomBytes, verify, type JsonWebKey } from "node:crypto";
import { describe, expect, it } from "vitest";
import { IdentityIssuer, deriveIdentityKey, identityIssuerFor, jwkThumbprint } from "./identity.ts";

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

function verifies(token: string, jwk: JsonWebKey): boolean {
  const [header = "", payload = "", signature = ""] = token.split(".");
  return verify(
    "sha256",
    Buffer.from(`${header}.${payload}`, "utf8"),
    { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
}

describe("the identity signing key", () => {
  it("is the same P-256 key for the same secret, a different one for another, and named by its thumbprint", () => {
    const secret = randomBytes(32);
    const first = deriveIdentityKey(secret);
    const again = deriveIdentityKey(Buffer.from(secret));
    const other = deriveIdentityKey(randomBytes(32));
    expect(again.publicJwk).toEqual(first.publicJwk);
    expect(other.kid).not.toBe(first.kid);
    expect(first.publicJwk).toMatchObject({ kty: "EC", crv: "P-256", use: "sig", alg: "ES256" });
    expect(first.kid).toBe(jwkThumbprint(first.publicJwk));
    expect(Object.keys(first.publicJwk)).not.toContain("d");
  });

  it("refuses a secret shorter than 32 bytes", () => {
    expect(() => deriveIdentityKey(randomBytes(16))).toThrow();
  });
});

describe("the identity tokens", () => {
  const now = Date.parse("2026-11-27T12:00:00.000Z");
  const key = deriveIdentityKey(randomBytes(32));
  const issuer = new IdentityIssuer({ issuer: "https://polen.northwind.example/org", key, now: () => now });

  it("are ES256 access tokens for one audience that last five minutes and verify with the published key", () => {
    const issued = issuer.issue({
      audience: "https://tools.northwind.example/mcp",
      subject: "p_iara0001",
      email: "iara@northwind.example",
      name: "Iara Teles",
      groups: [
        { id: "grp_engineering", name: "Engineering" },
        { id: "grp_support", name: "Support" },
      ],
      computer: "moss-iara",
    });
    const [header = "", payload = ""] = issued.token.split(".");
    expect(decode(header)).toEqual({ alg: "ES256", typ: "at+jwt", kid: key.kid });
    const claims = decode(payload);
    expect(claims).toMatchObject({
      iss: "https://polen.northwind.example/org",
      aud: "https://tools.northwind.example/mcp",
      sub: "p_iara0001",
      email: "iara@northwind.example",
      email_verified: true,
      name: "Iara Teles",
      groups: ["Engineering", "Support"],
      group_ids: ["grp_engineering", "grp_support"],
      computer: "moss-iara",
      client_id: "polen",
      iat: now / 1000,
      nbf: now / 1000,
      exp: now / 1000 + 300,
    });
    expect(typeof claims.jti).toBe("string");
    expect(issued.expiresAt.toISOString()).toBe("2026-11-27T12:05:00.000Z");
    const published = issuer.jwks().keys[0];
    expect(published).toBeDefined();
    expect(verifies(issued.token, published ?? {})).toBe(true);
    expect(verifies(`${issued.token.slice(0, -4)}AAAA`, published ?? {})).toBe(false);
  });

  it("leave the name and the computer out when unknown, and never repeat a token id", () => {
    const input = {
      audience: "https://tools.northwind.example/mcp",
      subject: "p_caio0001",
      email: "caio@northwind.example",
      name: null,
      groups: [],
      computer: null,
    };
    const first = decode(issuer.issue(input).token.split(".")[1] ?? "");
    const second = decode(issuer.issue(input).token.split(".")[1] ?? "");
    expect(first).not.toHaveProperty("name");
    expect(first).not.toHaveProperty("computer");
    expect(first.group_ids).toEqual([]);
    expect(first.groups).toEqual([]);
    expect(first.jti).not.toBe(second.jti);
  });

  it("describe the issuer and the key address, and exist only when the service knows its address", () => {
    expect(issuer.discovery()).toMatchObject({
      issuer: "https://polen.northwind.example/org",
      jwks_uri: "https://polen.northwind.example/org/.well-known/jwks.json",
      id_token_signing_alg_values_supported: ["ES256"],
    });
    const secretKey = randomBytes(32);
    expect(identityIssuerFor({ secretKey, publicUrl: null, internalUrl: null })).toBeNull();
    expect(
      identityIssuerFor({ secretKey, publicUrl: null, internalUrl: "http://org.northwind.internal" })?.issuer,
    ).toBe("http://org.northwind.internal/org");
    expect(
      identityIssuerFor({
        secretKey,
        publicUrl: "https://polen.northwind.example",
        internalUrl: "http://org.northwind.internal",
      })?.issuer,
    ).toBe("https://polen.northwind.example/org");
  });
});
