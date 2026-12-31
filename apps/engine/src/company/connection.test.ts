import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { DeviceCallVerifier, deviceHeader, signDeviceCall } from "@polen/identity/device";
import { defaultCompanyPolicies, type MyCompany, type ProxyToken } from "@polen/shared";
import { ChatRepository } from "../chat/repository.ts";
import {
  ConnectionError,
  ConnectionService,
  type ConnectionRow,
  type DesktopConnections,
} from "../connections/service.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { mapAnthropicError } from "../providers/anthropic.ts";
import { mapOpenAiError } from "../providers/openai-compatible.ts";
import { ProviderError, type ProviderAdapter, type ProviderEvent, type ProviderRequest } from "../providers/types.ts";
import { CompanyAdapter, companyConnectionId } from "./adapter.ts";
import { CompanyClient } from "./client.ts";

const computer = "moss-0a1b2c3d4e5f60718293";
const orgUrl = "http://org.internal:8091";

function myCompany(overrides: Partial<MyCompany> = {}): MyCompany {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [
      {
        id: "conn-anthropic-1",
        provider: "anthropic",
        label: "Northwind Claude",
        models: [{ id: "claude-sonnet-5-5", label: "Sonnet 5.5", costly: false }],
        engines: ["chat", "claude_code"],
      },
    ],
    limit: {
      spentMicros: 1000,
      limitMicros: 60_000_000,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies: defaultCompanyPolicies,
    connectors: { allowed: [], custom: "blocked" },
    skills: [],
    ownSkills: true,
    ...overrides,
  };
}

type Call = { method: string; target: string; body: string; signed: boolean };

function fakeOrg(answer: (call: Call) => Response) {
  const orgKey = randomBytes(32);
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "computer" && device.name === computer ? orgKey : null),
    firstUse: async () => true,
  });
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const target = `${url.pathname}${url.search}`;
    const body = typeof init?.body === "string" ? init.body : "";
    const result = await verifier.verify({
      method: init?.method ?? "GET",
      target,
      body,
      header: new Headers(init?.headers).get(deviceHeader),
    });
    const call = { method: init?.method ?? "GET", target, body, signed: result.ok };
    calls.push(call);
    return answer(call);
  };
  const sign = (method: string, target: string, body: string | Uint8Array) =>
    signDeviceCall({ key: orgKey, device: { kind: "computer", name: computer }, method, target, body });
  return { calls, fetch: fetchImpl, sign };
}

const token: ProxyToken = {
  id: "token-run-0001",
  token: `polenp_${"t".repeat(43)}`,
  expiresAt: "2026-11-26T12:00:00.000Z",
  baseUrl: "http://org.internal:8091/org/v1/connections/conn-anthropic-1/anthropic",
  family: "anthropic",
};

function orgAnswering(company: () => MyCompany | Response) {
  return fakeOrg((call) => {
    if (call.target === "/org/api/me") {
      const value = company();
      return value instanceof Response ? value : Response.json(value);
    }
    if (call.target === "/org/api/engine/proxy-tokens") return Response.json(token, { status: 201 });
    return new Response(null, { status: 204 });
  });
}

async function service(client: CompanyClient | null) {
  const { db } = await openDatabase({ memory: true });
  return new ConnectionService({
    db,
    keys: new MemoryKeyStore(),
    workRoot: join(mkdtempSync(join(tmpdir(), "polen-company-")), "work"),
    company: client,
  });
}

const request = (conversationId: string): ProviderRequest => ({
  modelId: "claude-sonnet-5-5",
  system: "",
  turns: [],
  pendingRounds: [],
  tools: [],
  effort: null,
  supportsEffort: false,
  webSearch: false,
  conversationId,
  toolBridge: null,
  signal: new AbortController().signal,
});

function innerAdapter(events: ProviderEvent[], failWith?: Error): ProviderAdapter {
  return {
    runsOwnTools: false,
    async *stream() {
      for (const event of events) yield event;
      if (failWith) throw failWith;
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
}

describe("the company client", () => {
  it("signs every call as the computer, keeps the company for a while, and keeps the last one when the service is down", async () => {
    let now = 0;
    let down = false;
    const org = orgAnswering(() => (down ? new Response(null, { status: 503 }) : myCompany()));
    const client = new CompanyClient({
      upstream: () => ({ base: orgUrl, sign: org.sign }),
      fetch: org.fetch,
      now: () => now,
    });
    expect((await client.me())?.company.name).toBe("Northwind");
    await client.me();
    expect(org.calls).toHaveLength(1);
    now += 31_000;
    down = true;
    expect((await client.me())?.company.name).toBe("Northwind");
    expect(org.calls).toHaveLength(2);

    const issued = await client.proxyToken({ engine: "chat", connectionId: "conn-anthropic-1", sessionId: "chat-1" });
    expect(issued.id).toBe(token.id);
    await client.revokeToken(issued.id);
    expect(org.calls.slice(2)).toEqual([
      {
        method: "POST",
        target: "/org/api/engine/proxy-tokens",
        body: JSON.stringify({ engine: "chat", connectionId: "conn-anthropic-1", sessionId: "chat-1" }),
        signed: true,
      },
      { method: "DELETE", target: "/org/api/engine/proxy-tokens/token-run-0001", body: "", signed: true },
    ]);
    expect(org.calls.every((call) => call.signed)).toBe(true);
  });
  it("follows the place it reaches the service through, and has no company when there is none", async () => {
    const urls: string[] = [];
    const org = orgAnswering(() => myCompany());
    const recording: typeof fetch = async (input, init) => {
      urls.push(String(input));
      return org.fetch(String(input).replace("/gateway/org/api/", "/org/api/"), init);
    };
    let upstream: { base: string; sign: typeof org.sign } | null = {
      base: "https://polen.northwind.example.com/gateway",
      sign: org.sign,
    };
    const client = new CompanyClient({ upstream: () => upstream, fetch: recording });
    expect((await client.me())?.company.name).toBe("Northwind");
    expect(urls).toEqual(["https://polen.northwind.example.com/gateway/org/api/me"]);
    expect(org.calls[0]).toMatchObject({ target: "/org/api/me", signed: true });

    upstream = { base: "https://moss.contoso.example.com/gateway", sign: org.sign };
    await client.me();
    expect(urls.at(-1)).toBe("https://moss.contoso.example.com/gateway/org/api/me");

    upstream = null;
    expect(await client.me()).toBeNull();
    await expect(
      client.proxyToken({ engine: "chat", connectionId: "conn-anthropic-1", sessionId: "chat-1" }),
    ).rejects.toMatchObject({ status: 404 });
    await client.revokeToken("token-run-0001");
    expect(urls).toHaveLength(2);
  });
});

describe("company connections in the engine", () => {
  it("lists the company's connections and models next to the person's own, and never edits them", async () => {
    const org = orgAnswering(() => myCompany());
    const connections = await service(
      new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch }),
    );
    const id = companyConnectionId("conn-anthropic-1");
    const [listed] = await connections.list();
    expect(listed).toMatchObject({
      id,
      kind: "company",
      provider: "anthropic",
      label: "Northwind Claude",
      account: "Northwind",
      status: "ready",
      hasKey: false,
      engines: ["moss_agent", "claude_code"],
    });
    const [model] = await connections.models();
    expect(model).toMatchObject({
      connectionId: id,
      modelId: "claude-sonnet-5-5",
      inputPerMillionUsd: null,
      outputPerMillionUsd: null,
      supportsImages: true,
    });
    expect(await connections.findModel(id, "claude-sonnet-5-5")).not.toBeNull();
    expect((await connections.get(id))?.kind).toBe("company");
    expect(
      connections.adapterFor((await connections.get(id)) ?? { id, provider: "anthropic", baseUrl: null }),
    ).toBeInstanceOf(CompanyAdapter);
    await expect(connections.update(id, { label: "Mine" })).rejects.toBeInstanceOf(ConnectionError);
    await expect(connections.remove(id)).rejects.toBeInstanceOf(ConnectionError);
    await connections.reorder([id]);
  });

  it("lets an Anthropic model behind the company's gateway see images", async () => {
    const gateway = {
      id: "conn-gateway-1",
      provider: "vercel" as const,
      label: "Northwind Gateway",
      models: [
        { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5", costly: false },
        { id: "northwind/large", label: "Northwind Large", costly: false },
      ],
      engines: ["chat" as const],
    };
    const org = orgAnswering(() => myCompany({ connections: [gateway] }));
    const connections = await service(
      new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch }),
    );
    const images = (await connections.models()).map((model) => [model.modelId, model.supportsImages]);
    expect(images).toEqual([
      ["anthropic/claude-haiku-5.5", true],
      ["northwind/large", false],
    ]);
  });

  it("shows the company connection as limited until the 1st when the person's limit is reached", async () => {
    const blocked = myCompany({ limit: { ...myCompany().limit, state: "blocked" } });
    const org = orgAnswering(() => blocked);
    const connections = await service(
      new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch }),
    );
    expect((await connections.list())[0]).toMatchObject({
      status: "limited",
      limitResetsAt: "2026-12-01T03:00:00.000Z",
    });
  });

  it("has nothing from a company without the service", async () => {
    const connections = await service(null);
    expect(await connections.list()).toEqual([]);
    expect(await connections.models()).toEqual([]);
  });
});

describe("a turn on a company model", () => {
  it("takes a token for the run, streams through the proxy and gives the token back, even when the answer fails", async () => {
    const org = orgAnswering(() => myCompany());
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch });
    const seenTokens: ProxyToken[] = [];
    const adapter = new CompanyAdapter({
      client,
      orgConnectionId: "conn-anthropic-1",
      provider: "anthropic",
      models: [],
      adapterFor: (given) => {
        seenTokens.push(given);
        return innerAdapter([{ type: "text", text: "Hello" }]);
      },
    });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream(request("conversation-1"))) events.push(event);
    expect(events).toEqual([{ type: "text", text: "Hello" }]);
    expect(seenTokens[0]?.baseUrl).toBe(token.baseUrl);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(org.calls.map((call) => call.method)).toEqual(["POST", "DELETE"]);
    expect(JSON.parse(org.calls[0]?.body ?? "{}")).toEqual({
      engine: "chat",
      connectionId: "conn-anthropic-1",
      sessionId: "conversation-1",
    });

    const failing = new CompanyAdapter({
      client,
      orgConnectionId: "conn-anthropic-1",
      provider: "anthropic",
      models: [],
      adapterFor: () => innerAdapter([], new ProviderError("limit_reached")),
    });
    await expect(async () => {
      for await (const event of failing.stream(request("conversation-2"))) void event;
    }).rejects.toMatchObject({ code: "limit_reached" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(org.calls.filter((call) => call.method === "DELETE")).toHaveLength(2);
  });

  it("marks the token of an incognito chat with the chat, so the company counts it without its content", async () => {
    const org = orgAnswering(() => myCompany());
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch });
    const adapter = new CompanyAdapter({
      client,
      orgConnectionId: "conn-anthropic-1",
      provider: "anthropic",
      models: [],
      adapterFor: () => innerAdapter([{ type: "text", text: "Hello" }]),
      isIncognito: async (conversationId) => conversationId === "chat_incognito01",
    });
    for await (const event of adapter.stream(request("chat_incognito01"))) void event;
    for await (const event of adapter.stream(request("chat_regular0001"))) void event;
    const bodies = org.calls.filter((call) => call.method === "POST").map((call) => JSON.parse(call.body ?? "{}"));
    expect(bodies).toEqual([
      {
        engine: "chat",
        connectionId: "conn-anthropic-1",
        sessionId: "chat_incognito01",
        incognitoId: "chat_incognito01",
      },
      { engine: "chat", connectionId: "conn-anthropic-1", sessionId: "chat_regular0001" },
    ]);
  });

  it("knows an incognito chat from the engine's own conversations", async () => {
    const org = orgAnswering(() => myCompany());
    const { db } = await openDatabase({ memory: true });
    const connections = new ConnectionService({
      db,
      keys: new MemoryKeyStore(),
      workRoot: join(mkdtempSync(join(tmpdir(), "polen-company-")), "work"),
      company: new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch }),
    });
    const chats = new ChatRepository(db);
    const incognito = await chats.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    const regular = await chats.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const adapter = connections.adapterFor({
      id: companyConnectionId("conn-anthropic-1"),
      provider: "anthropic",
      baseUrl: null,
    });
    const stopped = new AbortController();
    stopped.abort();
    for (const conversation of [incognito, regular]) {
      await expect(async () => {
        for await (const event of adapter.stream({ ...request(conversation.id), signal: stopped.signal })) void event;
      }).rejects.toBeDefined();
    }
    const bodies = org.calls.filter((call) => call.method === "POST").map((call) => JSON.parse(call.body ?? "{}"));
    expect(bodies.map((body) => body.incognitoId)).toEqual([incognito.id, undefined]);
  });

  it("says the computer was removed from the company when the gateway refuses it, and lets the desktop forget the link", async () => {
    const removedOrg = fakeOrg((call) =>
      call.target === "/org/api/me"
        ? Response.json(myCompany())
        : Response.json({ error: "device_revoked" }, { status: 401 }),
    );
    let removed = 0;
    const client = new CompanyClient({
      upstream: () => ({ base: orgUrl, sign: removedOrg.sign }),
      fetch: removedOrg.fetch,
      onRevoked: () => {
        removed += 1;
      },
    });
    expect(await client.me()).not.toBeNull();
    const adapter = new CompanyAdapter({
      client,
      orgConnectionId: "conn-anthropic-1",
      provider: "anthropic",
      models: [],
    });
    await expect(async () => {
      for await (const event of adapter.stream(request("conversation-5"))) void event;
    }).rejects.toMatchObject({ code: "company_removed" });
    expect(removed).toBe(1);
  });

  it("says the model is not allowed when the service refuses the token, and unreachable when it does not answer", async () => {
    const refusing = fakeOrg((call) =>
      call.target === "/org/api/me"
        ? Response.json(myCompany())
        : Response.json({ error: "forbidden" }, { status: 403 }),
    );
    const adapter = new CompanyAdapter({
      client: new CompanyClient({ upstream: () => ({ base: orgUrl, sign: refusing.sign }), fetch: refusing.fetch }),
      orgConnectionId: "conn-anthropic-1",
      provider: "anthropic",
      models: [],
    });
    await expect(async () => {
      for await (const event of adapter.stream(request("conversation-3"))) void event;
    }).rejects.toMatchObject({ code: "auth" });

    const down = new CompanyAdapter({
      client: new CompanyClient({
        upstream: () => ({ base: orgUrl, sign: refusing.sign }),
        fetch: async () => {
          throw new Error("connect ECONNREFUSED");
        },
      }),
      orgConnectionId: "conn-anthropic-1",
      provider: "anthropic",
      models: [],
    });
    await expect(async () => {
      for await (const event of down.stream(request("conversation-4"))) void event;
    }).rejects.toMatchObject({ code: "unreachable" });
  });

  it("reads a limit refusal that carries the new or the old name", () => {
    for (const type of ["polen_limit_reached", "moss_limit_reached"]) {
      const refusal = new Anthropic.PermissionDeniedError(
        403,
        { type: "error", error: { type, message: `${type}: the monthly limit is reached` } },
        undefined,
        new Headers(),
      );
      expect(mapAnthropicError(refusal, undefined).code).toBe("limit_reached");
    }
  });

  it("reads the company's limit refusal from either provider shape", () => {
    const anthropicRefusal = new Anthropic.PermissionDeniedError(
      403,
      {
        type: "error",
        error: { type: "moss_limit_reached", message: "moss_limit_reached: the monthly limit is reached" },
      },
      undefined,
      new Headers(),
    );
    expect(mapAnthropicError(anthropicRefusal, undefined).code).toBe("limit_reached");
    const openAiRefusal = new OpenAI.PermissionDeniedError(
      403,
      {
        type: "moss_limit_reached",
        code: "moss_limit_reached",
        message: "moss_limit_reached: the monthly limit is reached",
      },
      undefined,
      new Headers(),
    );
    expect(mapOpenAiError(openAiRefusal, undefined).code).toBe("limit_reached");
    const plainDenied = new Anthropic.PermissionDeniedError(
      403,
      { type: "error", error: { type: "permission_error", message: "no" } },
      undefined,
      new Headers(),
    );
    expect(mapAnthropicError(plainDenied, undefined).code).toBe("auth");
  });
});

describe("the Mac's plans and local models under the company's rules", () => {
  const macRow = (provider: "claude_code" | "ollama", kind: "plan" | "local"): ConnectionRow => ({
    id: `mac:dev_aaaaaaaaaaaaaaaa:${provider}`,
    provider,
    kind,
    label: provider === "ollama" ? "Ollama" : "Claude Code",
    baseUrl: null,
    account: "Iara's MacBook",
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 20_000,
    modelsJson: JSON.stringify([
      {
        modelId: provider === "ollama" ? "qwen3:8b" : "sonnet",
        label: "A model",
        contextTokens: null,
        supportsEffort: false,
        supportsImages: false,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
      },
    ]),
    createdAt: "2026-11-27T12:00:00.000Z",
  });
  const desktop: DesktopConnections = {
    owns: (id) => id.startsWith("mac:"),
    rows: () => [macRow("claude_code", "plan"), macRow("ollama", "local")],
    adapter: () => null,
  };

  async function withRules(bring: { ownPlans: boolean; localModels: boolean }) {
    const org = orgAnswering(() =>
      myCompany({ policies: { ...defaultCompanyPolicies, bring: { ...defaultCompanyPolicies.bring, ...bring } } }),
    );
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch });
    const { db } = await openDatabase({ memory: true });
    return new ConnectionService({
      db,
      keys: new MemoryKeyStore(),
      workRoot: join(mkdtempSync(join(tmpdir(), "polen-company-")), "work"),
      company: client,
      desktop,
    });
  }

  it("lists and serves the Mac's plan only while the company lets people bring their own plans", async () => {
    const plansOff = await withRules({ ownPlans: false, localModels: true });
    const localOff = await withRules({ ownPlans: true, localModels: false });

    const fromMac = (ids: string[]) => ids.filter((id) => id.startsWith("mac:"));

    expect(fromMac((await plansOff.list()).map((connection) => connection.id))).toEqual([
      "mac:dev_aaaaaaaaaaaaaaaa:ollama",
    ]);
    expect(await plansOff.get("mac:dev_aaaaaaaaaaaaaaaa:claude_code")).toBeNull();
    expect(fromMac((await plansOff.models()).map((model) => model.connectionId))).toEqual([
      "mac:dev_aaaaaaaaaaaaaaaa:ollama",
    ]);
    expect(fromMac((await localOff.list()).map((connection) => connection.id))).toEqual([
      "mac:dev_aaaaaaaaaaaaaaaa:claude_code",
    ]);
    expect(await localOff.get("mac:dev_aaaaaaaaaaaaaaaa:ollama")).toBeNull();
  });

  it("hides the Mac's plans and local models while the company's rules cannot be read", async () => {
    const org = orgAnswering(() => new Response(null, { status: 503 }));
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: org.sign }), fetch: org.fetch });
    const { db } = await openDatabase({ memory: true });
    const connections = new ConnectionService({
      db,
      keys: new MemoryKeyStore(),
      workRoot: join(mkdtempSync(join(tmpdir(), "polen-company-")), "work"),
      company: client,
      desktop,
    });

    expect(await connections.list()).toEqual([]);
  });
});
