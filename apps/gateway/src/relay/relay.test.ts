import { randomBytes } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { IdentityVerifier, deriveComputerKey, identityHeader, requestTarget, type Person } from "@polen/identity";
import type { ComputerTarget, Computers, OpenResult } from "../computers.ts";
import type { GatewayConfig } from "../config.ts";
import { OidcClient } from "../oidc.ts";
import { MemoryPersonStore } from "../push/store.ts";
import { createGateway } from "../server.ts";
import { signedInCookie } from "../testing/sessions.ts";
import { readDeviceToken } from "./devices.ts";

const publicOrigin = "https://polen.example.com";
const computer = "moss-ada";
const master = randomBytes(32);
const sessionKey = randomBytes(32);
const ada: Person = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

class FakeComputers implements Computers {
  target: ComputerTarget;
  awake = true;
  opened = 0;
  touched = 0;
  constructor(url: string) {
    this.target = { name: computer, url: new URL(url) };
  }
  nameFor(): string {
    return computer;
  }
  async open(): Promise<OpenResult> {
    this.opened += 1;
    if (!this.awake) {
      this.awake = true;
      return { state: "starting", name: computer };
    }
    return { state: "ready", target: this.target };
  }
  async running(name: string): Promise<ComputerTarget | null> {
    return this.awake && name === computer ? this.target : null;
  }
  touch(): void {
    this.touched += 1;
  }
  report(): void {
    return;
  }
  async ownerOf(): Promise<null> {
    return null;
  }
  async list(): Promise<[]> {
    return [];
  }
  close(): void {
    return;
  }
}

async function setup() {
  const verifier = new IdentityVerifier({ key: deriveComputerKey(master, computer), computer });
  const seen: { target: string; person: string | null; authorization: string | undefined }[] = [];
  const upstream = createServer();
  const sockets = new WebSocketServer({ noServer: true });
  upstream.on("upgrade", (request, socket, head) => {
    const header = request.headers[identityHeader];
    const target = requestTarget(request.url ?? "/");
    const result = verifier.verify({ method: "GET", target, header: Array.isArray(header) ? null : header });
    if (!result.ok) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    seen.push({ target, person: result.claims.person?.email ?? null, authorization: request.headers.authorization });
    sockets.handleUpgrade(request, socket, head, (client) =>
      client.on("message", (data) => client.send(`desk:${String(data)}`)),
    );
  });
  cleanups.push(() => sockets.close());
  const computers = new FakeComputers(await listen(upstream));
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    publicOrigin,
    secure: true,
    allowedDomains: ["northwind.example.com"],
    oidc: { issuer: "https://accounts.google.com", clientId: "moss", requireHostedDomain: true, pictureHosts: [] },
    sessionSeconds: 3600,
    push: null,
    computers: { kind: "static", url: computers.target.url.toString(), name: computer },
  };
  const people = new MemoryPersonStore();
  const gateway = createGateway(config, {
    computers,
    oidc: new OidcClient({
      issuer: "https://accounts.google.com",
      clientId: "moss",
      clientSecret: "unused",
      redirectUri: `${publicOrigin}/gateway/callback`,
      domains: ["northwind.example.com"],
      requireHostedDomain: true,
    }),
    sessionKey,
    identityMasterKey: master,
    people,
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);
  const { cookie } = await signedInCookie({ people, sessionKey, person: ada, computer });
  const browser = (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { cookie, origin: publicOrigin, "x-polen": "1", ...(init.headers as Record<string, string>) },
    });
  const link = async (name = "Ada's laptop") => {
    const response = await browser("/gateway/relay/devices", { method: "POST", body: JSON.stringify({ name }) });
    return { status: response.status, body: (await response.json()) as { token?: string; device?: { id: string } } };
  };
  const connectStatus = (token: string | null) =>
    new Promise<number>((resolve) => {
      const request = httpRequest(`${base}/gateway/relay/connect`, {
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      });
      request.on("response", (response) => resolve(response.statusCode ?? 0));
      request.on("upgrade", (_response, socket) => {
        socket.destroy();
        resolve(101);
      });
      request.end();
    });
  return { base, browser, link, connectStatus, computers, seen, people };
}

describe("desktop relay through the gateway", () => {
  it("links a desktop from the person's page and shows its token only once", async () => {
    const { browser, link } = await setup();
    const created = await link();
    expect(created.status).toBe(201);
    expect(readDeviceToken(`Bearer ${created.body.token}`)).toMatchObject({ computer, id: created.body.device?.id });
    const listed = (await (await browser("/gateway/relay/devices")).json()) as { devices: Record<string, unknown>[] };
    expect(listed.devices).toEqual([
      { id: created.body.device?.id, name: "Ada's laptop", createdAt: expect.any(String) },
    ]);
    expect(JSON.stringify(listed)).not.toContain(created.body.token ?? "missing");
    const foreign = await browser("/gateway/relay/devices", {
      method: "POST",
      headers: { origin: "https://evil.example.com" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(foreign.status).toBe(403);
    expect((await link("<script>")).status).toBe(400);
    for (let index = 0; index < 4; index += 1) await link(`Desk ${index}`);
    expect((await link("One too many")).status).toBe(409);
  });

  it("lets a linked desktop wake the computer, and forgets a desktop once unlinked", async () => {
    const { base, browser, link, computers } = await setup();
    const { body } = await link();
    computers.awake = false;
    const wake = (token: string) =>
      fetch(`${base}/gateway/relay/wake`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    expect(await (await wake(body.token ?? "")).json()).toEqual({ state: "starting" });
    expect(computers.opened).toBe(1);
    expect((await wake("moss1.moss-ada.dev_aaaaaaaaaaaaaaaa." + "x".repeat(43))).status).toBe(401);
    await browser(`/gateway/relay/devices/${body.device?.id}`, { method: "DELETE" });
    expect((await wake(body.token ?? "")).status).toBe(401);
  });

  it("bridges the desktop's socket to its computer as the person, without waking it or keeping it awake", async () => {
    const { base, link, connectStatus, computers, seen } = await setup();
    const { body } = await link();
    const client = new WebSocket(`${base.replace("http", "ws")}/gateway/relay/connect`, {
      headers: { authorization: `Bearer ${body.token}` },
    });
    cleanups.push(() => client.close());
    const reply = await new Promise<string>((resolve, reject) => {
      client.on("open", () => client.send("hello"));
      client.on("message", (data) => resolve(String(data)));
      client.on("error", reject);
    });
    expect(reply).toBe("desk:hello");
    expect(seen[0]).toEqual({
      target: `/api/relay/desktop?device=${body.device?.id}&name=Ada%27s+laptop`,
      person: "ada@northwind.example.com",
      authorization: undefined,
    });
    expect(computers.touched).toBe(0);
    expect(await connectStatus(null)).toBe(401);
    computers.awake = false;
    expect(await connectStatus(body.token ?? "")).toBe(503);
    expect(computers.opened).toBe(0);
  });

  it("drops the open socket of a desktop once it is unlinked, and remembers when it was last seen", async () => {
    const { base, browser, link, people } = await setup();
    const { body } = await link();
    const client = new WebSocket(`${base.replace("http", "ws")}/gateway/relay/connect`, {
      headers: { authorization: `Bearer ${body.token}` },
    });
    cleanups.push(() => client.close());
    await new Promise<void>((resolve, reject) => {
      client.on("open", () => resolve());
      client.on("error", reject);
    });
    const [device] = (await people.read(computer)).devices;
    expect(device?.lastSeenAt).toEqual(expect.any(String));
    const closed = new Promise<void>((resolve) => client.on("close", () => resolve()));
    await browser(`/gateway/relay/devices/${body.device?.id}`, { method: "DELETE" });
    await closed;
    expect(client.readyState).toBe(WebSocket.CLOSED);
  });
});
