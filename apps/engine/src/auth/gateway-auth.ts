import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import {
  IdentityVerifier,
  identityHeaderValue,
  requestTarget,
  signIdentity,
  type Person,
  type VerifyResult,
} from "@polen/identity";
import { signDeviceCall } from "@polen/identity/device";
import { resolveLocale, type Locale } from "@polen/shared/i18n";
import type { ServerConfig } from "../config.ts";
import { hasRequestMarker } from "@polen/shared";

const loopbackOnlyPrefixes = ["/mcp/turn/", "/code-mcp/"];
const loopbackAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function isLoopback(c: Context): boolean {
  try {
    const address = getConnInfo(c).remote.address;
    return address !== undefined && loopbackAddresses.has(address);
  } catch {
    return false;
  }
}

export class GatewayAuth {
  private readonly verifier: IdentityVerifier;
  private readonly publicOrigin: string;
  private readonly publicPaths: () => string[];
  private readonly people = new WeakMap<Request, Person>();
  private readonly key: Buffer;
  private readonly driveKey: Buffer | null;
  private readonly orgKey: Buffer | null;
  private readonly computer: string;
  private seenLocale: Locale | null = null;

  constructor(options: {
    key: Buffer;
    driveKey?: Buffer | null;
    orgKey?: Buffer | null;
    server: ServerConfig;
    publicPaths: () => string[];
    nowSeconds?: () => number;
  }) {
    this.verifier = new IdentityVerifier({
      key: options.key,
      computer: options.server.computer,
      owner: options.server.owner,
      nowSeconds: options.nowSeconds,
    });
    this.publicOrigin = options.server.publicOrigin;
    this.publicPaths = options.publicPaths;
    this.key = options.key;
    this.driveKey = options.driveKey ?? null;
    this.orgKey = options.orgKey ?? null;
    this.computer = options.server.computer;
  }

  origins(): string[] {
    return [this.publicOrigin];
  }

  verify(method: string, url: string, header: string | null | undefined): VerifyResult {
    return this.verifier.verify({ method, target: requestTarget(url), header });
  }

  lastLocale(): Locale | null {
    return this.seenLocale;
  }

  signForGateway(method: string, target: string): { computer: string; header: string } {
    return {
      computer: this.computer,
      header: signIdentity({ key: this.key, method, target, person: null, computer: this.computer }),
    };
  }

  driveSigner(): ((method: string, target: string, body: string | Uint8Array) => string) | null {
    return this.signerFor(this.driveKey);
  }

  orgSigner(): ((method: string, target: string, body: string | Uint8Array) => string) | null {
    return this.signerFor(this.orgKey);
  }

  private signerFor(
    key: Buffer | null,
  ): ((method: string, target: string, body: string | Uint8Array) => string) | null {
    if (!key) return null;
    const computer = this.computer;
    return (method, target, body) =>
      signDeviceCall({ key, device: { kind: "computer", name: computer }, method, target, body });
  }

  person(c: Context): Person | null {
    return this.people.get(c.req.raw) ?? null;
  }

  guard(): MiddlewareHandler {
    return async (c, next) => {
      const path = c.req.path;
      if (loopbackOnlyPrefixes.some((prefix) => path.startsWith(prefix))) {
        if (!isLoopback(c)) return c.json({ error: "not_found" }, 404);
        await next();
        return;
      }
      const result = this.verify(
        c.req.method,
        c.req.url,
        identityHeaderValue((name) => c.req.header(name)),
      );
      if (!result.ok) return c.json({ error: "signed_out" }, 401);
      const person = result.claims.person;
      if (person) {
        this.people.set(c.req.raw, person);
        const languages = c.req.header("accept-language");
        if (languages)
          this.seenLocale = resolveLocale(languages.split(",").map((part) => part.split(";")[0]?.trim() ?? ""));
      } else if (!this.isPublic(path)) return c.json({ error: "signed_out" }, 401);
      await next();
    };
  }

  private isPublic(path: string): boolean {
    return this.publicPaths().some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  }

  requireSession(): MiddlewareHandler {
    return async (c, next) => {
      const origin = c.req.header("origin");
      if (origin && origin !== this.publicOrigin) return c.json({ error: "forbidden_origin" }, 403);
      const method = c.req.method;
      if (method !== "GET" && method !== "HEAD" && !hasRequestMarker((name) => c.req.header(name))) {
        return c.json({ error: "missing_header" }, 403);
      }
      if (!this.person(c)) return c.json({ error: "signed_out" }, 401);
      await next();
    };
  }

  acceptUpgrade(request: IncomingMessage, socket: Duplex): boolean {
    const header = identityHeaderValue((name) => request.headers[name]);
    const origin = request.headers.origin;
    const result = this.verify(request.method ?? "GET", request.url ?? "/", header ?? null);
    if (result.ok && result.claims.person && (!origin || origin === this.publicOrigin)) return true;
    socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return false;
  }
}
