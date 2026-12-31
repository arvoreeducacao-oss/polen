import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { deriveOrgKey } from "@polen/identity";
import {
  deriveDesktopDriveKey,
  deriveDesktopOrgKey,
  type DeviceCallClaims,
  DeviceCallVerifier,
  deviceHeader,
  deviceHeaders,
  signDesktopCall,
  signDeviceCall,
} from "@polen/identity/device";
import {
  agentInputFilesPath,
  DriveError,
  maxAgentOutputUploadBytes,
  maxCompanySkillPackageRequestBytes,
} from "@polen/shared";
import type { ComputerTarget, Computers, OpenResult } from "./computers.ts";
import { createDesktopCalls } from "./desktop-calls.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { newDevice } from "./relay/devices.ts";
import WebSocket, { WebSocketServer } from "ws";
import {
  createServiceForward,
  createServiceUpgrade,
  serviceForwardRoutes,
  type ForwardRoute,
} from "./service-forward.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const computer = "moss-0a1b2c3d4e5f60718293";
const driveMaster = randomBytes(32);
const orgMaster = randomBytes(32);
const ada = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };

type Seen = {
  method: string;
  target: string;
  headers: IncomingHttpHeaders;
  body: string;
  claims: DeviceCallClaims | null;
};

async function listen(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function fakeService(keyFor: (desktopId: string) => Buffer) {
  const seen: Seen[] = [];
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "desktop" && device.computer === computer ? keyFor(device.id) : null),
    firstUse: async () => true,
  });
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const header = request.headers[deviceHeader];
      void verifier
        .verify({
          method: request.method ?? "GET",
          target: request.url ?? "/",
          body,
          header: typeof header === "string" ? header : null,
        })
        .then((result) => {
          seen.push({
            method: request.method ?? "GET",
            target: request.url ?? "/",
            headers: request.headers,
            body,
            claims: result.ok ? result.claims : null,
          });
          if ((request.url ?? "").includes("/stream")) {
            response.writeHead(200, { "content-type": "text/event-stream", "set-cookie": "s=1" });
            response.write("event: message_start\ndata: {}\n\n");
            setTimeout(() => response.end("event: message_stop\ndata: {}\n\n"), 20);
            return;
          }
          response.writeHead(request.method === "POST" ? 201 : 200, {
            "content-type": "application/json",
            "content-disposition": 'attachment; filename="report.csv"',
            "set-cookie": "service=1",
            "x-internal": "yes",
            "x-polen-refusal": "limit_reached",
            "x-moss-refusal": "limit_reached",
          });
          response.end(JSON.stringify({ ok: true }));
        });
    });
  });
  return { url: await listen(server), seen };
}

class OneComputer implements Computers {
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

async function linkedDesktop(store: MemoryPersonStore) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { device } = newDevice({
    computer,
    name: "Ada's laptop",
    person: ada,
    now: new Date(),
    publicKey: String(publicKey.export({ format: "jwk" }).x),
  });
  await store.update(computer, (state) => ({ ...state, devices: [...state.devices, device] }));
  const sign = (method: string, target: string, body = "") =>
    signDesktopCall({ privateKey, device: { kind: "desktop", computer, id: device.id }, method, target, body });
  return { device, sign };
}

const proxyToken = `polenp_${"a".repeat(43)}`;
const legacyProxyToken = `mossp_${"a".repeat(43)}`;

async function gatewayWith(routes: ForwardRoute[], store: MemoryPersonStore) {
  const forward = createServiceForward({
    routes,
    desktops: createDesktopCalls({
      store,
      computers: new OneComputer(),
      driveMasterKey: driveMaster,
      orgMasterKey: orgMaster,
    }),
    json: (response, status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    },
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://polen.northwind.example.com");
    if (!(await forward(request, response, url))) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "not_found" }));
    }
  });
  return listen(server);
}

function rawRequest(
  base: string,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; chunks?: string[] } = {},
) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const outgoing = httpRequest(`${base}${path}`, { method: init.method ?? "GET", headers: init.headers ?? {} });
    outgoing.on("response", (answer) => {
      let body = "";
      answer.setEncoding("utf8");
      answer.on("data", (chunk: string) => (body += chunk));
      answer.on("end", () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body }));
    });
    outgoing.on("error", reject);
    for (const chunk of init.chunks ?? []) outgoing.write(chunk);
    outgoing.end(init.body);
  });
}

async function orgSetup() {
  const store = new MemoryPersonStore();
  const org = await fakeService((id) => deriveDesktopOrgKey(orgMaster, { kind: "desktop", computer, id }));
  const base = await gatewayWith(serviceForwardRoutes({ drive: null, org: org.url }), store);
  return { store, org, base, desktop: await linkedDesktop(store) };
}

describe("the gateway's forward to the company services", () => {
  it("checks a desktop's own signature and passes the call on, signed again for the service, with nothing else", async () => {
    const { org, base, desktop } = await orgSetup();
    const body = JSON.stringify({ name: "Sales" });
    const answer = await rawRequest(base, "/gateway/org/api/admin/groups?from=desktop", {
      method: "POST",
      headers: {
        ...deviceHeaders(desktop.sign("POST", "/org/api/admin/groups?from=desktop", body)),
        "content-type": "application/json",
        cookie: "__Host-polen_session=secret",
        authorization: "Bearer someone-else",
        "x-forwarded-for": "203.0.113.9",
        "x-moss-identity": "forged",
      },
      body,
    });
    expect(answer.status).toBe(201);
    expect(answer.body).toBe(JSON.stringify({ ok: true }));
    expect(answer.headers["content-disposition"]).toBe('attachment; filename="report.csv"');
    expect(answer.headers["x-content-type-options"]).toBe("nosniff");
    expect(answer.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(answer.headers["set-cookie"]).toBeUndefined();
    expect(answer.headers["x-internal"]).toBeUndefined();
    const [seen] = org.seen;
    expect(seen).toMatchObject({ method: "POST", target: "/org/api/admin/groups?from=desktop", body });
    expect(seen?.claims?.device).toEqual({ kind: "desktop", computer, id: desktop.device.id });
    for (const dropped of ["cookie", "authorization", "x-forwarded-for", "x-moss-identity"]) {
      expect(seen?.headers[dropped]).toBeUndefined();
    }
  });

  it("refuses an unsigned, tampered, foreign or removed desktop, and paths outside the service API", async () => {
    const { store, org, base, desktop } = await orgSetup();
    const call = (path: string, header?: string, body?: string) =>
      rawRequest(base, path, {
        method: body === undefined ? "GET" : "POST",
        headers: header ? { ...deviceHeaders(header) } : {},
        ...(body === undefined ? {} : { body }),
      });
    expect((await call("/gateway/org/api/me")).status).toBe(401);
    expect((await call("/gateway/org/api/me", desktop.sign("GET", "/org/api/admin/people"))).status).toBe(401);
    expect((await call("/gateway/org/api/me", desktop.sign("POST", "/org/api/me", "a"), "b")).status).toBe(401);
    const computerHeader = signDeviceCall({
      key: deriveOrgKey(orgMaster, computer),
      device: { kind: "computer", name: computer },
      method: "GET",
      target: "/org/api/me",
      body: "",
    });
    expect((await call("/gateway/org/api/me", computerHeader)).status).toBe(401);
    const other = await linkedDesktop(new MemoryPersonStore());
    expect((await call("/gateway/org/api/me", other.sign("GET", "/org/api/me"))).status).toBe(401);
    expect(
      (await call("/gateway/org/api/..%2Finternal/directory", desktop.sign("GET", "/org/api/..%2Finternal/directory")))
        .status,
    ).toBe(404);
    expect((await call("/gateway/org/internal/directory", desktop.sign("GET", "/org/internal/directory"))).status).toBe(
      404,
    );
    expect(org.seen).toEqual([]);

    expect((await call("/gateway/org/api/me", desktop.sign("GET", "/org/api/me"))).status).toBe(200);
    await store.update(computer, (state) => ({ ...state, devices: [] }));
    const removed = await call("/gateway/org/api/me", desktop.sign("GET", "/org/api/me"));
    expect(removed.status).toBe(401);
    expect(JSON.parse(removed.body)).toEqual({ error: "device_revoked" });
    expect(org.seen).toHaveLength(1);
  });

  it("answers the Drive's refusals in the Drive's own words, so a removed desktop sees it left the Drive", async () => {
    const store = new MemoryPersonStore();
    const drive = await fakeService((id) => deriveDesktopDriveKey(driveMaster, { kind: "desktop", computer, id }));
    const base = await gatewayWith(serviceForwardRoutes({ drive: drive.url, org: null }), store);
    const desktop = await linkedDesktop(store);
    const refusal = async (headers: Record<string, string>, body?: string) => {
      const answer = await rawRequest(base, "/gateway/drive/api/items", {
        method: body === undefined ? "GET" : "POST",
        headers,
        ...(body === undefined ? {} : { body }),
      });
      return [answer.status, DriveError.parse(JSON.parse(answer.body)).error];
    };
    expect(await refusal({})).toEqual([401, "signed_out"]);
    expect(await refusal({ ...deviceHeaders(desktop.sign("GET", "/gateway/drive/api/items")) })).toEqual([
      401,
      "signed_out",
    ]);
    await store.update(computer, (state) => ({ ...state, devices: [] }));
    expect(await refusal({ ...deviceHeaders(desktop.sign("GET", "/drive/api/items")) })).toEqual([
      401,
      "device_revoked",
    ]);
    expect(drive.seen).toEqual([]);

    const [driveRoute] = serviceForwardRoutes({ drive: drive.url, org: null });
    const small = await gatewayWith([{ ...(driveRoute as ForwardRoute), maxBodyBytes: 64 }], store);
    const writer = await linkedDesktop(store);
    const big = "x".repeat(65);
    const tooLarge = await rawRequest(small, "/gateway/drive/api/items", {
      method: "POST",
      headers: { ...deviceHeaders(writer.sign("POST", "/drive/api/items", big)) },
      body: big,
    });
    expect([tooLarge.status, DriveError.parse(JSON.parse(tooLarge.body)).error]).toEqual([413, "invalid"]);

    const unreachable = await gatewayWith(serviceForwardRoutes({ drive: "http://127.0.0.1:9", org: null }), store);
    const again = await linkedDesktop(store);
    const down = await rawRequest(unreachable, "/gateway/drive/api/items", {
      headers: { ...deviceHeaders(again.sign("GET", "/drive/api/items")) },
    });
    expect([down.status, DriveError.parse(JSON.parse(down.body)).error]).toEqual([503, "unavailable"]);
  });

  it("signs again with the Drive's own key for the Drive", async () => {
    const store = new MemoryPersonStore();
    const drive = await fakeService((id) => deriveDesktopDriveKey(driveMaster, { kind: "desktop", computer, id }));
    const base = await gatewayWith(serviceForwardRoutes({ drive: drive.url, org: null }), store);
    const desktop = await linkedDesktop(store);
    const answer = await rawRequest(base, "/gateway/drive/api/items/abc?view=1", {
      headers: { ...deviceHeaders(desktop.sign("GET", "/drive/api/items/abc?view=1")) },
    });
    expect(answer.status).toBe(200);
    expect(drive.seen[0]).toMatchObject({
      target: "/drive/api/items/abc?view=1",
      claims: { device: { kind: "desktop" } },
    });
    const wrongKey = await fakeService((id) => deriveDesktopOrgKey(orgMaster, { kind: "desktop", computer, id }));
    const misrouted = await gatewayWith(serviceForwardRoutes({ drive: wrongKey.url, org: null }), store);
    await rawRequest(misrouted, "/gateway/drive/api/items", {
      headers: { ...deviceHeaders(desktop.sign("GET", "/drive/api/items")) },
    });
    expect(wrongKey.seen[0]?.claims).toBeNull();
  });

  it("stops a body over the service's limit, declared or not", async () => {
    const store = new MemoryPersonStore();
    const org = await fakeService((id) => deriveDesktopOrgKey(orgMaster, { kind: "desktop", computer, id }));
    const [route] = serviceForwardRoutes({ drive: null, org: org.url });
    const base = await gatewayWith([{ ...(route as ForwardRoute), maxBodyBytes: 64 }], store);
    const desktop = await linkedDesktop(store);
    const big = "x".repeat(65);
    const headers = { ...deviceHeaders(desktop.sign("POST", "/org/api/me", big)), "content-type": "application/json" };
    expect((await rawRequest(base, "/gateway/org/api/me", { method: "POST", headers, body: big })).status).toBe(413);
    const chunked = await rawRequest(base, "/gateway/org/api/me", {
      method: "POST",
      headers: { ...headers, "transfer-encoding": "chunked" },
      chunks: ["x".repeat(40), "x".repeat(40)],
    });
    expect(chunked.status).toBe(413);
    expect(org.seen).toEqual([]);
  });

  it("lets a skill package through up to its own limit, and only on the package route", async () => {
    const store = new MemoryPersonStore();
    const org = await fakeService((id) => deriveDesktopOrgKey(orgMaster, { kind: "desktop", computer, id }));
    const [route] = serviceForwardRoutes({ drive: null, org: org.url });
    expect(route?.largeBodies).toEqual([
      { path: "/org/api/admin/skill-packages", maxBodyBytes: maxCompanySkillPackageRequestBytes + 1024 * 1024 },
      { path: `/org/api${agentInputFilesPath}`, maxBodyBytes: maxAgentOutputUploadBytes + 1024 * 1024 },
    ]);
    const small = {
      ...(route as ForwardRoute),
      maxBodyBytes: 64,
      largeBodies: [{ path: "/org/api/admin/skill-packages", maxBodyBytes: 256 }],
    };
    const base = await gatewayWith([small], store);
    const desktop = await linkedDesktop(store);
    const body = "x".repeat(200);
    const send = (path: string) =>
      rawRequest(base, `/gateway${path}`, {
        method: "PUT",
        headers: {
          ...deviceHeaders(desktop.sign("PUT", path, body)),
          "content-type": "multipart/form-data; boundary=b",
        },
        body,
      });
    expect((await send("/org/api/admin/skill-packages/skill-brand-01")).status).toBe(200);
    expect(org.seen[0]).toMatchObject({ target: "/org/api/admin/skill-packages/skill-brand-01", body });
    expect(org.seen[0]?.headers["content-type"]).toBe("multipart/form-data; boundary=b");
    expect((await send("/org/api/admin/skills/skill-brand-01")).status).toBe(413);
    expect((await send("/org/api/admin/skill-packages-other")).status).toBe(413);
    expect(org.seen).toHaveLength(1);
  });

  it("forwards model calls with a proxy token only, and streams the answer back", async () => {
    const { org, base, desktop } = await orgSetup();
    const path = "/gateway/org/v1/connections/conn-1/anthropic/v1/messages/stream";
    const answer = await rawRequest(base, path, {
      method: "POST",
      headers: {
        authorization: `Bearer ${proxyToken}`,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        cookie: "__Host-polen_session=secret",
      },
      body: "{}",
    });
    expect(answer.status).toBe(200);
    expect(answer.headers["content-type"]).toBe("text/event-stream");
    expect(answer.body).toContain("message_start");
    expect(answer.body).toContain("message_stop");
    expect(answer.headers["set-cookie"]).toBeUndefined();
    expect(org.seen[0]?.target).toBe("/org/v1/connections/conn-1/anthropic/v1/messages/stream");
    expect(org.seen[0]?.headers.authorization).toBe(`Bearer ${proxyToken}`);
    expect(org.seen[0]?.headers["anthropic-version"]).toBe("2023-06-01");
    expect(org.seen[0]?.headers.cookie).toBeUndefined();

    const refused = await rawRequest(base, "/gateway/org/v1/connections/conn-1/openai/v1/models", {
      headers: { "x-api-key": proxyToken },
    });
    expect(refused.headers["x-polen-refusal"]).toBe("limit_reached");
    expect(refused.headers["x-moss-refusal"]).toBe("limit_reached");
    const oldToken = await rawRequest(base, "/gateway/org/v1/connections/conn-1/openai/v1/models", {
      headers: { "x-api-key": legacyProxyToken },
    });
    expect(oldToken.status).toBe(200);
    const models = "/gateway/org/v1/connections/conn-1/openai/v1/models";
    expect((await rawRequest(base, models, { headers: { authorization: "Bearer sk-live-key" } })).status).toBe(401);
    expect(
      (await rawRequest(base, models, { headers: { ...deviceHeaders(desktop.sign("GET", "/org/v1/x")) } })).status,
    ).toBe(401);
  });

  it("forwards the Colmeia user list only to a caller that carries a key, and only the key header", async () => {
    const { org, base } = await orgSetup();
    const path = "/gateway/internal/colmeia/users";
    expect((await rawRequest(base, path)).status).toBe(401);
    expect((await rawRequest(base, path, { headers: { "x-api-key": "" } })).status).toBe(401);
    expect((await rawRequest(base, path, { method: "POST", headers: { "x-api-key": "k" }, body: "{}" })).status).toBe(
      404,
    );
    expect((await rawRequest(base, "/gateway/internal/colmeia/other", { headers: { "x-api-key": "k" } })).status).toBe(
      404,
    );
    expect(org.seen).toEqual([]);
    const answer = await rawRequest(base, path, {
      headers: { "x-api-key": "colmeia-key", cookie: "__Host-polen_session=secret", authorization: "Bearer other" },
    });
    expect(answer.status).toBe(200);
    expect(org.seen[0]?.target).toBe("/org/internal/colmeia/users");
    expect(org.seen[0]?.headers["x-api-key"]).toBe("colmeia-key");
    expect(org.seen[0]?.headers.cookie).toBeUndefined();
    expect(org.seen[0]?.headers.authorization).toBeUndefined();
    expect(answer.headers["set-cookie"]).toBeUndefined();
  });

  it("forwards the Colmeia directory push with its body and only the headers it needs", async () => {
    const { org, base } = await orgSetup();
    const path = "/gateway/internal/colmeia/directory";
    const body = JSON.stringify({
      people: [{ email: "ada@northwind.example.com", area: "Sales", managerEmail: null }],
    });
    expect((await rawRequest(base, path, { method: "PUT", body })).status).toBe(401);
    expect((await rawRequest(base, path, { headers: { "x-api-key": "k" } })).status).toBe(404);
    expect(org.seen).toEqual([]);
    const answer = await rawRequest(base, path, {
      method: "PUT",
      headers: {
        "x-api-key": "directory-key",
        "content-type": "application/json",
        cookie: "__Host-polen_session=secret",
      },
      body,
    });
    expect(answer.status).toBe(200);
    expect(org.seen[0]?.target).toBe("/org/internal/colmeia/directory");
    expect(org.seen[0]?.headers["x-api-key"]).toBe("directory-key");
    expect(org.seen[0]?.headers["content-type"]).toBe("application/json");
    expect(org.seen[0]?.headers.cookie).toBeUndefined();
  });

  it("forwards the inbound agent API only with an agent key, and passes just the headers it needs", async () => {
    const { org, base, desktop } = await orgSetup();
    const key = `pak_${"a".repeat(43)}`;
    const path = "/gateway/org/agents/help-desk/messages";
    const body = JSON.stringify({ text: "Where is invoice 42?" });
    const answer = await rawRequest(base, path, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "idempotency-key": "order-42",
        cookie: "__Host-polen_session=secret",
        "x-forwarded-for": "203.0.113.9",
      },
      body,
    });
    expect(answer.status).toBe(201);
    expect(org.seen[0]).toMatchObject({ method: "POST", target: "/org/agents/help-desk/messages", body });
    expect(org.seen[0]?.headers.authorization).toBe(`Bearer ${key}`);
    expect(org.seen[0]?.headers["idempotency-key"]).toBe("order-42");
    expect(org.seen[0]?.headers.cookie).toBeUndefined();
    expect(org.seen[0]?.headers["x-forwarded-for"]).toBeUndefined();

    const refused: Record<string, string>[] = [
      { authorization: `Bearer ${proxyToken}` },
      { authorization: "Bearer sk-live-key" },
      { authorization: `Bearer pak_${"a".repeat(10)}` },
      { ...deviceHeaders(desktop.sign("POST", "/org/agents/help-desk/messages", body)) },
      {},
    ];
    for (const headers of refused) {
      const answered = await rawRequest(base, path, { method: "POST", headers, body });
      expect(answered.status).toBe(401);
    }
    expect(org.seen).toHaveLength(1);
  });

  it("forwards the OpenAI Responses calls of an agent key to the organization service, bare path included", async () => {
    const { org, base } = await orgSetup();
    const key = `pak_${"b".repeat(43)}`;
    const body = JSON.stringify({ model: "help-desk", input: "Where is invoice 42?", background: true });
    const created = await rawRequest(base, "/gateway/org/v1/responses", {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "idempotency-key": "order-42",
        "openai-organization": "org-northwind",
        cookie: "__Host-polen_session=secret",
      },
      body,
    });
    expect(created.status).toBe(201);
    expect(org.seen[0]).toMatchObject({ method: "POST", target: "/org/responses", body });
    expect(org.seen[0]?.headers["idempotency-key"]).toBe("order-42");
    expect(org.seen[0]?.headers["openai-organization"]).toBeUndefined();
    expect(org.seen[0]?.headers.cookie).toBeUndefined();

    const read = await rawRequest(base, "/gateway/org/v1/responses/resp_abc12345", {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(read.status).toBe(200);
    expect(org.seen[1]).toMatchObject({ method: "GET", target: "/org/responses/resp_abc12345" });

    for (const authorization of [`Bearer ${proxyToken}`, "Bearer sk-live-key", ""]) {
      const refused = await rawRequest(base, "/gateway/org/v1/responses", {
        method: "POST",
        headers: authorization ? { authorization } : {},
        body,
      });
      expect(refused.status).toBe(401);
    }
    expect(org.seen).toHaveLength(2);

    const proxied = await rawRequest(base, "/gateway/org/v1/connections/conn-1/openai/v1/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${proxyToken}`, "content-type": "application/json" },
      body,
    });
    expect(proxied.status).toBe(201);
    expect(org.seen[2]?.target).toBe("/org/v1/connections/conn-1/openai/v1/responses");
  });

  it("says unavailable when the service does not answer, and stays out of the way when it is not configured", async () => {
    const store = new MemoryPersonStore();
    const down = await gatewayWith(serviceForwardRoutes({ drive: null, org: "http://127.0.0.1:9" }), store);
    const desktop = await linkedDesktop(store);
    const answer = await rawRequest(down, "/gateway/org/api/me", {
      headers: { ...deviceHeaders(desktop.sign("GET", "/org/api/me")) },
    });
    expect(answer.status).toBe(503);
    expect(JSON.parse(answer.body)).toEqual({ error: "unavailable" });
    expect(serviceForwardRoutes({ drive: null, org: null })).toEqual([]);
  });
});

describe("the gateway's forward to document rooms", () => {
  async function roomsSetup() {
    const store = new MemoryPersonStore();
    const verifier = new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "desktop" ? deriveDesktopDriveKey(driveMaster, device) : null),
      firstUse: async () => true,
    });
    const upgrades: string[] = [];
    const sockets = new WebSocketServer({ noServer: true });
    const roomServer = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ identity: null, currentVersion: 1 }));
    });
    roomServer.on("upgrade", (request, socket, head) => {
      const header = request.headers[deviceHeader];
      void verifier
        .verify({
          method: "GET",
          target: request.url ?? "/",
          body: "",
          header: typeof header === "string" ? header : null,
        })
        .then((result) => {
          if (!result.ok) {
            socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
            return;
          }
          upgrades.push(request.url ?? "");
          sockets.handleUpgrade(request, socket, head, (client) => {
            client.on("message", (data: Buffer) => client.send(Buffer.concat([Buffer.from("echo:"), data])));
          });
        });
    });
    const rooms = await listen(roomServer);
    cleanups.push(async () => sockets.close());
    const routes = serviceForwardRoutes({ drive: "http://127.0.0.1:9", org: null, rooms });
    const desktops = createDesktopCalls({
      store,
      computers: new OneComputer(),
      driveMasterKey: driveMaster,
      orgMasterKey: orgMaster,
    });
    const upgrade = createServiceUpgrade({ routes, desktops });
    const gateway = createServer((_request, response) => {
      response.writeHead(404);
      response.end();
    });
    gateway.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url ?? "/", "http://polen.northwind.example.com");
      void upgrade(request, socket, head, url).then((handled) => {
        if (!handled) socket.destroy();
      });
    });
    const base = await listen(gateway);
    return { base, upgrades, desktop: await linkedDesktop(store) };
  }

  const connectPath = "/documents/abc123def456ghi789jk/connect?identity=AAAAAAAAAAAAAAAA";

  it("passes a desktop's signed connection on to the rooms, signed again for them", async () => {
    const { base, upgrades, desktop } = await roomsSetup();
    const socket = new WebSocket(`${base.replace("http", "ws")}/gateway/drive/rooms/api${connectPath}`, {
      headers: { ...deviceHeaders(desktop.sign("GET", `/drive/rooms/api${connectPath}`)) },
    });
    cleanups.push(async () => socket.terminate());
    const answer = await new Promise<string>((resolve, reject) => {
      socket.on("open", () => socket.send("hello"));
      socket.on("message", (data: Buffer) => resolve(data.toString()));
      socket.on("error", reject);
    });
    expect(answer).toBe("echo:hello");
    expect(upgrades).toEqual([`/drive/rooms/api${connectPath}`]);
  });

  it("refuses a connection without a desktop signature, before it reaches the rooms", async () => {
    const { base, upgrades } = await roomsSetup();
    const socket = new WebSocket(`${base.replace("http", "ws")}/gateway/drive/rooms/api${connectPath}`);
    const status = await new Promise<number>((resolve) => {
      socket.on("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0));
      socket.on("error", () => resolve(-1));
    });
    expect(status).toBe(401);
    expect(upgrades).toEqual([]);
  });

  it("has no rooms route unless the rooms are configured", () => {
    expect(serviceForwardRoutes({ drive: "http://127.0.0.1:9", org: null }).map((route) => route.prefix)).not.toContain(
      "/gateway/drive/rooms/api/",
    );
  });
});
