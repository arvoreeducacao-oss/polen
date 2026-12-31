import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mcpCallResultOf,
  type ManagedConnectorLiveTool,
  type McpAppDetail,
  type McpAppToolCallResult,
  type McpCallResult,
} from "@polen/shared";
import { testEngine, type TestEngine } from "../../../work/test/engine.ts";
import { connectorAccess } from "../app-access.ts";
import { ConnectorStore, parseTools, type ConnectorRow, type StoredTool } from "../store.ts";
import { connectorContributor } from "../tools.ts";
import { ManagedConnectorTools } from "../managed.ts";
import { McpAppCalls } from "./calls.ts";
import { localAppSource, mcpAppCapture } from "./capture.ts";
import { McpAppStore } from "./store.ts";
import { appDocumentOf, appSecurityPolicy, toolUiOf, type ToolUi } from "./ui-meta.ts";

let current: TestEngine | null = null;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  current?.close();
  current = null;
});

function clockThatTimesOutSignals() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
    return controller.signal;
  });
}

const appHtml = "<!doctype html><html><body><p>Screens</p></body></html>";

const searchTool: StoredTool = {
  name: "search_screens",
  title: "Search screens",
  description: "Finds app screens by text",
  inputSchema: { type: "object", properties: { query: { type: "string" } } },
  readOnly: true,
  destructive: false,
  ui: { resourceUri: "ui://gallery/app.html", visibility: null },
};
const saveTool: StoredTool = {
  name: "save_screen",
  title: null,
  description: "Saves a screen to a collection",
  inputSchema: { type: "object" },
  readOnly: false,
  destructive: false,
  ui: { resourceUri: null, visibility: ["app"] },
};
const plainTool: StoredTool = {
  name: "list_collections",
  title: null,
  description: "Lists collections",
  inputSchema: { type: "object" },
  readOnly: true,
  destructive: false,
  ui: null,
};
const modelOnlyTool: StoredTool = {
  name: "delete_collection",
  title: null,
  description: "Deletes a collection",
  inputSchema: { type: "object" },
  readOnly: false,
  destructive: true,
  ui: { resourceUri: null, visibility: ["model"] },
};

const searchResult: McpCallResult = {
  content: [{ type: "text", text: "3 screens" }],
  structuredContent: { screens: [{ id: "S-1" }] },
};

function fakeManager(options: { liveUi?: ToolUi | null; contents?: unknown[] | null } = {}) {
  const calls: { tool: string; input: unknown }[] = [];
  const reads: string[] = [];
  const liveLookups: string[] = [];
  const manager = {
    refreshTools: async () => undefined,
    callTool: async (_row: ConnectorRow, tool: string, input: unknown) => {
      calls.push({ tool, input });
      return { output: `ran ${tool}`, isError: false, result: { content: [{ type: "text", text: `ran ${tool}` }] } };
    },
    readResource: async (_row: ConnectorRow, uri: string) => {
      reads.push(uri);
      return options.contents === undefined
        ? [{ uri, mimeType: "text/html;profile=mcp-app", text: appHtml, _meta: { ui: { prefersBorder: true } } }]
        : options.contents;
    },
    liveToolUi: async (_row: ConnectorRow, name: string) => {
      liveLookups.push(name);
      return options.liveUi ?? null;
    },
  };
  return { manager, calls, reads, liveLookups };
}

async function setup(managerOptions: Parameters<typeof fakeManager>[0] = {}) {
  current = await testEngine();
  const { db } = current.engine.database;
  const connectors = new ConnectorStore(db);
  const created = await connectors.create({
    name: "Gallery",
    transport: "http",
    url: "https://mcp.example.com/mcp",
    command: null,
    args: [],
    envNames: [],
    catalogId: null,
  });
  await connectors.update(created.id, {
    status: "ready",
    toolsJson: JSON.stringify([searchTool, saveTool, plainTool, modelOnlyTool]),
  });
  const row = (await connectors.get(created.id)) as ConnectorRow;
  const fake = fakeManager(managerOptions);
  const apps = new McpAppStore(db);
  const approvals = current.engine.services.approvals;
  const capture = mcpAppCapture({ store: apps, log: () => undefined });
  const access = connectorAccess({ store: connectors, manager: fake.manager, approvals });
  const calls = new McpAppCalls({ access, store: connectors, manager: fake.manager, approvals });
  const captureSearch = (tool: StoredTool = searchTool) =>
    capture({
      source: localAppSource(row, fake.manager),
      tool,
      conversationId: "conv_gallery",
      input: { query: "onboarding" },
      result: searchResult,
      signal: new AbortController().signal,
    });
  return { ...current, db, connectors, row, fake, apps, approvals, capture, calls, captureSearch };
}

function approvalOf(result: McpAppToolCallResult) {
  if (result.status !== "needs_approval") throw new Error(`expected an approval, got ${result.status}`);
  return result.approval;
}

describe("mcp app metadata", () => {
  it("reads the ui resource and the audience a tool declares, under the current and the flat key", () => {
    expect(toolUiOf({ ui: { resourceUri: "ui://gallery/app.html" } })).toEqual({
      resourceUri: "ui://gallery/app.html",
      visibility: null,
    });
    expect(toolUiOf({ "ui/resourceUri": "ui://gallery/old.html" })?.resourceUri).toBe("ui://gallery/old.html");
    expect(toolUiOf({ ui: { visibility: ["app", "app", "admin"] } })).toEqual({
      resourceUri: null,
      visibility: ["app"],
    });
    expect(toolUiOf({ ui: { resourceUri: "https://gallery.example.com/app.html" } })).toBeNull();
    expect(toolUiOf(undefined)).toBeNull();
  });

  it("takes the app page only from html content, within its size, from text or base64", () => {
    expect(appDocumentOf([{ mimeType: "text/html;profile=mcp-app", text: "<p>a</p>" }])?.html).toBe("<p>a</p>");
    expect(appDocumentOf([{ mimeType: "text/html", blob: Buffer.from("<p>b</p>").toString("base64") }])?.html).toBe(
      "<p>b</p>",
    );
    expect(appDocumentOf([{ mimeType: "application/json", text: "{}" }])).toBeNull();
    expect(appDocumentOf([{ mimeType: "text/html", text: "x".repeat((5 << 20) + 1) }])).toBeNull();
  });

  it("lets the app reach only the secure domains its server declared, and never frames or forms", () => {
    const document = appDocumentOf([
      {
        mimeType: "text/html",
        text: "<p>a</p>",
        _meta: {
          ui: {
            csp: {
              connectDomains: [
                "https://api.example.com",
                "http://plain.example.com",
                "https://x.example.com; script-src *",
              ],
              resourceDomains: ["https://cdn.example.com"],
            },
            permissions: { clipboardWrite: {}, camera: true },
          },
        },
      },
    ]);
    expect(document?.csp).toEqual({
      connectDomains: ["https://api.example.com"],
      resourceDomains: ["https://cdn.example.com"],
    });
    expect(document?.permissions).toEqual(["clipboardWrite"]);
    const policy = appSecurityPolicy(document?.csp ?? {});
    expect(policy).toContain("connect-src https://api.example.com;");
    expect(policy).toContain("img-src data: blob: https://cdn.example.com");
    expect(policy).toContain("frame-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("sandbox allow-scripts allow-forms");
    expect(policy).not.toMatch(/plain\.example|allow-same-origin/);
    expect(appSecurityPolicy({})).toContain("connect-src 'none'");
  });

  it("keeps the structured result for the app, and drops a result too big to keep", () => {
    expect(mcpCallResultOf({ content: [{ type: "text", text: "a" }], structuredContent: { rows: [1] } })).toEqual({
      content: [{ type: "text", text: "a" }],
      structuredContent: { rows: [1] },
    });
    expect(mcpCallResultOf({ content: [{ type: "text", text: "x".repeat(2_000_001) }] }).isError).toBe(true);
  });
});

describe("mcp app capture", () => {
  it("keeps the app of a tool call with its input and result, and stores one copy of the same page", async () => {
    const { captureSearch, apps, fake } = await setup();
    const first = await captureSearch();
    const second = await captureSearch();
    expect(first).toMatchObject({ connectorName: "Gallery", title: "Search screens", prefersBorder: true });
    expect(second?.id).not.toBe(first?.id);
    expect(fake.reads).toEqual(["ui://gallery/app.html", "ui://gallery/app.html"]);
    const stored = await apps.document(first?.id ?? "");
    expect(stored?.html).toBe(appHtml);
    expect(stored?.app).toMatchObject({
      conversationId: "conv_gallery",
      tool: "search_screens",
      description: "Finds app screens by text",
      input: { query: "onboarding" },
      result: searchResult,
    });
  });

  it("shows no app for a tool without one, and asks the server only for a tool listed before apps were known", async () => {
    const { captureSearch, fake } = await setup({ liveUi: { resourceUri: "ui://gallery/app.html", visibility: null } });
    expect(await captureSearch(plainTool)).toBeNull();
    expect(fake.liveLookups).toEqual([]);
    const listedBefore: StoredTool = { ...searchTool };
    delete listedBefore.ui;
    expect(await captureSearch(listedBefore)).not.toBeNull();
    expect(fake.liveLookups).toEqual(["search_screens"]);
  });

  it("shows no app when the server answers without an html page", async () => {
    const { captureSearch } = await setup({
      contents: [{ uri: "ui://gallery/app.html", mimeType: "text/plain", text: "hi" }],
    });
    expect(await captureSearch()).toBeNull();
  });
});

describe("mcp app calls", () => {
  it("run a read tool of the app's own server without asking, and refuse tools the app may not call", async () => {
    const { captureSearch, apps, calls, fake, approvals } = await setup();
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    expect(await calls.callTool(app, { name: "list_collections", arguments: {} })).toEqual({
      status: "ok",
      result: { content: [{ type: "text", text: "ran list_collections" }] },
    });
    expect(await calls.callTool(app, { name: "delete_collection", arguments: {} })).toEqual({
      status: "denied",
      reason: "not_app_tool",
    });
    expect(await calls.callTool(app, { name: "drop_everything", arguments: {} })).toEqual({
      status: "denied",
      reason: "not_connected",
    });
    expect(fake.calls.map((call) => call.tool)).toEqual(["list_collections"]);
    expect(await approvals.listPending()).toEqual([]);
  });

  it("ask the person in the app's conversation before a tool that changes things, and run it once allowed", async () => {
    const { captureSearch, apps, calls, fake, approvals } = await setup();
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    const approval = approvalOf(await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" } }));
    expect(approval).toMatchObject({ conversationId: "conv_gallery", kind: "tool", source: "Gallery" });
    expect(fake.calls).toEqual([]);
    expect(
      (await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" }, approvalId: approval.id })).status,
    ).toBe("needs_approval");
    expect(
      (await calls.callTool(app, { name: "save_screen", arguments: { id: "S-2" }, approvalId: approval.id })).status,
    ).toBe("needs_approval");
    await approvals.decide(approval.id, "allow_once");
    expect(
      await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" }, approvalId: approval.id }),
    ).toEqual({ status: "ok", result: { content: [{ type: "text", text: "ran save_screen" }] } });
    expect(fake.calls).toEqual([{ tool: "save_screen", input: { id: "S-1" } }]);
  });

  it("keep the request waiting past the old fifteen minutes until the person answers", async () => {
    const { captureSearch, apps, calls, fake, approvals } = await setup();
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    clockThatTimesOutSignals();
    const save = { name: "save_screen", arguments: { id: "S-1" } };
    const approval = approvalOf(await calls.callTool(app, save));
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(approvals.pendingById(approval.id)).toMatchObject({ id: approval.id, status: "pending" });
    expect(approvalOf(await calls.callTool(app, { ...save, approvalId: approval.id })).id).toBe(approval.id);
    expect(fake.calls).toEqual([]);
    await approvals.decide(approval.id, "allow_once");
    expect(await calls.callTool(app, { ...save, approvalId: approval.id })).toEqual({
      status: "ok",
      result: { content: [{ type: "text", text: "ran save_screen" }] },
    });
    expect(fake.calls).toEqual([{ tool: "save_screen", input: { id: "S-1" } }]);
  });

  it("end a pending request as expired when its app withdraws it, and ignore a withdraw from another app", async () => {
    const { captureSearch, apps, calls, fake, approvals } = await setup();
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    const save = { name: "save_screen", arguments: { id: "S-1" } };
    const approval = approvalOf(await calls.callTool(app, save));
    expect(calls.withdraw({ ...app, id: "mapp_other" }, approval.id)).toBe(false);
    expect(approvals.pendingById(approval.id)).toMatchObject({ id: approval.id, status: "pending" });
    expect(calls.withdraw(app, approval.id)).toBe(true);
    expect(approvals.pendingById(approval.id)).toBeNull();
    expect(await calls.callTool(app, { ...save, approvalId: approval.id })).toEqual({
      status: "denied",
      reason: "person_denied",
    });
    await vi.waitFor(async () => {
      const stored = await approvals.listForConversation("conv_gallery");
      expect(stored).toEqual([expect.objectContaining({ id: approval.id, status: "expired", decision: "deny" })]);
    });
    expect(await approvals.listPending()).toEqual([]);
    expect(calls.withdraw(app, approval.id)).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it("run a tool that changes things at once while Allow everything is on", async () => {
    const { captureSearch, apps, calls, fake, approvals, engine } = await setup();
    await engine.services.settings.write("allow_everything", { on: true, changedAt: new Date().toISOString() });
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    expect(await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" } })).toEqual({
      status: "ok",
      result: { content: [{ type: "text", text: "ran save_screen" }] },
    });
    expect(fake.calls).toEqual([{ tool: "save_screen", input: { id: "S-1" } }]);
    expect(await approvals.listPending()).toEqual([]);
  });

  it("refuse the call the person denied, and run at once what the person allowed for the session", async () => {
    const { captureSearch, apps, calls, fake, approvals } = await setup();
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    const denied = approvalOf(await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" } }));
    await approvals.decide(denied.id, "deny");
    expect(await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" }, approvalId: denied.id })).toEqual(
      {
        status: "denied",
        reason: "person_denied",
      },
    );
    const allowed = approvalOf(await calls.callTool(app, { name: "save_screen", arguments: { id: "S-1" } }));
    await approvals.decide(allowed.id, "allow_session");
    expect((await calls.callTool(app, { name: "save_screen", arguments: { id: "S-9" } })).status).toBe("ok");
    expect(fake.calls.map((call) => call.input)).toEqual([{ id: "S-9" }]);
  });
});

describe("mcp app routes", () => {
  it("hand the card its app with a signed page link, and serve the page only under that link and the declared policy", async () => {
    const { captureSearch, get, anonymous } = await setup();
    const ref = await captureSearch();
    const response = await get(`/api/mcp-apps/${ref?.id}?theme=dark`);
    expect(response.status).toBe(200);
    const detail = (await response.json()) as McpAppDetail;
    expect(detail).toMatchObject({ connectorName: "Gallery", tool: "search_screens", result: searchResult });
    expect(detail.previewUrl).toMatch(/^\/api\/mcp-app-preview\/.+theme=dark/);
    const page = await anonymous(detail.previewUrl);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<p>Screens</p>");
    expect(page.headers.get("content-security-policy")).toContain("sandbox allow-scripts allow-forms");
    expect(page.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect((await anonymous(detail.previewUrl.replace(/sig=[^&]+/, "sig=forged"))).status).toBe(403);
    expect((await anonymous(`/api/mcp-apps/${ref?.id}`)).status).toBe(401);
    expect((await get("/api/mcp-apps/mapp_missing")).status).toBe(404);
  });

  it("withdraw a pending request of the app through the route", async () => {
    const { captureSearch, apps, approvals, send } = await setup();
    const app = await apps.get((await captureSearch())?.id ?? "");
    if (!app) throw new Error("app_missing");
    const asked = await send(`/api/mcp-apps/${app.id}/tools/call`, "POST", {
      name: "save_screen",
      arguments: { id: "S-1" },
    });
    const approval = approvalOf((await asked.json()) as McpAppToolCallResult);
    const path = (appId: string, approvalId: string) => `/api/mcp-apps/${appId}/approvals/${approvalId}/withdraw`;
    expect(await (await send(path(app.id, "apr_missing"), "POST")).json()).toEqual({ withdrawn: false });
    expect((await send(path("mapp_missing", approval.id), "POST")).status).toBe(404);
    expect(approvals.pendingById(approval.id)).not.toBeNull();
    expect(await (await send(path(app.id, approval.id), "POST")).json()).toEqual({ withdrawn: true });
    expect(approvals.pendingById(approval.id)).toBeNull();
  });
});

describe("connector tools with apps", () => {
  it("hide from the model the tools only the app may call, and hand the turn the app of the call", async () => {
    const { connectors, fake, apps, approvals, capture } = await setup();
    const contributor = connectorContributor({
      store: connectors,
      manager: fake.manager as never,
      approvals,
      captureApp: capture,
    });
    const offered = await contributor("conv_gallery", { webSearch: false, research: false });
    const names = offered.tools.map((tool) => tool.definition.name);
    expect(names.some((name) => name.endsWith("search_screens"))).toBe(true);
    expect(names.some((name) => name.endsWith("save_screen"))).toBe(false);
    expect(names.some((name) => name.endsWith("delete_collection"))).toBe(true);
    const search = offered.tools.find((tool) => tool.definition.name.endsWith("search_screens"));
    const outcome = await search?.run(
      { query: "onboarding" },
      {
        conversationId: "conv_gallery",
        signal: new AbortController().signal,
      },
    );
    expect(outcome).toMatchObject({ output: "ran search_screens", isError: false });
    const app = outcome && "app" in outcome ? outcome.app : null;
    expect(app).toMatchObject({ connectorName: "Gallery", title: "Search screens" });
    expect((await apps.get(app?.id ?? ""))?.conversationId).toBe("conv_gallery");
    expect(parseTools((await connectors.get((await connectors.list())[0]?.id ?? "")) as ConnectorRow)).toHaveLength(4);
  });
});

describe("apps of connectors the company service calls", () => {
  const orders = {
    id: "address-0123456789abcdef",
    name: "Northwind Orders",
    url: "https://orders.northwind.example.com/mcp",
    catalogId: null,
    identity: "shared" as const,
    tools: { show_orders: "allowed" as const, mark_seen: "allowed" as const, refund_order: "ask" as const },
  };
  const live = (name: string, readOnly: boolean, writes: "allowed" | "ask" | "never", ui: ToolUi | null) => ({
    name,
    title: name === "show_orders" ? "Show orders" : null,
    description: `${name} in Northwind Orders.`,
    inputSchema: { type: "object" },
    readOnly,
    destructive: false,
    writes,
    ui,
  });
  const liveTools = [
    live("show_orders", true, "allowed", { resourceUri: "ui://orders/app.html", visibility: null }),
    live("mark_seen", true, "allowed", { resourceUri: null, visibility: ["app"] }),
    live("refund_order", false, "ask", { resourceUri: null, visibility: ["app", "model"] }),
    live("close_order", false, "never", null),
  ];

  async function companySetup() {
    current = await testEngine();
    const { db } = current.engine.database;
    const apps = new McpAppStore(db);
    const approvals = current.engine.services.approvals;
    const calls: { tool: string; args: Record<string, unknown> }[] = [];
    const reads: string[] = [];
    const gateway = {
      tools: async () => liveTools,
      call: async (_id: string, tool: string, args: Record<string, unknown>) => {
        calls.push({ tool, args });
        return {
          output: `ran ${tool}`,
          isError: false,
          result: { content: [{ type: "text", text: `ran ${tool}` }], structuredContent: { tool } },
        };
      },
      read: async (_id: string, uri: string) => {
        reads.push(uri);
        return [{ uri, mimeType: "text/html;profile=mcp-app", text: "<p>Orders</p>" }];
      },
    };
    const managed = new ManagedConnectorTools({
      gateway,
      approvals,
      captureApp: mcpAppCapture({ store: apps, log: () => undefined }),
    });
    const company = {
      listed: (id: string) => managed.listed(id),
      call: (id: string, tool: string, args: Record<string, unknown>, signal: AbortSignal) =>
        managed.call(id, tool, args, signal),
      read: (id: string, uri: string) => gateway.read(id, uri),
      companyRule: (tool: ManagedConnectorLiveTool) => managed.companyRule(tool),
    };
    const store = new ConnectorStore(db);
    const mcpCalls = new McpAppCalls({
      access: connectorAccess({ store, manager: fakeManager().manager, approvals }),
      store,
      manager: fakeManager().manager,
      approvals,
      company,
    });
    return { managed, apps, approvals, calls, reads, mcpCalls };
  }

  it("hide app-only tools from the model and keep the app of a call, read through the company service", async () => {
    const { managed, apps, reads } = await companySetup();
    const offered = await managed.handlers(
      {
        connectors: { managed: [orders], allowed: [], custom: "blocked" },
      } as never,
      new Set(),
    );
    const names = offered.tools.map((tool) => tool.definition.name);
    expect(names.some((name) => name.endsWith("show_orders"))).toBe(true);
    expect(names.some((name) => name.endsWith("mark_seen"))).toBe(false);
    const show = offered.tools.find((tool) => tool.definition.name.endsWith("show_orders"));
    const outcome = await show?.run({}, { conversationId: "conv_orders", signal: new AbortController().signal });
    const app = outcome && "app" in outcome ? outcome.app : null;
    expect(app).toMatchObject({ connectorName: "Northwind Orders", title: "Show orders" });
    expect(reads).toEqual(["ui://orders/app.html"]);
    const stored = await apps.document(app?.id ?? "");
    expect(stored?.app).toMatchObject({
      source: "company",
      connectorId: orders.id,
      result: { structuredContent: { tool: "show_orders" } },
    });
    expect(stored?.html).toBe("<p>Orders</p>");
  });

  it("let the app call only its connector's app tools, ask before a write the company asks about, and refuse what it never allows", async () => {
    const { managed, apps, calls, approvals, mcpCalls } = await companySetup();
    const offered = await managed.handlers(
      { connectors: { managed: [orders], allowed: [], custom: "blocked" } } as never,
      new Set(),
    );
    const show = offered.tools.find((tool) => tool.definition.name.endsWith("show_orders"));
    const outcome = await show?.run({}, { conversationId: "conv_orders", signal: new AbortController().signal });
    const app = await apps.get(outcome && "app" in outcome ? (outcome.app?.id ?? "") : "");
    if (!app) throw new Error("app_missing");
    calls.length = 0;
    expect(await mcpCalls.callTool(app, { name: "mark_seen", arguments: { number: "4417" } })).toMatchObject({
      status: "ok",
      result: { structuredContent: { tool: "mark_seen" } },
    });
    expect(await mcpCalls.callTool(app, { name: "close_order", arguments: {} })).toEqual({
      status: "denied",
      reason: "blocked",
    });
    expect(await mcpCalls.callTool(app, { name: "missing", arguments: {} })).toEqual({
      status: "denied",
      reason: "not_connected",
    });
    const approval = approvalOf(await mcpCalls.callTool(app, { name: "refund_order", arguments: { number: "4417" } }));
    expect(approval).toMatchObject({ conversationId: "conv_orders", source: "Northwind Orders", alwaysAllowed: false });
    await approvals.decide(approval.id, "allow_once");
    expect(
      (await mcpCalls.callTool(app, { name: "refund_order", arguments: { number: "4417" }, approvalId: approval.id }))
        .status,
    ).toBe("ok");
    expect(calls.map((call) => call.tool)).toEqual(["mark_seen", "refund_order"]);
    expect(await mcpCalls.readResource(app, "ui://orders/app.html")).toMatchObject({ status: "ok" });
  });

  it("refuse an app's read of anything but a ui:// address before it reaches the company service", async () => {
    const { managed, apps, reads, mcpCalls } = await companySetup();
    const offered = await managed.handlers(
      { connectors: { managed: [orders], allowed: [], custom: "blocked" } } as never,
      new Set(),
    );
    const show = offered.tools.find((tool) => tool.definition.name.endsWith("show_orders"));
    const outcome = await show?.run({}, { conversationId: "conv_orders", signal: new AbortController().signal });
    const app = await apps.get(outcome && "app" in outcome ? (outcome.app?.id ?? "") : "");
    if (!app) throw new Error("app_missing");
    reads.length = 0;
    const blocked = { status: "denied", reason: "blocked" };
    expect(await mcpCalls.readResource(app, "orders://4417")).toEqual(blocked);
    expect(await mcpCalls.readResource(app, "https://orders.northwind.example.com/4417")).toEqual(blocked);
    expect(await mcpCalls.readResource(app, "UI://orders/app.html")).toEqual(blocked);
    expect(reads).toEqual([]);
    expect(await mcpCalls.readResource(app, "ui://orders/app.html")).toMatchObject({ status: "ok" });
    expect(reads).toEqual(["ui://orders/app.html"]);
  });
});
