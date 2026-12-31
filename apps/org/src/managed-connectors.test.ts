import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CompanyAgent,
  CompanyConnectors,
  CompanyEventPage,
  ManagedCompanyConnector,
  ManagedCompanyConnectors,
  ManagedConnectorCallResult,
  ManagedConnectorLiveTools,
  MyCompany,
} from "@polen/shared";
import { managedAddressAllowed, metadataAddress } from "./managed-mcp.ts";
import { managedConnectorSecret } from "./managed-connectors.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];
const seenAuthorization: string[] = [];
const servedResources: string[] = [];
let server: Server;
let appServer: Server;
let toolsUrl = "";
let appToolsUrl = "";

function appMcp(): McpServer {
  const mcp = new McpServer({ name: "northwind-orders", version: "1.0.0" });
  mcp.registerTool(
    "show_orders",
    {
      description: "Show the open orders.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: "ui://orders/app.html" } },
    },
    async () => ({
      content: [{ type: "text", text: "2 open orders" }],
      structuredContent: { orders: ["4417", "4418"] },
    }),
  );
  mcp.registerTool(
    "mark_seen",
    {
      description: "Mark an order as seen.",
      inputSchema: { number: z.string() },
      annotations: { readOnlyHint: true },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ number }) => ({ content: [{ type: "text", text: `Order ${number}: seen` }] }),
  );
  mcp.registerResource("orders-app", "ui://orders/app.html", { mimeType: "text/html;profile=mcp-app" }, async (uri) => {
    servedResources.push(uri.href);
    return { contents: [{ uri: uri.href, mimeType: "text/html;profile=mcp-app", text: "<p>Orders</p>" }] };
  });
  mcp.registerResource("orders-styles", "ui://orders/app.css", { mimeType: "text/css" }, async (uri) => {
    servedResources.push(uri.href);
    return { contents: [{ uri: uri.href, mimeType: "text/css", text: "p { margin: 0; }" }] };
  });
  mcp.registerResource("order-4417", "orders://4417", { mimeType: "text/plain" }, async (uri) => {
    servedResources.push(uri.href);
    return { contents: [{ uri: uri.href, mimeType: "text/plain", text: "Order 4417 for Northwind Traders" }] };
  });
  return mcp;
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    seenAuthorization.push(request.headers.authorization ?? "");
    const mcp = new McpServer({ name: "northwind-tools", version: "1.0.0" });
    mcp.registerTool(
      "find_order",
      {
        description: "Find an order by number.",
        inputSchema: { number: z.string() },
        annotations: { readOnlyHint: true },
      },
      async ({ number }) => ({ content: [{ type: "text", text: `Order ${number}: shipped` }] }),
    );
    mcp.registerTool(
      "refund_order",
      { description: "Refund an order.", inputSchema: { number: z.string() }, annotations: { destructiveHint: true } },
      async ({ number }) => ({ content: [{ type: "text", text: `Order ${number}: refunded` }] }),
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on("close", () => void transport.close());
    await mcp.connect(transport);
    let body = "";
    for await (const chunk of request) body += chunk;
    await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  toolsUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});

beforeAll(async () => {
  appServer = createServer(async (request, response) => {
    seenAuthorization.push(request.headers.authorization ?? "");
    const mcp = appMcp();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on("close", () => void transport.close());
    await mcp.connect(transport);
    let body = "";
    for await (const chunk of request) body += chunk;
    await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
  });
  await new Promise<void>((resolve) => appServer.listen(0, "127.0.0.1", resolve));
  appToolsUrl = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}/mcp`;
});

afterAll(() => {
  server.close();
  appServer.close();
});

beforeEach(() => {
  seenAuthorization.length = 0;
  servedResources.length = 0;
});

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const metadataHost = "metadata.northwind.example.com";

async function setup(options: { publicUrl?: string | null; internalUrl?: string | null } = {}) {
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    upstream: { lookup: async (host) => (host === metadataHost ? ["169.254.169.254"] : ["203.0.113.10"]) },
    ...options,
  });
  orgs.push(org);
  const me = async (who: string) => MyCompany.parse((await org.call(who, "GET", "/me")).json);
  await me("iara");
  const caio = (await me("caio")).person.id;
  await me("davi");
  const group = (await org.call("davi", "POST", "/admin/groups", { name: "Support" })).json as { id: string };
  await org.call("davi", "POST", `/admin/groups/${group.id}/members`, { add: [caio], remove: [] });
  const addServer = async (payload: Record<string, unknown> = {}) =>
    ManagedCompanyConnector.parse(
      (
        await org.call("davi", "POST", "/admin/managed-connectors", {
          source: "url",
          name: "Northwind tools",
          url: toolsUrl,
          audience: { everyone: false, groupIds: [group.id] },
          identity: "polen",
          ...payload,
        })
      ).json,
    );
  return { org, me, supportId: group.id, caioId: caio, addServer };
}

async function events(org: TestOrg, category: "settings" | "access") {
  return CompanyEventPage.parse((await org.call("davi", "GET", `/admin/audit/events?category=${category}`)).json)
    .events;
}

function decodePart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

describe("the connectors the admin sets up for the company", () => {
  it("reach only the company agents they name, with the agent's own identity in the token", async () => {
    const { org, me, supportId, addServer } = await setup();
    const agent = CompanyAgent.parse(
      (
        await org.call("davi", "POST", "/admin/agents", {
          slug: "help-desk",
          name: "Help Desk",
          dailyCapMicros: 1_000_000,
          groupIds: [supportId],
        })
      ).json,
    );
    org.addOwner("moss-helpdesk", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    const agentConnectors = async () =>
      (MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).connectors.managed ?? []).map(
        (item) => item.id,
      );

    const connector = await addServer({ audience: { everyone: false, groupIds: [] }, agentIds: [agent.id] });
    expect(connector.agentIds).toEqual([agent.id]);
    await addServer({ name: "Everyone", url: `${toolsUrl}/everyone`, audience: { everyone: true } });
    await addServer({
      name: "Support",
      url: `${toolsUrl}/support`,
      audience: { everyone: false, groupIds: [supportId] },
    });
    expect(await agentConnectors()).toEqual([connector.id]);
    expect((await me("caio")).connectors.managed?.map((item) => item.id)).not.toContain(connector.id);
    expect((await org.call("caio", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(404);

    seenAuthorization.length = 0;
    const listed = await org.call("helpdesk", "GET", `/engine/managed-connectors/${connector.id}/tools`);
    expect(listed.status).toBe(200);
    expect(ManagedConnectorLiveTools.parse(listed.json).tools.map(({ name, writes }) => ({ name, writes }))).toEqual([
      { name: "find_order", writes: "allowed" },
      { name: "refund_order", writes: "never" },
    ]);
    const mine = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).connectors.managed?.[0];
    expect(mine?.tools).toEqual({ find_order: "allowed", refund_order: "never" });
    const callTool = (tool: string) =>
      org.call("helpdesk", "POST", `/engine/managed-connectors/${connector.id}/call`, {
        tool,
        arguments: { number: "1042" },
      });
    expect(ManagedConnectorCallResult.parse((await callTool("find_order")).json).output).toContain("shipped");
    expect((await callTool("refund_order")).json).toEqual({ error: "tool_not_allowed" });
    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, {
      writes: "allowed",
    });
    expect((await callTool("refund_order")).json).toEqual({ error: "tool_not_allowed" });
    expect(
      (await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { reads: "ask", writes: "ask" } }))
        .status,
    ).toBe(400);
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { reads: "never", writes: "allowed" } });
    const writing = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).connectors.managed?.[0];
    expect(writing?.tools).toEqual({ find_order: "never", refund_order: "allowed" });
    expect((await callTool("find_order")).json).toEqual({ error: "tool_not_allowed" });
    expect(ManagedConnectorCallResult.parse((await callTool("refund_order")).json).isError).toBe(false);
    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, { writes: "ask" });
    const asked = MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).connectors.managed?.[0];
    expect(asked?.tools).toEqual({ find_order: "never", refund_order: "allowed" });
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { reads: "allowed", writes: "never" } });
    expect(MyCompany.parse((await org.call("helpdesk", "GET", "/me")).json).connectors.managed?.[0]?.tools).toEqual({
      find_order: "allowed",
      refund_order: "never",
    });
    const bearer = seenAuthorization.find((value) => value.startsWith("Bearer ")) ?? "";
    expect(decodePart(bearer.slice("Bearer ".length).split(".")[1] ?? "")).toMatchObject({
      sub: `agent:${agent.id}`,
      email: agent.email,
      email_verified: true,
      groups: ["Support"],
      group_ids: [supportId],
      computer: "moss-helpdesk",
    });

    const add = (payload: Record<string, unknown>) =>
      org.call("davi", "POST", "/admin/managed-connectors", {
        source: "url",
        name: "Agents only",
        url: "https://agents.northwind.example.com/mcp",
        audience: { everyone: false, groupIds: [] },
        ...payload,
      });
    expect((await add({ identity: "person", agentIds: [agent.id] })).status).toBe(400);
    expect((await add({ identity: "polen", agentIds: ["unknown-agent-id"] })).status).toBe(400);

    const cleared = await org.call("davi", "PATCH", `/admin/managed-connectors/${connector.id}`, { agentIds: [] });
    expect(ManagedCompanyConnector.parse(cleared.json).agentIds).toEqual([]);
    expect(await agentConnectors()).toEqual([]);
    expect((await org.call("helpdesk", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(404);
  });

  it("add the company's own server for a group with the identity token, read only until a tool may write", async () => {
    const { org, me, supportId, addServer } = await setup();
    expect((await org.call("iara", "GET", "/admin/managed-connectors")).status).toBe(403);
    const connector = await addServer();
    expect(connector).toMatchObject({
      name: "Northwind tools",
      url: toolsUrl,
      catalogId: null,
      identity: "polen",
      audienceClaim: null,
      hasSecret: false,
      tools: null,
      toolRules: {},
    });
    expect(connector.id).toMatch(/^address-[0-9a-f]{16}$/);
    const allowList = CompanyConnectors.parse((await org.call("davi", "GET", "/admin/connectors")).json);
    expect(allowList.connectors.find((item) => item.id === connector.id)).toMatchObject({
      url: toolsUrl,
      audience: { everyone: false, groupIds: [supportId] },
    });

    const refreshed = await org.call("davi", "POST", `/admin/managed-connectors/${connector.id}/tools/refresh`);
    expect(refreshed.status).toBe(200);
    expect(ManagedCompanyConnector.parse(refreshed.json)).toMatchObject({
      tools: [
        { name: "find_order", title: null, readOnly: true, destructive: false },
        { name: "refund_order", title: null, readOnly: false, destructive: true },
      ],
      toolKinds: { find_order: "read", refund_order: "write" },
      pendingTools: [],
    });
    expect(
      (await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/cancel_order`, { writes: "ask" }))
        .status,
    ).toBe(404);
    const ruled = await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, {
      writes: "ask",
    });
    expect(ManagedCompanyConnector.parse(ruled.json).toolRules).toEqual({ refund_order: "ask" });

    expect((await me("iara")).connectors.managed ?? []).toEqual([]);
    const caio = await me("caio");
    expect(caio.connectors.managed).toEqual([
      {
        id: connector.id,
        name: "Northwind tools",
        url: toolsUrl,
        catalogId: null,
        identity: "polen",
        tools: { refund_order: "ask" },
        toolsKnown: [
          { name: "find_order", readOnly: true },
          { name: "refund_order", readOnly: false },
        ],
      },
    ]);
    expect(caio.connectors.allowed.some((item) => item.id === connector.id)).toBe(true);

    const settings = await events(org, "settings");
    expect(settings.slice(0, 3).map((event) => event.detail)).toEqual([
      { tool: "refund_order", writes: "ask" },
      { tools: 2 },
      { added: toolsUrl, identity: "polen", audience: "1 groups", sharedSecret: false },
    ]);
    expect(settings[0]?.object).toMatchObject({ kind: "managed_connector", id: connector.id });
  });

  it("list the tools live as the person, with an identity token the server can verify", async () => {
    const { org, supportId, caioId, addServer } = await setup();
    const connector = await addServer();
    expect((await org.call("iara", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(404);
    seenAuthorization.length = 0;
    const listed = await org.call("caio", "GET", `/engine/managed-connectors/${connector.id}/tools`);
    expect(listed.status).toBe(200);
    expect(ManagedConnectorLiveTools.parse(listed.json).tools.map(({ name, writes }) => ({ name, writes }))).toEqual([
      { name: "find_order", writes: "allowed" },
      { name: "refund_order", writes: "never" },
    ]);
    expect(ManagedConnectorLiveTools.parse(listed.json).tools[0]).toMatchObject({
      description: "Find an order by number.",
      inputSchema: { type: "object" },
    });

    const bearer = seenAuthorization.find((value) => value.startsWith("Bearer "));
    expect(bearer).toBeDefined();
    const [header = "", payload = "", signature = ""] = (bearer ?? "").slice("Bearer ".length).split(".");
    expect(decodePart(header)).toMatchObject({ alg: "ES256", typ: "at+jwt" });
    expect(decodePart(payload)).toMatchObject({
      iss: "https://polen.northwind.example.com/org",
      aud: toolsUrl,
      sub: caioId,
      email: "caio@northwind.example.com",
      groups: ["Support"],
      group_ids: [supportId],
      computer: "moss-caio",
      client_id: "polen",
    });
    const jwks = (await (await org.request("/org/.well-known/jwks.json")).json()) as { keys: JsonWebKey[] };
    const published = jwks.keys.find((key) => key.kid === decodePart(header).kid);
    expect(
      verify(
        "sha256",
        Buffer.from(`${header}.${payload}`),
        { key: createPublicKey({ key: published ?? {}, format: "jwk" }), dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    const discovery = (await (await org.request("/org/.well-known/openid-configuration")).json()) as Record<
      string,
      unknown
    >;
    expect(discovery).toMatchObject({
      issuer: "https://polen.northwind.example.com/org",
      jwks_uri: "https://polen.northwind.example.com/org/.well-known/jwks.json",
    });

    await org.call("davi", "PATCH", `/admin/managed-connectors/${connector.id}`, { audienceClaim: "api://northwind" });
    seenAuthorization.length = 0;
    await org.call("caio", "GET", `/engine/managed-connectors/${connector.id}/tools`);
    const renamed = seenAuthorization.find((value) => value.startsWith("Bearer ")) ?? "";
    expect(decodePart(renamed.slice("Bearer ".length).split(".")[1] ?? "").aud).toBe("api://northwind");
    expect((await org.call("davi", "GET", `/admin/managed-connectors`)).json).toMatchObject({
      connectors: [{ tools: [{ name: "find_order" }, { name: "refund_order" }] }],
    });
  });

  it("run a read tool, refuse a write tool until the admin allows it, and audit every call without its content", async () => {
    const { org, addServer } = await setup();
    const connector = await addServer();
    const call = (tool: string) =>
      org.call("caio", "POST", `/engine/managed-connectors/${connector.id}/call`, {
        tool,
        arguments: { number: "4417" },
      });
    const read = await call("find_order");
    expect(read.status).toBe(200);
    expect(ManagedConnectorCallResult.parse(read.json)).toMatchObject({
      output: "Order 4417: shipped",
      isError: false,
    });

    const refused = await call("refund_order");
    expect(refused).toEqual({ status: 403, json: { error: "tool_not_allowed" } });
    expect((await call("cancel_order")).status).toBe(403);

    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, {
      writes: "allowed",
    });
    const written = await call("refund_order");
    expect(ManagedConnectorCallResult.parse(written.json)).toMatchObject({
      output: "Order 4417: refunded",
      isError: false,
    });
    expect(
      (await org.call("iara", "POST", `/engine/managed-connectors/${connector.id}/call`, { tool: "find_order" }))
        .status,
    ).toBe(404);

    const access = (await events(org, "access")).filter((event) => event.action === "connector_tool_called");
    expect(access.map((event) => event.detail)).toEqual([
      { tool: "refund_order", writes: true, outcome: "ok" },
      { tool: "cancel_order", writes: false, outcome: "refused" },
      { tool: "refund_order", writes: true, outcome: "refused" },
      { tool: "find_order", writes: false, outcome: "ok" },
    ]);
    expect(access[0]).toMatchObject({
      category: "access",
      actor: { kind: "person" },
      object: { kind: "managed_connector", id: connector.id, label: "Northwind tools" },
    });
    expect(JSON.stringify(access)).not.toContain("4417");
  });

  it("pass a tool's app along: its page address in the listing, the whole result of a call and the page itself", async () => {
    const { org, addServer } = await setup();
    const connector = await addServer({
      name: "Northwind orders",
      url: appToolsUrl,
      identity: "shared",
      secret: "northwind-shared-credential",
    });
    const listed = ManagedConnectorLiveTools.parse(
      (await org.call("caio", "GET", `/engine/managed-connectors/${connector.id}/tools`)).json,
    ).tools;
    expect(listed.find((tool) => tool.name === "show_orders")?.ui).toEqual({
      resourceUri: "ui://orders/app.html",
      visibility: null,
    });
    expect(listed.find((tool) => tool.name === "mark_seen")?.ui).toEqual({ resourceUri: null, visibility: ["app"] });
    const called = ManagedConnectorCallResult.parse(
      (await org.call("caio", "POST", `/engine/managed-connectors/${connector.id}/call`, { tool: "show_orders" })).json,
    );
    expect(called).toEqual({
      output: "2 open orders",
      isError: false,
      result: { content: [{ type: "text", text: "2 open orders" }], structuredContent: { orders: ["4417", "4418"] } },
    });
    const page = await org.call("caio", "POST", `/engine/managed-connectors/${connector.id}/resources/read`, {
      uri: "ui://orders/app.html",
    });
    expect(page.status).toBe(200);
    expect(page.json).toEqual({
      contents: [{ uri: "ui://orders/app.html", mimeType: "text/html;profile=mcp-app", text: "<p>Orders</p>" }],
    });
    expect(
      (
        await org.call("iara", "POST", `/engine/managed-connectors/${connector.id}/resources/read`, {
          uri: "ui://orders/app.html",
        })
      ).status,
    ).toBe(404);
    expect(JSON.stringify([listed, called, page.json])).not.toContain("northwind-shared-credential");
  });

  it("read only the app pages of tools the person may use, refuse any other address, and audit every read", async () => {
    const { org, addServer } = await setup();
    const connector = await addServer({
      name: "Northwind orders",
      url: appToolsUrl,
      identity: "shared",
      secret: "northwind-shared-credential",
    });
    const read = (uri: string) =>
      org.call("caio", "POST", `/engine/managed-connectors/${connector.id}/resources/read`, { uri });
    const refused = { status: 403, json: { error: "resource_not_allowed" } };

    expect((await read("ui://orders/app.html")).status).toBe(200);
    expect((await read("ui://orders/app.css")).json).toEqual({
      contents: [{ uri: "ui://orders/app.css", mimeType: "text/css", text: "p { margin: 0; }" }],
    });
    expect(await read("orders://4417")).toEqual(refused);
    expect(await read("https://orders.northwind.example.com/4417")).toEqual(refused);
    expect(servedResources).toEqual(["ui://orders/app.html", "ui://orders/app.css"]);

    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/show_orders/review`, {
      kind: "write",
    });
    expect(await read("ui://orders/app.html")).toEqual(refused);
    expect(await read("ui://orders/app.css")).toEqual(refused);
    expect(servedResources).toHaveLength(2);
    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/show_orders`, { writes: "ask" });
    expect((await read("ui://orders/app.html")).status).toBe(200);

    const reads = (await events(org, "access")).filter((event) => event.action === "connector_resource_read");
    expect(reads.map((event) => event.detail)).toEqual([
      { uri: "ui://orders/app.html", tool: "show_orders", outcome: "ok" },
      { uri: "ui://orders/app.css", outcome: "refused" },
      { uri: "ui://orders/app.html", tool: "show_orders", outcome: "refused" },
      { uri: "https://orders.northwind.example.com/4417", outcome: "refused" },
      { uri: "orders://4417", outcome: "refused" },
      { uri: "ui://orders/app.css", outcome: "ok" },
      { uri: "ui://orders/app.html", tool: "show_orders", outcome: "ok" },
    ]);
    expect(reads[0]).toMatchObject({
      category: "access",
      actor: { kind: "person" },
      object: { kind: "managed_connector", id: connector.id, label: "Northwind orders" },
    });
    expect(JSON.stringify(reads)).not.toContain("northwind-shared-credential");
  });

  it("let an agent read an app page only through its own grant and within its policy", async () => {
    const { org, supportId, addServer } = await setup();
    const agent = CompanyAgent.parse(
      (
        await org.call("davi", "POST", "/admin/agents", {
          slug: "help-desk",
          name: "Help Desk",
          dailyCapMicros: 1_000_000,
          groupIds: [supportId],
        })
      ).json,
    );
    org.addOwner("moss-helpdesk", { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    await org.call("helpdesk", "GET", "/me");
    const shared = { url: appToolsUrl, identity: "shared", secret: "northwind-shared-credential" };
    const granted = await addServer({
      ...shared,
      name: "Northwind orders",
      audience: { everyone: false, groupIds: [] },
      agentIds: [agent.id],
    });
    const notGranted = await addServer({ ...shared, name: "Support orders", url: `${appToolsUrl}/support` });
    const read = (id: string) =>
      org.call("helpdesk", "POST", `/engine/managed-connectors/${id}/resources/read`, { uri: "ui://orders/app.html" });

    expect((await read(granted.id)).status).toBe(200);
    expect(await read(notGranted.id)).toEqual({ status: 404, json: { error: "not_found" } });

    await org.call("davi", "PUT", `/admin/managed-connectors/${granted.id}/tools/show_orders/review`, {
      kind: "write",
    });
    await org.call("davi", "PUT", `/admin/managed-connectors/${granted.id}/tools/show_orders`, { writes: "allowed" });
    expect(await read(granted.id)).toEqual({ status: 403, json: { error: "resource_not_allowed" } });
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { reads: "allowed", writes: "allowed" } });
    expect((await read(granted.id)).status).toBe(200);
    expect(servedResources).toEqual(["ui://orders/app.html", "ui://orders/app.html"]);

    const reads = (await events(org, "access")).filter((event) => event.action === "connector_resource_read");
    expect(reads.map((event) => [event.object.id, event.detail])).toEqual([
      [granted.id, { uri: "ui://orders/app.html", tool: "show_orders", outcome: "ok" }],
      [granted.id, { uri: "ui://orders/app.html", tool: "show_orders", outcome: "refused" }],
      [granted.id, { uri: "ui://orders/app.html", tool: "show_orders", outcome: "ok" }],
    ]);
  });

  it("send the shared credential to the server and never show it in a response or the audit", async () => {
    const { org, addServer } = await setup();
    const connector = await addServer({
      identity: "shared",
      secret: "northwind-shared-credential",
      audience: { everyone: true },
    });
    expect(JSON.stringify(connector)).not.toContain("northwind-shared-credential");
    const listed = await org.call("iara", "GET", `/engine/managed-connectors/${connector.id}/tools`);
    expect(listed.status).toBe(200);
    expect(seenAuthorization).toContain("Bearer northwind-shared-credential");
    const called = await org.call("iara", "POST", `/engine/managed-connectors/${connector.id}/call`, {
      tool: "find_order",
      arguments: { number: "7" },
    });
    expect(called.json).toMatchObject({ output: "Order 7: shipped", isError: false });
    const everything = JSON.stringify([
      listed.json,
      called.json,
      (await org.call("davi", "GET", "/admin/managed-connectors")).json,
      await events(org, "access"),
      await events(org, "settings"),
    ]);
    expect(everything).not.toContain("northwind-shared-credential");
  });

  it("refuse the metadata address, credentials in the address, and plain http outside the company network", async () => {
    const { org, addServer } = await setup();
    const add = (payload: Record<string, unknown>) =>
      org.call("davi", "POST", "/admin/managed-connectors", {
        source: "url",
        name: "Northwind tools",
        audience: { everyone: true },
        ...payload,
      });
    expect((await add({ url: "http://169.254.169.254/latest", identity: "polen" })).status).toBe(400);
    expect((await add({ url: "https://169.254.169.254/latest", identity: "person" })).status).toBe(400);
    expect((await add({ url: "https://[fd00:ec2::254]/mcp", identity: "polen" })).status).toBe(400);
    expect((await add({ url: "https://bot:pass@tools.northwind.example.com/mcp", identity: "polen" })).status).toBe(
      400,
    );
    expect((await add({ url: "http://tools.northwind.example.com/mcp", identity: "polen" })).status).toBe(400);
    expect(
      (await add({ url: "http://polen-hub.polen-hub.svc.cluster.local:8080/mcp", identity: "polen" })).status,
    ).toBe(201);
    expect((await add({ url: "http://10.20.0.15:8080/mcp", identity: "polen" })).status).toBe(201);

    const hidden = await addServer({ url: `https://${metadataHost}/mcp`, audience: { everyone: true } });
    expect((await org.call("iara", "GET", `/engine/managed-connectors/${hidden.id}/tools`)).status).toBe(403);
    expect(
      (await org.call("iara", "POST", `/engine/managed-connectors/${hidden.id}/call`, { tool: "find_order" })).status,
    ).toBe(403);
    expect((await events(org, "access"))[0]?.detail).toEqual({ tool: "find_order", writes: false, outcome: "refused" });
  });

  it("leave tools of a connector each person signs in to with each person", async () => {
    const { org, addServer } = await setup();
    const connector = await addServer({ identity: "person", audience: { everyone: true } });
    expect(await org.call("davi", "POST", `/admin/managed-connectors/${connector.id}/tools/refresh`)).toEqual({
      status: 409,
      json: { error: "person_signs_in" },
    });
    expect((await org.call("iara", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(404);
  });

  it("answer unavailable for the identity token and the keys when the service has no address", async () => {
    const { org, addServer } = await setup({ publicUrl: null, internalUrl: null });
    const connector = await addServer({ audience: { everyone: true } });
    expect((await org.request("/org/.well-known/jwks.json")).status).toBe(503);
    expect((await org.call("iara", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(503);
  });

  it("keep a shared credential sealed and refuse a shared mode without one", async () => {
    const { org, me } = await setup();
    const refused = await org.call("davi", "POST", "/admin/managed-connectors", {
      source: "catalog",
      catalogId: "linear",
      audience: { everyone: true },
      identity: "shared",
    });
    expect(refused.status).toBe(400);
    const added = await org.call("davi", "POST", "/admin/managed-connectors", {
      source: "catalog",
      catalogId: "linear",
      audience: { everyone: true },
      identity: "shared",
      secret: "lin_api_northwind_example",
    });
    expect(added.status).toBe(201);
    expect(JSON.stringify(added.json)).not.toContain("lin_api_northwind_example");
    expect(added.json).toMatchObject({ id: "linear", catalogId: "linear", identity: "shared", hasSecret: true });
    const stored = await org.database.query<{ secret_ciphertext: Uint8Array }>(
      "SELECT secret_ciphertext FROM org_managed_connectors WHERE id = 'linear'",
    );
    expect(Buffer.from(stored.rows[0]?.secret_ciphertext ?? new Uint8Array()).toString("utf8")).not.toContain(
      "northwind",
    );
    expect(await managedConnectorSecret(org.database, org.secretKey, "linear")).toBe("lin_api_northwind_example");
    const listed = ManagedCompanyConnectors.parse((await org.call("davi", "GET", "/admin/managed-connectors")).json);
    expect(JSON.stringify(listed)).not.toContain("lin_api_northwind_example");
    expect((await me("iara")).connectors.managed?.[0]).toMatchObject({ id: "linear", identity: "shared" });

    expect((await org.call("davi", "PATCH", "/admin/managed-connectors/linear", { secret: null })).status).toBe(400);
    expect((await org.call("davi", "PATCH", "/admin/managed-connectors/linear", { identity: "polen" })).status).toBe(
      400,
    );
    await org.call("davi", "PATCH", "/admin/managed-connectors/linear", { secret: "lin_api_northwind_rotated" });
    expect(await managedConnectorSecret(org.database, org.secretKey, "linear")).toBe("lin_api_northwind_rotated");
    const cleared = await org.call("davi", "PATCH", "/admin/managed-connectors/linear", {
      identity: "person",
      secret: null,
    });
    expect(cleared.json).toMatchObject({ identity: "person", hasSecret: false });
    const backToShared = await org.call("davi", "PATCH", "/admin/managed-connectors/linear", {
      identity: "shared",
      secret: "lin_api_northwind_third",
    });
    expect(backToShared.json).toMatchObject({ identity: "shared", hasSecret: true });
    const settings = await events(org, "settings");
    expect(JSON.stringify(settings)).not.toContain("lin_api_northwind");
    expect(settings[0]?.detail).toMatchObject({ fields: "identity,secret", secret: "replaced" });
  });

  it("keep the company's OAuth client sealed, give people only its id, and add the secret when they trade a code", async () => {
    const seen: { url: string; form: Record<string, string> }[] = [];
    const slack = "https://mcp.northwind-chat.example.com";
    const upstreamFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === `${slack}/.well-known/oauth-protected-resource/mcp`)
        return Response.json({ resource: `${slack}/mcp`, authorization_servers: [slack] });
      if (url === `${slack}/.well-known/oauth-authorization-server`)
        return Response.json({
          issuer: slack,
          authorization_endpoint: "https://chat.northwind-chat.example.com/oauth/authorize",
          token_endpoint: "https://chat.northwind-chat.example.com/api/oauth.access",
          response_types_supported: ["code"],
        });
      if (url === "https://chat.northwind-chat.example.com/api/oauth.access") {
        seen.push({ url, form: Object.fromEntries(new URLSearchParams(String(init?.body)).entries()) });
        return Response.json({ ok: true, access_token: "xoxp-northwind-person", token_type: "bearer" });
      }
      return new Response("{}", { status: 404 });
    };
    const org = await openTestOrg({
      people: ["iara", "davi"],
      fixedAdmins: ["davi"],
      upstream: { fetch: upstreamFetch, lookup: async () => ["203.0.113.20"] },
    });
    orgs.push(org);
    await org.call("iara", "GET", "/me");
    await org.call("davi", "GET", "/me");
    const add = (identity: string, oauthClient?: Record<string, string>) =>
      org.call("davi", "POST", "/admin/managed-connectors", {
        source: "url",
        name: "Northwind Chat",
        url: `${slack}/mcp`,
        audience: { everyone: true },
        identity,
        ...(oauthClient ? { oauthClient } : {}),
      });
    expect((await add("polen", { clientId: "9001.42", clientSecret: "northwind-chat-secret" })).status).toBe(400);
    const added = await add("person", { clientId: "9001.42", clientSecret: "northwind-chat-secret" });
    expect(added.status).toBe(201);
    expect(added.json).toMatchObject({ identity: "person", oauthClientId: "9001.42" });
    const id = ManagedCompanyConnector.parse(added.json).id;
    const listed = (await org.call("davi", "GET", "/admin/managed-connectors")).json;
    expect(JSON.stringify(listed)).not.toContain("northwind-chat-secret");
    const mine = MyCompany.parse((await org.call("iara", "GET", "/me")).json).connectors.managed?.[0];
    expect(mine).toMatchObject({ id, identity: "person", oauthClientId: "9001.42" });
    expect(JSON.stringify(mine)).not.toContain("northwind-chat-secret");

    const traded = await org.call("iara", "POST", `/engine/managed-connectors/${id}/oauth/token`, {
      grant_type: "authorization_code",
      code: "code-from-the-person",
      code_verifier: "verifier-of-the-person",
      redirect_uri: "https://polen.northwind.example.com/auth/mcp/callback",
    });
    expect(traded).toEqual({
      status: 200,
      json: { ok: true, access_token: "xoxp-northwind-person", token_type: "bearer" },
    });
    expect(seen.at(-1)?.form).toEqual({
      grant_type: "authorization_code",
      code: "code-from-the-person",
      code_verifier: "verifier-of-the-person",
      redirect_uri: "https://polen.northwind.example.com/auth/mcp/callback",
      client_id: "9001.42",
      client_secret: "northwind-chat-secret",
    });
    expect(
      (
        await org.call("iara", "POST", `/engine/managed-connectors/${id}/oauth/token`, {
          grant_type: "client_credentials",
        })
      ).status,
    ).toBe(400);

    await org.call("davi", "PATCH", `/admin/managed-connectors/${id}`, { oauthClient: null });
    expect(
      (
        await org.call("iara", "POST", `/engine/managed-connectors/${id}/oauth/token`, {
          grant_type: "refresh_token",
          refresh_token: "refresh-of-the-person",
        })
      ).status,
    ).toBe(404);
    const settings = await events(org, "settings");
    expect(JSON.stringify(settings)).not.toContain("northwind-chat-secret");
    expect(settings[0]?.detail).toMatchObject({ oauthClient: "cleared" });
  });

  it("trade a code only with its PKCE verifier, and only for the connector's own resource", async () => {
    const traded: Record<string, string>[] = [];
    const chat = "https://mcp.northwind-chat.example.com";
    const tokenUrl = `${chat}/oauth/token`;
    const upstreamFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === `${chat}/.well-known/oauth-protected-resource/mcp`)
        return Response.json({ resource: `${chat}/mcp`, authorization_servers: [chat] });
      if (url === `${chat}/.well-known/oauth-authorization-server`)
        return Response.json({
          issuer: chat,
          authorization_endpoint: `${chat}/oauth/authorize`,
          token_endpoint: tokenUrl,
          response_types_supported: ["code"],
        });
      if (url === tokenUrl) {
        traded.push(Object.fromEntries(new URLSearchParams(String(init?.body)).entries()));
        return Response.json({ access_token: "token-of-the-person", token_type: "bearer" });
      }
      return new Response("{}", { status: 404 });
    };
    const org = await openTestOrg({
      people: ["iara", "davi"],
      fixedAdmins: ["davi"],
      upstream: { fetch: upstreamFetch, lookup: async () => ["203.0.113.20"] },
    });
    orgs.push(org);
    await org.call("iara", "GET", "/me");
    await org.call("davi", "GET", "/me");
    const id = ManagedCompanyConnector.parse(
      (
        await org.call("davi", "POST", "/admin/managed-connectors", {
          source: "url",
          name: "Northwind Chat",
          url: `${chat}/mcp`,
          audience: { everyone: true },
          identity: "person",
          oauthClient: { clientId: "9001.42", clientSecret: "northwind-chat-secret" },
        })
      ).json,
    ).id;
    const token = (form: Record<string, string>) =>
      org.call("iara", "POST", `/engine/managed-connectors/${id}/oauth/token`, form);
    const code = {
      grant_type: "authorization_code",
      code: "code-from-the-person",
      redirect_uri: "https://polen.northwind.example.com/auth/mcp/callback",
    };

    expect((await token(code)).status).toBe(400);
    for (const resource of ["https://api.northwind-chat.example.com/mcp", `${chat}/admin`, `${chat}/mcp-other`]) {
      expect(await token({ ...code, code_verifier: "verifier-of-the-person", resource })).toEqual({
        status: 400,
        json: { error: "invalid_target" },
      });
      expect(await token({ grant_type: "refresh_token", refresh_token: "refresh-of-the-person", resource })).toEqual({
        status: 400,
        json: { error: "invalid_target" },
      });
    }
    expect(traded).toEqual([]);

    expect((await token({ ...code, code_verifier: "verifier-of-the-person", resource: `${chat}/mcp` })).status).toBe(
      200,
    );
    expect(traded.at(-1)).toMatchObject({ code_verifier: "verifier-of-the-person", resource: `${chat}/mcp` });
    expect((await token({ grant_type: "refresh_token", refresh_token: "refresh-of-the-person" })).status).toBe(200);
    expect(
      (await token({ grant_type: "refresh_token", refresh_token: "refresh-of-the-person", resource: `${chat}/` }))
        .status,
    ).toBe(200);
    expect(traded.map((form) => form.client_secret)).toEqual([
      "northwind-chat-secret",
      "northwind-chat-secret",
      "northwind-chat-secret",
    ]);
  });

  it("let a second connector use the OAuth client of another one without the secret leaving the service", async () => {
    const traded: Record<string, string>[] = [];
    const accounts = "https://accounts.northwind-suite.example.com";
    const servers = ["https://mail.northwind-suite.example.com", "https://calendar.northwind-suite.example.com"];
    const upstreamFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const server = servers.find((item) => url === `${item}/.well-known/oauth-protected-resource/mcp`);
      if (server) return Response.json({ resource: `${server}/mcp`, authorization_servers: [accounts] });
      if (url === `${accounts}/.well-known/oauth-authorization-server`)
        return Response.json({
          issuer: accounts,
          authorization_endpoint: `${accounts}/authorize`,
          token_endpoint: `${accounts}/token`,
          response_types_supported: ["code"],
        });
      if (url === `${accounts}/token`) {
        traded.push(Object.fromEntries(new URLSearchParams(String(init?.body)).entries()));
        return Response.json({ access_token: "token-of-the-person", token_type: "bearer" });
      }
      return new Response("{}", { status: 404 });
    };
    const org = await openTestOrg({
      people: ["iara", "davi"],
      fixedAdmins: ["davi"],
      upstream: { fetch: upstreamFetch, lookup: async () => ["203.0.113.20"] },
    });
    orgs.push(org);
    await org.call("iara", "GET", "/me");
    await org.call("davi", "GET", "/me");
    const add = (name: string, url: string, oauthClient: Record<string, string>) =>
      org.call("davi", "POST", "/admin/managed-connectors", {
        source: "url",
        name,
        url,
        audience: { everyone: true },
        identity: "person",
        oauthClient,
      });
    const mail = ManagedCompanyConnector.parse(
      (
        await add("Northwind Mail", `${servers[0]}/mcp`, {
          clientId: "suite.42",
          clientSecret: "northwind-suite-secret",
        })
      ).json,
    );
    expect((await add("Northwind Calendar", `${servers[1]}/mcp`, { sameAs: "nothing-here" })).status).toBe(400);
    const added = await add("Northwind Calendar", `${servers[1]}/mcp`, { sameAs: mail.id });
    expect(added.status).toBe(201);
    const calendar = ManagedCompanyConnector.parse(added.json);
    expect(calendar.oauthClientId).toBe("suite.42");
    expect(JSON.stringify(added.json)).not.toContain("northwind-suite-secret");

    const trade = await org.call("iara", "POST", `/engine/managed-connectors/${calendar.id}/oauth/token`, {
      grant_type: "authorization_code",
      code: "code-from-the-person",
      code_verifier: "verifier-of-the-person",
      redirect_uri: "https://polen.northwind.example.com/auth/mcp/callback",
    });
    expect(trade.status).toBe(200);
    expect(traded.at(-1)).toMatchObject({ client_id: "suite.42", client_secret: "northwind-suite-secret" });

    await org.call("davi", "PATCH", `/admin/managed-connectors/${mail.id}`, {
      oauthClient: { clientId: "suite.43", clientSecret: "northwind-suite-rotated" },
    });
    const copied = await org.call("davi", "PATCH", `/admin/managed-connectors/${calendar.id}`, {
      oauthClient: { sameAs: mail.id },
    });
    expect(copied.json).toMatchObject({ oauthClientId: "suite.43" });
    const settings = await events(org, "settings");
    expect(JSON.stringify(settings)).not.toContain("northwind-suite-secret");
    expect(JSON.stringify(settings)).not.toContain("northwind-suite-rotated");
    expect(settings[0]?.detail).toMatchObject({ oauthClient: `copied from ${mail.id}` });
    expect(settings.some((event) => event.detail?.oauthClientFrom === mail.id)).toBe(true);
  });

  it("refuse a second copy, an unknown or local catalog entry, and unknown groups", async () => {
    const { org } = await setup();
    const add = (payload: Record<string, unknown>) => org.call("davi", "POST", "/admin/managed-connectors", payload);
    const remote = { source: "url", name: "Northwind tools", url: toolsUrl, audience: { everyone: true } };
    expect((await add({ ...remote, identity: "person" })).status).toBe(201);
    expect((await add({ ...remote, identity: "person" })).status).toBe(409);
    expect(
      (await add({ source: "catalog", catalogId: "nothing", audience: { everyone: true }, identity: "person" })).status,
    ).toBe(400);
    expect(
      (await add({ source: "catalog", catalogId: "filesystem", audience: { everyone: true }, identity: "person" }))
        .status,
    ).toBe(400);
    expect(
      (
        await add({
          ...remote,
          url: "https://tools.northwind.example.com/third",
          identity: "person",
          audience: { everyone: false, groupIds: ["unknown-group-1"] },
        })
      ).status,
    ).toBe(400);
  });

  it("go away when removed, while the address stays on the allow list", async () => {
    const { org, me, addServer } = await setup();
    const connector = await addServer({ audience: { everyone: true } });
    await org.call("davi", "POST", `/admin/managed-connectors/${connector.id}/tools/refresh`);
    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, { writes: "never" });
    expect((await org.call("davi", "DELETE", `/admin/managed-connectors/${connector.id}`)).status).toBe(204);
    expect((await me("iara")).connectors.managed).toEqual([]);
    const rules = await org.database.query("SELECT 1 FROM org_managed_connector_tool_rules");
    expect(rules.rows).toHaveLength(0);
    const allowList = CompanyConnectors.parse((await org.call("davi", "GET", "/admin/connectors")).json);
    expect(allowList.connectors.some((item) => item.id === connector.id)).toBe(true);
    expect((await events(org, "settings"))[0]?.detail).toEqual({ removed: toolsUrl });
    expect((await org.call("davi", "DELETE", `/admin/managed-connectors/${connector.id}`)).status).toBe(404);
  });
});

describe("the addresses a company server may have", () => {
  it("know the metadata and link-local addresses in every spelling", () => {
    expect(metadataAddress("169.254.169.254")).toBe(true);
    expect(metadataAddress("100.100.100.200")).toBe(true);
    expect(metadataAddress("::ffff:169.254.169.254")).toBe(true);
    expect(metadataAddress("::ffff:a9fe:a9fe")).toBe(true);
    expect(metadataAddress("fe80::1")).toBe(true);
    expect(metadataAddress("fd00:ec2::254")).toBe(true);
    expect(metadataAddress("10.0.0.5")).toBe(false);
    expect(metadataAddress("203.0.113.10")).toBe(false);
  });

  it("know the whole cloud instance network and the metadata address inside translated IPv6", () => {
    for (const address of [
      "fd00:ec2::23",
      "fd00:ec2::1",
      "fd00:ec2:0:0:ffff::1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::169.254.170.23",
      "2002:a9fe:a9fe::1",
      "::a9fe:a9fe",
    ]) {
      expect(metadataAddress(address)).toBe(true);
    }
    expect(metadataAddress("fd00:ec2:0:1::23")).toBe(false);
    expect(metadataAddress("fd00:ec3::23")).toBe(false);
    expect(metadataAddress("64:ff9b::a00:5")).toBe(false);
    expect(managedAddressAllowed("http://[fd00:ec2::23]/mcp")).toBe(false);
    expect(managedAddressAllowed("https://[64:ff9b::169.254.169.254]/mcp")).toBe(false);
    expect(managedAddressAllowed("http://[::ffff:10.0.0.5]/mcp")).toBe(true);
  });

  it("take https anywhere and plain http only inside the company network", () => {
    expect(managedAddressAllowed("https://tools.northwind.example.com/mcp")).toBe(true);
    expect(managedAddressAllowed("http://localhost:8080/mcp")).toBe(true);
    expect(managedAddressAllowed("http://tools.tools.svc:8080/mcp")).toBe(true);
    expect(managedAddressAllowed("http://192.168.1.20/mcp")).toBe(true);
    expect(managedAddressAllowed("http://[fd12:3456::1]/mcp")).toBe(true);
    expect(managedAddressAllowed("http://[::ffff:169.254.169.254]/mcp")).toBe(false);
    expect(managedAddressAllowed("http://203.0.113.10/mcp")).toBe(false);
    expect(managedAddressAllowed("ftp://tools.northwind.example.com/mcp")).toBe(false);
  });
});
