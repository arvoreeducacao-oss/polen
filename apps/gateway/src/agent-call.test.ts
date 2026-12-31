import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  IdentityVerifier,
  computerHeaders,
  deriveComputerKey,
  deriveServiceKey,
  identityHeader,
  identityHeaders,
  requestTarget,
  signIdentity,
  type Person,
} from "@polen/identity";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import {
  AgentCallArrival,
  AgentCallPass,
  AgentCallRinging,
  agentCallEnginePath,
  agentCallPassPath,
  agentCallPath,
  agentCallRingPath,
  orgAgentCallPath,
  requestMarkerHeaders,
  type OrgAgentCall,
} from "@polen/shared";
import { orgAgentCalls } from "./agent-call.ts";
import type { ComputerOwner, ComputerTarget, Computers, OpenResult } from "./computers.ts";
import type { GatewayConfig } from "./config.ts";
import { CookieSigner } from "./cookies.ts";
import { OidcClient } from "./oidc.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { createGateway } from "./server.ts";
import { withoutSession } from "./sessions.ts";
import { signedInCookie } from "./testing/sessions.ts";

const publicOrigin = "https://polen.example.com";
const computer = "moss-iara";
const master = randomBytes(32);
const sessionKey = randomBytes(32);
const iara: Person = { sub: "2002", email: "iara@northwind.example.com", name: "Iara" };
const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function setup(options: { owner?: ComputerOwner | null; ringing?: boolean } = {}) {
  const rung: OrgAgentCall[] = [];
  const verifier = new IdentityVerifier({ key: deriveComputerKey(master, computer), computer });
  const seen: { target: URL; person: string | null; authorization: unknown; origin: unknown }[] = [];
  const engine = createServer();
  const phones = new WebSocketServer({ noServer: true });
  engine.on("upgrade", (request, socket, head) => {
    const header = request.headers[identityHeader];
    const target = requestTarget(request.url ?? "/");
    const signed = verifier.verify({ method: "GET", target, header: Array.isArray(header) ? null : header });
    if (!signed.ok) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    seen.push({
      target: new URL(target, "http://engine.invalid"),
      person: signed.claims.person?.email ?? null,
      authorization: request.headers.authorization,
      origin: request.headers.origin,
    });
    phones.handleUpgrade(request, socket, head, (phone) => phone.on("message", (sound) => phone.send(sound)));
  });
  cleanups.push(() => phones.close());
  const target: ComputerTarget = { name: computer, url: new URL(await listen(engine)) };
  let opened: OpenResult = { state: "ready", target };
  const computers: Computers = {
    nameFor: () => computer,
    open: async () => opened,
    running: async () => target,
    touch: () => undefined,
    report: () => undefined,
    ownerOf: async () => options.owner ?? null,
    list: async () => [],
    close: () => undefined,
  };
  const oidc = { issuer: "https://accounts.google.com", clientId: "polen", requireHostedDomain: true };
  const domains = ["northwind.example.com"];
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    publicOrigin,
    secure: true,
    allowedDomains: domains,
    oidc: { ...oidc, pictureHosts: [] },
    sessionSeconds: 3600,
    push: null,
    computers: { kind: "static", url: target.url.toString(), name: computer },
  };
  const people = new MemoryPersonStore();
  const gateway = createGateway(config, {
    computers,
    oidc: new OidcClient({ ...oidc, clientSecret: "unused", redirectUri: `${publicOrigin}/gateway/callback`, domains }),
    sessionKey,
    identityMasterKey: master,
    people,
    recheckSocketsEveryMs: 40,
    agentRinger: async (call) => {
      rung.push(call);
      return options.ringing ?? true;
    },
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);
  const { cookie, sid } = await signedInCookie({ people, sessionKey, person: iara, computer });

  const ask = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${agentCallPassPath}`, {
      method: "POST",
      headers: {
        cookie,
        origin: publicOrigin,
        "content-type": "application/json",
        ...requestMarkerHeaders(),
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const fromComputer = (body: unknown, key = deriveComputerKey(master, computer)) => {
    const text = JSON.stringify(body);
    const target = `${agentCallRingPath}?sha256=${createHash("sha256").update(text).digest("hex")}`;
    const header = signIdentity({ key, method: "POST", target, person: null, computer });
    return fetch(`${base}${target}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...computerHeaders(computer), ...identityHeaders(header) },
      body: text,
    });
  };
  const passFor = async (body: unknown) => AgentCallPass.parse(await (await ask(body)).json());
  const dial = (token: string | null, path = agentCallPath) => {
    const phone = new WebSocket(`${base.replace("http", "ws")}${path}`, {
      headers: token === null ? { cookie } : { authorization: `Bearer ${token}` },
    });
    cleanups.push(() => phone.terminate());
    const answered = new Promise<number>((resolve) => {
      phone.on("open", () => resolve(101));
      phone.on("unexpected-response", (request, response) => {
        resolve(response.statusCode ?? 0);
        request.destroy();
      });
      phone.on("error", () => undefined);
    });
    return { phone, answered };
  };

  return {
    ask,
    passFor,
    dial,
    seen,
    rung,
    fromComputer,
    block: () => people.update(computer, (state) => ({ ...state, blocked: true })),
    signOut: () => people.update(computer, (state) => withoutSession(state, sid)),
    fallAsleep: () => {
      opened = { state: "starting", name: computer };
    },
  };
}

describe("the pass of a call with the agent", () => {
  it("connects the phone to the person's own computer, with nothing but the pass", async () => {
    const { passFor, dial, seen } = await setup();
    const before = Date.now();
    const pass = await passFor({ locale: "pt-BR", messageId: "msg_1" });
    expect(pass.url).toBe(`wss://polen.example.com${agentCallPath}`);

    const { phone, answered } = dial(pass.token);
    expect(await answered).toBe(101);
    const echoed = new Promise<string>((resolve) => phone.on("message", (sound) => resolve(String(sound))));
    phone.send(Buffer.from("sound"));
    expect(await echoed).toBe("sound");

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ person: iara.email, authorization: undefined, origin: undefined });
    expect(seen[0]?.target.pathname).toBe(agentCallEnginePath);
    const arrival = AgentCallArrival.parse(Object.fromEntries(seen[0]?.target.searchParams ?? []));
    expect(arrival).toMatchObject({ call: pass.id, locale: "pt-BR", messageId: "msg_1" });
    expect(arrival.at).toBeGreaterThanOrEqual(before);
  });

  it("reaches the same call when the phone comes back", async () => {
    const { passFor, dial, seen } = await setup();
    const { token } = await passFor({ locale: "en" });
    const first = dial(token);
    await first.answered;
    first.phone.terminate();
    expect(await dial(token).answered).toBe(101);
    expect(seen[1]?.target.search).toBe(seen[0]?.target.search);
  });

  it("is given only to the page of a signed-in person", async () => {
    const { ask } = await setup();
    expect((await ask({ locale: "en" })).status).toBe(201);
    expect((await ask({ locale: "en" }, { cookie: "" })).status).toBe(401);
    expect((await ask({ locale: "en" }, { origin: "https://elsewhere.example.com" })).status).toBe(403);
    expect((await ask({ locale: "en", computer: "moss-bruno" })).status).toBe(400);
  });

  it("opens nothing without a pass, and nothing with one made for something else", async () => {
    const { dial, seen } = await setup();
    const session = new CookieSigner(sessionKey).seal("session", { person: iara, sid: "ses_1" }, 60);
    expect(await dial(null).answered).toBe(401);
    expect(await dial(session).answered).toBe(401);
    expect(await dial(null, `${agentCallEnginePath}?call=${"a".repeat(22)}&at=1`).answered).toBe(404);
    expect(seen).toEqual([]);
  });

  it("ends the call and refuses the pass when the person signs out", async () => {
    const { passFor, dial, signOut } = await setup();
    const { token } = await passFor({ locale: "en" });
    const { phone, answered } = dial(token);
    await answered;
    const closed = new Promise<void>((resolve) => phone.on("close", () => resolve()));
    await signOut();
    await closed;
    expect(await dial(token).answered).toBe(401);
  });

  it("says to try again while the computer starts", async () => {
    const { passFor, dial, fallAsleep } = await setup();
    const { token } = await passFor({ locale: "en" });
    fallAsleep();
    expect(await dial(token).answered).toBe(503);
  });
});

describe("a call the agent makes", () => {
  const owner: ComputerOwner = { sub: iara.sub, email: iara.email, name: iara.name };
  const wanted = {
    do: "ring",
    topic: "the proposal expires at 11",
    messageId: "msg_1",
    locale: "pt-BR",
    path: "/agents/voice?say=msg_1",
  };

  it("rings the owner of the computer, and the phone gets in with nothing but what came with the ring", async () => {
    const { fromComputer, rung, dial, seen } = await setup({ owner });
    const response = await fromComputer(wanted);
    expect(response.status).toBe(200);
    const { id, ringing } = AgentCallRinging.parse(await response.json());
    expect(ringing).toBe(true);
    const [call] = rung;
    if (call?.do !== "ring") throw new Error("the phone did not ring");
    expect(call).toMatchObject({ computer, id, topic: wanted.topic, path: wanted.path });
    expect(call.line.url).toBe(`wss://polen.example.com${agentCallPath}`);

    expect(await dial(call.line.token).answered).toBe(101);
    expect(seen[0]?.person).toBe(iara.email);
    const arrival = AgentCallArrival.parse(Object.fromEntries(seen[0]?.target.searchParams ?? []));
    expect(arrival).toMatchObject({ call: id, locale: "pt-BR", messageId: "msg_1" });
  });

  it("stops ringing when the computer says so", async () => {
    const { fromComputer, rung } = await setup({ owner });
    const id = "c".repeat(22);
    expect((await fromComputer({ do: "stop", id })).status).toBe(202);
    expect(rung).toEqual([{ do: "stop", computer, id }]);
  });

  it("is asked only by the computer itself, for an owner the company knows", async () => {
    const { fromComputer, rung, block } = await setup({ owner });
    expect((await fromComputer(wanted, randomBytes(32))).status).toBe(401);
    expect((await fromComputer({ ...wanted, path: "https://elsewhere.example.com" })).status).toBe(400);
    expect((await fromComputer({ ...wanted, email: "bruno@northwind.example.com" })).status).toBe(400);
    await block();
    expect((await fromComputer(wanted)).status).toBe(403);
    const unknown = await setup();
    expect((await unknown.fromComputer(wanted)).status).toBe(403);
    expect([rung, unknown.rung]).toEqual([[], []]);
  });

  it("ends, and cannot come back, when the company blocks the person", async () => {
    const { fromComputer, rung, dial, block } = await setup({ owner });
    await fromComputer(wanted);
    const token = rung[0]?.do === "ring" ? rung[0].line.token : null;
    const { phone, answered } = dial(token);
    expect(await answered).toBe(101);
    const closed = new Promise<void>((resolve) => phone.on("close", () => resolve()));
    await block();
    await closed;
    expect(await dial(token).answered).toBe(401);
  });

  it("goes to the organization service signed as the gateway, and a failure is a phone that did not ring", async () => {
    const orgMasterKey = randomBytes(32);
    const verifier = new DeviceCallVerifier({
      keyFor: (device) =>
        device.kind === "service" && device.name === "gateway" ? deriveServiceKey(orgMasterKey, "gateway") : null,
      firstUse: async () => true,
    });
    let answer = () => Response.json({ ringing: true });
    const ring = orgAgentCalls({
      orgUrl: "http://org.northwind.test:8091/",
      orgMasterKey,
      fetch: async (input, init) => {
        const signed = await verifier.verify({
          method: "POST",
          target: orgAgentCallPath,
          body: String(init?.body),
          header: new Headers(init?.headers).get(deviceHeader) ?? undefined,
        });
        expect([String(input), signed.ok]).toEqual([`http://org.northwind.test:8091${orgAgentCallPath}`, true]);
        return answer();
      },
    });
    const stop = { do: "stop" as const, computer, id: "c".repeat(22) };
    expect(await ring(stop)).toBe(true);
    answer = () => new Response(null, { status: 503 });
    expect(await ring(stop)).toBe(false);
  });
});
