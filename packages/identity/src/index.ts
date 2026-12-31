import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const identityHeader = "x-polen-identity";
export const legacyIdentityHeader = "x-moss-identity";
export const identityLifetimeSeconds = 60;

const version = "v1";
const maxLifetimeSeconds = 120;
const clockSkewSeconds = 30;
const minimumKeyBytes = 32;
const nonceLimit = 200_000;

export type HeaderReader = (name: string) => string | string[] | null | undefined;

export function headerValue(read: HeaderReader, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = read(name);
    if (typeof value === "string") return value;
  }
  return undefined;
}

export const computerHeader = "x-polen-computer";
export const legacyComputerHeader = "x-moss-computer";

export function computerHeaders(value: string): Record<string, string> {
  return { [computerHeader]: value, [legacyComputerHeader]: value };
}

export function computerHeaderValue(read: HeaderReader): string | undefined {
  return headerValue(read, [computerHeader, legacyComputerHeader]);
}

export function identityHeaders(value: string): Record<string, string> {
  return { [identityHeader]: value, [legacyIdentityHeader]: value };
}

export function identityHeaderValue(read: HeaderReader): string | undefined {
  return headerValue(read, [identityHeader, legacyIdentityHeader]);
}

export const ComputerName = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/);

export const Person = z
  .object({
    sub: z.string().min(1).max(255),
    email: z.email().max(320),
    name: z.string().max(200).nullable(),
  })
  .strict();
export type Person = z.infer<typeof Person>;

export const maxPersonPictureLength = 2000;
export const PersonPicture = z.url({ protocol: /^https$/ }).max(maxPersonPictureLength);

export const IdentityClaims = z
  .object({
    person: Person.nullable(),
    computer: ComputerName,
    iat: z.number().int().nonnegative(),
    exp: z.number().int().nonnegative(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  })
  .strict();
export type IdentityClaims = z.infer<typeof IdentityClaims>;

export type IdentityFailure =
  "missing" | "malformed" | "bad_signature" | "expired" | "wrong_computer" | "wrong_person" | "replayed";

export type VerifyResult = { ok: true; claims: IdentityClaims } | { ok: false; reason: IdentityFailure };

export class IdentityKeyError extends Error {
  constructor() {
    super("identity_key_invalid");
  }
}

export function parseIdentityKey(base64: string): Buffer {
  const key = Buffer.from(base64.trim(), "base64");
  if (key.length < minimumKeyBytes) throw new IdentityKeyError();
  return key;
}

export function deriveComputerKey(masterKey: Buffer, computer: string): Buffer {
  if (masterKey.length < minimumKeyBytes) throw new IdentityKeyError();
  return createHmac("sha256", masterKey)
    .update(`moss-computer-key.${version}\n${ComputerName.parse(computer)}`)
    .digest();
}

export function deriveDriveKey(driveMasterKey: Buffer, computer: string): Buffer {
  if (driveMasterKey.length < minimumKeyBytes) throw new IdentityKeyError();
  return createHmac("sha256", driveMasterKey)
    .update(`moss-drive-key.${version}\n${ComputerName.parse(computer)}`)
    .digest();
}

export function deriveOrgKey(orgMasterKey: Buffer, computer: string): Buffer {
  if (orgMasterKey.length < minimumKeyBytes) throw new IdentityKeyError();
  return createHmac("sha256", orgMasterKey)
    .update(`moss-org-key.${version}\n${ComputerName.parse(computer)}`)
    .digest();
}

export function deriveServiceKey(serviceMasterKey: Buffer, service: "drive" | "org" | "gateway" | "meetings"): Buffer {
  if (serviceMasterKey.length < minimumKeyBytes) throw new IdentityKeyError();
  return createHmac("sha256", serviceMasterKey).update(`moss-service-key.${version}\n${service}`).digest();
}

const linkCodeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function linkCode(publicKey: string, challenge: string): string {
  const digest = createHash("sha256").update(`moss-link.v1\n${publicKey}\n${challenge}`).digest();
  let bits = 0n;
  for (const byte of digest.subarray(0, 5)) bits = (bits << 8n) | BigInt(byte);
  let code = "";
  for (let index = 7; index >= 0; index -= 1) code += linkCodeAlphabet[Number((bits >> BigInt(index * 5)) & 31n)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function requestTarget(url: string): string {
  const parsed = new URL(url, "http://polen.invalid");
  return `${parsed.pathname}${parsed.search}`;
}

function signingInput(method: string, target: string, payload: string): string {
  return `moss-identity.${version}\n${method.toUpperCase()}\n${target}\n${payload}`;
}

function mac(key: Buffer, method: string, target: string, payload: string): Buffer {
  return createHmac("sha256", key)
    .update(signingInput(method, target, payload))
    .digest();
}

export function signIdentity(input: {
  key: Buffer;
  method: string;
  target: string;
  person: Person | null;
  computer: string;
  nowSeconds?: number;
}): string {
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const claims: IdentityClaims = IdentityClaims.parse({
    person: input.person,
    computer: input.computer,
    iat: now,
    exp: now + identityLifetimeSeconds,
    nonce: randomBytes(18).toString("base64url"),
  });
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const signature = mac(input.key, input.method, input.target, payload).toString("base64url");
  return `${version}.${payload}.${signature}`;
}

export class IdentityVerifier {
  private readonly key: Buffer;
  private readonly computer: string;
  private readonly owner: string | null;
  private readonly nowSeconds: () => number;
  private readonly nonces = new Map<string, number>();

  constructor(options: { key: Buffer; computer: string; owner?: string | null; nowSeconds?: () => number }) {
    if (options.key.length < minimumKeyBytes) throw new IdentityKeyError();
    this.key = options.key;
    this.computer = ComputerName.parse(options.computer);
    this.owner = options.owner ? options.owner.toLowerCase() : null;
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  verify(input: { method: string; target: string; header: string | null | undefined }): VerifyResult {
    if (!input.header) return { ok: false, reason: "missing" };
    const parts = input.header.split(".");
    if (parts.length !== 3 || parts[0] !== version || !parts[1] || !parts[2]) return { ok: false, reason: "malformed" };
    const [, payload, signature] = parts as [string, string, string];
    const expected = mac(this.key, input.method, input.target, payload);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { ok: false, reason: "bad_signature" };
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      return { ok: false, reason: "malformed" };
    }
    const parsed = IdentityClaims.safeParse(decoded);
    if (!parsed.success) return { ok: false, reason: "malformed" };
    const claims = parsed.data;
    if (claims.computer !== this.computer) return { ok: false, reason: "wrong_computer" };
    if (this.owner && claims.person && claims.person.email.toLowerCase() !== this.owner) {
      return { ok: false, reason: "wrong_person" };
    }
    const now = this.nowSeconds();
    if (claims.exp - claims.iat > maxLifetimeSeconds || claims.exp < claims.iat)
      return { ok: false, reason: "expired" };
    if (now > claims.exp || now < claims.iat - clockSkewSeconds) return { ok: false, reason: "expired" };
    if (!this.remember(claims.nonce, claims.exp, now)) return { ok: false, reason: "replayed" };
    return { ok: true, claims };
  }

  private remember(nonce: string, exp: number, now: number): boolean {
    for (const [stored, storedExp] of this.nonces) {
      if (storedExp >= now - clockSkewSeconds && this.nonces.size < nonceLimit) break;
      this.nonces.delete(stored);
    }
    if (this.nonces.has(nonce)) return false;
    this.nonces.set(nonce, exp);
    return true;
  }
}
