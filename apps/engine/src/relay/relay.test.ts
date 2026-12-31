import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import type { DesktopApprovals } from "@polen/shared";
import { createEngine, type Engine } from "../app.ts";
import { testIdentity } from "../auth/test-identity.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { ApprovalDecision, ApprovalKind } from "@polen/shared";
import { RelayClient, relayMayDecide } from "./client.ts";

const cleanups: (() => void | Promise<void>)[] = [];
const token = `moss1.moss-test.dev_aaaaaaaaaaaaaaaa.${"t".repeat(43)}`;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return (server.address() as AddressInfo).port;
}

async function engine(mode: "local" | "server", identity = testIdentity("https://polen.example.com")): Promise<Engine> {
  const dataDir = mkdtempSync(join(tmpdir(), `polen-relay-${mode}-`));
  const created = await createEngine(
    {
      mode,
      dataDir,
      host: "127.0.0.1",
      port: 0,
      webDir: null,
      devOrigins: [],
      ...(mode === "server" ? { server: identity.server } : {}),
    },
    {
      keys: new MemoryKeyStore(),
      database: await openDatabase({ memory: true }),
      cliEnv: { PATH: "" },
      ...(mode === "server" ? { identityKey: identity.key } : {}),
    },
  );
  cleanups.push(() => {
    created.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return created;
}

async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 8000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function setup() {
  const identity = testIdentity("https://polen.example.com");
  const cloud = await engine("server", identity);
  const cloudServer = createServer(getRequestListener(cloud.app.fetch));
  cloud.attachUpgrade(cloudServer);
  const cloudPort = await listen(cloudServer);

  const gate = { awake: false, revoked: false, wakes: 0 };
  const sockets = new WebSocketServer({ noServer: true });
  cleanups.push(() => sockets.close());
  const gateway = createServer((request, response) => {
    if (request.url === "/gateway/relay/wake" && request.headers.authorization === `Bearer ${token}`) {
      gate.wakes += 1;
      gate.awake = true;
      response.statusCode = 202;
      response.end("{}");
      return;
    }
    response.statusCode = 401;
    response.end("{}");
  });
  gateway.on("upgrade", (request, socket, head) => {
    if (gate.revoked || request.headers.authorization !== `Bearer ${token}`) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    if (!gate.awake) {
      socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
      return;
    }
    const target = "/api/relay/desktop?device=dev_aaaaaaaaaaaaaaaa&name=Ada%27s+laptop";
    const upstream = new WebSocket(`ws://127.0.0.1:${cloudPort}${target}`, {
      headers: identity.headers("GET", target),
    });
    upstream.on("open", () =>
      sockets.handleUpgrade(request, socket, head, (desktop) => {
        desktop.on("message", (data) => upstream.send(String(data)));
        upstream.on("message", (data) => desktop.send(String(data)));
        desktop.on("close", () => upstream.close());
        upstream.on("close", () => desktop.close());
      }),
    );
    upstream.on("error", () => socket.destroy());
  });
  const gatewayPort = await listen(gateway);

  const desktop = await engine("local");
  const client = new RelayClient({
    approvals: desktop.services.approvals,
    settings: desktop.services.settings,
    keys: new MemoryKeyStore(),
    incognito: async (conversationId) =>
      (await desktop.services.repository.getConversation(conversationId))?.incognito === true,
    retryMs: 40,
    idleMs: 200,
  });
  cleanups.push(() => client.close());
  await client.start();

  const cloudGet = async (path: string) =>
    cloud.app.request(`http://computer.internal${path}`, { headers: identity.headers("GET", path) });
  const cloudPost = async (path: string, body: unknown) =>
    cloud.app.request(`http://computer.internal${path}`, {
      method: "POST",
      headers: { ...identity.headers("POST", path), "x-polen": "1", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const desktops = async () =>
    ((await (await cloudGet("/api/relay/approvals")).json()) as { desktops: DesktopApprovals[] }).desktops;
  const ask = async (incognito = false) => {
    const conversation = await desktop.services.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito,
    });
    return desktop.services.approvals.request({
      conversationId: conversation.id,
      messageId: null,
      kind: "command",
      title: "npm test",
      detail: "npm test -- --run src/quote.test.ts",
      source: "Quote builder",
      scopeKey: "npm test",
    });
  };
  return { client, gate, gatewayPort, desktops, cloudPost, ask };
}

describe("desktop relay", () => {
  it("stays off until linked and stays away while nothing waits", async () => {
    const { client, gate, gatewayPort } = await setup();
    expect(client.status()).toEqual({
      linked: false,
      serverUrl: null,
      state: "off",
      linking: null,
      browserLinkFailed: false,
    });
    await client.link({ serverUrl: `http://127.0.0.1:${gatewayPort}`, token });
    expect(client.status()).toMatchObject({ linked: true, state: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(gate.wakes).toBe(0);
  });

  it("wakes the cloud computer for a waiting request, shows it there and takes the phone's no", async () => {
    const { client, gate, gatewayPort, desktops, cloudPost, ask } = await setup();
    await client.link({ serverUrl: `http://127.0.0.1:${gatewayPort}`, token });
    const decision = ask();
    const listed = await until(desktops, (list) => (list[0]?.approvals.length ?? 0) > 0);
    expect(gate.wakes).toBe(1);
    expect(client.status().state).toBe("connected");
    expect(listed).toEqual([
      {
        id: "dev_aaaaaaaaaaaaaaaa",
        name: "Ada's laptop",
        approvals: [expect.objectContaining({ title: "npm test", source: "Quote builder", status: "pending" })],
      },
    ]);
    const approval = listed[0]?.approvals[0];
    const answer = await cloudPost(`/api/relay/approvals/dev_aaaaaaaaaaaaaaaa/${approval?.id}`, {
      decision: "deny",
    });
    expect(answer.status).toBe(200);
    expect(await decision).toBe("deny");
    expect(await until(desktops, (list) => list[0]?.approvals.length === 0)).toEqual([
      { id: "dev_aaaaaaaaaaaaaaaa", name: "Ada's laptop", approvals: [] },
    ]);
    expect(
      await until(
        () => client.status().state,
        (state) => state === "idle",
      ),
    ).toBe("idle");
  });

  it("marks a request from an incognito chat so the cloud computer sends no notification for it", async () => {
    const { client, gatewayPort, desktops, ask } = await setup();
    await client.link({ serverUrl: `http://127.0.0.1:${gatewayPort}`, token });
    void ask();
    void ask(true);
    const listed = await until(desktops, (list) => (list[0]?.approvals.length ?? 0) > 1);
    expect(listed[0]?.approvals.map((approval) => approval.incognito).sort()).toEqual([false, true]);
  });

  it("never takes an allow from the cloud computer for a request that is risky on the desktop", async () => {
    const { client, gatewayPort, desktops, cloudPost, ask } = await setup();
    await client.link({ serverUrl: `http://127.0.0.1:${gatewayPort}`, token });
    const decision = ask();
    const listed = await until(desktops, (list) => (list[0]?.approvals.length ?? 0) > 0);
    const id = listed[0]?.approvals[0]?.id;

    const answers: number[] = [];
    for (const allow of ["allow_once", "allow_session", "allow_always"] as const) {
      answers.push((await cloudPost(`/api/relay/approvals/dev_aaaaaaaaaaaaaaaa/${id}`, { decision: allow })).status);
    }
    const stillWaiting = await desktops();
    const denied = await cloudPost(`/api/relay/approvals/dev_aaaaaaaaaaaaaaaa/${id}`, { decision: "deny" });

    expect(answers).toEqual([404, 404, 404]);
    expect(stillWaiting[0]?.approvals.map((approval) => approval.id)).toEqual([id]);
    expect(denied.status).toBe(200);
    expect(await decision).toBe("deny");
  });

  it("refuses an unknown answer and stops after the link is revoked", async () => {
    const { client, gate, gatewayPort, cloudPost, ask } = await setup();
    expect(
      (await cloudPost("/api/relay/approvals/dev_aaaaaaaaaaaaaaaa/apr_missing", { decision: "deny" })).status,
    ).toBe(404);
    gate.revoked = true;
    await client.link({ serverUrl: `http://127.0.0.1:${gatewayPort}`, token });
    void ask();
    expect(
      await until(
        () => client.status().state,
        (state) => state === "refused",
      ),
    ).toBe("refused");
    expect((await client.unlink()).state).toBe("off");
  });
});

describe("what the desktop takes from the cloud computer", () => {
  it("takes a no for every kind of request", () => {
    for (const kind of ApprovalKind.options) expect(relayMayDecide(kind, "deny")).toBe(true);
  });

  it("takes no allow for a kind that is risky on the desktop", () => {
    for (const kind of ["command", "network", "publish", "file_write", "tool", "connector"] as const) {
      for (const decision of ApprovalDecision.options.filter((option) => option !== "deny")) {
        expect(relayMayDecide(kind, decision)).toBe(false);
      }
    }
  });
});
