import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { deriveComputerKey, identityHeaders, signIdentity } from "@polen/identity";
import { DeviceCallVerifier } from "@polen/identity/device";
import { createEngine, type Engine } from "../app.ts";
import { ServerConfigError, loadConfig, takeDriveKey, takeIdentityKey, takeOrgKey } from "../config.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { testIdentity, type TestIdentity } from "./test-identity.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function serverEngine(options: { driveKey?: Buffer } = {}): Promise<{ engine: Engine; identity: TestIdentity }> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-server-"));
  const identity = testIdentity("https://polen.example.com");
  const engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    {
      keys: new MemoryKeyStore(),
      database: await openDatabase({ memory: true }),
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      ...(options.driveKey ? { driveKey: options.driveKey } : {}),
    },
  );
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { engine, identity };
}

const url = (path: string) => `http://computer.internal${path}`;

describe("engine in server mode", () => {
  it("answers a request signed by the gateway and names the person", async () => {
    const { engine, identity } = await serverEngine();
    const response = await engine.app.request(url("/api/me"), { headers: identity.headers("GET", "/api/me") });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      mode: "server",
      person: { email: "ada@northwind.example.com", name: "Ada" },
    });
  });

  it("lets an anonymous signed request reach only the routes that check their own token", async () => {
    const { engine, identity } = await serverEngine();
    const runtime = "/api/artifact-runtime/react.js";
    expect((await engine.app.request(url(runtime), { headers: identity.anonymous("GET", runtime) })).status).toBe(200);
    expect((await engine.app.request(url(runtime))).status).toBe(401);
    for (const path of ["/api/me", "/api/artifact-runtimes", "/"]) {
      expect((await engine.app.request(url(path), { headers: identity.anonymous("GET", path) })).status).toBe(401);
    }
  });

  it("refuses requests without a valid signature, including pages and session cookies", async () => {
    const { engine, identity } = await serverEngine();
    expect((await engine.app.request(url("/api/me"))).status).toBe(401);
    expect((await engine.app.request(url("/"))).status).toBe(401);
    const token = await engine.auth.createSession();
    const withCookie = await engine.app.request(url("/api/me"), {
      headers: { cookie: `${engine.auth.cookieName()}=${token}` },
    });
    expect(withCookie.status).toBe(401);
    const moved = await engine.app.request(url("/api/connections"), { headers: identity.headers("GET", "/api/me") });
    expect(moved.status).toBe(401);
  });

  it("reads the signed identity under the new name alone and under the old name alone", async () => {
    const { engine, identity } = await serverEngine();
    const signed = identity.headers("GET", "/api/me")["x-polen-identity"] ?? "";
    const byNewName = await engine.app.request(url("/api/me"), { headers: { "x-polen-identity": signed } });
    expect(byNewName.status).toBe(200);
    const again = identity.headers("GET", "/api/me")["x-moss-identity"] ?? "";
    const byOldName = await engine.app.request(url("/api/me"), { headers: { "x-moss-identity": again } });
    expect(byOldName.status).toBe(200);
  });

  it("refuses a header replayed or signed for another computer", async () => {
    const { engine, identity } = await serverEngine();
    const headers = identity.headers("GET", "/api/me");
    expect((await engine.app.request(url("/api/me"), { headers })).status).toBe(200);
    expect((await engine.app.request(url("/api/me"), { headers })).status).toBe(401);
    const other = signIdentity({
      key: deriveComputerKey(randomBytes(32), "moss-grace"),
      method: "GET",
      target: "/api/me",
      person: { sub: "northwind-grace", email: "grace@northwind.example.com", name: null },
      computer: "moss-grace",
    });
    expect((await engine.app.request(url("/api/me"), { headers: { ...identityHeaders(other) } })).status).toBe(401);
  });

  it("has no local sign-in link", async () => {
    const { engine, identity } = await serverEngine();
    const code = engine.auth.issueSignInCode();
    const path = `/auth/sign-in?code=${code}`;
    const response = await engine.app.request(url(path), { headers: identity.headers("GET", path) });
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.status).not.toBe(302);
  });

  it("checks the origin and the request header on writes", async () => {
    const { engine, identity } = await serverEngine();
    const path = "/api/settings/preferences";
    const foreign = await engine.app.request(url(path), {
      method: "PUT",
      headers: { ...identity.headers("PUT", path), origin: "https://evil.example.com", "x-moss": "1" },
      body: "{}",
    });
    expect(foreign.status).toBe(403);
    const bare = await engine.app.request(url(path), {
      method: "PUT",
      headers: { ...identity.headers("PUT", path), origin: "https://polen.example.com" },
      body: "{}",
    });
    expect(bare.status).toBe(403);
  });

  it("takes a write that carries the request marker under the new name or the old name", async () => {
    const { engine, identity } = await serverEngine();
    const path = "/api/settings/preferences";
    for (const marker of ["x-polen", "x-moss"]) {
      const response = await engine.app.request(url(path), {
        method: "PUT",
        headers: { ...identity.headers("PUT", path), origin: "https://polen.example.com", [marker]: "1" },
        body: "{}",
      });
      expect(response.status).not.toBe(403);
    }
  });

  it("keeps the turn bridge off the network", async () => {
    const { engine, identity } = await serverEngine();
    const response = await engine.app.request(url("/mcp/turn/session"), {
      method: "POST",
      headers: identity.headers("POST", "/mcp/turn/session"),
    });
    expect(response.status).toBe(404);
  });

  it("refuses an unsigned WebSocket upgrade", async () => {
    const { engine, identity } = await serverEngine();
    const server: Server = createServer(getRequestListener(engine.app.fetch));
    engine.attachUpgrade(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => server.close());
    const port = (server.address() as AddressInfo).port;
    const upgrade = (headers: Record<string, string>) =>
      new Promise<number>((resolve) => {
        const request = httpRequest({
          host: "127.0.0.1",
          port,
          path: "/api/code/terminal-socket",
          headers: { connection: "Upgrade", upgrade: "websocket", ...headers },
        });
        request.on("response", (response) => resolve(response.statusCode ?? 0));
        request.on("upgrade", () => resolve(101));
        request.on("error", () => resolve(-1));
        request.end();
      });
    expect(await upgrade({})).toBe(401);
    expect(
      await upgrade({ ...identity.headers("GET", "/api/code/terminal-socket"), origin: "https://evil.example.com" }),
    ).toBe(401);
  });

  it("will not start without its identity settings", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "polen-server-"));
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
    await expect(
      createEngine(
        { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [] },
        { keys: new MemoryKeyStore(), database: await openDatabase({ memory: true }), identityKey: randomBytes(32) },
      ),
    ).rejects.toThrow(ServerConfigError);
    expect(() => loadConfig({ POLEN_MODE: "server", POLEN_COMPUTER: "moss-ada" })).toThrow(ServerConfigError);
  });

  it("reads the server settings and takes the key out of the environment", () => {
    const env: NodeJS.ProcessEnv = {
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "Ada@Northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.example.com/",
      POLEN_IDENTITY_KEY: randomBytes(32).toString("base64"),
    };
    expect(loadConfig(env).server).toEqual({
      computer: "moss-ada",
      owner: "ada@northwind.example.com",
      publicOrigin: "https://polen.example.com",
      gitProxyPort: 4311,
    });
    expect(takeIdentityKey(env)).toHaveLength(32);
    expect(env.POLEN_IDENTITY_KEY).toBeUndefined();
    expect(() => takeIdentityKey({ POLEN_IDENTITY_KEY: "c2hvcnQ=" })).toThrow(ServerConfigError);
  });
});

describe("calls to the Drive", () => {
  it("signs with the computer's own Drive key, never its identity key, and covers the body", async () => {
    const driveKey = randomBytes(32);
    const { engine, identity } = await serverEngine({ driveKey });
    const sign = engine.gateway?.driveSigner();
    const body = JSON.stringify({ title: "Pricing", parentId: null });
    const header = sign?.("POST", "/drive/api/folders", body);
    const verifierWith = (key: Buffer) =>
      new DeviceCallVerifier({
        keyFor: (device) => (device.kind === "computer" && device.name === identity.server.computer ? key : null),
        firstUse: async () => true,
      });
    expect(
      (await verifierWith(driveKey).verify({ method: "POST", target: "/drive/api/folders", body, header })).ok,
    ).toBe(true);
    expect(
      (await verifierWith(identity.key).verify({ method: "POST", target: "/drive/api/folders", body, header })).ok,
    ).toBe(false);
    expect(
      (
        await verifierWith(driveKey).verify({
          method: "POST",
          target: "/drive/api/folders",
          body: body.replace("Pricing", "Payroll"),
          header,
        })
      ).ok,
    ).toBe(false);
  });

  it("does not sign Drive calls at all without a Drive key, so the Drive area stays not connected", async () => {
    const { engine } = await serverEngine();
    expect(engine.gateway?.driveSigner()).toBeNull();
  });

  it("takes the Drive key out of the environment, so no CLI inherits it", () => {
    const env: NodeJS.ProcessEnv = { POLEN_DRIVE_KEY: randomBytes(32).toString("base64") };
    expect(takeDriveKey(env)).toHaveLength(32);
    expect(env.POLEN_DRIVE_KEY).toBeUndefined();
    expect(takeDriveKey({})).toBeNull();
    expect(() => takeDriveKey({ POLEN_DRIVE_KEY: "c2hvcnQ=" })).toThrow(ServerConfigError);
  });

  it("takes the organization key out of the environment too, and signs nothing without it", async () => {
    const env: NodeJS.ProcessEnv = { POLEN_ORG_KEY: randomBytes(32).toString("base64") };
    expect(takeOrgKey(env)).toHaveLength(32);
    expect(env.POLEN_ORG_KEY).toBeUndefined();
    expect(takeOrgKey({})).toBeNull();
    expect(() => takeOrgKey({ POLEN_ORG_KEY: "c2hvcnQ=" })).toThrow(ServerConfigError);
    const { engine } = await serverEngine();
    expect(engine.gateway?.orgSigner()).toBeNull();
  });
});
