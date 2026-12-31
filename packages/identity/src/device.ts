import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from "node:crypto";
import { z } from "zod";
import { ComputerName, IdentityKeyError, deriveComputerKey, headerValue, type HeaderReader } from "./index.ts";

export const deviceHeader = "x-polen-device";
export const legacyDeviceHeader = "x-moss-device";
export const deviceCallLifetimeSeconds = 60;

export function deviceHeaders(value: string): Record<string, string> {
  return { [deviceHeader]: value, [legacyDeviceHeader]: value };
}

export function deviceHeaderValue(read: HeaderReader): string | undefined {
  return headerValue(read, [deviceHeader, legacyDeviceHeader]);
}

const version = "v1";
const maxLifetimeSeconds = 120;
const clockSkewSeconds = 30;
const minimumKeyBytes = 32;

export const ServiceName = z.enum(["drive", "org", "gateway", "meetings"]);
export type ServiceName = z.infer<typeof ServiceName>;

export const DesktopId = z.string().regex(/^dev_[0-9a-z]{16}$/);
export type DesktopId = z.infer<typeof DesktopId>;

export const DesktopPublicKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export type DesktopPublicKey = z.infer<typeof DesktopPublicKey>;

export const DeviceRef = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("computer"), name: ComputerName }).strict(),
  z.object({ kind: z.literal("service"), name: ServiceName }).strict(),
  z.object({ kind: z.literal("desktop"), computer: ComputerName, id: DesktopId }).strict(),
]);
export type DeviceRef = z.infer<typeof DeviceRef>;
export type DesktopRef = Extract<DeviceRef, { kind: "desktop" }>;

function deriveDesktopKey(masterKey: Buffer, purpose: "drive" | "org", desktop: DesktopRef): Buffer {
  if (masterKey.length < minimumKeyBytes) throw new IdentityKeyError();
  const checked = DeviceRef.parse(desktop);
  if (checked.kind !== "desktop") throw new IdentityKeyError();
  return createHmac("sha256", masterKey)
    .update(`moss-desktop-${purpose}-key.${version}\n${checked.computer}\n${checked.id}`)
    .digest();
}

export function deriveDesktopDriveKey(driveMasterKey: Buffer, desktop: DesktopRef): Buffer {
  return deriveDesktopKey(driveMasterKey, "drive", desktop);
}

export function deriveDesktopOrgKey(orgMasterKey: Buffer, desktop: DesktopRef): Buffer {
  return deriveDesktopKey(orgMasterKey, "org", desktop);
}

export function deviceLabel(device: DeviceRef): string {
  return device.kind === "desktop" ? `${device.computer}/${device.id}` : device.name;
}

export function ownerComputer(device: DeviceRef): string | null {
  if (device.kind === "desktop") return device.computer;
  return device.kind === "computer" ? device.name : null;
}

export const DeviceCallClaims = z
  .object({
    device: DeviceRef,
    body: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().nonnegative(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  })
  .strict();
export type DeviceCallClaims = z.infer<typeof DeviceCallClaims>;

export type DeviceCallFailure = "missing" | "malformed" | "unknown_device" | "bad_signature" | "expired" | "replayed";

export type DeviceCallResult = { ok: true; claims: DeviceCallClaims } | { ok: false; reason: DeviceCallFailure };

export function bodyDigest(body: Uint8Array | string): string {
  return createHash("sha256").update(body).digest("base64url");
}

function signingInput(method: string, target: string, payload: string): string {
  return `moss-device.${version}\n${method.toUpperCase()}\n${target}\n${payload}`;
}

function mac(key: Buffer, method: string, target: string, payload: string): Buffer {
  return createHmac("sha256", key)
    .update(signingInput(method, target, payload))
    .digest();
}

function newClaims(device: DeviceRef, body: Uint8Array | string, nowSeconds?: number): DeviceCallClaims {
  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  return DeviceCallClaims.parse({
    device,
    body: bodyDigest(body),
    iat: now,
    exp: now + deviceCallLifetimeSeconds,
    nonce: randomBytes(18).toString("base64url"),
  });
}

function encodeClaims(claims: DeviceCallClaims): string {
  return Buffer.from(JSON.stringify(DeviceCallClaims.parse(claims)), "utf8").toString("base64url");
}

export function signDeviceClaims(input: {
  key: Buffer;
  claims: DeviceCallClaims;
  method: string;
  target: string;
}): string {
  if (input.key.length < minimumKeyBytes) throw new IdentityKeyError();
  const payload = encodeClaims(input.claims);
  return `${version}.${payload}.${mac(input.key, input.method, input.target, payload).toString("base64url")}`;
}

export function signDeviceCall(input: {
  key: Buffer;
  device: DeviceRef;
  method: string;
  target: string;
  body: Uint8Array | string;
  nowSeconds?: number;
}): string {
  return signDeviceClaims({
    key: input.key,
    claims: newClaims(input.device, input.body, input.nowSeconds),
    method: input.method,
    target: input.target,
  });
}

export function signDesktopCall(input: {
  privateKey: KeyObject;
  device: DesktopRef;
  method: string;
  target: string;
  body: Uint8Array | string;
  nowSeconds?: number;
}): string {
  if (input.privateKey.type !== "private" || input.privateKey.asymmetricKeyType !== "ed25519") {
    throw new IdentityKeyError();
  }
  const payload = encodeClaims(newClaims(input.device, input.body, input.nowSeconds));
  const signature = sign(
    null,
    Buffer.from(signingInput(input.method, input.target, payload), "utf8"),
    input.privateKey,
  );
  return `${version}.${payload}.${signature.toString("base64url")}`;
}

export function desktopPublicKey(x: DesktopPublicKey): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
}

const returnStatePrefix = "polend";
export const desktopReturnLifetimeSeconds = 10 * 60;
export const maxDesktopReturnStateLength = 400;

const DesktopReturnClaims = z
  .object({
    computer: ComputerName,
    id: DesktopId,
    port: z
      .string()
      .regex(/^[1-9]\d{0,4}$/)
      .transform(Number)
      .pipe(z.number().max(65_535)),
    exp: z
      .string()
      .regex(/^\d{1,12}$/)
      .transform(Number),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  })
  .strict();

function returnSigningInput(payload: string): Buffer {
  return Buffer.from(`polen-desktop-return.${version}\n${payload}`, "utf8");
}

export function isDesktopReturnState(state: string): boolean {
  return state.startsWith(`${returnStatePrefix}.`);
}

export function signDesktopReturnState(input: {
  privateKey: KeyObject;
  device: DesktopRef;
  port: number;
  nonce: string;
  nowSeconds?: number;
}): string {
  if (input.privateKey.type !== "private" || input.privateKey.asymmetricKeyType !== "ed25519") {
    throw new IdentityKeyError();
  }
  const exp = (input.nowSeconds ?? Math.floor(Date.now() / 1000)) + desktopReturnLifetimeSeconds;
  const { computer, id } = input.device;
  const claims = { computer, id, port: String(input.port), exp: String(exp), nonce: input.nonce };
  DesktopReturnClaims.parse(claims);
  const payload = [returnStatePrefix, claims.computer, claims.id, claims.port, claims.exp, claims.nonce].join(".");
  return `${payload}.${sign(null, returnSigningInput(payload), input.privateKey).toString("base64url")}`;
}

export type DeviceKeyResolver = (device: DeviceRef) => Buffer | null;

export function computerKeyResolver(masterKey: Buffer): DeviceKeyResolver {
  if (masterKey.length < minimumKeyBytes) throw new IdentityKeyError();
  return (device) => (device.kind === "computer" ? deriveComputerKey(masterKey, device.name) : null);
}

export type NonceStore = (nonce: string, expiresAtSeconds: number) => Promise<boolean>;

type ParsedHeader = { claims: DeviceCallClaims; payload: string; signature: Buffer };

function parseHeader(header: string | null | undefined): ParsedHeader | { failure: DeviceCallFailure } {
  if (!header) return { failure: "missing" };
  const parts = header.split(".");
  if (parts.length !== 3 || parts[0] !== version || !parts[1] || !parts[2]) return { failure: "malformed" };
  const [, payload, signature] = parts as [string, string, string];
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { failure: "malformed" };
  }
  const parsed = DeviceCallClaims.safeParse(decoded);
  if (!parsed.success) return { failure: "malformed" };
  return { claims: parsed.data, payload, signature: Buffer.from(signature, "base64url") };
}

function timingFailure(claims: DeviceCallClaims, now: number): DeviceCallFailure | null {
  if (claims.exp < claims.iat || claims.exp - claims.iat > maxLifetimeSeconds) return "expired";
  if (now > claims.exp || now < claims.iat - clockSkewSeconds) return "expired";
  return null;
}

export type DesktopKeyResolver = (device: DesktopRef) => Promise<DesktopPublicKey | null>;

export class DesktopCallVerifier {
  private readonly publicKeyFor: DesktopKeyResolver;
  private readonly nowSeconds: () => number;

  constructor(options: { publicKeyFor: DesktopKeyResolver; nowSeconds?: () => number }) {
    this.publicKeyFor = options.publicKeyFor;
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  async verify(input: {
    method: string;
    target: string;
    body: Uint8Array | string;
    header: string | null | undefined;
  }): Promise<DeviceCallResult> {
    const parsed = parseHeader(input.header);
    if ("failure" in parsed) return { ok: false, reason: parsed.failure };
    const { claims, payload, signature } = parsed;
    if (claims.device.kind !== "desktop") return { ok: false, reason: "unknown_device" };
    const x = await this.publicKeyFor(claims.device);
    const checkedKey = x === null ? null : DesktopPublicKey.safeParse(x);
    if (!checkedKey?.success) return { ok: false, reason: "unknown_device" };
    let valid: boolean;
    try {
      valid = verify(
        null,
        Buffer.from(signingInput(input.method, input.target, payload), "utf8"),
        desktopPublicKey(checkedKey.data),
        signature,
      );
    } catch {
      valid = false;
    }
    if (!valid || claims.body !== bodyDigest(input.body)) return { ok: false, reason: "bad_signature" };
    const late = timingFailure(claims, this.nowSeconds());
    if (late) return { ok: false, reason: late };
    return { ok: true, claims };
  }

  async returnPort(state: string): Promise<number | null> {
    if (state.length > maxDesktopReturnStateLength) return null;
    const parts = state.split(".");
    if (parts.length !== 7 || parts[0] !== returnStatePrefix) return null;
    const [, computer, id, port, exp, nonce, signature] = parts as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const claims = DesktopReturnClaims.safeParse({ computer, id, port, exp, nonce });
    if (!claims.success) return null;
    const left = claims.data.exp - this.nowSeconds();
    if (left < -clockSkewSeconds || left > desktopReturnLifetimeSeconds + clockSkewSeconds) return null;
    const x = await this.publicKeyFor({ kind: "desktop", computer: claims.data.computer, id: claims.data.id });
    const checkedKey = x === null ? null : DesktopPublicKey.safeParse(x);
    if (!checkedKey?.success) return null;
    const valid = verify(
      null,
      returnSigningInput(state.slice(0, state.lastIndexOf("."))),
      desktopPublicKey(checkedKey.data),
      Buffer.from(signature, "base64url"),
    );
    return valid ? claims.data.port : null;
  }
}

export class DeviceCallVerifier {
  private readonly keyFor: DeviceKeyResolver;
  private readonly firstUse: NonceStore;
  private readonly nowSeconds: () => number;

  constructor(options: { keyFor: DeviceKeyResolver; firstUse: NonceStore; nowSeconds?: () => number }) {
    this.keyFor = options.keyFor;
    this.firstUse = options.firstUse;
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  }

  async verify(input: {
    method: string;
    target: string;
    body: Uint8Array | string;
    header: string | null | undefined;
  }): Promise<DeviceCallResult> {
    const parsed = parseHeader(input.header);
    if ("failure" in parsed) return { ok: false, reason: parsed.failure };
    const { claims, payload, signature: given } = parsed;
    const key = this.keyFor(claims.device);
    if (!key) return { ok: false, reason: "unknown_device" };
    const expected = mac(key, input.method, input.target, payload);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { ok: false, reason: "bad_signature" };
    }
    if (claims.body !== bodyDigest(input.body)) return { ok: false, reason: "bad_signature" };
    const late = timingFailure(claims, this.nowSeconds());
    if (late) return { ok: false, reason: late };
    if (!(await this.firstUse(claims.nonce, claims.exp))) return { ok: false, reason: "replayed" };
    return { ok: true, claims };
  }
}
