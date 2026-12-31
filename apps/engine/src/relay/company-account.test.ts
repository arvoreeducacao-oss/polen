import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompanyAccount } from "@polen/shared";
import { createEngine, type Engine } from "../app.ts";
import { companyUrlFrom, loadConfig } from "../config.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { RelayClient } from "./client.ts";
import { serverCompanyAccountRoutes } from "./company-account.ts";

const computer = "moss-0a1b2c3d4e5f60718293";
const token = `moss1.${computer}.dev_abcdefghij012345.${"t".repeat(43)}`;
const callback = "http://127.0.0.1:4510/relay/link/callback";
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function desktopEngine(companyUrl?: string): Promise<{ engine: Engine; keys: MemoryKeyStore }> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-company-account-"));
  const keys = new MemoryKeyStore();
  const engine = await createEngine(
    {
      mode: "local",
      dataDir,
      host: "127.0.0.1",
      port: 4510,
      webDir: null,
      devOrigins: [],
      ...(companyUrl ? { companyUrl } : {}),
    },
    { keys, database: await openDatabase({ memory: true }), cliEnv: { PATH: "" } },
  );
  engine.setPort(4510);
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { engine, keys };
}

async function call(engine: Engine, method: string, path: string, body?: unknown) {
  const response = await engine.app.request(`http://127.0.0.1:4510/api/company/account${path}`, {
    method,
    headers: {
      host: "127.0.0.1:4510",
      cookie: `${engine.auth.cookieName()}=${await engine.auth.createSession()}`,
      "x-polen": "1",
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function fakeGateway(refuse = false) {
  const server: Server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.statusCode = refuse ? 400 : 201;
    response.end(
      refuse
        ? JSON.stringify({ error: "invalid_code" })
        : JSON.stringify({
            computer,
            device: { id: "dev_abcdefghij012345", name: "Ada's laptop", createdAt: "" },
            token,
          }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function clientFor(engine: Engine, keys: MemoryKeyStore) {
  const client = new RelayClient({ approvals: engine.services.approvals, settings: engine.services.settings, keys });
  cleanups.push(() => client.close());
  await client.start();
  return client;
}

describe("the company account on a desktop", () => {
  it("signs in through the browser at the configured address, and cancels", async () => {
    const { engine } = await desktopEngine("https://polen.example.com");
    const before = await call(engine, "GET", "");
    expect(before).toEqual({
      status: 200,
      body: { status: "none", server: null, defaultServer: "https://polen.example.com", linking: null },
    });

    const started = await call(engine, "POST", "/sign-in", {});
    expect(started.status).toBe(200);
    const account = CompanyAccount.parse(started.body);
    expect(account.status).toBe("linking");
    const url = new URL(account.linking?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe("https://polen.example.com/gateway/devices/link");
    expect(url.searchParams.get("redirect_uri")).toBe(callback);
    expect(account.linking?.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    const cancelled = await call(engine, "DELETE", "/sign-in");
    expect(cancelled.body).toMatchObject({ status: "none", linking: null });
  });

  it("tells the interface the company's address once this computer is linked", async () => {
    const linked = { computer, device: { id: "dev_abcdefghij012345", name: "Ada's laptop", createdAt: "" }, token };
    vi.stubGlobal("fetch", async () => Response.json(linked, { status: 201 }));
    cleanups.push(() => void vi.unstubAllGlobals());
    const { engine } = await desktopEngine("https://polen.example.com");
    const me = async () => {
      const response = await engine.app.request("http://127.0.0.1:4510/api/me", {
        headers: {
          host: "127.0.0.1:4510",
          cookie: `${engine.auth.cookieName()}=${await engine.auth.createSession()}`,
        },
      });
      return (await response.json()) as unknown;
    };
    expect(await me()).toMatchObject({ mode: "local", companyOrigin: null });

    const account = CompanyAccount.parse((await call(engine, "POST", "/sign-in", {})).body);
    const state = new URL(account.linking?.url ?? "").searchParams.get("state") ?? "";
    await engine.app.request(`${callback}?code=code&state=${encodeURIComponent(state)}`, {
      headers: { host: "127.0.0.1:4510" },
    });
    expect(await me()).toMatchObject({ mode: "local", companyOrigin: "https://polen.example.com" });
  });

  it("takes another https address, and refuses a plain one or none at all", async () => {
    const { engine } = await desktopEngine();
    expect((await call(engine, "POST", "/sign-in", {})).status).toBe(400);
    expect((await call(engine, "POST", "/sign-in", { server: "http://polen.example.com" })).status).toBe(400);
    const other = await call(engine, "POST", "/sign-in", { server: "https://polen.example.com/approvals" });
    const account = CompanyAccount.parse(other.body);
    expect(new URL(account.linking?.url ?? "").origin).toBe("https://polen.example.com");
    expect(account.defaultServer).toBeNull();
  });

  it("is linked only with a key of its own, and says when the last sign-in failed", async () => {
    const { engine, keys } = await desktopEngine();
    const client = await clientFor(engine, keys);
    const gateway = await fakeGateway();
    const started = client.startBrowserLink({ serverUrl: gateway }, callback);
    expect(client.companyAccount(null).status).toBe("linking");
    expect(
      await client.finishBrowserLink({ code: "code", state: new URL(started.url).searchParams.get("state") ?? "" }),
    ).toBe("linked");
    expect(client.companyAccount(null)).toEqual({
      status: "linked",
      server: gateway,
      defaultServer: null,
      linking: null,
    });

    await client.link({ serverUrl: "https://polen.example.com", token });
    expect(client.companyAccount(null).status).toBe("none");

    const refusing = await fakeGateway(true);
    const again = client.startBrowserLink({ serverUrl: refusing }, callback);
    expect(
      await client.finishBrowserLink({ code: "code", state: new URL(again.url).searchParams.get("state") ?? "" }),
    ).toBe("failed");
    expect(client.companyAccount(null).status).toBe("failed");
  });

  it("forgets the link and says the computer was removed once the company refuses it, until it links again", async () => {
    const { engine, keys } = await desktopEngine();
    const gateway = await fakeGateway();
    const client = await clientFor(engine, keys);
    const started = client.startBrowserLink({ serverUrl: gateway }, callback);
    await client.finishBrowserLink({ code: "code", state: new URL(started.url).searchParams.get("state") ?? "" });
    expect(client.desktopSigner()).not.toBeNull();

    await client.markRemoved();
    expect(client.companyAccount(null)).toMatchObject({ status: "removed", server: gateway });
    expect(client.desktopSigner()).toBeNull();
    expect(keys.get("desktop-device-key")).toBeNull();
    expect(keys.get("relay-token")).toBeNull();
    const restarted = await clientFor(engine, keys);
    expect(restarted.companyAccount(null).status).toBe("removed");

    const again = restarted.startBrowserLink({ serverUrl: gateway }, callback);
    await restarted.finishBrowserLink({ code: "code", state: new URL(again.url).searchParams.get("state") ?? "" });
    expect(restarted.companyAccount(null).status).toBe("linked");
  });

  it("leaves the company and forgets the key", async () => {
    const { engine, keys } = await desktopEngine();
    const gateway = await fakeGateway();
    const client = await clientFor(engine, keys);
    const started = client.startBrowserLink({ serverUrl: gateway }, callback);
    await client.finishBrowserLink({ code: "code", state: new URL(started.url).searchParams.get("state") ?? "" });
    await client.unlink();
    expect(client.companyAccount(null)).toMatchObject({ status: "none", server: null });
    expect(keys.get("desktop-device-key")).toBeNull();
  });
});

describe("the company account on the web", () => {
  it("is always linked, and has nothing to sign in or out of", async () => {
    const routes = serverCompanyAccountRoutes("https://polen.example.com");
    const read = await routes.request("/");
    expect(await read.json()).toEqual({
      status: "linked",
      server: "https://polen.example.com",
      defaultServer: null,
      linking: null,
    });
    expect((await routes.request("/sign-in", { method: "POST" })).status).toBe(404);
    expect((await routes.request("/", { method: "DELETE" })).status).toBe(404);
  });
});

describe("the company address", () => {
  it("takes https, or plain http on this computer, keeps its origin, and only on a desktop", () => {
    expect(companyUrlFrom({ POLEN_COMPANY_URL: "https://polen.example.com/app" })).toEqual({
      companyUrl: "https://polen.example.com",
    });
    expect(companyUrlFrom({ POLEN_COMPANY_URL: "http://127.0.0.1:8443/app" })).toEqual({
      companyUrl: "http://127.0.0.1:8443",
    });
    expect(companyUrlFrom({ POLEN_COMPANY_URL: "http://polen.example.com" })).toEqual({});
    expect(companyUrlFrom({ POLEN_COMPANY_URL: "not an address" })).toEqual({});
    expect(companyUrlFrom({})).toEqual({});
    expect(loadConfig({ POLEN_COMPANY_URL: "https://polen.example.com" }).companyUrl).toBe("https://polen.example.com");
    expect(
      loadConfig({
        POLEN_MODE: "server",
        POLEN_COMPUTER: computer,
        POLEN_OWNER: "ada@example.com",
        POLEN_PUBLIC_ORIGIN: "https://polen.example.com",
        POLEN_COMPANY_URL: "https://polen.example.com",
      }).companyUrl,
    ).toBeUndefined();
  });
});
