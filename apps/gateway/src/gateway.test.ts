import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  deriveComputerKey,
  deriveServiceKey,
  identityHeader,
  identityHeaders,
  IdentityVerifier,
  requestTarget,
} from "@polen/identity";
import {
  DeviceCallVerifier,
  deviceHeader,
  deviceHeaders,
  signDesktopReturnState,
  signDeviceCall,
} from "@polen/identity/device";
import { brandImages, gatewayAccessPath, gatewayDevicesPath, signInHeader, webManifestPath } from "@polen/shared";
import { deckFramePolicy, deckFrameRuntime } from "@polen/shared/deck-frame";
import { StaticComputers, type ComputerTarget, type Computers, type OpenResult } from "./computers.ts";
import type { GatewayConfig } from "./config.ts";
import type { DeviceNotice, DeviceNotifier } from "./device-notices.ts";
import { OidcClient, allowedPicture } from "./oidc.ts";
import { MemoryPersonStore, type PersonStore } from "./push/store.ts";
import { newDevice } from "./relay/devices.ts";
import { withoutSession } from "./sessions.ts";
import { iphoneAgent } from "./testing/sessions.ts";
import { createGateway, safeNext, safePath } from "./server.ts";

const publicOrigin = "https://polen.example.com";
const clientId = "moss-northwind";
const computer = "moss-test";
const master = randomBytes(32);
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Claims = { sub: string; email: string; email_verified: boolean; name?: string; hd?: string; picture?: unknown };

async function fakeIssuer() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "northwind-key", alg: "RS256", use: "sig" };
  const grants = new Map<string, { challenge: string; nonce: string; claims: Claims }>();
  let base = "";
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", base);
    if (url.pathname === "/.well-known/openid-configuration") {
      response.end(
        JSON.stringify({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          jwks_uri: `${base}/jwks`,
        }),
      );
      return;
    }
    if (url.pathname === "/jwks") {
      response.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (url.pathname === "/token" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      const form = new URLSearchParams(body);
      const grant = grants.get(form.get("code") ?? "");
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (!grant || grant.challenge !== challenge || form.get("client_secret") !== "northwind-secret") {
        response.statusCode = 400;
        response.end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      grants.delete(form.get("code") ?? "");
      const idToken = await new SignJWT({ ...grant.claims, nonce: grant.nonce })
        .setProtectedHeader({ alg: "RS256", kid: "northwind-key" })
        .setIssuer(base)
        .setAudience(clientId)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ id_token: idToken, access_token: "unused" }));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  base = await listen(server);
  return {
    base,
    appCredential: (claims: Claims, options: { audience?: string; issuedAt?: number } = {}) =>
      new SignJWT({ ...claims })
        .setProtectedHeader({ alg: "RS256", kid: "northwind-key" })
        .setIssuer(base)
        .setAudience(options.audience ?? "northwind-phone")
        .setIssuedAt(options.issuedAt)
        .setExpirationTime("1h")
        .sign(privateKey),
    approve(authorizeUrl: string, claims: Claims, nonceOverride?: string): string {
      const url = new URL(authorizeUrl);
      const code = randomBytes(12).toString("hex");
      grants.set(code, {
        challenge: url.searchParams.get("code_challenge") ?? "",
        nonce: nonceOverride ?? url.searchParams.get("nonce") ?? "",
        claims,
      });
      return code;
    },
  };
}

const previewFramePolicy =
  "default-src 'none'; script-src 'nonce-0123456789abcdef'; frame-ancestors 'self'; sandbox allow-scripts";

async function fakeComputer() {
  const verifier = new IdentityVerifier({ key: deriveComputerKey(master, computer), computer });
  const seen: {
    path: string;
    person: string | null;
    cookie: string | undefined;
    forwardedHost: unknown;
    legacyIdentity: unknown;
    legacyMarker: unknown;
  }[] = [];
  const check = (request: IncomingMessage) => {
    const header = request.headers[identityHeader];
    const result = verifier.verify({
      method: request.method ?? "GET",
      target: requestTarget(request.url ?? "/"),
      header: Array.isArray(header) ? undefined : header,
    });
    if (!result.ok) return null;
    seen.push({
      path: request.url ?? "",
      person: result.claims.person?.email ?? null,
      cookie: request.headers.cookie,
      forwardedHost: request.headers["x-forwarded-host"],
      legacyIdentity: request.headers["x-moss-identity"],
      legacyMarker: request.headers["x-moss"],
    });
    return result.claims;
  };
  const server = createServer((request, response) => {
    const claims = check(request);
    if (!claims || (!claims.person && request.url === "/api/me")) {
      response.statusCode = 401;
      response.end(JSON.stringify({ error: "signed_out" }));
      return;
    }
    if (request.url === "/api/stream/open") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write("data: one\n\n");
      return;
    }
    if (request.url === "/api/stream") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write("data: one\n\n");
      setTimeout(() => response.end("data: two\n\n"), 400);
      return;
    }
    if (request.url === "/api/artifact-preview/one") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": previewFramePolicy,
      });
      response.end("<!doctype html><title>Preview</title>");
      return;
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ person: claims.person }));
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    if (!check(request)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      client.on("message", (data) => client.send(`echo:${String(data)}`));
    });
  });
  cleanups.push(() => sockets.close());
  return { url: await listen(server), seen };
}

class StartingComputers implements Computers {
  nameFor(): string {
    return computer;
  }
  async open(): Promise<OpenResult> {
    return { state: "starting", name: computer };
  }
  async running(): Promise<ComputerTarget | null> {
    return null;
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

class UnavailableComputers implements Computers {
  nameFor(): string {
    return computer;
  }
  async open(): Promise<OpenResult> {
    return { state: "failed", name: computer };
  }
  async running(): Promise<ComputerTarget | null> {
    return null;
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

function rawGet(base: string, path: string, headers: Record<string, string>) {
  return new Promise<{ status: number; body: string; headers: IncomingMessage["headers"] }>((resolve, reject) => {
    const outgoing = httpRequest(`${base}/`, { path, headers });
    outgoing.on("response", (answer) => {
      let body = "";
      answer.setEncoding("utf8");
      answer.on("data", (chunk: string) => (body += chunk));
      answer.on("end", () => resolve({ status: answer.statusCode ?? 0, body, headers: answer.headers }));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

async function setup(
  options: {
    domains?: string[];
    requireHostedDomain?: boolean;
    pictureHosts?: string[];
    appClientIds?: string[];
    phoneAppUserAgent?: string;
    computers?: Computers;
    people?: PersonStore;
    orgMasterKey?: Buffer;
    deviceNotices?: DeviceNotifier;
    recheckSocketsEveryMs?: number;
    drive?: { url: string; masterKey: Buffer };
    webDir?: string;
  } = {},
) {
  const issuer = await fakeIssuer();
  const upstream = await fakeComputer();
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    publicOrigin,
    secure: true,
    allowedDomains: options.domains ?? ["northwind.example.com"],
    oidc: {
      issuer: issuer.base,
      clientId,
      requireHostedDomain: options.requireHostedDomain ?? true,
      pictureHosts: options.pictureHosts ?? ["lh3.googleusercontent.com"],
    },
    sessionSeconds: 3600,
    push: null,
    computers: { kind: "static", url: upstream.url, name: computer },
    ...(options.drive ? { services: { drive: options.drive.url, org: null } } : {}),
    ...(options.webDir ? { webDir: options.webDir } : {}),
    ...(options.phoneAppUserAgent ? { phoneAppUserAgent: options.phoneAppUserAgent } : {}),
  };
  const gateway = createGateway(config, {
    computers: options.computers ?? new StaticComputers({ url: upstream.url, name: computer }),
    oidc: new OidcClient({
      issuer: issuer.base,
      clientId,
      clientSecret: "northwind-secret",
      redirectUri: `${publicOrigin}/gateway/callback`,
      domains: config.allowedDomains,
      requireHostedDomain: config.oidc.requireHostedDomain,
      pictureHosts: config.oidc.pictureHosts,
      appClientIds: options.appClientIds ?? [],
    }),
    sessionKey: randomBytes(32),
    identityMasterKey: master,
    ...(options.people ? { people: options.people } : {}),
    ...(options.orgMasterKey ? { orgMasterKey: options.orgMasterKey } : {}),
    ...(options.drive ? { driveMasterKey: options.drive.masterKey } : {}),
    ...(options.deviceNotices ? { deviceNotices: options.deviceNotices } : {}),
    ...(options.recheckSocketsEveryMs ? { recheckSocketsEveryMs: options.recheckSocketsEveryMs } : {}),
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);
  const call = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, { redirect: "manual", ...init });
  return { issuer, upstream, base, call, gateway };
}

function cookiesFrom(response: Response): Map<string, string> {
  const jar = new Map<string, string>();
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const index = pair?.indexOf("=") ?? -1;
    if (pair && index > 0) jar.set(pair.slice(0, index), pair.slice(index + 1));
  }
  return jar;
}

const ada: Claims = {
  sub: "1001",
  email: "ada@northwind.example.com",
  email_verified: true,
  name: "Ada",
  hd: "northwind.example.com",
};

async function signIn(
  context: Awaited<ReturnType<typeof setup>>,
  claims: Claims = ada,
  next = "/c/1",
  userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
) {
  const start = await context.call(`/gateway/sign-in?next=${encodeURIComponent(next)}`);
  const authorize = start.headers.get("location") ?? "";
  const login = cookiesFrom(start).get("__Host-polen_login") ?? "";
  const state = new URL(authorize).searchParams.get("state") ?? "";
  const code = context.issuer.approve(authorize, claims);
  const callback = await context.call(`/gateway/callback?code=${code}&state=${state}`, {
    headers: { cookie: `__Host-polen_login=${login}`, "accept-language": "pt-BR", "user-agent": userAgent },
  });
  return { start, authorize, callback, session: cookiesFrom(callback).get("__Host-polen_session") ?? "" };
}

describe("gateway", () => {
  it("sends a signed-out visit to sign-in and tells the app where to sign in", async () => {
    const { call } = await setup();
    const page = await call("/c/1", { headers: { accept: "text/html", "sec-fetch-dest": "document" } });
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/gateway/sign-in?next=%2Fc%2F1");
    const api = await call("/api/me");
    expect(api.status).toBe(401);
    expect(api.headers.get(signInHeader)).toBe("/gateway/sign-in");
  });

  it("loads a preview frame in an iframe with the computer's own policy and nothing of its own", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const frame = await context.call("/api/artifact-preview/one", {
      headers: {
        cookie: `__Host-polen_session=${session}`,
        accept: "text/html",
        "sec-fetch-dest": "iframe",
        "sec-fetch-mode": "navigate",
      },
    });
    expect(frame.status).toBe(200);
    expect(frame.headers.get("content-security-policy")).toBe(previewFramePolicy);
    expect(frame.headers.get("x-frame-options")).toBeNull();
    expect(await frame.text()).toBe("<!doctype html><title>Preview</title>");
  });

  it("serves the slide frame itself, so slides draw while the computer starts", async () => {
    const context = await setup({ computers: new StartingComputers() });
    const { session } = await signIn(context);
    const frame = await context.call("/api/deck-frame?build=one", {
      headers: {
        cookie: `__Host-polen_session=${session}`,
        accept: "text/html",
        "sec-fetch-dest": "iframe",
        "sec-fetch-mode": "navigate",
      },
    });
    expect(frame.status).toBe(200);
    expect(frame.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(frame.headers.get("x-frame-options")).toBeNull();
    expect(frame.headers.get("set-cookie")).toBeNull();
    const html = await frame.text();
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    expect(script).toBe(deckFrameRuntime);
    const hash = createHash("sha256").update(script).digest("base64");
    expect(frame.headers.get("content-security-policy")).toBe(deckFramePolicy(hash));
    expect((await context.call("/api/deck-frame", { method: "POST" })).status).toBe(401);
  });

  it("serves the icons and the app manifest without a session, as an installed app asks for them", async () => {
    const { call } = await setup();
    const manifest = await call(webManifestPath);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
    const icons = ((await manifest.json()) as { icons: { src: string; sizes: string; type: string }[] }).icons;
    for (const icon of icons) {
      const response = await call(icon.src);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(icon.type);
      if (icon.type !== "image/png") continue;
      const body = Buffer.from(await response.arrayBuffer());
      expect(`${body.readUInt32BE(16)}x${body.readUInt32BE(20)}`).toBe(icon.sizes);
    }
    for (const image of brandImages) {
      const response = await call(image.path, { method: "HEAD" });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
    }
    expect((await call("/favicon.svg")).headers.get("content-type")).toBe("image/svg+xml");
    const font = await call("/fonts/figtree.woff2");
    expect(font.status).toBe(200);
    expect(font.headers.get("content-type")).toBe("font/woff2");
    expect(Buffer.from(await font.arrayBuffer()).toString("latin1", 0, 4)).toBe("wOF2");
    expect((await call("/icons/other.png")).status).toBe(401);
    expect((await call(webManifestPath, { method: "POST" })).status).toBe(401);
  });

  it("signs in with the provider and lands where the person was going", async () => {
    const context = await setup();
    const { start, authorize, callback, session } = await signIn(context);
    const url = new URL(authorize);
    expect(start.status).toBe(302);
    expect(url.searchParams.get("hd")).toBe("northwind.example.com");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe(`${publicOrigin}/gateway/callback`);
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/c/1");
    expect(session).not.toBe("");
    const line = callback.headers.getSetCookie().find((value) => value.startsWith("__Host-polen_session="));
    expect(line).toContain("HttpOnly");
    expect(line).toContain("Secure");
    expect(line).toContain("SameSite=Lax");
  });

  it("forwards with a signed identity, without its own cookies and over a forged header", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const response = await context.call("/api/me", {
      headers: {
        cookie: `__Host-polen_session=${session}; theme=dark`,
        ...identityHeaders("v1.forged.forged"),
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      person: { sub: "1001", email: "ada@northwind.example.com", name: "Ada" },
    });
    expect(context.upstream.seen.at(-1)).toMatchObject({
      path: "/api/me",
      person: "ada@northwind.example.com",
      cookie: "theme=dark",
      forwardedHost: "polen.example.com",
    });
    const computerCookie = response.headers.getSetCookie().find((value) => value.startsWith("__Host-polen_computer="));
    expect(computerCookie).toContain("SameSite=None");
    expect(response.headers.get("server-timing")).toMatch(/^session;dur=[\d.]+, open;dur=[\d.]+, computer;dur=[\d.]+$/);
  });

  it("still sends the old identity and request marker names to a computer that has not updated", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    await context.call("/api/me", {
      headers: { cookie: `__Host-polen_session=${session}`, origin: publicOrigin, "x-polen": "1" },
    });
    const seen = context.upstream.seen.at(-1);
    expect(typeof seen?.legacyIdentity).toBe("string");
    expect(seen?.legacyMarker).toBe("1");
  });

  it("never passes a forged old-name identity header to the computer", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const response = await context.call("/api/me", {
      headers: { cookie: `__Host-polen_session=${session}`, "x-moss-identity": "v1.forged.forged" },
    });
    expect(response.status).toBe(200);
    expect(context.upstream.seen.at(-1)?.legacyIdentity).not.toBe("v1.forged.forged");
  });

  it("keeps a person signed in with a session cookie issued under the old name", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const response = await context.call("/api/me", {
      headers: { cookie: `__Host-moss_session=${session}; theme=dark` },
    });
    expect(response.status).toBe(200);
    expect(context.upstream.seen.at(-1)).toMatchObject({ person: "ada@northwind.example.com", cookie: "theme=dark" });
  });

  it("finishes a sign-in that started under the old login cookie name and retires the old session cookie", async () => {
    const context = await setup();
    const start = await context.call("/gateway/sign-in?next=%2Fc%2F1");
    const authorize = start.headers.get("location") ?? "";
    const login = cookiesFrom(start).get("__Host-polen_login") ?? "";
    const state = new URL(authorize).searchParams.get("state") ?? "";
    const code = context.issuer.approve(authorize, ada);
    const callback = await context.call(`/gateway/callback?code=${code}&state=${state}`, {
      headers: { cookie: `__Host-moss_login=${login}` },
    });
    expect(callback.status).toBe(302);
    const lines = callback.headers.getSetCookie();
    expect(lines.find((value) => value.startsWith("__Host-polen_session="))).not.toContain("Max-Age=0");
    expect(lines.find((value) => value.startsWith("__Host-moss_session="))).toContain("Max-Age=0");
    expect(lines.find((value) => value.startsWith("__Host-moss_login="))).toContain("Max-Age=0");
  });

  it("streams server-sent events as they arrive", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const response = await context.call("/api/stream", { headers: { cookie: `__Host-polen_session=${session}` } });
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const started = Date.now();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("data: one");
    expect(Date.now() - started).toBeLessThan(300);
    let rest = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      rest += new TextDecoder().decode(chunk.value);
    }
    expect(rest).toContain("data: two");
  });

  it("proxies a WebSocket only for a signed-in person on the public origin", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const socketUrl = `${context.base.replace("http", "ws")}/api/socket`;
    const client = new WebSocket(socketUrl, {
      headers: { cookie: `__Host-polen_session=${session}`, origin: publicOrigin },
    });
    cleanups.push(() => client.close());
    const echoed = await new Promise<string>((resolve, reject) => {
      client.on("open", () => client.send("hello"));
      client.on("message", (data) => resolve(String(data)));
      client.on("error", reject);
    });
    expect(echoed).toBe("echo:hello");
    expect(context.upstream.seen.at(-1)).toMatchObject({ path: "/api/socket", person: "ada@northwind.example.com" });
    const refused = (headers: Record<string, string>) =>
      new Promise<number>((resolve) => {
        const request = httpRequest(`${context.base}/api/socket`, {
          headers: { connection: "Upgrade", upgrade: "websocket", ...headers },
        });
        request.on("response", (response) => resolve(response.statusCode ?? 0));
        request.on("upgrade", () => resolve(101));
        request.end();
      });
    expect(await refused({ origin: publicOrigin })).toBe(401);
    expect(await refused({ cookie: `__Host-polen_session=${session}`, origin: "https://evil.example.com" })).toBe(403);
  });

  it("keeps the Mac's own channels on the computer out of reach of a browser session", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const cookie = `__Host-polen_session=${session}`;
    const arrival = "?device=dev_aaaaaaaaaaaaaaaa&name=Mac";
    const upgradeStatus = (path: string) =>
      new Promise<number>((resolve) => {
        const request = httpRequest(`${context.base}${path}`, {
          headers: { connection: "Upgrade", upgrade: "websocket", cookie, origin: publicOrigin },
        });
        request.on("response", (response) => resolve(response.statusCode ?? 0));
        request.on("upgrade", (_response, socket) => {
          socket.destroy();
          resolve(101);
        });
        request.end();
      });
    const first = await context.call("/api/me", { headers: { cookie } });
    const computerCookie = `__Host-polen_computer=${cookiesFrom(first).get("__Host-polen_computer") ?? ""}`;
    const seenBefore = context.upstream.seen.length;

    for (const path of [
      "/api/executor/desktop",
      "/api/relay/desktop",
      "/api/x/../executor/desktop",
      "/api/user-browser/link",
    ]) {
      expect(await upgradeStatus(`${path}${arrival}`)).toBe(404);
      expect((await context.call(`${path}${arrival}`, { headers: { cookie } })).status).toBe(404);
      expect(
        (await context.call(`${path}${arrival}`, { headers: { cookie: computerCookie, "sec-fetch-dest": "empty" } }))
          .status,
      ).toBe(404);
    }

    expect(context.upstream.seen.length).toBe(seenBefore);
    expect((await context.call("/api/executor/desktops", { headers: { cookie } })).status).toBe(200);
  });

  it("keeps the engine's Slack turns out of reach of a browser session", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const cookie = `__Host-polen_session=${session}`;
    const seenBefore = context.upstream.seen.length;
    for (const path of [
      "/api/slack/turns",
      "/api/slack",
      "/api/SLACK/turns",
      "/api//slack/turns",
      "/api/%73lack/turns",
      "/api/x/../slack/turns/req_aaaaaaaaaaaa",
    ]) {
      expect((await context.call(path, { headers: { cookie } })).status).toBe(404);
      expect((await context.call(path, { method: "POST", headers: { cookie, "x-moss": "1" } })).status).toBe(404);
    }
    expect(context.upstream.seen.length).toBe(seenBefore);
    expect((await context.call("/api/slackers", { headers: { cookie } })).status).toBe(200);
  });

  it("forwards a cookieless frame request anonymously to the person's computer", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const first = await context.call("/api/me", { headers: { cookie: `__Host-polen_session=${session}` } });
    const computerCookie = cookiesFrom(first).get("__Host-polen_computer") ?? "";
    const runtime = await context.call("/api/artifact-runtime/react.js", {
      headers: { cookie: `__Host-polen_computer=${computerCookie}`, "sec-fetch-dest": "script" },
    });
    expect(runtime.status).toBe(200);
    expect(await runtime.json()).toEqual({ person: null });
    const document = await context.call("/", {
      headers: { cookie: `__Host-polen_computer=${computerCookie}`, "sec-fetch-dest": "document" },
    });
    expect(document.status).toBe(302);
  });

  it("refuses accounts outside the allowed domains or without the hosted domain", async () => {
    const context = await setup();
    const outsider = await signIn(context, {
      ...ada,
      sub: "2002",
      email: "grace@other.example.com",
      hd: "other.example.com",
    });
    expect(outsider.callback.status).toBe(403);
    expect(await outsider.callback.text()).toContain("Esta conta não pode entrar");
    expect(outsider.session).toBe("");
    const personal = await signIn(context, { ...ada, hd: undefined });
    expect(personal.callback.status).toBe(403);
    const unverified = await signIn(context, { ...ada, email_verified: false });
    expect(unverified.callback.status).toBe(403);
  });

  const appSignIn = (
    context: Awaited<ReturnType<typeof setup>>,
    credential: string,
    headers: Record<string, string> = { "sec-fetch-site": "none", origin: "null" },
  ) =>
    context.call("/gateway/app-sign-in", {
      method: "POST",
      body: new URLSearchParams({ credential, next: "/c/1" }),
      headers,
    });

  it("starts a session from the ID token of the phone app", async () => {
    const context = await setup({ appClientIds: ["northwind-phone"] });
    const answer = await appSignIn(context, await context.issuer.appCredential(ada));
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe("/c/1");
    const session = cookiesFrom(answer).get("__Host-polen_session") ?? "";
    const me = await context.call("/api/me", { headers: { cookie: `__Host-polen_session=${session}` } });
    expect(me.status).toBe(200);
  });

  it("tells the page it is inside the phone app only for the user agent it was told", async () => {
    const asked = async (context: Awaited<ReturnType<typeof setup>>, agent: string) =>
      (await context.call("/gateway/phone-app", { headers: { "user-agent": agent } })).json();
    const context = await setup({ phoneAppUserAgent: "NorthwindApp/" });
    expect(await asked(context, "Mozilla/5.0 (Linux; Android 16) NorthwindApp/1.0")).toEqual({ phoneApp: true });
    expect(await asked(context, "Mozilla/5.0 (Linux; Android 16) Chrome/140")).toEqual({ phoneApp: false });
    expect(await asked(await setup(), "NorthwindApp/1.0")).toEqual({ phoneApp: false });
  });

  it("refuses a phone token that is old, from another client or from another company", async () => {
    const context = await setup({ appClientIds: ["northwind-phone"] });
    const old = await context.issuer.appCredential(ada, { issuedAt: Math.floor(Date.now() / 1000) - 11 * 60 });
    const web = await context.issuer.appCredential(ada, { audience: clientId });
    const outsider = await context.issuer.appCredential({
      ...ada,
      email: "eve@other.example.com",
      hd: "other.example.com",
    });
    for (const [credential, status] of [
      [old, 400],
      [web, 400],
      ["not-a-token", 400],
      [outsider, 403],
    ] as const) {
      const answer = await appSignIn(context, credential);
      expect(answer.status).toBe(status);
      expect(cookiesFrom(answer).get("__Host-polen_session")).toBeUndefined();
    }
  });

  it("refuses a phone sign-in posted by another site and one without configured clients", async () => {
    const context = await setup({ appClientIds: ["northwind-phone"] });
    const credential = await context.issuer.appCredential(ada);
    expect((await appSignIn(context, credential, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await appSignIn(context, credential, { origin: "https://evil.example.com" })).status).toBe(403);
    const off = await setup();
    expect((await appSignIn(off, await off.issuer.appCredential(ada))).status).toBe(404);
  });

  it("refuses a callback with a wrong state, a wrong nonce or no login cookie", async () => {
    const context = await setup();
    const start = await context.call("/gateway/sign-in");
    const authorize = start.headers.get("location") ?? "";
    const login = cookiesFrom(start).get("__Host-polen_login") ?? "";
    const code = context.issuer.approve(authorize, ada);
    const wrongState = await context.call(`/gateway/callback?code=${code}&state=nope`, {
      headers: { cookie: `__Host-polen_login=${login}` },
    });
    expect(wrongState.status).toBe(400);
    const state = new URL(authorize).searchParams.get("state") ?? "";
    expect((await context.call(`/gateway/callback?code=${code}&state=${state}`)).status).toBe(400);
    const replayedNonce = context.issuer.approve(authorize, ada, "another-nonce-value");
    const wrongNonce = await context.call(`/gateway/callback?code=${replayedNonce}&state=${state}`, {
      headers: { cookie: `__Host-polen_login=${login}` },
    });
    expect(wrongNonce.status).toBe(400);
  });

  it("keeps the address the person opened when the callback fails", async () => {
    const context = await setup();
    const next = "/drive/i/item_plan?tab=notes";
    const start = await context.call(`/gateway/sign-in?next=${encodeURIComponent(next)}`);
    const authorize = start.headers.get("location") ?? "";
    const state = new URL(authorize).searchParams.get("state") ?? "";
    const code = context.issuer.approve(authorize, ada);
    const withoutCookie = await context.call(`/gateway/callback?code=${code}&state=${encodeURIComponent(state)}`, {
      headers: { "accept-language": "en" },
    });
    expect(withoutCookie.status).toBe(400);
    const retry = `/gateway/sign-in?next=${encodeURIComponent(next)}`;
    expect(await withoutCookie.text()).toContain(`href="${retry.replaceAll("&", "&amp;")}"`);
    const forged = Buffer.from("//northwind.example.org/steal", "utf8").toString("base64url");
    const outside = await context.call(`/gateway/callback?code=${code}&state=token.${forged}`);
    const body = await outside.text();
    expect(body).not.toContain("northwind.example.org");
    expect(body).toContain('href="/gateway/sign-in"');
  });

  it("ignores a tampered session and signs out only from its own origin", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const tampered = `${session.slice(0, -2)}xx`;
    expect((await context.call("/api/me", { headers: { cookie: `__Host-polen_session=${tampered}` } })).status).toBe(
      401,
    );
    const foreign = await context.call("/gateway/sign-out", {
      method: "POST",
      headers: { origin: "https://evil.example.com" },
    });
    expect(foreign.status).toBe(403);
    const out = await context.call("/gateway/sign-out", { method: "POST", headers: { origin: publicOrigin } });
    expect(out.status).toBe(303);
    expect(out.headers.getSetCookie().find((value) => value.startsWith("__Host-polen_session="))).toContain(
      "Max-Age=0",
    );
    expect(out.headers.getSetCookie().find((value) => value.startsWith("__Host-moss_session="))).toContain("Max-Age=0");
  });

  it("only sends people back to its own pages after sign-in", () => {
    expect(safeNext("/c/1?x=2")).toBe("/c/1?x=2");
    expect(safeNext("//evil.example.com")).toBe("/");
    expect(safeNext("https://evil.example.com")).toBe("/");
    expect(safeNext("/\\evil.example.com")).toBe("/");
    expect(safeNext("/.//evil.example.com/x")).toBe("/");
    expect(safeNext("/c/..//evil.example.com")).toBe("/");
    expect(safeNext("/%2e//evil.example.com")).toBe("/");
    expect(safeNext("/gateway/sign-out")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });

  it("keeps every path it links back to on its own site, also after normalizing it", () => {
    expect(safePath("/c/1?x=2")).toBe("/c/1?x=2");
    for (const hostile of [
      "//outro-site.example.com/x",
      "/\\outro-site.example.com/x",
      "/.//outro-site.example.com/x",
      "/c/..//outro-site.example.com",
      "https://outro-site.example.com",
      "",
    ]) {
      expect(safePath(hostile)).toBe("/");
    }
  });

  it("shows the waiting page to every page load while the computer starts and keeps JSON for API calls", async () => {
    const context = await setup({ computers: new StartingComputers() });
    const { session } = await signIn(context);
    const cookie = `__Host-polen_session=${session}`;
    const html = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    const pageLoads: Record<string, string>[] = [
      { cookie, accept: html, "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" },
      { cookie, accept: html, "sec-fetch-dest": "empty", "sec-fetch-mode": "navigate" },
      { cookie, accept: html, "sec-fetch-dest": "empty", "sec-fetch-mode": "same-origin" },
      { cookie, accept: html },
    ];
    for (const headers of pageLoads) {
      const page = await rawGet(context.base, "/c/1", headers);
      expect(page.status).toBe(503);
      expect(page.body).toContain('<meta http-equiv="refresh" content="3">');
      expect(page.body).not.toContain("computer_starting");
    }
    const apiCalls: Record<string, string>[] = [
      { cookie, accept: "application/json", "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" },
      { cookie, accept: "*/*" },
      { cookie, accept: "text/event-stream", "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" },
      { cookie, accept: html, "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" },
    ];
    for (const headers of apiCalls) {
      const api = await rawGet(context.base, "/api/me", headers);
      expect(api.status).toBe(503);
      expect(JSON.parse(api.body)).toEqual({ error: "computer_starting" });
    }
  });

  it("opens the app itself while the computer starts, and keeps JSON for the engine's calls", async () => {
    const webDir = mkdtempSync(join(tmpdir(), "northwind-web-"));
    mkdirSync(join(webDir, "assets"));
    writeFileSync(join(webDir, "index.html"), "<!doctype html><title>Northwind app</title>");
    writeFileSync(join(webDir, "assets", "app-1a2b.js"), "console.log('northwind')");
    writeFileSync(join(webDir, "sw.js"), "self.addEventListener('fetch', () => {})");
    const context = await setup({ computers: new StartingComputers(), webDir });
    const { session } = await signIn(context);
    const cookie = `__Host-polen_session=${session}`;
    const html = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    const navigation = { cookie, accept: html, "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };

    const page = await rawGet(context.base, "/drive/i/item_1", navigation);
    expect(page.status).toBe(200);
    expect(page.body).toContain("Northwind app");
    expect(page.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(page.headers["cache-control"]).toBe("no-store");

    const asset = await rawGet(context.base, "/assets/app-1a2b.js", {
      cookie,
      accept: "*/*",
      "sec-fetch-dest": "script",
    });
    expect(asset.status).toBe(200);
    expect(asset.headers["cache-control"]).toContain("immutable");
    expect(asset.headers["x-content-type-options"]).toBe("nosniff");

    const worker = await rawGet(context.base, "/sw.js", { cookie, accept: "*/*" });
    expect(worker.status).toBe(200);

    for (const path of ["/api/me", "/assets/missing.js", "/assets/..%2f..%2fetc%2fpasswd"]) {
      const answer = await rawGet(context.base, path, { cookie, accept: "*/*" });
      expect(answer.status).toBe(503);
      expect(JSON.parse(answer.body)).toEqual({ error: "computer_starting" });
    }

    const viewer = await rawGet(context.base, "/screens-viewer/", navigation);
    expect(viewer.status).toBe(503);
    expect(viewer.body).not.toContain("Northwind app");

    const signedOut = await rawGet(context.base, "/drive/i/item_1", { accept: html, "sec-fetch-dest": "document" });
    expect(signedOut.status).toBe(302);
  });

  it("keeps the unavailable page when the computer does not start, even with the app at hand", async () => {
    const webDir = mkdtempSync(join(tmpdir(), "northwind-web-"));
    writeFileSync(join(webDir, "index.html"), "<!doctype html><title>Northwind app</title>");
    const context = await setup({ computers: new UnavailableComputers(), webDir });
    const { session } = await signIn(context);
    const page = await rawGet(context.base, "/c/1", {
      cookie: `__Host-polen_session=${session}`,
      accept: "text/html",
      "sec-fetch-dest": "document",
    });
    expect(page.status).toBe(503);
    expect(page.body).not.toContain("Northwind app");
  });

  it("never turns the retry button into a link to another site", async () => {
    const context = await setup({ computers: new UnavailableComputers() });
    const { session } = await signIn(context);
    const headers = { cookie: `__Host-polen_session=${session}`, accept: "text/html", "sec-fetch-dest": "document" };
    for (const hostile of ["//outro-site.example.com/x", "/\\outro-site.example.com/x"]) {
      const page = await rawGet(context.base, hostile, headers);
      expect(page.status).toBe(503);
      expect(page.body).not.toContain("outro-site");
      expect(page.body).toContain('href="/"');
    }
    const ordinary = await rawGet(context.base, "/c/1?x=2", headers);
    expect(ordinary.body).toContain('href="/c/1?x=2"');
  });

  it("sends a hostile return address after sign-in back home", async () => {
    const context = await setup();
    const { callback } = await signIn(context, ada, "/.//evil.example.com/x");
    expect(callback.headers.get("location")).toBe("/");
  });
});

type ListedSession = { id: string; agent: string; os: string | null; mobile: boolean; current: boolean };

describe("signed-in browsers", () => {
  const orgMaster = randomBytes(32);
  const asOrg = (method: string, target: string, body = "") => ({
    ...deviceHeaders(
      signDeviceCall({
        key: deriveServiceKey(orgMaster, "org"),
        device: { kind: "service", name: "org" },
        method,
        target,
        body,
      }),
    ),
  });

  async function signedInTwice(recheckSocketsEveryMs?: number) {
    const people = new MemoryPersonStore();
    const context = await setup({
      people,
      orgMasterKey: orgMaster,
      ...(recheckSocketsEveryMs ? { recheckSocketsEveryMs } : {}),
    });
    const laptop = (await signIn(context)).session;
    const phone = (await signIn(context, ada, "/c/1", iphoneAgent)).session;
    const me = (session: string) => context.call("/api/me", { headers: { cookie: `__Host-polen_session=${session}` } });
    const fromPage = (session: string) => ({
      cookie: `__Host-polen_session=${session}`,
      origin: publicOrigin,
      "x-moss": "1",
    });
    const listed = async (session: string) => {
      const response = await context.call("/gateway/sessions", {
        headers: { cookie: `__Host-polen_session=${session}` },
      });
      return ((await response.json()) as { sessions: ListedSession[] }).sessions;
    };
    return { context, people, laptop, phone, me, fromPage, listed };
  }

  it("lists each sign-in as its own browser and ends one at once when the person removes it", async () => {
    const { context, laptop, phone, me, fromPage, listed } = await signedInTwice();
    const sessions = await listed(laptop);
    expect(sessions.map((item) => [item.agent, item.os, item.mobile, item.current])).toEqual([
      ["Mac · Safari", "macOS", false, true],
      ["iPhone · Safari", "iOS", true, false],
    ]);
    const phoneId = sessions[1]?.id ?? "";
    const forged = await context.call(`/gateway/sessions/${phoneId}`, {
      method: "DELETE",
      headers: { cookie: `__Host-polen_session=${laptop}`, origin: publicOrigin },
    });
    expect(forged.status).toBe(403);
    const before = await me(phone);
    expect(before.status).toBe(200);
    const computerCookie = cookiesFrom(before).get("__Host-polen_computer") ?? "";
    const removed = await context.call(`/gateway/sessions/${phoneId}`, { method: "DELETE", headers: fromPage(laptop) });
    expect(removed.status).toBe(200);
    expect(removed.headers.getSetCookie()).toEqual([]);
    const revoked = await me(phone);
    expect(revoked.status).toBe(401);
    expect(revoked.headers.get(signInHeader)).toBe("/gateway/sign-in");
    const openApp = await context.call("/api/me", {
      headers: { cookie: `__Host-polen_session=${phone}; __Host-polen_computer=${computerCookie}` },
    });
    expect(openApp.status).toBe(401);
    expect(openApp.headers.get(signInHeader)).toBe("/gateway/sign-in");
    expect((await me(laptop)).status).toBe(200);
  });

  it("signs out of every browser, desktop link and notification at once, closing open sockets", async () => {
    const { context, people, laptop, phone, me, fromPage } = await signedInTwice();
    const person = { sub: ada.sub, email: ada.email, name: ada.name ?? null };
    const { device } = newDevice({ computer, name: "Ada's laptop", person, now: new Date() });
    await people.update(computer, (state) => ({ ...state, devices: [device] }));
    const socket = new WebSocket(`${context.base.replace("http", "ws")}/api/socket`, {
      headers: { cookie: `__Host-polen_session=${phone}`, origin: publicOrigin },
    });
    cleanups.push(() => socket.close());
    await new Promise<void>((resolve, reject) => {
      socket.on("open", () => resolve());
      socket.on("error", reject);
    });
    const closed = new Promise<void>((resolve) => socket.on("close", () => resolve()));
    const out = await context.call("/gateway/sessions/sign-out-everywhere", {
      method: "POST",
      headers: fromPage(laptop),
    });
    expect(out.status).toBe(200);
    expect(out.headers.getSetCookie().find((value) => value.startsWith("__Host-polen_session="))).toContain(
      "Max-Age=0",
    );
    await closed;
    expect((await me(laptop)).status).toBe(401);
    expect((await me(phone)).status).toBe(401);
    const state = await people.read(computer);
    expect(state.sessions).toEqual([]);
    expect(state.devices).toEqual([]);
    expect(state.subscriptions).toEqual([]);
  });

  it("closes a browser's sockets and event streams when its session ends on another replica, and keeps the others", async () => {
    const { context, people, laptop, phone, listed } = await signedInTwice(40);
    const phoneId = (await listed(laptop))[1]?.id ?? "";
    const openSocket = async (session: string) => {
      const socket = new WebSocket(`${context.base.replace("http", "ws")}/api/socket`, {
        headers: { cookie: `__Host-polen_session=${session}`, origin: publicOrigin },
      });
      cleanups.push(() => socket.close());
      await new Promise<void>((resolve, reject) => {
        socket.on("open", () => resolve());
        socket.on("error", reject);
      });
      return socket;
    };
    const phoneSocket = await openSocket(phone);
    const laptopSocket = await openSocket(laptop);
    const stream = await context.call("/api/stream/open", { headers: { cookie: `__Host-polen_session=${phone}` } });
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("data: one");
    const phoneClosed = new Promise<void>((resolve) => phoneSocket.on("close", () => resolve()));

    await people.update(computer, (state) => withoutSession(state, phoneId));

    await phoneClosed;
    expect(
      await reader.read().then(
        (chunk) => chunk.done,
        () => true,
      ),
    ).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(laptopSocket.readyState).toBe(WebSocket.OPEN);
  });

  it("stops a cookie from working once the person signs out with it", async () => {
    const { context, laptop, phone, me } = await signedInTwice();
    const out = await context.call("/gateway/sign-out", {
      method: "POST",
      headers: { cookie: `__Host-polen_session=${laptop}`, origin: publicOrigin },
    });
    expect(out.status).toBe(303);
    expect((await me(laptop)).status).toBe(401);
    expect((await me(phone)).status).toBe(200);
  });

  it("signs a browser out when an admin removes it from the company's devices", async () => {
    const { context, laptop, phone, me, listed } = await signedInTwice();
    const phoneId = (await listed(laptop))[1]?.id ?? "";
    const target = `${gatewayDevicesPath}/session:${computer}:${phoneId}`;
    expect((await context.call(target, { method: "DELETE" })).status).toBe(401);
    expect((await context.call(target, { method: "DELETE", headers: asOrg("DELETE", target) })).status).toBe(204);
    expect((await me(phone)).status).toBe(401);
    expect((await me(laptop)).status).toBe(200);
  });

  it("ends every session of a person the company removes and refuses them until they are let back in", async () => {
    const { context, people, laptop, phone, me } = await signedInTwice();
    const block = (blocked: boolean, signer = asOrg) => {
      const body = JSON.stringify({ sub: ada.sub, email: ada.email, blocked });
      return context.call(gatewayAccessPath, {
        method: "POST",
        body,
        headers: signer("POST", gatewayAccessPath, body),
      });
    };
    const unsigned = await context.call(gatewayAccessPath, {
      method: "POST",
      body: JSON.stringify({ sub: ada.sub, email: ada.email, blocked: true }),
    });
    expect(unsigned.status).toBe(401);
    const tampered = JSON.stringify({ sub: ada.sub, email: ada.email, blocked: true });
    expect(
      (
        await context.call(gatewayAccessPath, {
          method: "POST",
          body: tampered,
          headers: asOrg(
            "POST",
            gatewayAccessPath,
            JSON.stringify({ sub: "someone-else", email: ada.email, blocked: true }),
          ),
        })
      ).status,
    ).toBe(401);
    expect((await me(laptop)).status).toBe(200);

    const blocked = await block(true);
    expect(blocked.status).toBe(200);
    expect(await blocked.json()).toEqual({ blocked: true });
    expect((await me(laptop)).status).toBe(401);
    expect((await me(phone)).status).toBe(401);
    expect((await people.read(computer)).sessions).toEqual([]);
    const refused = await signIn(context);
    expect(refused.callback.status).toBe(403);
    expect(refused.session).toBe("");

    expect((await block(false)).status).toBe(200);
    const back = await signIn(context);
    expect(back.callback.status).toBe(302);
    expect((await me(back.session)).status).toBe(200);
  });

  it("tells the organization service when a new phone or computer signs in, not the first or the same browser", async () => {
    const notices: DeviceNotice[] = [];
    const context = await setup({ deviceNotices: (notice) => notices.push(notice) });
    await signIn(context);
    await signIn(context);
    expect(notices).toEqual([]);
    await signIn(context, ada, "/c/1", iphoneAgent);
    expect(notices).toEqual([
      {
        email: "ada@northwind.example.com",
        device: { id: expect.stringMatching(/^session:ses_[a-z0-9]{24}$/), kind: "phone", name: "iPhone · Safari" },
        at: expect.any(Date),
      },
    ]);
  });
});

describe("the profile photo from the sign-in", () => {
  const photo = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";

  it("keeps an allowed photo for the company directory, follows each sign-in, and never sends it to the computer", async () => {
    const people = new MemoryPersonStore();
    const context = await setup({ people });
    const first = await signIn(context, { ...ada, picture: photo });
    expect(first.callback.status).toBe(302);
    expect((await people.read(computer)).picture).toBe(photo);
    const me = await context.call("/api/me", { headers: { cookie: `__Host-polen_session=${first.session}` } });
    expect(await me.json()).toEqual({ person: { sub: "1001", email: "ada@northwind.example.com", name: "Ada" } });

    await signIn(context, { ...ada, picture: `${photo}-new` });
    expect((await people.read(computer)).picture).toBe(`${photo}-new`);
    await signIn(context, ada);
    expect((await people.read(computer)).picture).toBeNull();
  });

  it("drops a photo that is not https on an allowed host, carries a login or a port, or runs too long", async () => {
    const people = new MemoryPersonStore();
    const context = await setup({ people });
    for (const picture of [
      "http://lh3.googleusercontent.com/a/ada",
      "https://photos.example.com/ada.png",
      "https://lh3.googleusercontent.com.example.com/ada",
      "javascript:alert(1)",
      "https://ada@lh3.googleusercontent.com/a/ada",
      "https://lh3.googleusercontent.com:8443/a/ada",
      `https://lh3.googleusercontent.com/${"a".repeat(2000)}`,
      42,
    ]) {
      await people.update(computer, (state) => ({ ...state, picture: photo }));
      const signedIn = await signIn(context, { ...ada, picture });
      expect(signedIn.callback.status).toBe(302);
      expect((await people.read(computer)).picture).toBeNull();
    }
  });

  it("takes photos only from the hosts it is given", () => {
    expect(allowedPicture(photo, [])).toBeNull();
    expect(allowedPicture("https://photos.northwind.example.com/ada.png", ["photos.northwind.example.com"])).toBe(
      "https://photos.northwind.example.com/ada.png",
    );
    expect(allowedPicture(undefined, ["lh3.googleusercontent.com"])).toBeNull();
  });
});

type DriveSeen = { method: string; path: string; headers: IncomingMessage["headers"]; body: string };

async function fakeDrive(
  answer: (decision: string) => unknown,
  approval: (decision: string, email: string) => unknown = () => ({ ok: false }),
) {
  const driveMaster = randomBytes(32);
  const seen: DriveSeen[] = [];
  const gatewayKey = deriveServiceKey(driveMaster, "gateway");
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "service" && device.name === "gateway" ? gatewayKey : null),
    firstUse: async () => true,
  });
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", async () => {
      const path = request.url ?? "/";
      seen.push({ method: request.method ?? "GET", path, headers: request.headers, body });
      if (path === "/drive/internal/apps/authorize") {
        const header = request.headers[deviceHeader];
        const signed = await verifier.verify({
          method: "POST",
          target: path,
          body,
          header: typeof header === "string" ? header : null,
        });
        if (!signed.ok) {
          response.writeHead(401).end();
          return;
        }
        const parsed = JSON.parse(body) as { decision: string };
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(answer(parsed.decision)));
        return;
      }
      if (path === "/drive/internal/apps/approvals") {
        const header = request.headers[deviceHeader];
        const signed = await verifier.verify({
          method: "POST",
          target: path,
          body,
          header: typeof header === "string" ? header : null,
        });
        if (!signed.ok) {
          response.writeHead(401).end();
          return;
        }
        const parsed = JSON.parse(body) as { decision: string; person: { email: string } };
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(approval(parsed.decision, parsed.person.email)));
        return;
      }
      if (path === "/drive/mcp") {
        response.writeHead(401, {
          "content-type": "application/json",
          "www-authenticate": 'Bearer resource_metadata="x"',
          "set-cookie": "leak=1",
        });
        response.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ path }));
    });
  });
  const url = await listen(server);
  return { url, masterKey: driveMaster, seen };
}

const consentAnswer = (decision: string) => ({
  ok: true,
  client: { id: "pdapp_one", name: "Claude <Code>" },
  scopes: ["drive:read", "drive:write", "offline_access"],
  code: decision === "allow" ? "pdc_code" : null,
});

const authorizeQuery = new URLSearchParams({
  client_id: "pdapp_one",
  redirect_uri: "http://localhost:33418/callback",
  response_type: "code",
  code_challenge: "a".repeat(43),
  code_challenge_method: "S256",
  scope: "drive:read drive:write offline_access",
  state: "state-1",
}).toString();

function hiddenFields(html: string): URLSearchParams {
  const form = new URLSearchParams();
  const firstForm = html.slice(0, html.indexOf("</form>"));
  for (const match of firstForm.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) {
    const value = (match[2] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
    form.set(match[1] ?? "", value);
  }
  return form;
}

describe("Drive apps", () => {
  it("serves the discovery documents at the root of the address and passes MCP calls through", async () => {
    const drive = await fakeDrive(consentAnswer);
    const { call } = await setup({ drive });
    const resource = await call("/.well-known/oauth-protected-resource/gateway/drive/mcp");
    expect(resource.status).toBe(200);
    expect(resource.headers.get("access-control-allow-origin")).toBe("*");
    expect(await resource.json()).toEqual({ path: "/drive/apps/resource-metadata" });
    const server = await call("/.well-known/oauth-authorization-server/gateway/drive");
    expect(await server.json()).toEqual({ path: "/drive/apps/server-metadata" });
    expect((await call("/.well-known/oauth-protected-resource/gateway/drive/mcp", { method: "POST" })).status).toBe(
      405,
    );

    const mcp = await call("/gateway/drive/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer pda_token",
        cookie: "__Host-polen_session=abc",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(mcp.status).toBe(401);
    expect(mcp.headers.get("www-authenticate")).toBe('Bearer resource_metadata="x"');
    expect(mcp.headers.get("set-cookie")).toBeNull();
    const forwarded = drive.seen.find((entry) => entry.path === "/drive/mcp");
    expect(forwarded?.headers.authorization).toBe("Bearer pda_token");
    expect(forwarded?.headers.cookie).toBeUndefined();

    const digest = "a".repeat(64);
    const uploaded = await call(`/gateway/drive/blobs?sha256=${digest}`, {
      method: "PUT",
      headers: { authorization: "Bearer pda_token", cookie: "__Host-polen_session=abc", "content-type": "text/html" },
      body: "<p>Rollout</p>",
    });
    expect(await uploaded.json()).toEqual({ path: `/drive/app-blobs?sha256=${digest}` });
    const sent = drive.seen.find((entry) => entry.path.startsWith("/drive/app-blobs"));
    expect(sent?.method).toBe("PUT");
    expect(sent?.body).toBe("<p>Rollout</p>");
    expect(sent?.headers.authorization).toBe("Bearer pda_token");
    expect(sent?.headers.cookie).toBeUndefined();
    expect((await call("/gateway/drive/blobs", { method: "POST", body: "x" })).status).toBe(405);

    const parts = Array.from({ length: 40 }, (_, index) => String(index % 10).repeat(64 * 1024));
    const streamed = await call(`/gateway/drive/blobs?sha256=${"b".repeat(64)}`, {
      method: "PUT",
      headers: { authorization: "Bearer pda_token" },
      body: ReadableStream.from(parts.map((part) => new TextEncoder().encode(part))),
      duplex: "half",
    } as RequestInit);
    expect(streamed.status).toBe(200);
    expect(drive.seen.at(-1)?.body).toBe(parts.join(""));

    const image = await call("/gateway/drive/slack-preview.png?t=abc.def", {
      headers: { cookie: "__Host-moss_session=abc" },
    });
    expect(await image.json()).toEqual({ path: "/drive/slack/preview.png?t=abc.def" });
    const imageCall = drive.seen.find((entry) => entry.path.startsWith("/drive/slack/preview.png"));
    expect(imageCall?.method).toBe("GET");
    expect(imageCall?.headers.cookie).toBeUndefined();
    expect((await call("/gateway/drive/slack-preview.png", { method: "POST", body: "x" })).status).toBe(405);

    const tokenCall = await call("/gateway/drive/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token",
    });
    expect(await tokenCall.json()).toEqual({ path: "/drive/apps/token" });
  });

  it("asks for the sign-in first and comes back to the same request", async () => {
    const drive = await fakeDrive(consentAnswer);
    const context = await setup({ drive });
    const first = await context.call(`/gateway/drive/oauth/authorize?${authorizeQuery}`);
    expect(first.status).toBe(303);
    const next = new URL(first.headers.get("location") ?? "", publicOrigin).searchParams.get("next");
    expect(next).toBe(`/gateway/drive/oauth/authorize?${authorizeQuery}`);
    const { callback } = await signIn(context, ada, next ?? "/");
    expect(callback.headers.get("location")).toBe(`/gateway/drive/oauth/authorize?${authorizeQuery}`);
  });

  it("shows who the app will act as, and sends the code back only after Allow", async () => {
    const drive = await fakeDrive(consentAnswer);
    const context = await setup({ drive });
    const { session } = await signIn(context);
    const cookie = `__Host-polen_session=${session}`;
    const consent = await context.call(`/gateway/drive/oauth/authorize?${authorizeQuery}`, { headers: { cookie } });
    expect(consent.status).toBe(200);
    expect(consent.headers.get("content-security-policy")).toContain("form-action 'self' http://localhost:33418");
    expect(consent.headers.get("referrer-policy")).toBe("same-origin");
    const html = await consent.text();
    expect(html).toContain("Claude &lt;Code&gt;");
    expect(html).toMatch(/<!--email_off-->[^<]*ada@northwind\.example\.com[^<]*<!--\/email_off-->/);
    expect(html).not.toMatch(/sends you back|volta para/);
    const checked = drive.seen.find((entry) => entry.path === "/drive/internal/apps/authorize");
    expect(JSON.parse(checked?.body ?? "{}")).toMatchObject({
      person: { email: "ada@northwind.example.com", sub: "1001" },
      decision: "check",
    });

    const form = hiddenFields(html);
    const post = (body: URLSearchParams, headers: Record<string, string> = {}) =>
      context.call("/gateway/drive/oauth/authorize", {
        method: "POST",
        headers: { cookie, origin: publicOrigin, "content-type": "application/x-www-form-urlencoded", ...headers },
        body: body.toString(),
      });
    expect((await post(form, { origin: "https://evil.example.com" })).status).toBe(403);
    const tampered = new URLSearchParams(form);
    tampered.set("redirect_uri", "http://localhost:9999/callback");
    expect((await post(tampered)).status).toBe(400);
    const withoutSession = await context.call("/gateway/drive/oauth/authorize", {
      method: "POST",
      headers: { origin: publicOrigin, "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    expect(withoutSession.status).toBe(400);

    const allowed = await post(form);
    expect(allowed.status).toBe(302);
    const back = new URL(allowed.headers.get("location") ?? "");
    expect(back.origin + back.pathname).toBe("http://localhost:33418/callback");
    expect(back.searchParams.get("code")).toBe("pdc_code");
    expect(back.searchParams.get("state")).toBe("state-1");
    expect(back.searchParams.get("iss")).toBe(`${publicOrigin}/gateway/drive`);

    const denied = new URLSearchParams(form);
    denied.set("decision", "deny");
    const cancelled = await post(denied);
    const refused = new URL(cancelled.headers.get("location") ?? "");
    expect(refused.searchParams.get("error")).toBe("access_denied");
    expect(refused.searchParams.get("code")).toBeNull();
  });

  it("names the site an https app sends the person back to", async () => {
    const drive = await fakeDrive(consentAnswer);
    const context = await setup({ drive });
    const { session } = await signIn(context);
    const query = new URLSearchParams(authorizeQuery);
    query.set("redirect_uri", "https://claude.example.com/api/callback");
    const page = await context.call(`/gateway/drive/oauth/authorize?${query.toString()}`, {
      headers: { cookie: `__Host-polen_session=${session}`, "accept-language": "en" },
    });
    expect(await page.text()).toContain("sends you back to claude.example.com");
  });

  it("never sends the browser to an address the Drive did not accept", async () => {
    const drive = await fakeDrive(() => ({ ok: false, error: "invalid_redirect_uri", redirectable: false }));
    const context = await setup({ drive });
    const { session } = await signIn(context);
    const page = await context.call(`/gateway/drive/oauth/authorize?${authorizeQuery}`, {
      headers: { cookie: `__Host-polen_session=${session}` },
    });
    expect(page.status).toBe(400);
    expect(page.headers.get("location")).toBeNull();
  });

  it("lets the person answer a save from another tool, after signing in, and never for someone else", async () => {
    const approvalId = `pdw_${"a".repeat(24)}`;
    const decisions: string[] = [];
    const drive = await fakeDrive(consentAnswer, (decision) => {
      decisions.push(decision);
      const summary = {
        tool: "create",
        title: "Launch <notes>",
        folder: "Board",
        bytes: 2048,
        preview: "Ship on Monday",
      };
      if (decision === "view") return { ok: true, app: "Claude Code", summary, status: "pending" };
      return { ok: true, app: "Claude Code", summary, status: decision === "deny" ? "denied" : "allowed" };
    });
    const context = await setup({ drive });
    const first = await context.call(`/gateway/drive/approvals/${approvalId}`);
    expect(first.status).toBe(303);
    const next = new URL(first.headers.get("location") ?? "", publicOrigin).searchParams.get("next");
    expect(next).toBe(`/gateway/drive/approvals/${approvalId}`);
    expect((await context.call("/gateway/drive/approvals/not-an-id")).status).toBe(404);

    const { session } = await signIn(context, ada, next ?? "/");
    const cookie = `__Host-polen_session=${session}`;
    const page = await context.call(`/gateway/drive/approvals/${approvalId}`, { headers: { cookie } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(page.headers.get("referrer-policy")).toBe("same-origin");
    expect(html).toContain("Launch &lt;notes&gt;");
    expect(html).toMatch(/<!--email_off-->[^<]*ada@northwind\.example\.com[^<]*<!--\/email_off-->/);
    expect(html).toContain("<dt>Where</dt><dd>Board</dd>");
    expect(html).not.toContain("Ship on Monday");
    const token = /name="approval" value="([^"]+)"/.exec(html)?.[1] ?? "";
    const post = (decision: string, headers: Record<string, string> = {}, sealed = token) =>
      context.call(`/gateway/drive/approvals/${approvalId}`, {
        method: "POST",
        headers: { cookie, origin: publicOrigin, "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams({ approval: sealed, decision }).toString(),
      });
    expect((await post("allow_once", { origin: "https://evil.example.com" })).status).toBe(403);
    expect((await post("allow_once", {}, "forged")).status).toBe(400);
    expect((await post("drop_table")).status).toBe(400);
    const allowed = await post("allow_always");
    expect(allowed.status).toBe(200);
    expect(decisions).toEqual(["view", "allow_always"]);
    const requested = drive.seen.filter((entry) => entry.path === "/drive/internal/apps/approvals");
    expect(
      requested.every((entry) => (JSON.parse(entry.body) as { person: { email: string } }).person.email === ada.email),
    ).toBe(true);
  });

  it("stays closed when the Drive is not set up", async () => {
    const { call } = await setup();
    expect((await call("/gateway/drive/mcp", { method: "POST" })).status).toBe(404);
    expect((await call(`/gateway/drive/oauth/authorize?${authorizeQuery}`)).status).toBe(404);
  });
});

describe("a gateway that is shutting down", () => {
  it("lets a request already in flight finish and refuses new connections", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const cookie = `__Host-polen_session=${session}`;
    const stream = await context.call("/api/stream", { headers: { cookie } });
    expect(stream.status).toBe(200);

    let drained = false;
    const drain = context.gateway.drain(5_000).then(() => {
      drained = true;
    });
    await expect(context.call("/gateway/health")).rejects.toThrow();
    expect(drained).toBe(false);

    expect(await stream.text()).toBe("data: one\n\ndata: two\n\n");
    await drain;
    expect(drained).toBe(true);
  });

  it("stops at once when nothing is in flight", async () => {
    const context = await setup();
    const started = Date.now();
    await context.gateway.drain(5_000);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("gives up on a request that never ends once the time limit passes", async () => {
    const context = await setup();
    const { session } = await signIn(context);
    const stream = await context.call("/api/stream/open", { headers: { cookie: `__Host-polen_session=${session}` } });
    expect(stream.status).toBe(200);

    const started = Date.now();
    await context.gateway.drain(300);
    expect(Date.now() - started).toBeGreaterThanOrEqual(290);
    await expect(stream.text()).rejects.toThrow();
  });
});

describe("a company sign-in started on a desktop", () => {
  async function linkedDesktop() {
    const people = new MemoryPersonStore();
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const { device } = newDevice({
      computer,
      name: "Ada's laptop",
      person: { sub: ada.sub, email: ada.email, name: "Ada" },
      now: new Date(),
      publicKey: String(publicKey.export({ format: "jwk" }).x),
    });
    await people.update(computer, (state) => ({ ...state, devices: [...state.devices, device] }));
    const state = signDesktopReturnState({
      privateKey,
      device: { kind: "desktop", computer, id: device.id },
      port: 50780,
      nonce: "n".repeat(43),
    });
    return { people, state, ...(await setup({ people })) };
  }

  it("goes back to the desktop's loopback address with only the state and the code", async () => {
    const { call, state, upstream } = await linkedDesktop();
    const query = new URLSearchParams({
      state,
      code: "code-from-northwind",
      scope: "files.read",
      redirect_uri: "https://elsewhere.example.org/steal",
      port: "4444",
    });
    const answer = await call(`/auth/mcp/callback?${query.toString()}`);
    expect(answer.status).toBe(303);
    const target = new URL(answer.headers.get("location") ?? "");
    expect(target.origin).toBe("http://127.0.0.1:50780");
    expect(target.pathname).toBe("/auth/mcp/callback");
    expect([...target.searchParams.keys()]).toEqual(["state", "code"]);
    expect(target.searchParams.get("code")).toBe("code-from-northwind");
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("referrer-policy")).toBe("no-referrer");
    expect(upstream.seen).toEqual([]);
  });

  it("is refused when the state was changed or the desktop is no longer linked", async () => {
    const { call, state, people } = await linkedDesktop();
    const moved = state.replace(".50780.", ".4444.");
    const refused = await call(`/auth/mcp/callback?state=${moved}&code=c`);
    expect(refused.status).toBe(400);
    expect(refused.headers.get("location")).toBeNull();
    await people.update(computer, (current) => ({ ...current, devices: [] }));
    const unlinked = await call(`/auth/mcp/callback?state=${state}&code=c`);
    expect(unlinked.status).toBe(400);
    expect(unlinked.headers.get("location")).toBeNull();
  });

  it("leaves a sign-in started in the browser to the person's computer", async () => {
    const context = await linkedDesktop();
    const { session } = await signIn(context);
    const path = `/auth/mcp/callback?state=${"s".repeat(43)}&code=c`;
    const answer = await context.call(path, { headers: { cookie: `__Host-polen_session=${session}` } });
    expect(answer.status).toBe(200);
    expect(context.upstream.seen.at(-1)?.path).toBe(path);
  });
});
