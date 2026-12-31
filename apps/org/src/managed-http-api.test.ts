import { afterEach, describe, expect, it } from "vitest";
import {
  CompanyAgent,
  CompanyEventPage,
  ManagedCompanyConnector,
  ManagedConnectorCallResult,
  ManagedConnectorLiveTools,
  MyCompany,
} from "@polen/shared";
import { managedConnectorSecret } from "./managed-connectors.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const baseUrl = "https://api.northwind.example.com/v2";
const tokenValue = "nw-secret-token-0123456789";

type Seen = { url: string; method: string; headers: Record<string, string>; body: string | null };

function fakeApi() {
  const seen: Seen[] = [];
  let respond: (url: URL) => Response = (url) =>
    new Response(JSON.stringify({ path: url.pathname, query: url.search }), {
      headers: { "content-type": "application/json" },
    });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({
      url: url.toString(),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === "string" ? init.body : null,
    });
    return respond(url);
  }) as typeof fetch;
  return {
    seen,
    fetchImpl,
    answer: (next: (url: URL) => Response) => {
      respond = next;
    },
  };
}

const operations = [
  {
    name: "find_order",
    description: "Find an order by number.",
    method: "GET",
    path: "/orders/{number}",
    standing: "read",
  },
  { name: "search_orders", description: "Search orders.", method: "POST", path: "/orders/search", standing: "read" },
  {
    name: "refund_order",
    description: "Refund an order.",
    method: "POST",
    path: "/orders/{number}/refund",
    standing: "write",
  },
];

async function setup(lookup?: (host: string) => Promise<string[]>) {
  const api = fakeApi();
  const org = await openTestOrg({
    people: ["davi", "iara"],
    fixedAdmins: ["davi"],
    upstream: { fetch: api.fetchImpl, ...(lookup ? { lookup } : {}) },
  });
  orgs.push(org);
  await org.call("iara", "GET", "/me");
  const createAgent = async (slug: string) => {
    const created = await org.call("davi", "POST", "/admin/agents", { slug, name: slug, dailyCapMicros: 1_000_000 });
    const agent = CompanyAgent.parse(created.json);
    org.addOwner(`moss-${slug}`, { sub: `agent:${agent.id}`, email: agent.email, name: agent.name });
    return agent;
  };
  const add = (payload: Record<string, unknown>) =>
    org.call("davi", "POST", "/admin/managed-connectors", {
      source: "http_api",
      name: "Northwind orders",
      baseUrl,
      auth: { kind: "bearer", token: tokenValue },
      operations,
      ...payload,
    });
  return { org, api, createAgent, add };
}

describe("an outside API connected to one agent", () => {
  it("is created by an admin with the agents given, seals the secret and never returns it", async () => {
    const { org, createAgent, add } = await setup();
    const agent = await createAgent("help-desk");
    await createAgent("other");

    const created = await add({ agentIds: [agent.id] });
    expect(created.status).toBe(201);
    const connector = ManagedCompanyConnector.parse(created.json);
    expect(connector).toMatchObject({
      kind: "http_api",
      url: baseUrl,
      audience: { everyone: false, groupIds: [] },
      agentIds: [agent.id],
      hasSecret: true,
      httpApi: { auth: { kind: "bearer" } },
      tools: [
        { name: "find_order", readOnly: true, destructive: false },
        { name: "search_orders", readOnly: true, destructive: false },
        { name: "refund_order", readOnly: false, destructive: false },
      ],
      toolKinds: { find_order: "read", search_orders: "read", refund_order: "write" },
    });
    expect(JSON.stringify(created.json)).not.toContain(tokenValue);
    expect(JSON.stringify((await org.call("davi", "GET", "/admin/managed-connectors")).json)).not.toContain(tokenValue);
    expect(await managedConnectorSecret(org.database, org.secretKey, connector.id)).toBe(tokenValue);
    const stored = await org.database.query<{ secret_ciphertext: Uint8Array }>(
      "SELECT secret_ciphertext FROM org_managed_connectors WHERE id = $1",
      [connector.id],
    );
    expect(Buffer.from(stored.rows[0]?.secret_ciphertext ?? []).toString("utf8")).not.toContain(tokenValue);

    expect((await org.call("iara", "POST", "/admin/managed-connectors", {})).status).toBe(403);
    const mine = MyCompany.parse((await org.call("help-desk", "GET", "/me")).json).connectors.managed ?? [];
    expect(mine.map((item) => item.id)).toEqual([connector.id]);
    expect(JSON.stringify(mine)).not.toContain(tokenValue);
    expect(MyCompany.parse((await org.call("other", "GET", "/me")).json).connectors.managed).toEqual([]);
    expect(MyCompany.parse((await org.call("iara", "GET", "/me")).json).connectors.managed).toEqual([]);
    expect(MyCompany.parse((await org.call("davi", "GET", "/me")).json).connectors.managed).toEqual([]);
    expect((await org.call("other", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(404);
    expect((await org.call("iara", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(404);

    const events = CompanyEventPage.parse(
      (await org.call("davi", "GET", "/admin/audit/events?category=settings")).json,
    );
    expect(events.events[0]).toMatchObject({
      action: "connectors_changed",
      detail: { kind: "http_api", agents: 1, operations: 3, auth: "bearer" },
    });
    expect(JSON.stringify(events)).not.toContain(tokenValue);
  });

  it("refuses a plain http address, a private address and a bad definition", async () => {
    const { org, createAgent, add } = await setup(async (host) =>
      host === "internal.northwind.example.com" ? ["10.0.0.7"] : ["203.0.113.10"],
    );
    const agent = await createAgent("help-desk");
    const agentIds = [agent.id];
    const refused = async (payload: Record<string, unknown>) => (await add({ agentIds, ...payload })).status;
    const withOperation = (change: Record<string, unknown>) => ({ operations: [{ ...operations[0], ...change }] });

    expect(await refused({ baseUrl: "http://api.northwind.example.com/v2" })).toBe(400);
    expect(await refused({ baseUrl: "https://10.0.0.5/v2" })).toBe(400);
    expect(await refused({ baseUrl: "https://127.0.0.1/v2" })).toBe(400);
    expect(await refused({ baseUrl: "https://169.254.169.254/latest" })).toBe(400);
    expect(await refused({ baseUrl: "https://internal.northwind.example.com/v2" })).toBe(400);
    expect(await refused({ baseUrl: "https://user:pass@api.northwind.example.com/v2" })).toBe(400);
    expect(await refused({ baseUrl: "https://api.northwind.example.com/v2?key=1" })).toBe(400);
    expect(await refused({ agentIds: [] })).toBe(400);
    expect(await refused({ agentIds: ["unknown-agent-id"] })).toBe(400);
    expect(await refused({ audience: { everyone: true } })).toBe(400);
    expect(await refused({ operations: [] })).toBe(400);
    expect(
      await refused({
        operations: Array.from({ length: 31 }, (_, index) => ({ ...operations[0], name: `op_${index}` })),
      }),
    ).toBe(400);
    expect(await refused({ operations: [operations[0], operations[0]] })).toBe(400);
    expect(await refused(withOperation({ name: "FindOrder" }))).toBe(400);
    expect(await refused(withOperation({ name: "a".repeat(41) }))).toBe(400);
    expect(await refused(withOperation({ description: "d".repeat(301) }))).toBe(400);
    expect(await refused(withOperation({ path: "orders" }))).toBe(400);
    expect(await refused(withOperation({ path: "/orders/../admin" }))).toBe(400);
    expect(await refused(withOperation({ path: "/orders/%2e%2e/admin" }))).toBe(400);
    expect(await refused(withOperation({ path: "/orders/{number" }))).toBe(400);
    expect(await refused(withOperation({ path: "/orders?x=1" }))).toBe(400);
    expect(await refused(withOperation({ path: "/orders/{body}" }))).toBe(400);
    expect(await refused(withOperation({ method: "TRACE" }))).toBe(400);
    expect(await refused(withOperation({ method: "DELETE", standing: "read" }))).toBe(400);
    expect(await refused({ auth: { kind: "header", header: "Host", value: tokenValue } })).toBe(400);
    expect(await refused({ auth: { kind: "header", header: "X-Api-Key", value: "line\nbreak" } })).toBe(400);
    expect(await refused({ auth: { kind: "bearer" } })).toBe(400);

    const listed = await org.call("davi", "GET", "/admin/managed-connectors");
    expect(listed.json).toEqual({ connectors: [] });
  });

  it("lists each operation as a tool with its schema, and the agent's rules follow the policy", async () => {
    const { org, createAgent, add } = await setup();
    const agent = await createAgent("help-desk");
    const connector = ManagedCompanyConnector.parse((await add({ agentIds: [agent.id] })).json);

    const listed = ManagedConnectorLiveTools.parse(
      (await org.call("help-desk", "GET", `/engine/managed-connectors/${connector.id}/tools`)).json,
    );
    const find = listed.tools.find((tool) => tool.name === "find_order");
    expect(find).toMatchObject({ readOnly: true, destructive: false, writes: "allowed" });
    expect(find?.description).toContain("Find an order by number.");
    expect(find?.inputSchema).toMatchObject({
      type: "object",
      required: ["number"],
      properties: { number: { type: "string" }, query: { type: "object" } },
    });
    expect(find?.inputSchema.properties).not.toHaveProperty("body");
    const refund = listed.tools.find((tool) => tool.name === "refund_order");
    expect(refund).toMatchObject({ readOnly: false, writes: "never" });
    expect(refund?.inputSchema.properties).toHaveProperty("body");
    expect(JSON.stringify(listed)).not.toContain(tokenValue);

    const view = MyCompany.parse((await org.call("help-desk", "GET", "/me")).json).connectors.managed?.[0];
    expect(view?.tools).toEqual({ find_order: "allowed", search_orders: "allowed", refund_order: "never" });

    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, {
      writes: "allowed",
    });
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { writes: "allowed" } });
    const asking = MyCompany.parse((await org.call("help-desk", "GET", "/me")).json).connectors.managed?.[0];
    expect(asking?.tools.refund_order).toBe("allowed");

    const refreshed = await org.call("davi", "POST", `/admin/managed-connectors/${connector.id}/tools/refresh`);
    expect(refreshed.status).toBe(200);
    expect(ManagedCompanyConnector.parse(refreshed.json).tools).toHaveLength(3);
  });

  it("calls the API from the org service with the secret, the path parameters, the query and the body", async () => {
    const { org, api, createAgent, add } = await setup();
    const agent = await createAgent("help-desk");
    const connector = ManagedCompanyConnector.parse((await add({ agentIds: [agent.id] })).json);
    const call = (who: string, tool: string, args: Record<string, unknown>) =>
      org.call(who, "POST", `/engine/managed-connectors/${connector.id}/call`, { tool, arguments: args });

    const found = await call("help-desk", "find_order", {
      number: "44/17",
      query: { expand: ["items", "owner"], page: 2 },
    });
    expect(found.status).toBe(200);
    expect(ManagedConnectorCallResult.parse(found.json)).toMatchObject({ isError: false });
    expect(String(found.json.output)).toContain("HTTP 200");
    expect(api.seen[0]).toMatchObject({
      method: "GET",
      url: `${baseUrl}/orders/44%2F17?expand=items&expand=owner&page=2`,
    });
    expect(api.seen[0]?.headers.authorization).toBe(`Bearer ${tokenValue}`);
    expect(api.seen[0]?.body).toBeNull();
    expect(JSON.stringify(found.json)).not.toContain(tokenValue);

    const search = await call("help-desk", "search_orders", { body: { status: "open" } });
    expect(search.status).toBe(200);
    expect(api.seen[1]).toMatchObject({ method: "POST", body: JSON.stringify({ status: "open" }) });
    expect(api.seen[1]?.headers["content-type"]).toBe("application/json");

    expect((await call("help-desk", "find_order", { number: ".." })).json).toMatchObject({ isError: true });
    expect((await call("help-desk", "find_order", {})).json).toMatchObject({ isError: true });
    expect((await call("help-desk", "find_order", { number: "1", body: {} })).json).toMatchObject({ isError: true });
    expect(api.seen).toHaveLength(2);

    expect((await call("help-desk", "refund_order", { number: "1" })).status).toBe(403);
    expect((await call("help-desk", "unknown_tool", {})).status).toBe(403);
    expect((await call("iara", "find_order", { number: "1" })).status).toBe(404);
    expect(api.seen).toHaveLength(2);

    await org.call("davi", "PUT", `/admin/managed-connectors/${connector.id}/tools/refund_order`, {
      writes: "allowed",
    });
    await org.call("davi", "PATCH", `/admin/agents/${agent.id}`, { policy: { writes: "allowed" } });
    expect((await call("help-desk", "refund_order", { number: "1", body: { reason: "late" } })).status).toBe(200);
    expect(api.seen[2]).toMatchObject({ method: "POST", url: `${baseUrl}/orders/1/refund` });

    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events?limit=50")).json).events;
    const used = events.filter((event) => event.action === "connector_tool_called");
    expect(used.map((event) => event.detail)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tool: "find_order", writes: false, outcome: "ok" }),
        expect.objectContaining({ tool: "refund_order", writes: true, outcome: "refused" }),
        expect.objectContaining({ tool: "refund_order", writes: true, outcome: "ok" }),
      ]),
    );
    expect(JSON.stringify(events)).not.toContain(tokenValue);
  });

  it("sends a custom header, reports errors, cuts long answers and does not follow redirects", async () => {
    const { org, api, createAgent, add } = await setup();
    const agent = await createAgent("help-desk");
    const connector = ManagedCompanyConnector.parse(
      (await add({ agentIds: [agent.id], auth: { kind: "header", header: "X-Api-Key", value: tokenValue } })).json,
    );
    expect(connector.httpApi?.auth).toEqual({ kind: "header", header: "X-Api-Key" });
    const call = async (args: Record<string, unknown>) =>
      ManagedConnectorCallResult.parse(
        (
          await org.call("help-desk", "POST", `/engine/managed-connectors/${connector.id}/call`, {
            tool: "find_order",
            arguments: args,
          })
        ).json,
      );

    await call({ number: "1" });
    expect(api.seen[0]?.headers["X-Api-Key"]).toBe(tokenValue);
    expect(api.seen[0]?.headers.authorization).toBeUndefined();

    api.answer(() => new Response("missing", { status: 404, headers: { "content-type": "text/plain" } }));
    expect(await call({ number: "1" })).toMatchObject({ isError: true, output: "HTTP 404\n\nmissing" });

    api.answer(() => new Response("x".repeat(500_000), { headers: { "content-type": "text/plain" } }));
    const long = await call({ number: "1" });
    expect(long.output.length).toBeLessThan(61_000);
    expect(long.output.endsWith("[output cut]")).toBe(true);

    api.answer(() => new Response(null, { status: 302, headers: { location: "https://evil.example.com/steal" } }));
    const redirected = await call({ number: "1" });
    expect(redirected.isError).toBe(true);
    expect(redirected.output).toContain("redirect");
    expect(api.seen).toHaveLength(4);

    api.answer(() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }));
    expect((await call({ number: "1" })).output).toContain("image/png");

    api.answer(() => {
      throw new Error("connection reset");
    });
    expect(await call({ number: "1" })).toEqual({ output: "The request failed or timed out.", isError: true });
  });

  it("works without credentials and refuses a host that later resolves to a private address", async () => {
    let privateNow = false;
    const { org, createAgent, add } = await setup(async () => (privateNow ? ["10.0.0.9"] : ["203.0.113.10"]));
    const agent = await createAgent("help-desk");
    const connector = ManagedCompanyConnector.parse((await add({ agentIds: [agent.id], auth: { kind: "none" } })).json);
    expect(connector.hasSecret).toBe(false);
    const path = `/engine/managed-connectors/${connector.id}/call`;
    const run = () => org.call("help-desk", "POST", path, { tool: "find_order", arguments: { number: "1" } });
    expect((await run()).status).toBe(200);
    privateNow = true;
    expect((await run()).status).toBe(403);
    expect((await org.call("help-desk", "GET", `/engine/managed-connectors/${connector.id}/tools`)).status).toBe(403);
  });

  it("keeps the audience empty and the identity fixed, and lets the admin move it and rotate the secret", async () => {
    const { org, createAgent, add } = await setup();
    const agent = await createAgent("help-desk");
    const other = await createAgent("other");
    const connector = ManagedCompanyConnector.parse((await add({ agentIds: [agent.id] })).json);
    const patch = (change: Record<string, unknown>) =>
      org.call("davi", "PATCH", `/admin/managed-connectors/${connector.id}`, change);

    expect((await patch({ audience: { everyone: true } })).status).toBe(400);
    expect((await patch({ identity: "shared" })).status).toBe(400);
    expect((await patch({ secret: null })).status).toBe(400);
    expect((await patch({ oauthClient: { clientId: "client", clientSecret: "secret" } })).status).toBe(400);
    expect((await patch({ agentIds: ["unknown-agent-id"] })).status).toBe(400);

    const moved = await patch({ agentIds: [other.id], secret: "nw-rotated-token-9876543210" });
    expect(moved.status).toBe(200);
    expect(ManagedCompanyConnector.parse(moved.json)).toMatchObject({
      agentIds: [other.id],
      audience: { everyone: false, groupIds: [] },
      identity: "polen",
    });
    expect(await managedConnectorSecret(org.database, org.secretKey, connector.id)).toBe("nw-rotated-token-9876543210");
    expect(MyCompany.parse((await org.call("help-desk", "GET", "/me")).json).connectors.managed).toEqual([]);
    expect(MyCompany.parse((await org.call("other", "GET", "/me")).json).connectors.managed).toHaveLength(1);

    const none = ManagedCompanyConnector.parse((await add({ agentIds: [agent.id], auth: { kind: "none" } })).json);
    expect(
      (await org.call("davi", "PATCH", `/admin/managed-connectors/${none.id}`, { secret: "nw-new-token-0123456789" }))
        .status,
    ).toBe(400);

    expect((await org.call("davi", "DELETE", `/admin/managed-connectors/${connector.id}`)).status).toBe(204);
  });
});
