import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { resolveTarget, systemLookup, type Lookup, type ResolvedTarget } from "../../../net/network-guard.ts";
import { brand } from "@polen/shared/brand";

export type PrivateTarget = { client: string; host: string; address: string; port: number };

export type BlockedRequest = PrivateTarget & { at: number };

export type BrowserProxy = {
  port: number;
  credentials: (client: string) => { username: string; password: string };
  lastBlocked: (client: string) => BlockedRequest | null;
  close: () => Promise<void>;
};

const clientPattern = /^[A-Za-z0-9_-]{1,128}$/;
const hopHeaders = new Set([
  "proxy-authorization",
  "proxy-connection",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parsePort(text: string | undefined, fallback: number): number | null {
  if (!text) return fallback;
  const port = Number(text);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

function splitAuthority(authority: string): { host: string; port: number } | null {
  const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(authority);
  if (!match?.[1]) return null;
  const port = parsePort(match[2], 443);
  return port ? { host: match[1].replace(/^\[|\]$/g, ""), port } : null;
}

export async function startBrowserProxy(options: {
  allowPrivate: (target: PrivateTarget) => Promise<boolean>;
  lookup?: Lookup;
  isPublic?: (target: ResolvedTarget) => boolean;
}): Promise<BrowserProxy> {
  const lookup = options.lookup ?? systemLookup;
  const isPublic = options.isPublic ?? ((target: ResolvedTarget) => target.public);
  const secret = randomBytes(24).toString("base64url");
  const blocked = new Map<string, BlockedRequest>();
  const sockets = new Set<Socket | Duplex>();

  const clientOf = (header: string | undefined): string | null => {
    if (!header?.startsWith("Basic ")) return null;
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const split = decoded.indexOf(":");
    if (split <= 0) return null;
    const client = decoded.slice(0, split);
    if (!clientPattern.test(client) || !sameSecret(decoded.slice(split + 1), secret)) return null;
    return client;
  };

  const admit = async (client: string, host: string, port: number): Promise<ResolvedTarget | null> => {
    const target = await resolveTarget(host, lookup).catch(() => null);
    if (!target?.address) return null;
    if (isPublic(target)) return target;
    const request: PrivateTarget = { client, host: target.host, address: target.address, port };
    if (await options.allowPrivate(request).catch(() => false)) return target;
    blocked.set(client, { ...request, at: Date.now() });
    return null;
  };

  const refuse = (response: ServerResponse, status: number) => {
    response.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" });
    response.end(status === 407 ? "Proxy authentication required" : `Blocked by ${brand.name}`);
  };

  const server = createServer(async (incoming: IncomingMessage, response: ServerResponse) => {
    const client = clientOf(incoming.headers["proxy-authorization"]);
    if (!client) {
      response.setHeader("proxy-authenticate", 'Basic realm="polen"');
      return refuse(response, 407);
    }
    let url: URL;
    try {
      url = new URL(incoming.url ?? "");
    } catch {
      return refuse(response, 400);
    }
    if (url.protocol !== "http:") return refuse(response, 400);
    const port = parsePort(url.port, 80);
    if (!port) return refuse(response, 400);
    const target = await admit(client, url.hostname, port);
    if (!target) return refuse(response, 403);
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value !== undefined && !hopHeaders.has(name)) headers[name] = value;
    }
    headers.host = url.host;
    const upstream = httpRequest(
      {
        host: target.address,
        family: target.family,
        port,
        method: incoming.method,
        path: url.pathname + url.search,
        headers,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    upstream.on("error", () => {
      if (!response.headersSent) refuse(response, 502);
      else response.destroy();
    });
    incoming.pipe(upstream);
  });

  server.on("connect", async (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const answer = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\n\r\n`);
    };
    const client = clientOf(incoming.headers["proxy-authorization"]);
    if (!client) {
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="polen"\r\n\r\n');
      return;
    }
    const authority = splitAuthority(incoming.url ?? "");
    if (!authority) return answer("400 Bad Request");
    const target = await admit(client, authority.host, authority.port);
    if (!target) return answer("403 Forbidden");
    const upstream = connect({ host: target.address, port: authority.port, family: target.family }, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    upstream.on("error", () => {
      if (!socket.destroyed) answer("502 Bad Gateway");
      socket.destroy();
    });
    socket.on("close", () => upstream.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    port,
    credentials: (client) => {
      if (!clientPattern.test(client)) throw new Error("invalid_client");
      return { username: client, password: secret };
    },
    lastBlocked: (client) => blocked.get(client) ?? null,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
