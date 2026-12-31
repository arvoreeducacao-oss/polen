import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ComputerName, Person } from "@polen/identity";

export { linkCode } from "@polen/identity";

export const deviceLimit = 5;
const tokenVersion = "moss1";
const acceptedTokenVersions: readonly string[] = [tokenVersion, "polen1"];

export const PublicKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const Device = z.object({
  id: z.string().regex(/^dev_[a-z0-9]{16}$/),
  name: z.string().min(1).max(60),
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  person: Person,
  createdAt: z.string(),
  publicKey: PublicKey.optional(),
  lastSeenAt: z.string().optional(),
});
export type Device = z.infer<typeof Device>;

export const DeviceName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => [...value].every((char) => char >= " " && char !== "<" && char !== ">"));

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export const pendingLinkLimit = 3;

export const PendingLink = z.object({
  codeHash: z.string().regex(/^[a-f0-9]{64}$/),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  publicKey: PublicKey,
  name: z.string().min(1).max(60),
  person: Person,
  expiresAt: z.string(),
});
export type PendingLink = z.infer<typeof PendingLink>;

export function hashLinkCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function challengeOf(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function newDevice(input: { computer: string; name: string; person: Person; now: Date; publicKey?: string }): {
  device: Device;
  token: string;
} {
  const id = `dev_${[...randomBytes(16)].map((byte) => alphabet[byte % alphabet.length]).join("")}`;
  const secret = randomBytes(32).toString("base64url");
  return {
    device: {
      id,
      name: input.name,
      tokenHash: hashSecret(secret),
      person: input.person,
      createdAt: input.now.toISOString(),
      ...(input.publicKey ? { publicKey: input.publicKey } : {}),
    },
    token: `${tokenVersion}.${input.computer}.${id}.${secret}`,
  };
}

export function readDeviceToken(value: string | undefined): { computer: string; id: string; secret: string } | null {
  if (!value) return null;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  const parts = (match?.[1] ?? "").split(".");
  if (parts.length !== 4 || !acceptedTokenVersions.includes(parts[0] ?? "")) return null;
  const [, computer, id, secret] = parts as [string, string, string, string];
  if (
    !ComputerName.safeParse(computer).success ||
    !/^dev_[a-z0-9]{16}$/.test(id) ||
    !/^[A-Za-z0-9_-]{43}$/.test(secret)
  ) {
    return null;
  }
  return { computer, id, secret };
}

export function deviceMatches(device: Device, secret: string): boolean {
  const expected = Buffer.from(device.tokenHash, "hex");
  const given = Buffer.from(hashSecret(secret), "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
