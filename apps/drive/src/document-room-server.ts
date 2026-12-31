import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { getRequestListener } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { DeviceCallVerifier } from "@polen/identity/device";
import { DriveId } from "@polen/shared";
import { deviceAuth, type DriveAuthDeps, type DriveCaller, type DriveEnv } from "./auth.ts";
import { maxRoomStateBytes, roomIdentityShape, roomStatus, seedRoom } from "./document-room-store.ts";
import { roomCloseCodes, type DocumentRooms, type RoomMembership, type RoomPeer } from "./document-rooms.ts";
import { DriveFailure } from "./items.ts";
import { roomAgentRoutes } from "./room-agent.ts";

export const roomApiPrefix = "/drive/rooms/api";

export const maxRoomMessageBytes = 16 * 1024 * 1024;

const pingEveryMs = 30_000;

export const maxWaitingBytes = maxRoomMessageBytes * 2;

const SeedBody = z
  .object({
    baseVersion: z.number().int().min(1),
    state: z.base64().max(Math.ceil((maxRoomStateBytes * 4) / 3) + 4),
  })
  .strict();

const ConnectQuery = z.object({ identity: z.string().regex(roomIdentityShape) });

const closeCodeOf: Partial<Record<string, number>> = {
  room_not_seeded: roomCloseCodes.notSeeded,
  room_changed: roomCloseCodes.changed,
  unavailable: roomCloseCodes.restart,
};

function itemOf(c: Context<DriveEnv>): string {
  const parsed = DriveId.safeParse(c.req.param("id"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export type DocumentRoomServerDeps = DriveAuthDeps & {
  rooms: DocumentRooms;
  recheckEveryMs?: number;
  serviceCalls?: DeviceCallVerifier;
};

export type DocumentRoomServer = { server: Server; close: () => Promise<void> };

export function documentRoomApp(deps: DocumentRoomServerDeps, admitted: WeakMap<Request, DriveCaller>) {
  const app = new Hono<DriveEnv>();
  app.get("/drive/rooms/health", (c) => c.json({ ok: true }));
  app.use(
    `${roomApiPrefix}/*`,
    bodyLimit({ maxSize: maxRoomStateBytes * 2, onError: (c) => c.json({ error: "invalid" }, 413) }),
  );
  app.use(`${roomApiPrefix}/*`, deviceAuth(deps));
  app.get(`${roomApiPrefix}/documents/:id`, async (c) => {
    return c.json(await roomStatus(deps.sql, c.get("caller"), itemOf(c)), 200, { "cache-control": "no-store" });
  });
  app.post(`${roomApiPrefix}/documents/:id/seed`, async (c) => {
    const parsed = SeedBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) throw new DriveFailure("invalid", 400);
    const itemId = itemOf(c);
    if (deps.rooms.isLoaded(itemId)) throw new DriveFailure("room_exists", 409);
    const state = new Uint8Array(Buffer.from(parsed.data.state, "base64"));
    return c.json(await seedRoom(deps.sql, c.get("caller"), itemId, { baseVersion: parsed.data.baseVersion, state }));
  });
  app.get(`${roomApiPrefix}/documents/:id/connect`, (c) => {
    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") throw new DriveFailure("invalid", 400);
    itemOf(c);
    admitted.set(c.req.raw, c.get("caller"));
    return c.body(null, 204);
  });
  if (deps.serviceCalls) app.route("/", roomAgentRoutes({ rooms: deps.rooms, serviceCalls: deps.serviceCalls }));
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((error, c) => {
    if (error instanceof DriveFailure) return c.json({ error: error.code }, error.status);
    return c.json({ error: "invalid" }, 500);
  });
  return app;
}

function headersOf(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

function refuse(socket: Duplex, status: number): void {
  socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function peerOf(socket: WebSocket): RoomPeer {
  return {
    send: (message) => {
      if (socket.readyState === socket.OPEN) socket.send(message);
    },
    close: (code, reason) => {
      if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) socket.close(code, reason);
    },
  };
}

export function createDocumentRoomServer(deps: DocumentRoomServerDeps): DocumentRoomServer {
  const admitted = new WeakMap<Request, DriveCaller>();
  const app = documentRoomApp(deps, admitted);
  const server = createServer(getRequestListener(app.fetch));
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxRoomMessageBytes });
  const alive = new WeakSet<WebSocket>();
  let closing = false;

  const accept = (socket: WebSocket, itemId: string, identity: string, caller: DriveCaller) => {
    alive.add(socket);
    socket.on("pong", () => alive.add(socket));
    const peer = peerOf(socket);
    const waiting: Uint8Array[] = [];
    let waitingBytes = 0;
    let membership: RoomMembership | null = null;
    let gone = false;
    socket.on("message", (data: Buffer, isBinary: boolean) => {
      if (!isBinary) return;
      const message = new Uint8Array(data);
      try {
        if (membership) membership.receive(message);
        else if (waitingBytes + message.byteLength > maxWaitingBytes) socket.close(1009, "too_large");
        else {
          waitingBytes += message.byteLength;
          waiting.push(message);
        }
      } catch {
        socket.close(1003, "invalid");
      }
    });
    socket.on("close", () => {
      gone = true;
      membership?.leave();
    });
    socket.on("error", () => socket.terminate());
    deps.rooms.join(itemId, identity, peer, caller).then(
      (joined) => {
        if (gone) {
          joined.leave();
          return;
        }
        membership = joined;
        try {
          for (const message of waiting.splice(0)) joined.receive(message);
        } catch {
          socket.close(1003, "invalid");
        }
      },
      (error: unknown) => {
        const code = error instanceof DriveFailure ? closeCodeOf[error.code] : undefined;
        socket.close(code ?? roomCloseCodes.accessLost, error instanceof DriveFailure ? error.code : "invalid");
      },
    );
  };

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    if (closing) return refuse(socket, 503);
    const url = new URL(request.url ?? "/", "http://rooms.invalid");
    const match = /^\/drive\/rooms\/api\/documents\/([^/]+)\/connect$/.exec(url.pathname);
    const query = ConnectQuery.safeParse({ identity: url.searchParams.get("identity") });
    if (!match?.[1] || !query.success || request.method !== "GET") return refuse(socket, 404);
    const itemId = match[1];
    const probe = new Request(url, { method: "GET", headers: headersOf(request) });
    void Promise.resolve(app.fetch(probe)).then(
      (answer) => {
        const caller = admitted.get(probe);
        if (answer.status !== 204 || !caller) return refuse(socket, answer.status === 204 ? 401 : answer.status);
        sockets.handleUpgrade(request, socket, head, (client) => accept(client, itemId, query.data.identity, caller));
      },
      () => refuse(socket, 500),
    );
  });

  const ping = setInterval(() => {
    for (const client of sockets.clients) {
      if (!alive.has(client)) {
        client.terminate();
        continue;
      }
      alive.delete(client);
      client.ping();
    }
  }, pingEveryMs);
  ping.unref();

  const recheck = setInterval(() => {
    void deps.rooms.recheck().catch(() => undefined);
  }, deps.recheckEveryMs ?? 30_000);
  recheck.unref();

  const close = async () => {
    closing = true;
    clearInterval(ping);
    clearInterval(recheck);
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    await deps.rooms.close();
    for (const client of sockets.clients) client.terminate();
    server.closeAllConnections();
    await stopped;
  };

  return { server, close };
}
