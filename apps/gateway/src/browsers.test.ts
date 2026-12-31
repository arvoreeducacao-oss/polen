import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { IdentityVerifier, deriveComputerKey, identityHeader, requestTarget, type Person } from "@polen/identity";
import { browserConnectClaim } from "@polen/identity/browser";
import { browserConnectPath, browserLimit, browsersPath } from "./browsers.ts";
import type { ComputerTarget, Computers, OpenResult } from "./computers.ts";
import type { GatewayConfig } from "./config.ts";
import type { DeviceNotice } from "./device-notices.ts";
import { OidcClient } from "./oidc.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { createGateway } from "./server.ts";
import { signedInCookie } from "./testing/sessions.ts";

const publicOrigin = "https://polen.example.com";
const computer = "moss-iara";
const master = randomBytes(32);
const sessionKey = randomBytes(32);
const iara: Person = { sub: "2002", email: "iara@northwind.example.com", name: "Iara" };
const extensionOrigin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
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
  constructor(url: string) {
    this.target = { name: computer, url: new URL(url) };
  }
  nameFor(): string {
    return computer;
  }
  async open(): Promise<OpenResult> {
    this.opened += 1;
    return { state: "ready", target: this.target };
  }
  async running(name: string): Promise<ComputerTarget | null> {
    return this.awake && name === computer ? this.target : null;
  }
  touch(): void {
    return;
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

type Linked = { id: string; device: string; url: string; privateKey: KeyObject };

async function setup() {
  const verifier = new IdentityVerifier({ key: deriveComputerKey(master, computer), computer });
  const seen: { target: string; person: string | null; origin: unknown }[] = [];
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
    seen.push({ target, person: result.claims.person?.email ?? null, origin: request.headers.origin });
    sockets.handleUpgrade(request, socket, head, (client) =>
      client.on("message", (data) => client.send(`engine:${String(data)}`)),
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
  const notices: DeviceNotice[] = [];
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
    deviceNotices: (notice) => notices.push(notice),
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);
  const { cookie } = await signedInCookie({ people, sessionKey, person: iara, computer });
  const page = { cookie, origin: publicOrigin, "x-polen": "1", "content-type": "application/json" };

  const create = (body: unknown, headers: Record<string, string> = page) =>
    fetch(`${base}${browsersPath}`, { method: "POST", headers, body: JSON.stringify(body) });

  const link = async (name = "Work Chrome"): Promise<Linked> => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const { kty, crv, x, y } = publicKey.export({ format: "jwk" });
    const response = await create({ name, publicKey: { kty, crv, x, y } });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { browser: { id: string }; device: string; url: string };
    return { id: body.browser.id, device: body.device, url: body.url, privateKey };
  };

  const connectTarget = (linked: Linked, overrides: { ts?: number; nonce?: string; key?: KeyObject } = {}) => {
    const ts = overrides.ts ?? Math.floor(Date.now() / 1000);
    const nonce = overrides.nonce ?? randomBytes(16).toString("base64url");
    const claim = browserConnectClaim({
      host: "polen.example.com",
      path: browserConnectPath,
      device: linked.device,
      ts,
      nonce,
    });
    const sig = sign("sha256", Buffer.from(claim), {
      key: overrides.key ?? linked.privateKey,
      dsaEncoding: "ieee-p1363",
    });
    const query = new URLSearchParams({ device: linked.device, ts: String(ts), nonce, sig: sig.toString("base64url") });
    return `${browserConnectPath}?${query.toString()}`;
  };

  const connectStatus = (target: string) =>
    new Promise<number>((resolve) => {
      const request = httpRequest(`${base}${target}`, {
        headers: { connection: "Upgrade", upgrade: "websocket", origin: extensionOrigin },
      });
      request.on("response", (response) => resolve(response.statusCode ?? 0));
      request.on("upgrade", (_response, socket) => {
        socket.destroy();
        resolve(101);
      });
      request.end();
    });

  const open = (target: string) => {
    const client = new WebSocket(`${base.replace("http", "ws")}${target}`, { origin: extensionOrigin });
    cleanups.push(() => client.close());
    return client;
  };

  const closeCode = (client: WebSocket) =>
    new Promise<number>((resolve) => client.on("close", (code) => resolve(code)));

  const opened = (client: WebSocket) =>
    new Promise<void>((resolve, reject) => {
      client.on("open", () => resolve());
      client.on("error", reject);
    });

  const list = async (headers: Record<string, string> = { cookie }) => fetch(`${base}${browsersPath}`, { headers });

  const unlink = (id: string) => fetch(`${base}${browsersPath}/${id}`, { method: "DELETE", headers: page });

  return {
    base,
    cookie,
    page,
    people,
    computers,
    seen,
    notices,
    create,
    link,
    connectTarget,
    connectStatus,
    open,
    closeCode,
    opened,
    list,
    unlink,
  };
}

describe("browsers linked from the web app", () => {
  it("links a browser from the signed-in page, tells the person, and lists it", async () => {
    const { link, list, notices } = await setup();

    const linked = await link();

    expect(linked.device).toBe(`${linked.id}_${computer}`);
    expect(linked.url).toBe(`wss://polen.example.com${browserConnectPath}`);
    expect(notices).toEqual([
      expect.objectContaining({
        email: iara.email,
        device: { id: `browser:${linked.id}`, kind: "browser", name: "Work Chrome" },
      }),
    ]);
    const listed = (await (await list()).json()) as {
      browsers: { id: string; name: string; lastSeenAt: string | null }[];
    };
    expect(listed.browsers).toEqual([
      expect.objectContaining({ id: linked.id, name: "Work Chrome", lastSeenAt: null }),
    ]);
  });

  it("refuses to link without a signed-in page, a valid key, or room for one more", async () => {
    const { create, list, cookie, page, link } = await setup();
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const { kty, crv, x, y } = publicKey.export({ format: "jwk" });
    const body = { name: "Chrome", publicKey: { kty, crv, x, y } };

    expect((await create(body, { "content-type": "application/json" })).status).toBe(401);
    expect((await create(body, { cookie, "content-type": "application/json" })).status).toBe(403);
    expect((await create(body, { ...page, origin: "https://evil.example.com" })).status).toBe(403);
    expect((await create({ name: "Chrome", publicKey: { kty: "OKP", crv: "Ed25519", x } })).status).toBe(400);
    expect((await list({})).status).toBe(401);

    for (let index = 0; index < browserLimit; index += 1) await link(`Chrome ${index}`);
    const full = await create(body);
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many_browsers" });
  });

  it("bridges a signed browser to its owner's computer without the extension origin and without waking it", async () => {
    const { link, connectTarget, open, seen, computers } = await setup();
    const linked = await link();

    const client = open(connectTarget(linked));
    const reply = await new Promise<string>((resolve, reject) => {
      client.on("open", () => client.send("hello"));
      client.on("message", (data) => resolve(String(data)));
      client.on("error", reject);
    });

    expect(reply).toBe("engine:hello");
    expect(seen).toEqual([
      {
        target: `/api/user-browser/link?device=${linked.id}&name=Work+Chrome`,
        person: iara.email,
        origin: undefined,
      },
    ]);
    expect(computers.opened).toBe(0);
  });

  it("turns away a replayed, expired or forged connect", async () => {
    const { link, connectTarget, connectStatus, open, opened, seen } = await setup();
    const linked = await link();
    const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const target = connectTarget(linked);

    await opened(open(target));
    expect(await connectStatus(target)).toBe(401);
    expect(await connectStatus(connectTarget(linked, { ts: Math.floor(Date.now() / 1000) - 600 }))).toBe(401);
    expect(await connectStatus(connectTarget(linked, { key: stranger }))).toBe(401);
    expect(await connectStatus(`${browserConnectPath}?device=nope`)).toBe(401);
    expect(seen).toHaveLength(1);
  });

  it("answers that the computer is asleep without starting it", async () => {
    const { link, connectTarget, connectStatus, computers } = await setup();
    const linked = await link();
    computers.awake = false;

    expect(await connectStatus(connectTarget(linked))).toBe(503);
    expect(computers.opened).toBe(0);
  });

  it("closes the link when the browser is unlinked and tells the extension to forget it", async () => {
    const { link, connectTarget, open, opened, closeCode, unlink, list } = await setup();
    const linked = await link();
    const client = open(connectTarget(linked));
    await opened(client);
    const closed = new Promise<void>((resolve) => client.on("close", () => resolve()));

    expect((await unlink(linked.id)).status).toBe(200);
    await closed;
    expect(((await (await list()).json()) as { browsers: unknown[] }).browsers).toEqual([]);

    expect(await closeCode(open(connectTarget(linked)))).toBe(4401);
  });

  it("tells the extension the account is blocked", async () => {
    const { link, connectTarget, open, closeCode, people } = await setup();
    const linked = await link();
    await people.update(computer, (state) => ({ ...state, blocked: true }));

    expect(await closeCode(open(connectTarget(linked)))).toBe(4403);
  });
});
