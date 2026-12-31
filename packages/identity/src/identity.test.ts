import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  IdentityKeyError,
  IdentityVerifier,
  computerHeaderValue,
  computerHeaders,
  deriveComputerKey,
  deriveDriveKey,
  deriveOrgKey,
  deriveServiceKey,
  identityHeaderValue,
  identityHeaders,
  identityLifetimeSeconds,
  parseIdentityKey,
  requestTarget,
  signIdentity,
} from "./index.ts";

const master = randomBytes(32);
const computer = "moss-ada";
const key = deriveComputerKey(master, computer);
const person = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const now = 1_800_000_000;

function verifier(overrides: { owner?: string | null; at?: number } = {}) {
  return new IdentityVerifier({
    key,
    computer,
    owner: overrides.owner === undefined ? person.email : overrides.owner,
    nowSeconds: () => overrides.at ?? now,
  });
}

function sign(
  input: { method?: string; target?: string; at?: number; signKey?: Buffer; to?: string; anonymous?: boolean } = {},
) {
  return signIdentity({
    key: input.signKey ?? key,
    method: input.method ?? "GET",
    target: input.target ?? "/api/me",
    person: input.anonymous ? null : person,
    computer: input.to ?? computer,
    nowSeconds: input.at ?? now,
  });
}

describe("identity header", () => {
  it("accepts a header signed for this computer, method and path", () => {
    const result = verifier().verify({ method: "GET", target: "/api/me", header: sign() });
    expect(result).toMatchObject({ ok: true, claims: { person: { email: person.email }, computer } });
  });

  it("accepts an anonymous header and leaves the decision to the caller", () => {
    const result = verifier().verify({ method: "GET", target: "/api/me", header: sign({ anonymous: true }) });
    expect(result).toMatchObject({ ok: true, claims: { person: null, computer } });
  });

  it("refuses a missing or malformed header", () => {
    expect(verifier().verify({ method: "GET", target: "/api/me", header: undefined })).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(verifier().verify({ method: "GET", target: "/api/me", header: "v1.only-two" })).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(verifier().verify({ method: "GET", target: "/api/me", header: "v2.a.b" })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("refuses a header moved to another path or method", () => {
    const header = sign({ method: "GET", target: "/api/me" });
    expect(verifier().verify({ method: "GET", target: "/api/connections", header })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(verifier().verify({ method: "POST", target: "/api/me", header })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a header signed with another computer's key", () => {
    const other = deriveComputerKey(master, "moss-grace");
    const header = sign({ signKey: other, to: "moss-grace" });
    expect(verifier().verify({ method: "GET", target: "/api/me", header })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a valid signature addressed to another computer", () => {
    const header = sign({ to: "moss-grace" });
    expect(verifier().verify({ method: "GET", target: "/api/me", header })).toEqual({
      ok: false,
      reason: "wrong_computer",
    });
  });

  it("refuses a person who does not own the computer", () => {
    const result = verifier({ owner: "grace@northwind.example.com" }).verify({
      method: "GET",
      target: "/api/me",
      header: sign(),
    });
    expect(result).toEqual({ ok: false, reason: "wrong_person" });
  });

  it("refuses an expired header and one from the future", () => {
    const header = sign({ at: now - identityLifetimeSeconds - 1 });
    expect(verifier().verify({ method: "GET", target: "/api/me", header })).toEqual({
      ok: false,
      reason: "expired",
    });
    const future = sign({ at: now + 120 });
    expect(verifier().verify({ method: "GET", target: "/api/me", header: future })).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("refuses the same header twice", () => {
    const check = verifier();
    const header = sign();
    expect(check.verify({ method: "GET", target: "/api/me", header }).ok).toBe(true);
    expect(check.verify({ method: "GET", target: "/api/me", header })).toEqual({ ok: false, reason: "replayed" });
  });

  it("refuses a payload changed after signing", () => {
    const [prefix, payload, signature] = sign().split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    const forged = Buffer.from(
      JSON.stringify({ ...claims, person: { ...person, email: "grace@northwind.example.com" } }),
    ).toString("base64url");
    expect(
      verifier({ owner: null }).verify({
        method: "GET",
        target: "/api/me",
        header: `${prefix}.${forged}.${signature}`,
      }),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("keeps the path and query and drops the origin", () => {
    expect(requestTarget("https://polen.example.com/api/files?id=1#part")).toBe("/api/files?id=1");
    expect(requestTarget("/api/../api/me")).toBe("/api/me");
  });

  it("rejects short keys", () => {
    expect(() => parseIdentityKey(Buffer.alloc(16).toString("base64"))).toThrow(IdentityKeyError);
    expect(parseIdentityKey(randomBytes(32).toString("base64"))).toHaveLength(32);
    expect(() => deriveComputerKey(Buffer.alloc(8), computer)).toThrow(IdentityKeyError);
  });
});

describe("Drive keys", () => {
  it("derives a computer's Drive key from a separate master, never equal to its identity key", () => {
    const driveMaster = randomBytes(32);
    const driveKey = deriveDriveKey(driveMaster, computer);
    expect(driveKey).toHaveLength(32);
    expect(deriveDriveKey(driveMaster, computer).equals(driveKey)).toBe(true);
    expect(deriveDriveKey(driveMaster, "moss-grace").equals(driveKey)).toBe(false);
    expect(deriveDriveKey(master, computer).equals(deriveComputerKey(master, computer))).toBe(false);
    expect(() => deriveDriveKey(Buffer.alloc(8), computer)).toThrow(IdentityKeyError);
    expect(() => deriveDriveKey(driveMaster, "Not A Computer")).toThrow();
  });
});

describe("organization keys", () => {
  it("derives a computer's org key apart from its Drive and identity keys, even from the same master", () => {
    const shared = randomBytes(32);
    const orgKey = deriveOrgKey(shared, computer);
    expect(orgKey).toHaveLength(32);
    expect(deriveOrgKey(shared, computer).equals(orgKey)).toBe(true);
    expect(deriveOrgKey(shared, "moss-grace").equals(orgKey)).toBe(false);
    expect(deriveDriveKey(shared, computer).equals(orgKey)).toBe(false);
    expect(deriveComputerKey(shared, computer).equals(orgKey)).toBe(false);
    expect(() => deriveOrgKey(Buffer.alloc(8), computer)).toThrow(IdentityKeyError);
    expect(() => deriveOrgKey(shared, "Not A Computer")).toThrow();
  });
});

describe("service keys", () => {
  it("derives the Drive's service key from the Drive master, apart from every computer's keys", () => {
    const driveMaster = randomBytes(32);
    const serviceKey = deriveServiceKey(driveMaster, "drive");
    expect(serviceKey).toHaveLength(32);
    expect(deriveServiceKey(driveMaster, "drive").equals(serviceKey)).toBe(true);
    expect(deriveDriveKey(driveMaster, "drive").equals(serviceKey)).toBe(false);
    expect(() => deriveServiceKey(Buffer.alloc(8), "drive")).toThrow(IdentityKeyError);
  });

  it("gives the organization service its own key, apart from the Drive's", () => {
    const shared = randomBytes(32);
    expect(deriveServiceKey(shared, "org").equals(deriveServiceKey(shared, "drive"))).toBe(false);
    expect(deriveOrgKey(shared, "org").equals(deriveServiceKey(shared, "org"))).toBe(false);
  });
});

describe("header names", () => {
  const reader = (values: Record<string, string | string[]>) => (name: string) => values[name];

  it("reads the identity header under the new and the old name", () => {
    expect(identityHeaderValue(reader({ "x-polen-identity": "new" }))).toBe("new");
    expect(identityHeaderValue(reader({ "x-moss-identity": "old" }))).toBe("old");
    expect(identityHeaderValue(reader({ "x-polen-identity": "new", "x-moss-identity": "old" }))).toBe("new");
    expect(identityHeaderValue(reader({}))).toBeUndefined();
    expect(identityHeaderValue(reader({ "x-polen-identity": ["a", "b"] }))).toBeUndefined();
  });

  it("sends the identity header under both names", () => {
    expect(identityHeaders("signed")).toEqual({ "x-polen-identity": "signed", "x-moss-identity": "signed" });
  });

  it("reads and sends the computer header under both names", () => {
    expect(computerHeaderValue(reader({ "x-moss-computer": "polen-ada" }))).toBe("polen-ada");
    expect(computerHeaderValue(reader({ "x-polen-computer": "polen-ada" }))).toBe("polen-ada");
    expect(computerHeaders("polen-ada")).toEqual({ "x-polen-computer": "polen-ada", "x-moss-computer": "polen-ada" });
  });
});
