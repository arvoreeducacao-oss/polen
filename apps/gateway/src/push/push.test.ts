import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { computerHeader, deriveComputerKey, identityHeaders, signIdentity } from "@polen/identity";
import { StaticComputers } from "../computers.ts";
import type { ComputerNotifier } from "../device-notices.ts";
import type { GatewayConfig } from "../config.ts";
import { KubernetesApi, httpTransport } from "../kubernetes/client.ts";
import { OidcClient } from "../oidc.ts";
import { createGateway } from "../server.ts";
import { signedInCookie } from "../testing/sessions.ts";
import { bodyDigest } from "./routes.ts";
import type { PushMessage, PushSender, SendOutcome } from "./sender.ts";
import { computerResourceNames } from "../kubernetes/template.ts";
import { KubernetesPersonStore, MemoryPersonStore, PersonState, type PushSubscription } from "./store.ts";

const publicOrigin = "https://polen.example.com";
const computer = "moss-ada";
const master = randomBytes(32);
const sessionKey = randomBytes(32);
const ada = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const subscription = (id: string): PushSubscription => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  keys: { p256dh: `B${"a".repeat(86)}`, auth: "b".repeat(22) },
});

class RecordingSender implements PushSender {
  readonly publicKey = `B${"k".repeat(86)}`;
  readonly sent: { endpoint: string; message: PushMessage }[] = [];
  gone = new Set<string>();
  async send(target: PushSubscription, message: PushMessage): Promise<SendOutcome> {
    if (this.gone.has(target.endpoint)) return "gone";
    this.sent.push({ endpoint: target.endpoint, message });
    return "sent";
  }
}

async function setup(options: { push?: boolean; computerNotices?: ComputerNotifier } = {}) {
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    publicOrigin,
    secure: true,
    allowedDomains: ["northwind.example.com"],
    oidc: { issuer: "https://accounts.google.com", clientId: "moss", requireHostedDomain: true, pictureHosts: [] },
    sessionSeconds: 3600,
    push: null,
    computers: { kind: "static", url: "http://127.0.0.1:9", name: computer },
  };
  const sender = new RecordingSender();
  const people = new MemoryPersonStore();
  const gateway = createGateway(config, {
    computers: new StaticComputers({ url: "http://127.0.0.1:9", name: computer }),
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
    push: options.push === false ? null : sender,
    ...(options.computerNotices ? { computerNotices: options.computerNotices } : {}),
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);
  const { cookie: session, sid } = await signedInCookie({ people, sessionKey, person: ada, computer });
  const browser = (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: { cookie: session, origin: publicOrigin, "x-polen": "1", ...(init.headers as Record<string, string>) },
    });
  const notify = (message: unknown, signer: { key?: Buffer; as?: string; person?: typeof ada | null } = {}) => {
    const body = JSON.stringify(message);
    const target = `/gateway/internal/notify?sha256=${bodyDigest(body)}`;
    const header = signIdentity({
      key: signer.key ?? deriveComputerKey(master, computer),
      method: "POST",
      target,
      person: signer.person ?? null,
      computer: signer.as ?? computer,
    });
    return {
      send: (overrideBody?: string) =>
        fetch(`${base}${target}`, {
          method: "POST",
          headers: { [computerHeader]: signer.as ?? computer, ...identityHeaders(header) },
          body: overrideBody ?? body,
        }),
    };
  };
  return { base, browser, notify, sender, people, sid };
}

const approval: PushMessage = {
  type: "approval",
  tag: "apr_northwind",
  title: "Moss needs your OK",
  body: "Run this command? In Quote builder.",
  url: "/approvals",
};

describe("Web Push through the gateway", () => {
  it("gives the public key only to a signed-in person, and says when push is off", async () => {
    const { base, browser } = await setup();
    expect((await fetch(`${base}/gateway/push`)).status).toBe(401);
    expect(await (await browser("/gateway/push")).json()).toEqual({ publicKey: `B${"k".repeat(86)}` });
    const off = await setup({ push: false });
    expect((await off.browser("/gateway/push")).status).toBe(404);
  });

  it("stores a subscription from the person's own page, on a known push service only, tied to that sign-in", async () => {
    const { base, browser, people, sid } = await setup();
    const body = JSON.stringify(subscription("phone"));
    const crossSite = await fetch(`${base}/gateway/push/subscriptions`, {
      method: "POST",
      headers: {
        cookie: (await browser("/gateway/push")).headers.get("set-cookie") ?? "",
        origin: "https://evil.example.com",
      },
      body,
    });
    expect(crossSite.status).toBeGreaterThanOrEqual(401);
    const internal = await browser("/gateway/push/subscriptions", {
      method: "POST",
      body: JSON.stringify({ ...subscription("x"), endpoint: "https://kubernetes.default.svc/api" }),
    });
    expect(internal.status).toBe(400);
    expect((await browser("/gateway/push/subscriptions", { method: "POST", body })).status).toBe(201);
    expect((await browser("/gateway/push/subscriptions", { method: "POST", body })).status).toBe(201);
    expect((await people.read(computer)).subscriptions).toEqual([{ ...subscription("phone"), sessionId: sid }]);
    for (let index = 0; index < 12; index += 1) {
      await browser("/gateway/push/subscriptions", { method: "POST", body: JSON.stringify(subscription(`d${index}`)) });
    }
    expect((await people.read(computer)).subscriptions).toHaveLength(10);
    const removed = await browser("/gateway/push/subscriptions", {
      method: "DELETE",
      body: JSON.stringify({ endpoint: subscription("d11").endpoint }),
    });
    expect(removed.status).toBe(200);
    expect((await people.read(computer)).subscriptions.map((item) => item.endpoint)).not.toContain(
      subscription("d11").endpoint,
    );
  });

  it("sends a computer's approval to every device and forgets the ones that are gone", async () => {
    const { notify, sender, people } = await setup();
    await people.update(computer, (state) => ({
      ...state,
      subscriptions: [subscription("phone"), subscription("old")],
    }));
    sender.gone.add(subscription("old").endpoint);
    const response = await notify(approval).send();
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ sent: 1 });
    expect(sender.sent).toEqual([{ endpoint: subscription("phone").endpoint, message: approval }]);
    expect((await people.read(computer)).subscriptions).toEqual([subscription("phone")]);
  });

  it("sends a finished scheduled task to the person's devices", async () => {
    const { notify, sender, people } = await setup();
    await people.update(computer, (state) => ({ ...state, subscriptions: [subscription("phone")] }));
    const task: PushMessage = {
      type: "task",
      tag: "run_northwind",
      title: "Task finished",
      body: "Weekly report",
      url: "/c/chat_1",
    };
    expect((await notify(task).send()).status).toBe(202);
    expect(sender.sent).toEqual([{ endpoint: subscription("phone").endpoint, message: task }]);
    expect((await notify({ ...task, type: "reminder" }).send()).status).toBe(400);
    const agent: PushMessage = { ...task, type: "agent", tag: "agent_msg_1", url: "/agents" };
    expect((await notify(agent).send()).status).toBe(202);
  });

  it("hands each accepted notification to the computer notices, also with Web Push off", async () => {
    const handed: { computer: string; tag: string }[] = [];
    const { notify } = await setup({
      push: false,
      computerNotices: (from, message) => handed.push({ computer: from, tag: message.tag }),
    });
    expect(await (await notify(approval).send()).json()).toEqual({ sent: 0 });
    expect((await notify(approval, { key: randomBytes(32) }).send()).status).toBe(401);
    expect(handed).toEqual([{ computer, tag: "apr_northwind" }]);
  });

  it("refuses a notification that is unsigned, tampered, replayed or signed for someone else", async () => {
    const { base, notify, sender, people } = await setup();
    await people.update(computer, (state) => ({ ...state, subscriptions: [subscription("phone")] }));
    const unsigned = await fetch(`${base}/gateway/internal/notify?sha256=x`, { method: "POST", body: "{}" });
    expect(unsigned.status).toBe(401);
    expect((await notify(approval).send(JSON.stringify({ ...approval, url: "https://evil.example.com" }))).status).toBe(
      400,
    );
    const once = notify(approval);
    expect((await once.send()).status).toBe(202);
    expect((await once.send()).status).toBe(401);
    expect((await notify(approval, { key: deriveComputerKey(master, "moss-grace"), as: computer }).send()).status).toBe(
      401,
    );
    expect((await notify(approval, { person: ada }).send()).status).toBe(401);
    expect((await notify({ ...approval, url: "//evil.example.com" }).send()).status).toBe(400);
    expect(sender.sent).toHaveLength(1);
  });
});

describe("person state in Kubernetes", () => {
  it("drops a stored photo that is not a safe address and keeps the rest of the person's state", () => {
    expect(PersonState.parse({ blocked: true, picture: "javascript:alert(1)" })).toMatchObject({
      blocked: true,
      picture: null,
    });
    expect(PersonState.parse({ blocked: false }).picture).toBeUndefined();
  });

  it("keeps subscriptions in the person's own secret and retries when another gateway wrote first", async () => {
    type StoredSecret = { metadata: { name: string; resourceVersion: string }; data: Record<string, string> };
    let stored: StoredSecret | null = null;
    const current = (): StoredSecret | null => stored;
    let conflicts = 1;
    const server = createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) text += String(chunk);
      response.setHeader("content-type", "application/json");
      const body = text ? JSON.parse(text) : null;
      if (request.method === "GET") {
        response.statusCode = stored ? 200 : 404;
        response.end(JSON.stringify(stored ?? {}));
        return;
      }
      if (request.method === "POST") {
        stored = { ...body, metadata: { ...body.metadata, resourceVersion: "1" } };
        response.statusCode = 201;
        response.end(JSON.stringify(stored));
        return;
      }
      if (request.method === "PUT") {
        if (conflicts > 0 || body.metadata.resourceVersion !== stored?.metadata.resourceVersion) {
          conflicts -= 1;
          if (stored) stored.metadata.resourceVersion = String(Number(stored.metadata.resourceVersion) + 1);
          response.statusCode = 409;
          response.end("{}");
          return;
        }
        stored = {
          ...body,
          metadata: { ...body.metadata, resourceVersion: String(Number(body.metadata.resourceVersion) + 1) },
        };
        response.end(JSON.stringify(stored));
      }
    });
    const base = await listen(server);
    const store = new KubernetesPersonStore(new KubernetesApi({ transport: httpTransport(base), namespace: "moss" }));
    await store.update(computer, (state) => ({ ...state, subscriptions: [subscription("phone")] }));
    await store.update(computer, (state) => ({
      ...state,
      subscriptions: [...state.subscriptions, subscription("laptop")],
    }));
    expect(current()?.metadata.name).toBe("moss-ada-gateway");
    expect((await store.read(computer)).subscriptions.map((item) => item.endpoint)).toEqual([
      subscription("phone").endpoint,
      subscription("laptop").endpoint,
    ]);
  });
  it("remembers a read for as long as the caller allows, and never one from before its own write", async () => {
    let stored = { blocked: false };
    let reads = 0;
    let clock = 0;
    let duringRead: (() => Promise<void>) | null = null;
    const secret = () => ({
      metadata: { name: `${computer}-gateway`, resourceVersion: "1" },
      data: { "state.json": Buffer.from(JSON.stringify(stored), "utf8").toString("base64") },
    });
    const store = new KubernetesPersonStore(
      new KubernetesApi({
        namespace: "polen",
        transport: async (request) => {
          if (request.method === "PUT") {
            const body = request.body as { data: Record<string, string> };
            stored = JSON.parse(Buffer.from(body.data["state.json"] ?? "", "base64").toString("utf8"));
            return { status: 200, body: {} };
          }
          reads += 1;
          const answer = secret();
          const wait = duringRead;
          duringRead = null;
          await wait?.();
          return { status: 200, body: answer };
        },
      }),
      undefined,
      () => clock,
    );
    expect(store.recent(computer, 60_000)).toBeNull();
    await store.read(computer);
    expect(store.recent(computer, 60_000)?.blocked).toBe(false);
    expect(reads).toBe(1);
    clock += 60_000;
    expect(store.recent(computer, 60_000)).toBeNull();
    await store.read(computer);
    await store.update(computer, (state) => ({ ...state, blocked: true }));
    expect(store.recent(computer, 60_000)).toBeNull();
    expect((await store.read(computer)).blocked).toBe(true);
    duringRead = async () => {
      await store.update(computer, (state) => ({ ...state, blocked: false }));
    };
    await store.read(computer);
    expect(store.recent(computer, 60_000)).toBeNull();
  });

  it("keeps the person's secret under the computer's cluster name when the computers carry a prefix", async () => {
    const written: { name: string; label: string }[] = [];
    const server = createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) text += String(chunk);
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") {
        response.statusCode = 404;
        response.end("{}");
        return;
      }
      const body = JSON.parse(text);
      written.push({ name: body.metadata.name, label: body.metadata.labels["moss/computer"] });
      response.statusCode = 201;
      response.end(JSON.stringify({ ...body, metadata: { ...body.metadata, resourceVersion: "1" } }));
    });
    const base = await listen(server);
    const store = new KubernetesPersonStore(
      new KubernetesApi({ transport: httpTransport(base), namespace: "polen" }),
      computerResourceNames("polen-").resource,
    );
    await store.update(computer, (state) => ({ ...state, blocked: true }));
    expect(written).toEqual([{ name: "polen-ada-gateway", label: "polen-ada" }]);
  });
});
