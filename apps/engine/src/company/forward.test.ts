import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { DesktopCallVerifier, DeviceCallVerifier, deviceHeader, signDesktopCall } from "@polen/identity/device";
import { createEngine } from "../app.ts";
import { testIdentity } from "../auth/test-identity.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { DesktopUnlinked } from "../relay/client.ts";
import { companyForwardRoutes, desktopOrgUpstream } from "./forward.ts";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Received = { method: string; target: string; body: string; signed: boolean; headers: string[] };

async function fakeOrg(orgKey: Buffer, computer: string) {
  const received: Received[] = [];
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "computer" && device.name === computer ? orgKey : null),
    firstUse: async () => true,
  });
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const target = request.url ?? "/";
      const header = request.headers[deviceHeader];
      void verifier
        .verify({ method: request.method ?? "GET", target, body, header: Array.isArray(header) ? null : header })
        .then((result) => {
          received.push({
            method: request.method ?? "GET",
            target,
            body,
            signed: result.ok,
            headers: Object.keys(request.headers),
          });
          if (!result.ok) {
            response.writeHead(401, { "content-type": "application/json" });
            response.end(JSON.stringify({ error: "signed_out" }));
            return;
          }
          if (target.startsWith("/org/api/admin/usage.csv")) {
            response.writeHead(200, {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": 'attachment; filename="polen-usage-2026-11.csv"',
              "set-cookie": "org=1",
            });
            response.end("person,cost\n");
            return;
          }
          response.writeHead(target.startsWith("/org/api/admin/groups") ? 201 : 200, {
            "content-type": "application/json",
            "set-cookie": "org=1",
            "x-internal": "yes",
          });
          response.end(JSON.stringify({ path: target }));
        });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

async function serverEngine(options: { orgUrl?: string; orgKey?: Buffer }) {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-company-"));
  const identity = testIdentity("https://polen.example.com");
  const engine = await createEngine(
    {
      mode: "server",
      dataDir,
      host: "127.0.0.1",
      port: 4999,
      webDir: null,
      devOrigins: [],
      server: { ...identity.server, ...(options.orgUrl ? { orgUrl: options.orgUrl } : {}) },
    },
    {
      keys: new MemoryKeyStore(),
      database: await openDatabase({ memory: true }),
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      ...(options.orgKey ? { orgKey: options.orgKey } : {}),
    },
  );
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const call = (method: string, path: string, body?: unknown) =>
    engine.app.request(`http://computer.internal${path}`, {
      method,
      headers: {
        ...identity.headers(method, path),
        ...(method === "GET" ? {} : { "x-polen": "1", "content-type": "application/json" }),
        cookie: "session=browser",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, computer: identity.server.computer, identityKey: identity.key };
}

describe("the company routes on a cloud computer", () => {
  it("forward to the organization service, signed with the computer's org key and nothing of the browser", async () => {
    const orgKey = randomBytes(32);
    const org = await fakeOrg(orgKey, "moss-test");
    const { call } = await serverEngine({ orgUrl: org.url, orgKey });

    const me = await call("GET", "/api/company/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ path: "/org/api/me" });
    expect(me.headers.get("set-cookie")).toBeNull();
    expect(me.headers.get("x-internal")).toBeNull();

    const created = await call("POST", "/api/company/admin/groups?from=console", { name: "Sales" });
    expect(created.status).toBe(201);
    expect(org.received.at(-1)).toMatchObject({
      method: "POST",
      target: "/org/api/admin/groups?from=console",
      body: JSON.stringify({ name: "Sales" }),
      signed: true,
    });
    expect(org.received.every((item) => !item.headers.includes("cookie"))).toBe(true);
    expect(org.received.every((item) => !item.headers.includes("x-moss-identity"))).toBe(true);
    expect(org.received.every((item) => !item.headers.includes("x-polen-identity"))).toBe(true);

    const csv = await call("GET", "/api/company/admin/usage.csv?month=2026-11");
    expect(csv.headers.get("content-disposition")).toBe('attachment; filename="polen-usage-2026-11.csv"');
    expect(await csv.text()).toBe("person,cost\n");
  });

  it("forwards only the person's and the admin routes, and keeps the account route local", async () => {
    const orgKey = randomBytes(32);
    const org = await fakeOrg(orgKey, "moss-test");
    const { call } = await serverEngine({ orgUrl: org.url, orgKey });
    expect((await call("POST", "/api/company/engine/chats", { chats: [] })).status).toBe(404);
    expect((await call("GET", "/api/company/meanwhile")).status).toBe(404);
    expect(await (await call("GET", "/api/company/account")).json()).toMatchObject({ status: "linked" });
    expect((await call("GET", "/api/company/me/notifications/extra")).status).toBe(404);
    expect(org.received).toEqual([]);
    expect((await call("POST", "/api/company/admin/groups", { name: "x".repeat(1_000_001) })).status).toBe(413);
    await call("PUT", "/api/company/me/notifications", { devices: false });
    expect(org.received.map((item) => `${item.method} ${item.target}`)).toEqual(["PUT /org/api/me/notifications"]);
  });

  it("answers no_company without the service, and unavailable when it does not answer", async () => {
    const without = await serverEngine({});
    expect(await (await without.call("GET", "/api/company/me")).json()).toEqual({ error: "no_company" });
    const down = await serverEngine({ orgUrl: "http://127.0.0.1:9", orgKey: randomBytes(32) });
    const answer = await down.call("GET", "/api/company/me");
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ error: "unavailable" });
  });
});

async function fakeGateway(publicKey: string) {
  const received: { path: string; target: string; ok: boolean }[] = [];
  const verifier = new DesktopCallVerifier({ publicKeyFor: async () => publicKey });
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const path = request.url ?? "/";
      const target = path.startsWith("/gateway/org/api/") ? path.slice("/gateway".length) : path;
      const header = request.headers[deviceHeader];
      void verifier
        .verify({ method: request.method ?? "GET", target, body, header: Array.isArray(header) ? null : header })
        .then((result) => {
          received.push({ path, target, ok: result.ok });
          response.writeHead(result.ok ? 200 : 401, { "content-type": "application/json" });
          response.end(JSON.stringify(result.ok ? { path: target } : { error: "signed_out" }));
        });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, received };
}

describe("the company routes on a linked desktop", () => {
  it("go to the gateway's org route, signed by the desktop over the organization service's own path", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const gateway = await fakeGateway(String(publicKey.export({ format: "jwk" }).x));
    let linked = true;
    const signer = {
      origin: `${gateway.origin}/approvals`,
      sign: (method: string, target: string, body: string | Uint8Array) => {
        if (!linked) throw new DesktopUnlinked();
        return signDesktopCall({
          privateKey,
          device: { kind: "desktop", computer: "moss-0a1b2c3d4e5f60718293", id: "dev_abcdefghij012345" },
          method,
          target,
          body,
        });
      },
    };
    const app = new Hono().route("/api/company", companyForwardRoutes({ upstream: () => desktopOrgUpstream(signer) }));

    const me = await app.request("http://127.0.0.1:4510/api/company/me?fresh=1");
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ path: "/org/api/me?fresh=1" });
    const created = await app.request("http://127.0.0.1:4510/api/company/admin/groups", {
      method: "POST",
      body: JSON.stringify({ name: "Sales" }),
    });
    expect(created.status).toBe(200);
    expect(gateway.received).toEqual([
      { path: "/gateway/org/api/me?fresh=1", target: "/org/api/me?fresh=1", ok: true },
      { path: "/gateway/org/api/admin/groups", target: "/org/api/admin/groups", ok: true },
    ]);

    linked = false;
    const unlinked = await app.request("http://127.0.0.1:4510/api/company/me");
    expect(unlinked.status).toBe(404);
    expect(await unlinked.json()).toEqual({ error: "no_company" });
    expect(gateway.received).toHaveLength(2);

    const none = new Hono().route("/api/company", companyForwardRoutes({ upstream: () => desktopOrgUpstream(null) }));
    expect(await (await none.request("http://127.0.0.1:4510/api/company/me")).json()).toEqual({ error: "no_company" });
  });

  it("says the desktop was removed without looking like a local sign-out, and hides any other refusal", async () => {
    let answer = { error: "device_revoked" };
    let removed = 0;
    const app = new Hono().route(
      "/api/company",
      companyForwardRoutes({
        upstream: () => ({ base: "https://polen.northwind.example.com/gateway", sign: () => "signed" }),
        fetch: async () => Response.json(answer, { status: 401 }),
        onRevoked: () => {
          removed += 1;
        },
      }),
    );
    const revoked = await app.request("http://127.0.0.1:4510/api/company/me");
    expect(revoked.status).toBe(403);
    expect(await revoked.json()).toEqual({ error: "device_revoked" });
    expect(removed).toBe(1);

    answer = { error: "signed_out" };
    const refused = await app.request("http://127.0.0.1:4510/api/company/me");
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ error: "unavailable" });
    expect(removed).toBe(1);
  });
});

describe("the company forward", () => {
  it("asks the engine to read the company again after a change goes through, not after a read or a refusal", async () => {
    let changes = 0;
    const statuses = [201, 400];
    const app = companyForwardRoutes({
      upstream: () => ({ base: "https://org.northwind.example", sign: () => "signed" }),
      fetch: (async () => new Response("{}", { status: statuses.shift() ?? 200 })) as unknown as typeof fetch,
      onChanged: () => {
        changes += 1;
      },
    });
    const post = () =>
      app.request("http://computer.internal/api/company/admin/connectors", { method: "POST", body: "{}" });
    await post();
    expect(changes).toBe(1);
    await post();
    await app.request("http://computer.internal/api/company/me");
    expect(changes).toBe(1);
  });

  it("passes a person's request for a connector on to the organization service", async () => {
    const targets: string[] = [];
    const app = companyForwardRoutes({
      upstream: () => ({ base: "https://org.northwind.example", sign: () => "signed" }),
      fetch: (async (url: string) => {
        targets.push(new URL(url).pathname);
        return new Response("{}", { status: 201 });
      }) as unknown as typeof fetch,
    });
    const asked = await app.request("http://computer.internal/api/company/me/connector-requests", {
      method: "POST",
      body: "{}",
    });
    expect(asked.status).toBe(201);
    expect(targets).toEqual(["/org/api/me/connector-requests"]);
    expect((await app.request("http://computer.internal/api/company/me/agents")).status).toBe(201);
    expect(targets).toEqual(["/org/api/me/connector-requests", "/org/api/me/agents"]);
    const changed = await app.request("http://computer.internal/api/company/me/agents/agent-help-desk/skills", {
      method: "PUT",
      body: "{}",
    });
    expect(changed.status).toBe(201);
    expect(targets.at(-1)).toBe("/org/api/me/agents/agent-help-desk/skills");
    expect((await app.request("http://computer.internal/api/company/me/other", { method: "POST" })).status).toBe(404);
  });

  it("carries a skill package as multipart up to the package limit, and keeps the small limit elsewhere", async () => {
    const sent: { path: string; type: string | null; size: number }[] = [];
    const app = companyForwardRoutes({
      upstream: () => ({ base: "https://org.northwind.example", sign: () => "signed" }),
      fetch: (async (url: string, init: RequestInit) => {
        sent.push({
          path: new URL(url).pathname,
          type: new Headers(init.headers).get("content-type"),
          size: (init.body as Uint8Array).byteLength,
        });
        return new Response("{}", { status: 201 });
      }) as unknown as typeof fetch,
    });
    const form = new FormData();
    form.set("package", new File([new Uint8Array(3 * 1024 * 1024)], "northwind-brand.zip"));
    const packaged = await app.request("http://computer.internal/api/company/admin/skill-packages", {
      method: "POST",
      body: form,
    });
    expect(packaged.status).toBe(201);
    expect(sent[0]?.path).toBe("/org/api/admin/skill-packages");
    expect(sent[0]?.type).toMatch(/^multipart\/form-data; boundary=/);
    expect(sent[0]?.size).toBeGreaterThan(3 * 1024 * 1024);

    const tooBig = await app.request("http://computer.internal/api/company/admin/skills", {
      method: "POST",
      body: new Uint8Array(1_000_001),
    });
    expect(tooBig.status).toBe(413);
    const relabeled = await app.request("http://computer.internal/api/company/admin/skills", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: "{}",
    });
    expect(relabeled.status).toBe(201);
    expect(sent[1]?.type).toBe("application/json");
    expect(sent).toHaveLength(2);
  });
});
