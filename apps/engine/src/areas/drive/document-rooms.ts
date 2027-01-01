import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import WebSocket, { WebSocketServer, type RawData } from "ws";
import type { z } from "zod";
import type { DocumentRoomEntry, DocumentRoomTicket } from "@polen/shared";
import {
  DocumentRoomSeed,
  DocumentRoomSeeded,
  DocumentRoomStatus,
  DocumentRoomTicketRequest,
  DriveError,
  DriveId,
  documentRoomSocketPath,
} from "@polen/shared";
import type { DriveResult, DriveSigner } from "./client.ts";
import { deviceHeaders } from "@polen/identity/device";

export const roomApiPrefix = "/drive/rooms/api";
export const desktopRoomPrefix = "/gateway/drive/rooms/api";

export type RoomEndpoint = { origin: string; fetchPrefix: string; sign: DriveSigner };

const maxRoomMessageBytes = 16 * 1024 * 1024;
const maxWaitingBytes = 32 * 1024 * 1024;
const ticketLifetimeMs = 60_000;
const connectTimeoutMs = 10_000;
const passedCloseCodes = new Set([1000, 1003, 1009, 1012, 4403, 4404, 4409, 4410]);

const unreachable = { ok: false, status: 503, error: "unreachable" } as const;
const signedOut = { ok: false, status: 401, error: "signed_out" } as const;

export class DocumentRoomClient {
  private readonly endpoint: () => RoomEndpoint | null;
  private readonly fetchImpl: typeof fetch;

  constructor(endpoint: () => RoomEndpoint | null, fetchImpl: typeof fetch = fetch) {
    this.endpoint = endpoint;
    this.fetchImpl = fetchImpl;
  }

  available(): boolean {
    return this.endpoint() !== null;
  }

  status(itemId: string): Promise<DriveResult<DocumentRoomStatus>> {
    return this.call("GET", `/documents/${itemId}`, DocumentRoomStatus);
  }

  seed(itemId: string, input: DocumentRoomSeed): Promise<DriveResult<DocumentRoomSeeded>> {
    return this.call("POST", `/documents/${itemId}/seed`, DocumentRoomSeeded, JSON.stringify(input));
  }

  connect(itemId: string, identity: string): WebSocket | null {
    const endpoint = this.endpoint();
    if (!endpoint) return null;
    const path = `/documents/${itemId}/connect?identity=${encodeURIComponent(identity)}`;
    let header: string;
    try {
      header = endpoint.sign("GET", `${roomApiPrefix}${path}`, "");
    } catch {
      return null;
    }
    const origin = endpoint.origin.replace(/^http/, "ws");
    return new WebSocket(`${origin}${endpoint.fetchPrefix}${path}`, {
      headers: deviceHeaders(header),
      maxPayload: maxRoomMessageBytes,
      handshakeTimeout: connectTimeoutMs,
    });
  }

  private async call<T>(method: string, path: string, schema: z.ZodType<T>, body?: string): Promise<DriveResult<T>> {
    const endpoint = this.endpoint();
    if (!endpoint) return signedOut;
    let header: string;
    try {
      header = endpoint.sign(method, `${roomApiPrefix}${path}`, body ?? "");
    } catch {
      return signedOut;
    }
    let response: Response;
    try {
      response = await this.fetchImpl(`${endpoint.origin}${endpoint.fetchPrefix}${path}`, {
        method,
        headers: { ...deviceHeaders(header), ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      return unreachable;
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = DriveError.safeParse(json);
      return { ok: false, status: response.status, error: failure.success ? failure.data.error : "invalid" };
    }
    const parsed = schema.safeParse(json);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, status: 502, error: "invalid" };
  }
}

type Ticket = { hash: Buffer; itemId: string; identity: string; expiresAt: number };

function hashOf(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export class DocumentRoomSockets {
  private readonly tickets = new Map<string, Ticket>();
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: maxRoomMessageBytes });
  private readonly client: DocumentRoomClient;
  private readonly allowedOrigins: () => string[];

  constructor(client: DocumentRoomClient, allowedOrigins: () => string[]) {
    this.client = client;
    this.allowedOrigins = allowedOrigins;
  }

  issue(itemId: string, identity: string): string {
    const now = Date.now();
    for (const [key, ticket] of this.tickets) if (ticket.expiresAt < now) this.tickets.delete(key);
    const value = randomBytes(32).toString("base64url");
    this.tickets.set(value.slice(0, 12), { hash: hashOf(value), itemId, identity, expiresAt: now + ticketLifetimeMs });
    return value;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== documentRoomSocketPath) return false;
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    const origin = request.headers.origin;
    if (!origin || !this.allowedOrigins().includes(origin)) {
      refuse("403 Forbidden");
      return true;
    }
    const ticket = this.redeem(url.searchParams.get("ticket") ?? "");
    if (!ticket) {
      refuse("401 Unauthorized");
      return true;
    }
    const upstream = this.client.connect(ticket.itemId, ticket.identity);
    if (!upstream) {
      refuse("503 Service Unavailable");
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (browser) => relay(browser, upstream));
    return true;
  }

  close(): void {
    for (const client of this.server.clients) client.close(1012, "restart");
    this.server.close();
  }

  private redeem(value: string): Ticket | null {
    const ticket = this.tickets.get(value.slice(0, 12));
    if (!ticket) return null;
    this.tickets.delete(value.slice(0, 12));
    if (Date.now() > ticket.expiresAt || !timingSafeEqual(hashOf(value), ticket.hash)) return null;
    return ticket;
  }
}

function closeCodeFor(code: number): number {
  return passedCloseCodes.has(code) ? code : 1011;
}

function byteLength(data: RawData): number {
  if (Array.isArray(data)) return data.reduce((total, part) => total + part.byteLength, 0);
  return data.byteLength;
}

function relay(browser: WebSocket, upstream: WebSocket): void {
  const waiting: RawData[] = [];
  let waitingBytes = 0;
  const closeBoth = (code: number, reason: string) => {
    if (browser.readyState === WebSocket.OPEN || browser.readyState === WebSocket.CONNECTING) {
      browser.close(closeCodeFor(code), reason);
    }
    if (upstream.readyState === WebSocket.OPEN) upstream.close(1000, "left");
    else if (upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
  };
  browser.on("message", (data, isBinary) => {
    if (!isBinary) return;
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(data);
      return;
    }
    waitingBytes += byteLength(data);
    if (waitingBytes > maxWaitingBytes) {
      waiting.length = 0;
      closeBoth(1009, "too_much");
      return;
    }
    waiting.push(data);
  });
  upstream.on("open", () => {
    for (const data of waiting.splice(0)) upstream.send(data);
    waitingBytes = 0;
  });
  upstream.on("message", (data, isBinary) => {
    if (isBinary && browser.readyState === WebSocket.OPEN) browser.send(data);
  });
  upstream.on("close", (code, reason) => closeBoth(code, reason.toString()));
  upstream.on("unexpected-response", (_request, response) => {
    closeBoth(response.statusCode === 401 || response.statusCode === 403 ? 4403 : 1011, "refused");
    response.resume();
  });
  upstream.on("error", () => closeBoth(1011, "unreachable"));
  browser.on("close", () => closeBoth(1000, "left"));
  browser.on("error", () => closeBoth(1011, "error"));
}

export function documentRoomRoutes(client: DocumentRoomClient, sockets: DocumentRoomSockets): Hono {
  const app = new Hono();
  const itemOf = (value: string | undefined) => DriveId.safeParse(value);
  const reply = <T>(result: DriveResult<T>) => {
    if (result.ok) return Response.json(result.data, { headers: { "cache-control": "no-store" } });
    if (result.status === 401 || result.error === "unreachable") {
      return Response.json({ error: "unavailable" }, { status: 503 });
    }
    return Response.json({ error: result.error }, { status: result.status });
  };

  app.get("/items/:id/room", async (c) => {
    const id = itemOf(c.req.param("id"));
    if (!id.success) return c.json({ error: "not_found" }, 404);
    const status = await client.status(id.data);
    if (!status.ok || !status.data.identity || c.req.query("enter") !== "1") return reply(status);
    const entry: DocumentRoomEntry = { ...status.data, ticket: sockets.issue(id.data, status.data.identity) };
    return reply({ ok: true, data: entry });
  });

  app.post(
    "/items/:id/room/seed",
    bodyLimit({ maxSize: 48 * 1024 * 1024, onError: (c) => c.json({ error: "invalid" }, 413) }),
    async (c) => {
      const id = itemOf(c.req.param("id"));
      const body = DocumentRoomSeed.safeParse(await c.req.json().catch(() => null));
      if (!id.success || !body.success) return c.json({ error: "invalid" }, 400);
      return reply(await client.seed(id.data, body.data));
    },
  );

  app.post("/items/:id/room/ticket", async (c) => {
    const id = itemOf(c.req.param("id"));
    const body = DocumentRoomTicketRequest.safeParse(await c.req.json().catch(() => null));
    if (!id.success || !body.success) return c.json({ error: "invalid" }, 400);
    if (!client.available()) return c.json({ error: "unavailable" }, 503);
    const ticket: DocumentRoomTicket = { ticket: sockets.issue(id.data, body.data.identity) };
    return c.json(ticket, 200, { "cache-control": "no-store" });
  });

  return app;
}
