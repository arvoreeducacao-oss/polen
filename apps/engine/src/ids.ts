import { randomBytes } from "node:crypto";

const alphabet = "0123456789abcdefghijkmnpqrstuvwxyz";

export function newId(prefix: string): string {
  const bytes = randomBytes(16);
  let body = "";
  for (const byte of bytes) body += alphabet[byte % alphabet.length];
  return `${prefix}_${body}`;
}

export function newSecretToken(): string {
  return randomBytes(32).toString("base64url");
}

export function nowIso(): string {
  return new Date().toISOString();
}
