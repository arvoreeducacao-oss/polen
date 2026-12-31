import { createHash, timingSafeEqual } from "node:crypto";
import { eq, lt } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Database } from "../db/client.ts";
import { sessions } from "../db/schema.ts";
import { newSecretToken, nowIso } from "../ids.ts";
import { hasRequestMarker } from "@polen/shared";

const signInCodeLifetimeMs = 10 * 60 * 1000;
const sessionIdleLimitMs = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class LocalAuth {
  private signInCode: { hash: Buffer; expiresAt: number } | null = null;

  private readonly db: Database;
  private readonly allowedHosts: () => string[];
  private readonly allowedOrigins: () => string[];
  private readonly port: () => number;

  constructor(db: Database, allowedHosts: () => string[], allowedOrigins: () => string[], port: () => number) {
    this.db = db;
    this.allowedHosts = allowedHosts;
    this.allowedOrigins = allowedOrigins;
    this.port = port;
  }

  cookieName(): string {
    return `polen_session_${this.port()}`;
  }

  legacyCookieName(): string {
    return `moss_session_${this.port()}`;
  }

  issueSignInCode(): string {
    const code = newSecretToken();
    this.signInCode = { hash: Buffer.from(hashToken(code), "hex"), expiresAt: Date.now() + signInCodeLifetimeMs };
    return code;
  }

  async redeemSignInCode(code: string): Promise<string | null> {
    const pending = this.signInCode;
    if (!pending || Date.now() > pending.expiresAt) return null;
    const candidate = Buffer.from(hashToken(code), "hex");
    if (candidate.length !== pending.hash.length || !timingSafeEqual(candidate, pending.hash)) return null;
    this.signInCode = null;
    return this.createSession();
  }

  async createSession(): Promise<string> {
    const token = newSecretToken();
    const now = nowIso();
    await this.db.insert(sessions).values({ tokenHash: hashToken(token), createdAt: now, lastSeenAt: now });
    return token;
  }

  async isValidSession(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    const hash = hashToken(token);
    const row = await this.db.query.sessions.findFirst({ where: eq(sessions.tokenHash, hash) });
    if (!row) return false;
    if (Date.now() - Date.parse(row.lastSeenAt) > sessionIdleLimitMs) {
      await this.db.delete(sessions).where(eq(sessions.tokenHash, hash));
      return false;
    }
    if (Date.now() - Date.parse(row.lastSeenAt) > 60_000) {
      await this.db.update(sessions).set({ lastSeenAt: nowIso() }).where(eq(sessions.tokenHash, hash));
    }
    return true;
  }

  async pruneSessions(): Promise<void> {
    const cutoff = new Date(Date.now() - sessionIdleLimitMs).toISOString();
    await this.db.delete(sessions).where(lt(sessions.lastSeenAt, cutoff));
  }

  setSessionCookie(c: Context, token: string): void {
    setCookie(c, this.cookieName(), token, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: sessionIdleLimitMs / 1000,
      secure: c.req.url.startsWith("https:"),
    });
  }

  guardHost(): MiddlewareHandler {
    return async (c, next) => {
      const host = c.req.header("host") ?? "";
      if (!this.allowedHosts().includes(host)) return c.text("Unknown host", 421);
      await next();
    };
  }

  requireSession(): MiddlewareHandler {
    return async (c, next) => {
      const origin = c.req.header("origin");
      if (origin && !this.allowedOrigins().includes(origin)) return c.json({ error: "forbidden_origin" }, 403);
      const method = c.req.method;
      if (method !== "GET" && method !== "HEAD" && !hasRequestMarker((name) => c.req.header(name))) {
        return c.json({ error: "missing_header" }, 403);
      }
      const token = getCookie(c, this.cookieName()) ?? getCookie(c, this.legacyCookieName());
      if (!(await this.isValidSession(token))) return c.json({ error: "signed_out" }, 401);
      await next();
    };
  }
}
