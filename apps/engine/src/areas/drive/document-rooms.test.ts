import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { documentRoomSocketPath } from "@polen/shared";
import { DocumentRoomClient, DocumentRoomSockets, documentRoomRoutes, roomApiPrefix } from "./document-rooms.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const itemId = "abc123def456ghi789jkl012";
const identity = "AAAAAAAAAAAAAAAA";
const appOrigin = "http://127.0.0.1:4391";

async function setup(options: { closeWith?: number; holdUpgrade?: boolean; seeded?: boolean } = {}) {
  const seen: { method: string; url: string; signature: string; body: string }[] = [];
  const sockets = new WebSocketServer({ noServer: true });
  const rooms = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      seen.push({
        method: request.method ?? "",
        url: request.url ?? "",
        signature: String(request.headers["x-moss-device"]),
        body,
      });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify(
          request.method === "POST" ? { identity } : { identity: options.seeded ? identity : null, currentVersion: 3 },
        ),
      );
    });
  });
  rooms.on("upgrade", (request, socket, head) => {
    seen.push({
      method: "UPGRADE",
      url: request.url ?? "",
      signature: String(request.headers["x-moss-device"]),
      body: "",
    });
    if (options.holdUpgrade) return;
    sockets.handleUpgrade(request, socket, head, (client) => {
      if (options.closeWith) {
        client.close(options.closeWith, "closed");
        return;
      }
      client.on("message", (data: Buffer) => client.send(Buffer.concat([Buffer.from([9]), data])));
    });
  });
  cleanups.push(() => sockets.close());
  const roomsUrl = await listen(rooms);
  const client = new DocumentRoomClient(() => ({
    origin: roomsUrl,
    fetchPrefix: roomApiPrefix,
    sign: (method, target) => `signed:${method}:${target}`,
  }));
  const relay = new DocumentRoomSockets(client, () => [appOrigin]);
  cleanups.push(() => relay.close());
  const routes = documentRoomRoutes(client, relay);
  const engine = createServer();
  engine.on("upgrade", (request, socket, head) => {
    if (!relay.handleUpgrade(request, socket, head)) socket.destroy();
  });
  const engineUrl = await listen(engine);
  return { seen, routes, relay, engineUrl };
}

function open(engineUrl: string, ticket: string, origin = appOrigin): WebSocket {
  const socket = new WebSocket(`${engineUrl.replace("http", "ws")}${documentRoomSocketPath}?ticket=${ticket}`, {
    headers: { origin },
  });
  cleanups.push(() => socket.terminate());
  return socket;
}

function refusal(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => {
    socket.on("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
    socket.on("error", () => resolve(-1));
  });
}

describe("document rooms through the engine", () => {
  it("asks the rooms for the status and the seed with calls signed for the rooms' own paths", async () => {
    const { seen, routes } = await setup();
    const status = await routes.request(`/items/${itemId}/room`);
    expect(await status.json()).toEqual({ identity: null, currentVersion: 3 });
    const seed = await routes.request(`/items/${itemId}/room/seed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ baseVersion: 3, state: "AQ==" }),
    });
    expect(await seed.json()).toEqual({ identity });
    expect(seen.map((call) => [call.method, call.url, call.signature])).toEqual([
      ["GET", `${roomApiPrefix}/documents/${itemId}`, `signed:GET:${roomApiPrefix}/documents/${itemId}`],
      ["POST", `${roomApiPrefix}/documents/${itemId}/seed`, `signed:POST:${roomApiPrefix}/documents/${itemId}/seed`],
    ]);
    expect((await routes.request(`/items/not-an-id!/room/seed`, { method: "POST", body: "{}" })).status).toBe(400);
  });

  it("hands a ticket over with the status to who is entering a room that exists, and only then", async () => {
    const { routes, engineUrl } = await setup({ seeded: true });
    const entering = await routes.request(`/items/${itemId}/room?enter=1`);
    expect(entering.headers.get("cache-control")).toBe("no-store");
    const entry = (await entering.json()) as { identity: string; currentVersion: number; ticket: string };
    expect(entry).toEqual({ identity, currentVersion: 3, ticket: expect.any(String) });
    const browser = open(engineUrl, entry.ticket);
    await new Promise((resolve, reject) => {
      browser.on("open", resolve);
      browser.on("error", reject);
    });
    expect(await refusal(open(engineUrl, entry.ticket))).toBe(401);
    expect(await (await routes.request(`/items/${itemId}/room`)).json()).toEqual({ identity, currentVersion: 3 });
    const empty = await setup();
    expect(await (await empty.routes.request(`/items/${itemId}/room?enter=1`)).json()).toEqual({
      identity: null,
      currentVersion: 3,
    });
  });

  it("carries the browser's messages to the room and back, once per ticket", async () => {
    const { seen, routes, engineUrl } = await setup();
    const issued = await routes.request(`/items/${itemId}/room/ticket`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identity }),
    });
    const { ticket } = (await issued.json()) as { ticket: string };
    const browser = open(engineUrl, ticket);
    const answer = await new Promise<Buffer>((resolve, reject) => {
      browser.on("open", () => browser.send(Buffer.from([1, 2, 3])));
      browser.on("message", (data: Buffer) => resolve(data));
      browser.on("error", reject);
    });
    expect([...answer]).toEqual([9, 1, 2, 3]);
    const connect = `${roomApiPrefix}/documents/${itemId}/connect?identity=${identity}`;
    expect(seen.find((call) => call.method === "UPGRADE")).toMatchObject({
      url: connect,
      signature: `signed:GET:${connect}`,
    });
    expect(await refusal(open(engineUrl, ticket))).toBe(401);
  });

  it("refuses a page from another origin and an unknown ticket", async () => {
    const { relay, engineUrl } = await setup();
    expect(await refusal(open(engineUrl, relay.issue(itemId, identity), "https://evil.example.com"))).toBe(403);
    expect(await refusal(open(engineUrl, "x".repeat(43)))).toBe(401);
  });

  it("passes the room's reason for closing on to the browser", async () => {
    const { relay, engineUrl } = await setup({ closeWith: 4410 });
    const browser = open(engineUrl, relay.issue(itemId, identity));
    const code = await new Promise<number>((resolve) => browser.on("close", (closed) => resolve(closed)));
    expect(code).toBe(4410);
  });

  it("closes the browser that sends too much before the room answers", async () => {
    const { relay, engineUrl } = await setup({ holdUpgrade: true });
    const browser = open(engineUrl, relay.issue(itemId, identity));
    const code = await new Promise<number>((resolve) => {
      browser.on("open", () => {
        for (let part = 0; part < 3; part += 1) browser.send(Buffer.alloc(12 * 1024 * 1024));
      });
      browser.on("close", (closed) => resolve(closed));
    });
    expect(code).toBe(1009);
  });
});
