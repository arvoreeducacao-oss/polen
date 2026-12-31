import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { z } from "zod";

export type CookieKind = "session" | "computer" | "login" | "consent" | "approval" | "call";

export class CookieSigner {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    this.key = key;
  }

  seal(kind: CookieKind, value: unknown, lifetimeSeconds: number, nowSeconds = Math.floor(Date.now() / 1000)): string {
    const payload = Buffer.from(JSON.stringify({ kind, value, exp: nowSeconds + lifetimeSeconds }), "utf8").toString(
      "base64url",
    );
    return `${payload}.${this.mac(kind, payload).toString("base64url")}`;
  }

  open<T extends z.ZodType>(
    kind: CookieKind,
    token: string | undefined,
    schema: T,
    nowSeconds = Math.floor(Date.now() / 1000),
  ): z.infer<T> | null {
    if (!token) return null;
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra !== undefined) return null;
    const expected = this.mac(kind, payload);
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      return null;
    }
    if (typeof decoded !== "object" || decoded === null) return null;
    const envelope = decoded as { kind?: unknown; value?: unknown; exp?: unknown };
    if (envelope.kind !== kind || typeof envelope.exp !== "number" || envelope.exp < nowSeconds) return null;
    const parsed = schema.safeParse(envelope.value);
    return parsed.success ? parsed.data : null;
  }

  private mac(kind: CookieKind, payload: string): Buffer {
    return createHmac("sha256", this.key).update(`moss-gateway-cookie.${kind}.${payload}`).digest();
  }
}

export function readCookies(request: IncomingMessage): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name && !cookies.has(name)) cookies.set(name, value);
  }
  return cookies;
}

export type CookieNames = { session: string; computer: string; login: string };

export function cookieNames(secure: boolean): CookieNames {
  const prefix = secure ? "__Host-" : "";
  return { session: `${prefix}polen_session`, computer: `${prefix}polen_computer`, login: `${prefix}polen_login` };
}

export function legacyCookieNames(secure: boolean): CookieNames {
  const prefix = secure ? "__Host-" : "";
  return { session: `${prefix}moss_session`, computer: `${prefix}moss_computer`, login: `${prefix}moss_login` };
}

export function readCookie(request: IncomingMessage, names: CookieNames, legacy: CookieNames, kind: keyof CookieNames) {
  const cookies = readCookies(request);
  return cookies.get(names[kind]) ?? cookies.get(legacy[kind]);
}

export function serializeCookie(
  name: string,
  value: string,
  options: { secure: boolean; maxAgeSeconds: number; sameSite: "Lax" | "None" },
): string {
  const sameSite = options.sameSite === "None" && !options.secure ? "Lax" : options.sameSite;
  return [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
    ...(options.secure ? ["Secure"] : []),
  ].join("; ");
}

export function withoutCookies(header: string | undefined, names: string[]): string | null {
  if (!header) return null;
  const kept = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !names.includes(part.slice(0, Math.max(0, part.indexOf("=")))));
  return kept.length > 0 ? kept.join("; ") : null;
}
