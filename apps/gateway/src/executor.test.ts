import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { IdentityVerifier, deriveComputerKey, identityHeader, requestTarget, type Person } from "@polen/identity";
import { deviceHeader, deviceHeaders, signDesktopCall } from "@polen/identity/device";
import { brand } from "@polen/shared/brand";
import type { ComputerTarget, Computers, OpenResult } from "./computers.ts";
import type { GatewayConfig } from "./config.ts";
import { fromDesktopApp } from "./desktop-window.ts";
import { executorConnectPath } from "./executor.ts";
import { OidcClient } from "./oidc.ts";
import { safeNext } from "./own-path.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { newDevice } from "./relay/devices.ts";
import { createGateway } from "./server.ts";
import { signedInCookie } from "./testing/sessions.ts";

const publicOrigin = "https://polen.example.com";
const computer = "moss-iara";
const master = randomBytes(32);
const sessionKey = randomBytes(32);
const iara: Person = { sub: "2002", email: "iara@northwind.example.com", name: "Iara" };
const bruno: Person = { sub: "2003", email: "bruno@northwind.example.com", name: "Bruno" };
const brunoComputer = "moss-bruno";
const desktopAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ${brand.slug}/0.1.0 Chrome/140.0.7339.41 Electron/45.3.0 Safari/537.36`;
const browserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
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
  nameFor(person: Person): string {
    return person.sub === bruno.sub ? brunoComputer : computer;
  }
  async open(): Promise<OpenResult> {
    this.opened += 1;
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

type Desktop = { id: string; token: string; privateKey: KeyObject };

async function setup(options: { recheckSocketsEveryMs?: number } = {}) {
  const verifier = new IdentityVerifier({ key: deriveComputerKey(master, computer), computer });
  const seen: { target: string; person: string | null; authorization: unknown; signature: unknown }[] = [];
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
    seen.push({
      target,
      person: result.claims.person?.email ?? null,
      authorization: request.headers.authorization,
      signature: request.headers[deviceHeader],
    });
    sockets.handleUpgrade(request, socket, head, (client) =>
      client.on("message", (data) => client.send(`mac:${String(data)}`)),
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
  const startReplica = async () => {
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
      ...(options.recheckSocketsEveryMs ? { recheckSocketsEveryMs: options.recheckSocketsEveryMs } : {}),
    });
    cleanups.push(() => gateway.close());
    return listen(gateway.server);
  };
  const base = await startReplica();
  const { cookie } = await signedInCookie({ people, sessionKey, person: iara, computer });

  const linkDesktop = async (withKey = true): Promise<Desktop> => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const created = newDevice({
      computer,
      name: "Iara's MacBook",
      person: iara,
      now: new Date(),
      ...(withKey ? { publicKey: String(publicKey.export({ format: "jwk" }).x) } : {}),
    });
    await people.update(computer, (state) => ({ ...state, devices: [...state.devices, created.device] }));
    return { id: created.device.id, token: created.token, privateKey };
  };
  const signature = (desktop: Desktop, privateKey = desktop.privateKey) =>
    signDesktopCall({
      privateKey,
      device: { kind: "desktop", computer, id: desktop.id },
      method: "GET",
      target: executorConnectPath,
      body: "",
    });
  const connectStatus = (headers: Record<string, string>) =>
    new Promise<number>((resolve) => {
      const request = httpRequest(`${base}${executorConnectPath}`, {
        headers: { connection: "Upgrade", upgrade: "websocket", ...headers },
      });
      request.on("response", (response) => resolve(response.statusCode ?? 0));
      request.on("upgrade", (_response, socket) => {
        socket.destroy();
        resolve(101);
      });
      request.end();
    });
  const open = (headers: Record<string, string>) => {
    const client = new WebSocket(`${base.replace("http", "ws")}${executorConnectPath}`, { headers });
    cleanups.push(() => client.close());
    return client;
  };
  const unlink = (id: string) =>
    fetch(`${base}/gateway/relay/devices/${id}`, {
      method: "DELETE",
      headers: { cookie, origin: publicOrigin, "x-polen": "1" },
    });
  const windowTicket = (desktop: Desktop, signed = true) =>
    fetch(`${base}/gateway/desktop/window-ticket`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${desktop.token}`,
        ...(signed
          ? {
              ...deviceHeaders(
                signDesktopCall({
                  privateKey: desktop.privateKey,
                  device: { kind: "desktop", computer, id: desktop.id },
                  method: "POST",
                  target: "/gateway/desktop/window-ticket",
                  body: "",
                }),
              ),
            }
          : {}),
      },
    });
  const redeem = (url: string, headers: Record<string, string> = {}) =>
    fetch(url.replace(publicOrigin, base), { redirect: "manual", headers: { "user-agent": desktopAgent, ...headers } });
  return {
    linkDesktop,
    signature,
    connectStatus,
    open,
    unlink,
    computers,
    seen,
    windowTicket,
    redeem,
    people,
    base,
    cookie,
    startReplica,
  };
}

describe("local executor channel through the gateway", () => {
  it("bridges a signed desktop to its owner's computer, without the device credentials and without waking it", async () => {
    const { linkDesktop, signature, open, computers, seen } = await setup();
    const desktop = await linkDesktop();

    const client = open({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signature(desktop)) });
    const reply = await new Promise<string>((resolve, reject) => {
      client.on("open", () => client.send("hello"));
      client.on("message", (data) => resolve(String(data)));
      client.on("error", reject);
    });

    expect(reply).toBe("mac:hello");
    expect(seen).toEqual([
      {
        target: `/api/executor/desktop?device=${desktop.id}&name=Iara%27s+MacBook`,
        person: "iara@northwind.example.com",
        authorization: undefined,
        signature: undefined,
      },
    ]);
    expect(computers.opened).toBe(0);
    expect(computers.touched).toBe(0);
  });

  it("turns away a desktop that cannot prove it holds the device key", async () => {
    const { linkDesktop, signature, connectStatus, open, seen } = await setup();
    const desktop = await linkDesktop();
    const stranger = generateKeyPairSync("ed25519").privateKey;
    const signed = signature(desktop);

    expect(await connectStatus({})).toBe(401);
    expect(await connectStatus({ authorization: `Bearer ${desktop.token}` })).toBe(401);
    expect(
      await connectStatus({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signature(desktop, stranger)) }),
    ).toBe(401);
    const first = open({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signed) });
    await new Promise<void>((resolve, reject) => {
      first.on("open", () => resolve());
      first.on("error", reject);
    });
    expect(await connectStatus({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signed) })).toBe(401);
    expect(seen).toHaveLength(1);
  });

  it("refuses a desktop linked without a device key, and a desktop of someone else's signature", async () => {
    const { linkDesktop, signature, connectStatus } = await setup();
    const tokenOnly = await linkDesktop(false);
    const other = await linkDesktop();

    expect(
      await connectStatus({ authorization: `Bearer ${tokenOnly.token}`, ...deviceHeaders(signature(tokenOnly)) }),
    ).toBe(403);
    expect(
      await connectStatus({ authorization: `Bearer ${tokenOnly.token}`, ...deviceHeaders(signature(other)) }),
    ).toBe(403);
    expect(
      await connectStatus({
        authorization: `Bearer ${other.token}`,
        ...deviceHeaders(signature({ ...other, id: tokenOnly.id }, other.privateKey)),
      }),
    ).toBe(401);
  });

  it("answers that the computer is asleep without starting it", async () => {
    const { linkDesktop, signature, connectStatus, computers } = await setup();
    const desktop = await linkDesktop();
    computers.awake = false;

    expect(
      await connectStatus({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signature(desktop)) }),
    ).toBe(503);
    expect(computers.opened).toBe(0);
  });

  it("closes the executor channel as soon as the desktop is unlinked", async () => {
    const { linkDesktop, signature, open, unlink } = await setup();
    const desktop = await linkDesktop();
    const client = open({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signature(desktop)) });
    await new Promise<void>((resolve, reject) => {
      client.on("open", () => resolve());
      client.on("error", reject);
    });
    const closed = new Promise<void>((resolve) => client.on("close", () => resolve()));

    await unlink(desktop.id);
    await closed;

    expect(client.readyState).toBe(WebSocket.CLOSED);
  });

  it("closes the executor channel when another replica unlinks the desktop or the company blocks the person", async () => {
    const { linkDesktop, signature, open, people } = await setup({ recheckSocketsEveryMs: 40 });
    const connected = async (desktop: Desktop) => {
      const client = open({ authorization: `Bearer ${desktop.token}`, ...deviceHeaders(signature(desktop)) });
      await new Promise<void>((resolve, reject) => {
        client.on("open", () => resolve());
        client.on("error", reject);
      });
      return { client, closed: new Promise<void>((resolve) => client.on("close", () => resolve())) };
    };
    const unlinked = await linkDesktop();
    const kept = await linkDesktop();
    const first = await connected(unlinked);
    const second = await connected(kept);

    await people.update(computer, (state) => ({
      ...state,
      devices: state.devices.filter((device) => device.id !== unlinked.id),
    }));
    await first.closed;
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(second.client.readyState).toBe(WebSocket.OPEN);

    await people.update(computer, (state) => ({ ...state, blocked: true }));
    await second.closed;
  });
});

describe("the desktop window's own way in", () => {
  it("lets a signed desktop open one web session for its window, named after it", async () => {
    const { linkDesktop, windowTicket, redeem, people } = await setup();
    const desktop = await linkDesktop();

    const issued = await windowTicket(desktop);
    const { url } = (await issued.json()) as { url: string };
    const first = await redeem(`${url}&next=${encodeURIComponent("/?shell=desktop-mac")}`);
    const again = await redeem(url);

    expect(issued.status).toBe(201);
    expect(url.startsWith(`${publicOrigin}/gateway/desktop/window?ticket=${computer}.`)).toBe(true);
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toBe("/?shell=desktop-mac");
    expect(first.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(again.status).toBe(400);
    const { sessions, windowTickets } = await people.read(computer);
    expect(sessions.filter((session) => session.device)).toEqual([
      expect.objectContaining({ agent: "Iara's MacBook", device: desktop.id, mobile: false }),
    ]);
    expect(windowTickets).toEqual([]);
  });

  it("keeps the window signed in when its next page lands on another replica that checked the person a moment ago", async () => {
    const { linkDesktop, windowTicket, redeem, cookie, startReplica } = await setup();
    const replica = await startReplica();
    const desktop = await linkDesktop();
    const sessionsOn = (session: string) => fetch(`${replica}/gateway/sessions`, { headers: { cookie: session } });
    expect((await sessionsOn(cookie)).status).toBe(200);

    const { url } = (await (await windowTicket(desktop)).json()) as { url: string };
    const redeemed = await redeem(url);
    const windowCookie = (redeemed.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    expect(redeemed.status).toBe(302);
    expect(windowCookie.startsWith("__Host-polen_session=")).toBe(true);
    expect((await sessionsOn(windowCookie)).status).toBe(200);
  });

  it("refuses a desktop without its key, and a ticket that expired", async () => {
    const { linkDesktop, windowTicket, redeem, people } = await setup();
    const desktop = await linkDesktop();
    const tokenOnly = await linkDesktop(false);

    expect((await windowTicket(desktop, false)).status).toBe(401);
    expect((await windowTicket(tokenOnly)).status).toBe(403);
    const { url } = (await (await windowTicket(desktop)).json()) as { url: string };
    await people.update(computer, (state) => ({
      ...state,
      windowTickets: state.windowTickets.map((ticket) => ({ ...ticket, expiresAt: new Date(0).toISOString() })),
    }));
    expect((await redeem(url)).status).toBe(400);
    expect((await people.read(computer)).sessions.filter((session) => session.device)).toEqual([]);
  });

  it("ends the window's session when the desktop is unlinked", async () => {
    const { linkDesktop, windowTicket, redeem, unlink, people } = await setup();
    const desktop = await linkDesktop();
    const { url } = (await (await windowTicket(desktop)).json()) as { url: string };
    await redeem(url);
    const before = (await people.read(computer)).sessions.filter((session) => session.device === desktop.id);

    await unlink(desktop.id);

    expect(before).toHaveLength(1);
    expect((await people.read(computer)).sessions.filter((session) => session.device === desktop.id)).toEqual([]);
  });

  it("only sends the window back to a page of its own", () => {
    expect(safeNext("/?shell=desktop-mac")).toBe("/?shell=desktop-mac");
    expect(safeNext("//evil.example.com/")).toBe("/");
    expect(safeNext("https://evil.example.com/")).toBe("/");
    expect(safeNext("/\\evil.example.com")).toBe("/");
    expect(safeNext("/\t/evil.example.com")).toBe("/");
    expect(safeNext(null)).toBe("/");
    for (const hostile of ["/%09/evil.example.com", "/\t/evil", "/%5c/evil", "/\n/evil", "/\\/evil"]) {
      expect(new URL(safeNext(hostile), publicOrigin).origin).toBe(publicOrigin);
    }
  });

  it("keeps the window on its own site when the page it asks for hides a second slash behind a tab or a backslash", async () => {
    const { linkDesktop, windowTicket, redeem } = await setup();
    const desktop = await linkDesktop();

    for (const next of ["/%09/evil.example.com", "/%5c/evil.example.com", "%2F%09%2Fevil.example.com"]) {
      const { url } = (await (await windowTicket(desktop)).json()) as { url: string };
      const answer = await redeem(`${url}&next=${next}`);
      expect(answer.status).toBe(302);
      expect(new URL(answer.headers.get("location") ?? "", publicOrigin).origin).toBe(publicOrigin);
    }
  });

  it("opens a ticket only inside the desktop app, so a link sent to someone's browser signs nobody in", async () => {
    const { linkDesktop, windowTicket, redeem, people } = await setup();
    const desktop = await linkDesktop();
    const { url } = (await (await windowTicket(desktop)).json()) as { url: string };

    const fromBrowser = await redeem(url, { "user-agent": browserAgent });
    const fromAnotherApp = await redeem(url, { "user-agent": `${browserAgent} Northwind/1.0 Electron/45.3.0` });

    expect(fromBrowser.status).toBe(400);
    expect(fromBrowser.headers.get("set-cookie")).toBeNull();
    expect(fromAnotherApp.status).toBe(400);
    expect((await people.read(computer)).sessions.filter((session) => session.device)).toEqual([]);
    expect((await redeem(url)).status).toBe(302);
  });

  it("never swaps someone who is already signed in for the ticket's owner", async () => {
    const { linkDesktop, windowTicket, redeem, people } = await setup();
    const desktop = await linkDesktop();
    const signedInAsBruno = await signedInCookie({ people, sessionKey, person: bruno, computer: brunoComputer });
    const signedInAsIara = await signedInCookie({ people, sessionKey, person: iara, computer });
    const { url } = (await (await windowTicket(desktop)).json()) as { url: string };

    const overBruno = await redeem(url, { cookie: signedInAsBruno.cookie });

    expect(overBruno.status).toBe(400);
    expect(overBruno.headers.get("set-cookie")).toBeNull();
    expect((await people.read(computer)).sessions.filter((session) => session.device)).toEqual([]);
    expect((await redeem(url, { cookie: signedInAsIara.cookie })).status).toBe(302);
  });

  it("recognizes the desktop app by its own product and Electron in the user agent", () => {
    expect(fromDesktopApp(desktopAgent)).toBe(true);
    expect(fromDesktopApp(browserAgent)).toBe(false);
    expect(fromDesktopApp(`${browserAgent} Electron/45.3.0`)).toBe(false);
    expect(fromDesktopApp(`${browserAgent} ${brand.slug}/0.1.0`)).toBe(false);
    expect(fromDesktopApp(`${browserAgent} x${brand.slug}/0.1.0 Electron/45.3.0`)).toBe(false);
    expect(fromDesktopApp(undefined)).toBe(false);
  });
});
