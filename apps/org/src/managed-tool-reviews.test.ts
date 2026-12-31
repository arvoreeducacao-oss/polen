import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CompanyEventPage,
  ManagedCompanyConnector,
  ManagedConnectorLiveTools,
  ManagedConnectorPendingTools,
  MyCompany,
} from "@polen/shared";
import { agentToolRules, companyToolRules, companyToolWrites } from "./managed-tool-reviews.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

type ServedTool = { name: string; readOnly?: boolean; destructive?: boolean };

const firstTools: ServedTool[] = [
  { name: "find_order", readOnly: true },
  { name: "refund_order", destructive: true },
];

const orgs: TestOrg[] = [];
let served: ServedTool[] = firstTools;
let server: Server;
let toolsUrl = "";

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const mcp = new McpServer({ name: "northwind-tools", version: "1.0.0" });
    for (const tool of served) {
      mcp.registerTool(
        tool.name,
        {
          description: `The ${tool.name} tool.`,
          inputSchema: { number: z.string() },
          annotations: { readOnlyHint: tool.readOnly === true, destructiveHint: tool.destructive === true },
        },
        async ({ number }) => ({ content: [{ type: "text", text: `${tool.name} ${number}` }] }),
      );
    }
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

afterAll(() => {
  server.close();
});

beforeEach(() => {
  served = firstTools;
});

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

async function setup() {
  const org = await openTestOrg({ people: ["iara", "caio", "davi"], fixedAdmins: ["davi"] });
  orgs.push(org);
  for (const who of ["iara", "caio", "davi"]) await org.call(who, "GET", "/me");
  const connector = ManagedCompanyConnector.parse(
    (
      await org.call("davi", "POST", "/admin/managed-connectors", {
        source: "url",
        name: "Northwind tools",
        url: toolsUrl,
        audience: { everyone: true },
        identity: "polen",
      })
    ).json,
  );
  const path = `/admin/managed-connectors/${connector.id}`;
  const admin = async (method: string, suffix = "", payload?: unknown) =>
    org.call("davi", method, `${path}${suffix}`, payload);
  const live = async () =>
    ManagedConnectorLiveTools.parse(
      (await org.call("caio", "GET", `/engine/managed-connectors/${connector.id}/tools`)).json,
    ).tools.map(({ name, readOnly, destructive, writes, reviewPending }) => ({
      name,
      readOnly,
      destructive,
      writes,
      reviewPending,
    }));
  const mine = async () => MyCompany.parse((await org.call("caio", "GET", "/me")).json).connectors.managed?.[0];
  const pending = async () => ManagedConnectorPendingTools.parse((await admin("GET", "/tools/pending")).json).tools;
  const call = (tool: string) =>
    org.call("caio", "POST", `/engine/managed-connectors/${connector.id}/call`, {
      tool,
      arguments: { number: "4417" },
    });
  const reviewEvents = async () =>
    CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=settings")).json)
      .events.filter((event) => event.action === "connector_tool_reviewed")
      .map((event) => event.detail);
  return { org, connector, admin, live, mine, pending, call, reviewEvents };
}

describe("the tools of a company connector an admin reviewed", () => {
  it("pin every tool of the first listing as reviewed, as the server described it", async () => {
    const { admin, pending, mine } = await setup();
    const listed = ManagedCompanyConnector.parse((await admin("POST", "/tools/refresh")).json);
    expect(listed.toolKinds).toEqual({ find_order: "read", refund_order: "write" });
    expect(listed.pendingTools).toEqual([]);
    expect(await pending()).toEqual([]);
    expect(await mine()).toMatchObject({
      tools: {},
      toolsKnown: [
        { name: "find_order", readOnly: true },
        { name: "refund_order", readOnly: false },
      ],
    });
  });

  it("hold a new tool and a tool whose hints changed as writes that ask, and never turn a reviewed write into a read", async () => {
    const { admin, live, mine, pending, call } = await setup();
    await admin("POST", "/tools/refresh");
    expect((await call("find_order")).status).toBe(200);
    served = [
      { name: "find_order", readOnly: true, destructive: true },
      { name: "refund_order", readOnly: true },
      { name: "export_orders", readOnly: true },
      { name: "close_account" },
    ];

    expect(await live()).toEqual([
      { name: "find_order", readOnly: false, destructive: true, writes: "ask", reviewPending: true },
      { name: "refund_order", readOnly: false, destructive: true, writes: "never", reviewPending: true },
      { name: "export_orders", readOnly: false, destructive: false, writes: "ask", reviewPending: true },
      { name: "close_account", readOnly: false, destructive: false, writes: "never", reviewPending: true },
    ]);
    expect(await pending()).toEqual([
      {
        name: "find_order",
        title: null,
        readOnly: true,
        destructive: true,
        reviewed: { kind: "read", readOnly: true, destructive: false },
      },
      {
        name: "refund_order",
        title: null,
        readOnly: true,
        destructive: false,
        reviewed: { kind: "write", readOnly: false, destructive: true },
      },
      { name: "export_orders", title: null, readOnly: true, destructive: false, reviewed: null },
      { name: "close_account", title: null, readOnly: false, destructive: false, reviewed: null },
    ]);
    expect(await mine()).toMatchObject({
      tools: { find_order: "ask", refund_order: "never", export_orders: "ask", close_account: "never" },
      toolsKnown: [
        { name: "find_order", readOnly: false },
        { name: "refund_order", readOnly: false },
        { name: "export_orders", readOnly: false },
        { name: "close_account", readOnly: false },
      ],
    });

    await admin("PUT", "/tools/refund_order", { writes: "allowed" });
    expect((await mine())?.tools.refund_order).toBe("ask");
    expect((await live()).find((tool) => tool.name === "refund_order")).toMatchObject({
      writes: "ask",
      reviewPending: false,
    });
    await admin("PUT", "/tools/close_account", { writes: "never" });
    expect((await call("close_account")).status).toBe(403);
  });

  it("run a pending tool from the service only as a write, and refuse a changed write that has no rule", async () => {
    const { org, admin, call } = await setup();
    await admin("POST", "/tools/refresh");
    served = [
      { name: "find_order", readOnly: true, destructive: true },
      { name: "refund_order", readOnly: true },
    ];
    await admin("POST", "/tools/refresh");

    expect((await call("find_order")).status).toBe(200);
    expect(await call("refund_order")).toEqual({ status: 403, json: { error: "tool_not_allowed" } });

    const calls = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?category=access")).json)
      .events.filter((event) => event.action === "connector_tool_called")
      .map((event) => event.detail);
    expect(calls).toEqual([
      { tool: "refund_order", writes: true, outcome: "refused" },
      { tool: "find_order", writes: true, outcome: "ok" },
    ]);
  });

  it("take an admin's review as read or write, keep the hints it saw, and audit it", async () => {
    const { org, connector, admin, live, pending, reviewEvents } = await setup();
    await admin("POST", "/tools/refresh");
    served = [
      { name: "find_order", readOnly: true, destructive: true },
      { name: "refund_order", destructive: true },
      { name: "export_orders", readOnly: true },
    ];
    await admin("POST", "/tools/refresh");

    const path = (tool: string) => `/tools/${tool}/review`;
    const asMember = `/admin/managed-connectors/${connector.id}${path("find_order")}`;
    expect((await org.call("iara", "PUT", asMember, { kind: "read" })).status).toBe(403);
    expect((await org.call("iara", "GET", `/admin/managed-connectors/${connector.id}/tools/pending`)).status).toBe(403);
    expect((await admin("PUT", path("missing_tool"), { kind: "read" })).status).toBe(404);
    expect((await admin("PUT", path("find_order"), { kind: "maybe" })).status).toBe(400);

    const reviewed = ManagedCompanyConnector.parse((await admin("PUT", path("find_order"), { kind: "read" })).json);
    expect(reviewed.toolKinds).toEqual({ find_order: "read", refund_order: "write" });
    expect(reviewed.pendingTools?.map((tool) => tool.name)).toEqual(["export_orders"]);
    await admin("PUT", path("export_orders"), { kind: "write" });
    await admin("PUT", path("export_orders"), { kind: "write" });
    expect(await pending()).toEqual([]);

    expect(await live()).toEqual([
      { name: "find_order", readOnly: true, destructive: true, writes: "allowed", reviewPending: false },
      { name: "refund_order", readOnly: false, destructive: true, writes: "never", reviewPending: false },
      { name: "export_orders", readOnly: false, destructive: false, writes: "never", reviewPending: false },
    ]);
    expect(await reviewEvents()).toEqual([
      { tool: "export_orders", kind: "write", from: "new" },
      { tool: "find_order", kind: "read", from: "changed" },
    ]);

    served = [
      { name: "find_order", readOnly: true },
      { name: "refund_order", destructive: true },
      { name: "export_orders", readOnly: true },
    ];
    expect((await live()).find((tool) => tool.name === "find_order")).toEqual({
      name: "find_order",
      readOnly: false,
      destructive: true,
      writes: "ask",
      reviewPending: true,
    });
    const stored = await org.database.query<{ reviewed_by: string | null }>(
      "SELECT reviewed_by FROM org_managed_connector_tool_reviews WHERE tool_name = 'export_orders'",
    );
    expect(stored.rows[0]?.reviewed_by).toMatch(/.+/);
  });

  it("forget the reviews with the connector", async () => {
    const { org, admin } = await setup();
    await admin("POST", "/tools/refresh");
    expect((await admin("DELETE")).status).toBe(204);
    const left = await org.database.query("SELECT 1 FROM org_managed_connector_tool_reviews");
    expect(left.rows).toHaveLength(0);
  });
});

describe("what a company tool may do", () => {
  const tool = (name: string, readOnly = false) => ({ name, title: null, readOnly, destructive: false });

  it("reads rules and reviews only as the connector's own entries", () => {
    const connector = {
      tools: [tool("constructor"), tool("toString", true)],
      toolRules: {},
      toolKinds: { constructor: "write" as const, toString: "write" as const },
      pendingTools: [],
    };
    expect(companyToolWrites(connector, tool("constructor"))).toBe("never");
    expect(companyToolWrites(connector, tool("toString", true))).toBe("never");
    expect(companyToolWrites({ ...connector, toolKinds: {} }, tool("hasOwnProperty", true))).toBe("ask");
    expect(companyToolRules(connector)).toEqual({});
  });
});

describe("the rules an agent sees", () => {
  const tool = (name: string, readOnly = false) => ({ name, title: null, readOnly, destructive: false });
  const connector = {
    tools: [
      tool("find_order", true),
      tool("cancel_order"),
      tool("refund_order"),
      tool("close_account"),
      tool("export"),
    ],
    toolRules: { cancel_order: "ask" as const, refund_order: "allowed" as const, export: "allowed" as const },
    toolKinds: { find_order: "read" as const, cancel_order: "write" as const, refund_order: "write" as const },
    pendingTools: [{ name: "export", title: null, readOnly: false, destructive: false, reviewed: null }],
  };

  it("is allowed or never, with a company ask counting as allowed and a tool not reviewed yet as never", () => {
    expect(agentToolRules(connector, { browser: true, commands: true, reads: "allowed", writes: "allowed" })).toEqual({
      find_order: "allowed",
      cancel_order: "allowed",
      refund_order: "allowed",
      close_account: "never",
      export: "never",
    });
    expect(agentToolRules(connector, { browser: true, commands: true, reads: "never", writes: "never" })).toEqual({
      find_order: "never",
      cancel_order: "never",
      refund_order: "never",
      close_account: "never",
      export: "never",
    });
  });
});
