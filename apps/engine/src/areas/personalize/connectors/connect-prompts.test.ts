import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { defaultCompanyPolicies, type Approval, type MyCompany } from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { ProjectSettingsStore } from "../projects/store.ts";
import { ConnectPrompts } from "./connect-prompts.ts";
import { ConnectorManager } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { connectorRoutes, signInCallbackRoutes } from "./routes.ts";
import { ConnectorStore } from "./store.ts";
import { connectAppToolName, connectorContributor } from "./tools.ts";

const turnRequest = { webSearch: false, research: false };
const json = { "content-type": "application/json" };

function company(custom: "allowed" | "blocked"): MyCompany {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies: defaultCompanyPolicies,
    connectors: { allowed: [], custom },
    skills: [],
    ownSkills: true,
  };
}

describe("connecting an app from inside the chat", () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer(async (request, response) => {
      const mcp = new McpServer({ name: "northwind-tickets", version: "1.0.0" });
      mcp.registerTool(
        "list_tickets",
        { description: "List open tickets.", inputSchema: { team: z.string() }, annotations: { readOnlyHint: true } },
        async ({ team }) => ({ content: [{ type: "text", text: `3 open tickets for ${team}` }] }),
      );
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      response.on("close", () => void transport.close());
      await mcp.connect(transport);
      let body = "";
      for await (const chunk of request) body += chunk;
      await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });

  afterAll(() => {
    server.close();
  });

  async function setup(options: { custom?: "allowed" | "blocked" } = {}) {
    const { db } = await openDatabase({ memory: true });
    const keys = new MemoryKeyStore();
    const store = new ConnectorStore(db);
    const pending = new PendingSignIns();
    const manager = new ConnectorManager({ store, keys, mode: "local", pending });
    const approvals = new ApprovalService({ db, hub: new StreamHub() });
    const source = async () => (options.custom ? company(options.custom) : null);
    const prompts = new ConnectPrompts({ approvals, store, manager, company: source });
    const contributor = connectorContributor({ store, manager, approvals, company: source, prompts });
    const routes = connectorRoutes({
      store,
      manager,
      projects: new ProjectSettingsStore(db),
      keys,
      pending,
      mode: "local",
      fallbackOrigin: () => "http://127.0.0.1:0",
      company: source,
      prompts,
    });
    const row = await store.create({
      name: "Northwind Tickets",
      transport: "http",
      url,
      command: null,
      args: [],
      envNames: [],
      catalogId: null,
    });
    await store.update(row.id, { status: "needs_auth" });
    const cards: Approval[] = [];
    approvals.onChange((approval) => {
      if (approval.status === "pending") cards.push(approval);
    });
    return { store, manager, approvals, prompts, contributor, routes, row, cards, pending };
  }

  const nextCard = async (cards: Approval[]) => {
    for (let attempt = 0; attempt < 50 && cards.length === 0; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    const card = cards.shift();
    if (!card) throw new Error("no card");
    return card;
  };

  it("offers connect_app with the apps that are not connected, and not inside a project that picks its apps", async () => {
    const { contributor, row, store, manager, approvals, prompts } = await setup();
    const { tools, instructions } = await contributor("chat_1", turnRequest);
    const connect = tools.find((tool) => tool.definition.name === connectAppToolName);
    const apps = (connect?.definition.inputSchema.properties as { app: { enum: string[] } }).app.enum;
    expect(apps).toContain(row.id);
    expect(apps).toContain("linear");
    expect(instructions.join(" ")).toContain(connectAppToolName);

    const scoped = connectorContributor({
      store,
      manager,
      approvals,
      prompts,
      projectScope: async () => ({ projectId: "prj_1", connectorIds: [], memoryScope: "shared" }),
    });
    expect((await scoped("chat_2", turnRequest)).tools).toEqual([]);
  });

  it("keeps apps that only work through the company's own sign-in app out of the person's catalog", async () => {
    const { contributor, routes } = await setup();
    const { tools } = await contributor("chat_1", turnRequest);
    const connect = tools.find((tool) => tool.definition.name === connectAppToolName);
    const apps = (connect?.definition.inputSchema.properties as { app: { enum: string[] } }).app.enum;
    expect(apps).not.toContain("google-drive");
    expect(apps).not.toContain("gmail");
    const listed = (await (await routes.request("/")).json()) as { catalog: { id: string }[] };
    const ids = listed.catalog.map((entry) => entry.id);
    expect(ids).toContain("linear");
    expect(ids).not.toContain("google-drive");
    expect(ids).not.toContain("google-slides");
  });

  it("waits for the card, connects, and hands the new tools to the rest of the turn", async () => {
    const { contributor, routes, row, cards, manager } = await setup();
    const { tools } = await contributor("chat_1", turnRequest);
    const connect = tools.find((tool) => tool.definition.name === connectAppToolName)!;
    const running = connect.run(
      { app: row.id, reason: "To read the open tickets." },
      { conversationId: "chat_1", signal: new AbortController().signal },
    );
    const card = await nextCard(cards);
    expect(card.kind).toBe("connector");
    expect(card.connector).toMatchObject({
      connectorId: row.id,
      name: "Northwind Tickets",
      reason: "To read the open tickets.",
      state: "connect",
    });

    const answer = await routes.request(`/prompts/${card.id}`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ action: "connect" }),
    });
    expect(await answer.json()).toEqual({ status: "connected", authUrl: null });

    const result = await running;
    expect(result.output).toContain("connected Northwind Tickets");
    const added = result.addTools ?? [];
    expect(added.map((tool) => tool.definition.name)).toEqual(["northwind_tickets__list_tickets"]);
    const listed = await added[0]!.run(
      { team: "Billing" },
      { conversationId: "chat_1", signal: new AbortController().signal },
    );
    expect(listed).toEqual({ output: "3 open tickets for Billing", isError: false });
    await manager.closeAll();
  });

  it("tells the model the person said not now, and refuses a plain allow from another screen", async () => {
    const { contributor, routes, approvals, row, cards } = await setup();
    const { tools } = await contributor("chat_1", turnRequest);
    const connect = tools.find((tool) => tool.definition.name === connectAppToolName)!;
    const running = connect.run(
      { app: row.id, reason: "" },
      { conversationId: "chat_1", signal: new AbortController().signal },
    );
    const card = await nextCard(cards);
    expect(await approvals.decide(card.id, "allow_once")).toBeNull();
    await routes.request(`/prompts/${card.id}`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ action: "not_now" }),
    });
    const result = await running;
    expect(result.output).toContain("chose not to connect Northwind Tickets");
    expect(result.addTools).toBeUndefined();
  });

  it("shows a blocked app with a request to the admin and says so to the model", async () => {
    const { contributor, routes, row, cards } = await setup({ custom: "blocked" });
    const { tools } = await contributor("chat_1", turnRequest);
    const connect = tools.find((tool) => tool.definition.name === connectAppToolName)!;
    const running = connect.run(
      { app: row.id, reason: "" },
      { conversationId: "chat_1", signal: new AbortController().signal },
    );
    const card = await nextCard(cards);
    expect(card.connector?.state).toBe("blocked");
    const refused = await routes.request(`/prompts/${card.id}`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ action: "connect" }),
    });
    expect(refused.status).toBe(403);
    await routes.request(`/prompts/${card.id}`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ action: "asked" }),
    });
    const result = await running;
    expect(result.output).toContain("asked an admin to allow it");
  });

  it("asks again when a connected app lost its sign-in, then runs the call again", async () => {
    const { store, approvals, prompts, row, cards } = await setup();
    await store.update(row.id, {
      status: "ready",
      toolsJson: JSON.stringify([
        { name: "list_tickets", title: null, description: "", inputSchema: {}, readOnly: true, destructive: false },
      ]),
    });
    const answers = [
      { output: "This connector needs the person to sign in again.", isError: true, needsAuth: true },
      { output: "3 open tickets for Billing", isError: false },
    ];
    const manager = {
      refreshTools: async () => undefined,
      callTool: async () => answers.shift() ?? { output: "none", isError: true },
    } as unknown as ConnectorManager;
    const contributor = connectorContributor({ store, manager, approvals, prompts });
    const { tools } = await contributor("chat_1", turnRequest);
    const list = tools.find((tool) => tool.definition.name === "northwind_tickets__list_tickets")!;
    const running = list.run({ team: "Billing" }, { conversationId: "chat_1", signal: new AbortController().signal });
    const card = await nextCard(cards);
    expect(card.connector).toMatchObject({ connectorId: row.id, cause: "signed_out" });
    await prompts.signedIn(row.id);
    expect(await running).toEqual({ output: "3 open tickets for Billing", isError: false });
  });

  it("brings the person back to the chat after the sign-in page", async () => {
    const { store, manager, pending, row } = await setup();
    const callback = signInCallbackRoutes({ store, manager, pending });
    const state = pending.create(row.id, "conv_abc123");
    const answer = await callback.request(`/callback?state=${state}&error=access_denied`);
    expect(answer.status).toBe(302);
    expect(answer.headers.get("location")).toBe("/c/conv_abc123?signIn=failed");
    const plain = pending.create(row.id);
    const fromSettings = await callback.request(`/callback?state=${plain}&error=access_denied`);
    expect(fromSettings.headers.get("location")).toBe(`/settings/connectors?selected=${row.id}&signIn=failed`);
  });
});
