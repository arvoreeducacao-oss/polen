import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { generateKeyPairSync } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CompanyEventPage,
  ManagedCompanyConnector,
  maxPhoneWidgets,
  MyCompany,
  MyPhoneWidgets,
  PhoneWidget,
  type CompanyFeature,
} from "@polen/shared";
import { identityIssuerFor } from "./identity.ts";
import type { SealedWidget } from "./phone-widget-seal.ts";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";
import type { WidgetPhone, WidgetPhones } from "./widget-phones.ts";
import { minutesAfterFailure, minutesToNextRead, WidgetReader } from "./widget-reader.ts";

const orgs: TestOrg[] = [];
let server: Server;
let toolsUrl = "";
let fails = false;
let answers = JSON.stringify({ requests: [] as unknown[] });
const asked: unknown[] = [];
let token = "";

beforeAll(async () => {
  server = createServer(async (request, response) => {
    token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    const mcp = new McpServer({ name: "northwind-requests", version: "1.0.0" });
    mcp.registerTool(
      "list_requests",
      { description: "List the open requests.", inputSchema: {}, annotations: { readOnlyHint: true } },
      async (input) => {
        asked.push(input);
        return { content: [{ type: "text", text: fails ? "Busy." : answers }], isError: fails };
      },
    );
    mcp.registerTool(
      "close_request",
      { description: "Close a request.", inputSchema: {}, annotations: { destructiveHint: true } },
      async () => ({ content: [{ type: "text", text: "closed" }] }),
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

afterAll(() => server.close());

beforeEach(() => {
  fails = false;
  answers = JSON.stringify({ requests: [{ id: 7, title: "Broken printer" }] });
  asked.length = 0;
});

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const list = [{ type: "list", title: "{title}" }];
const recipe = {
  schemaVersion: 1,
  title: "Open requests",
  reading: { tool: "northwind__list_requests", input: {}, items: "requests" },
  faces: { small: [{ type: "number", value: "{#count}", label: "open" }], medium: list, large: list },
};

class FakePhones implements WidgetPhones {
  phones: WidgetPhone[] = [];
  kept: { widgetId: string; email: string; boxes: { key: string; box: SealedWidget }[] }[] = [];
  forgotten: string[] = [];
  down = false;

  add(who: string, options: Partial<WidgetPhone> = {}): void {
    const key = generateKeyPairSync("x25519").publicKey.export({ format: "jwk" }).x!;
    this.phones.push({ email: `${who}@${domain}`, key, platform: "ios", readAt: null, ...options });
  }

  async phonesOf(emails: readonly string[]): Promise<WidgetPhone[]> {
    if (this.down) throw new Error("down");
    return this.phones.filter((phone) => emails.includes(phone.email));
  }

  async keep(widgetId: string, email: string, boxes: { key: string; box: SealedWidget }[]): Promise<number> {
    if (this.down) throw new Error("down");
    this.kept.push({ widgetId, email, boxes });
    return boxes.length;
  }

  async forget(widgetId: string): Promise<void> {
    this.forgotten.push(widgetId);
  }
}

async function setup() {
  const phones = new FakePhones();
  const features = new Set([`iara@${domain}`, `caio@${domain}`]);
  const clock = { at: Date.now() + 60_000 };
  const flags = {
    enabledFor: async ({ email }: { email: string }): Promise<CompanyFeature[]> =>
      features.has(email) ? ["phone-widgets"] : [],
  };
  let kicks = 0;
  const org = await openTestOrg({
    people: ["iara", "caio", "davi"],
    fixedAdmins: ["davi"],
    featureFlags: flags,
    widgetPhones: phones,
    phoneApp: "Compass",
    onPhoneWidget: () => (kicks += 1),
  });
  orgs.push(org);
  for (const who of ["iara", "caio", "davi"]) await org.call(who, "GET", "/me");
  const connector = ManagedCompanyConnector.parse(
    (
      await org.call("davi", "POST", "/admin/managed-connectors", {
        source: "url",
        name: "Northwind",
        url: toolsUrl,
        audience: { everyone: true },
        identity: "polen",
      })
    ).json,
  );
  await org.call("iara", "GET", `/engine/managed-connectors/${connector.id}/tools`);
  const body = (changes: Record<string, unknown> = {}) => ({
    family: "wg_first",
    revision: "wg_first",
    connectorId: connector.id,
    tool: "list_requests",
    recipe,
    timeZone: "UTC",
    locale: "en",
    ...changes,
  });
  const put = (who: string, changes: Record<string, unknown> = {}) =>
    org.call(who, "POST", "/me/widgets", body(changes));
  const mine = async (who: string) => MyPhoneWidgets.parse((await org.call(who, "GET", "/me/widgets")).json);
  const reader = new WidgetReader({
    sql: org.database,
    calls: {
      sql: org.database,
      secretKey: org.secretKey,
      identity: identityIssuerFor({
        secretKey: org.secretKey,
        publicUrl: "https://polen.northwind.example.com",
        internalUrl: "http://org.test",
      }),
      lookup: async () => ["203.0.113.10"],
    },
    phones,
    featureFlags: flags,
    now: () => clock.at,
    log: () => undefined,
  });
  const later = (minutes: number) => (clock.at += minutes * 60_000);
  return { org, phones, features, connector, put, mine, reader, later, kicks: () => kicks };
}

function claimsOf(jwt: string): unknown {
  return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));
}

const idle = { read: 0, waiting: 0, failed: 0, stopped: 0 };

describe("the widgets a person puts on the phone", () => {
  it("keeps one per family, says which phones there are and takes it off", async () => {
    const { org, phones, put, mine, kicks } = await setup();
    phones.add("iara", { platform: "android" });
    const first = PhoneWidget.parse((await put("iara")).json);
    expect(first).toMatchObject({ title: "Open requests", state: "active", problem: null, readAt: null });
    const second = PhoneWidget.parse(
      (await put("iara", { revision: "wg_second", recipe: { ...recipe, title: "Requests" } })).json,
    );
    expect(second).toMatchObject({ id: first.id, revision: "wg_second", title: "Requests" });
    expect(kicks()).toBe(2);
    expect(await mine("iara")).toEqual({ widgets: [second], phones: ["android"], app: "Compass" });
    expect((await mine("caio")).widgets).toEqual([]);

    expect((await org.call("caio", "DELETE", `/me/widgets/${first.id}`)).status).toBe(404);
    expect((await org.call("iara", "DELETE", `/me/widgets/${first.id}`)).status).toBe(204);
    expect(phones.forgotten).toEqual([first.id]);
    expect((await mine("iara")).widgets).toEqual([]);

    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events")).json).events;
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(["phone_widget_kept", "phone_widget_removed"]),
    );
    expect(JSON.stringify(events)).not.toContain("Broken printer");
  });

  it("refuses a tool that changes things, an app out of reach, a person without the feature and one too many", async () => {
    const { put, features } = await setup();
    expect((await put("iara", { tool: "close_request" })).status).toBe(403);
    expect((await put("iara", { tool: "unknown_tool" })).status).toBe(403);
    expect((await put("iara", { connectorId: "address-none" })).status).toBe(404);
    expect((await put("davi")).status).toBe(403);
    for (let index = 0; index < maxPhoneWidgets; index += 1)
      expect((await put("iara", { family: `wg_family_${index}` })).status).toBe(200);
    const full = await put("iara", { family: "wg_family_more" });
    expect([full.status, full.json.error]).toEqual([409, "too_many_widgets"]);
    expect((await put("iara", { family: "wg_family_0", revision: "wg_changed" })).status).toBe(200);
    features.delete(`iara@${domain}`);
    expect((await put("iara")).status).toBe(403);
  });

  it("does not say there is no phone when the service is down", async () => {
    const { phones, mine } = await setup();
    phones.down = true;
    expect((await mine("iara")).phones).toBeNull();
  });
});

describe("a widget that reads by itself", () => {
  it("reads as the person, seals one box for each phone and comes back later", async () => {
    const { org, phones, put, mine, reader, later } = await setup();
    phones.add("iara");
    phones.add("iara", { platform: "android" });
    phones.add("caio");
    const widget = PhoneWidget.parse((await put("iara")).json);
    asked.length = 0;

    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
    expect(asked).toHaveLength(1);
    expect(phones.kept).toHaveLength(1);
    expect(phones.kept[0]).toMatchObject({ widgetId: widget.id, email: `iara@${domain}` });
    expect(phones.kept[0]?.boxes.map(({ key }) => key)).toEqual(phones.phones.slice(0, 2).map(({ key }) => key));
    expect(JSON.stringify(phones.kept)).not.toContain("Broken printer");
    expect((await mine("iara")).widgets[0]).toMatchObject({ problem: null, readAt: expect.any(String) });

    expect(await reader.readDue()).toEqual(idle);
    later(61);
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
    const stored = await org.database.query("SELECT * FROM org_phone_widgets");
    expect(JSON.stringify(stored.rows)).not.toContain("Broken printer");
  });

  it("reads nothing while no phone is there or the phone went quiet", async () => {
    const { phones, put, reader, later } = await setup();
    await put("iara");
    asked.length = 0;
    expect(await reader.readDue()).toEqual({ ...idle, waiting: 1 });
    phones.add("iara", { readAt: new Date(Date.now() - 4 * 86_400_000).toISOString() });
    later(6);
    expect(await reader.readDue()).toEqual({ ...idle, waiting: 1 });
    expect(asked).toEqual([]);
    phones.phones[0]!.readAt = new Date().toISOString();
    later(31);
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
  });

  it("says why it failed, waits longer each time and recovers", async () => {
    const { phones, put, mine, reader, later } = await setup();
    phones.add("iara");
    await put("iara");
    fails = true;
    expect(await reader.readDue()).toEqual({ ...idle, failed: 1 });
    expect((await mine("iara")).widgets[0]).toMatchObject({ state: "active", problem: "unavailable" });
    fails = false;
    answers = "not a list";
    later(16);
    expect(await reader.readDue()).toEqual({ ...idle, failed: 1 });
    expect((await mine("iara")).widgets[0]).toMatchObject({ state: "active", problem: "changed" });
    later(16);
    expect(await reader.readDue()).toEqual(idle);
    answers = JSON.stringify({ requests: [] });
    later(16);
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
    expect((await mine("iara")).widgets[0]).toMatchObject({ state: "active", problem: null });
  });

  it("stops when the person loses the app, tells the phone and starts again when they put it back", async () => {
    const { org, phones, connector, put, mine, reader, later } = await setup();
    phones.add("iara");
    await put("iara");
    const reach = (everyone: boolean) =>
      org.call("davi", "PATCH", `/admin/managed-connectors/${connector.id}`, {
        audience: everyone ? { everyone } : { everyone, groupIds: [] },
      });
    expect((await reach(false)).status).toBe(200);
    asked.length = 0;
    expect(await reader.readDue()).toEqual({ ...idle, stopped: 1 });
    expect(asked).toEqual([]);
    expect(phones.kept).toHaveLength(1);
    expect((await mine("iara")).widgets[0]).toMatchObject({ state: "stopped", problem: "no_access" });
    later(600);
    expect(await reader.readDue()).toEqual(idle);
    await reach(true);
    await put("iara");
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
  });

  it("reads an app each person signs in to at the address the company set for widgets", async () => {
    const { org, phones, put, mine, reader, later } = await setup();
    phones.add("iara");
    const url = "https://requests.northwind.example.com/mcp";
    const added = await org.call("davi", "POST", "/admin/managed-connectors", {
      source: "url",
      name: "Northwind Requests",
      url,
      audience: { everyone: true },
      identity: "person",
    });
    const { id } = ManagedCompanyConnector.parse(added.json);
    const feeds = async () => {
      const { connectors } = MyCompany.parse((await org.call("iara", "GET", "/me")).json);
      return connectors.managed?.find((entry) => entry.id === id)?.feedsWidgets ?? false;
    };
    expect(await feeds()).toBe(false);
    expect((await put("iara", { connectorId: id })).status).toBe(404);

    const set = await org.call("davi", "PATCH", `/admin/managed-connectors/${id}`, { widgetUrl: toolsUrl });
    expect(set.json).toMatchObject({ identity: "person", url, widgetUrl: toolsUrl, tools: null });
    expect(await feeds()).toBe(true);
    const reads = (tool: string) => org.call("iara", "GET", `/engine/managed-connectors/${id}/widget-tools/${tool}`);
    expect((await reads("list_requests")).json).toEqual({ reads: true });
    expect((await reads("close_request")).json).toEqual({ reads: false });
    expect((await put("iara", { connectorId: id, tool: "close_request" })).status).toBe(403);
    expect((await put("iara", { connectorId: id })).status).toBe(200);
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
    expect(claimsOf(token)).toMatchObject({ aud: url, email: `iara@${domain}` });
    expect((await org.call("iara", "GET", `/engine/managed-connectors/${id}/tools`)).status).toBe(404);

    await org.call("davi", "PATCH", `/admin/managed-connectors/${id}`, { widgetUrl: null });
    expect(await feeds()).toBe(false);
    later(61);
    expect(await reader.readDue()).toEqual({ ...idle, stopped: 1 });
    expect((await mine("iara")).widgets[0]).toMatchObject({ state: "stopped", problem: "no_access" });
  });

  it("takes an address for widgets only where each person signs in", async () => {
    const { org, connector } = await setup();
    const change = (id: string, widgetUrl: string) =>
      org.call("davi", "PATCH", `/admin/managed-connectors/${id}`, { widgetUrl });
    expect((await change(connector.id, toolsUrl)).status).toBe(400);
    const added = await org.call("davi", "POST", "/admin/managed-connectors", {
      source: "url",
      name: "Northwind Requests",
      url: "https://requests.northwind.example.com/mcp",
      audience: { everyone: true },
      identity: "person",
    });
    const { id } = ManagedCompanyConnector.parse(added.json);
    expect((await change(id, "http://requests.northwind.example.com/mcp")).status).toBe(400);
    expect((await change(id, "http://169.254.169.254/mcp")).status).toBe(400);
    expect((await change(id, "http://requests.northwind.svc:3000/mcp")).status).toBe(200);
  });

  it("keeps the turn of the new version when the old one finishes late", async () => {
    const { org, phones, put, mine, reader } = await setup();
    phones.add("iara");
    await put("iara");
    const keep = phones.keep.bind(phones);
    phones.keep = async (...args) => {
      phones.keep = keep;
      await put("iara", { revision: "wg_second" });
      return keep(...args);
    };
    await reader.readDue();
    expect((await mine("iara")).widgets[0]).toMatchObject({ revision: "wg_second", readAt: null });
    const due = await org.database.query("SELECT 1 FROM org_phone_widgets WHERE next_read_at <= now()");
    expect(due.rows).toHaveLength(1);
  });

  it("reads the new version at once when the old one still reached the phone", async () => {
    const { phones, put, mine, reader } = await setup();
    phones.add("iara");
    await put("iara");
    const keep = phones.keep.bind(phones);
    phones.keep = async (...args) => {
      phones.keep = keep;
      await put("iara", { revision: "wg_second" });
      expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
      return keep(...args);
    };
    await reader.readDue();
    expect(phones.kept).toHaveLength(2);
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
    expect(phones.kept).toHaveLength(3);
    expect((await mine("iara")).widgets[0]).toMatchObject({ revision: "wg_second", state: "active" });
  });

  it("sends nothing from a version the person already replaced", async () => {
    const { phones, put, reader } = await setup();
    phones.add("iara");
    await put("iara");
    const phonesOf = phones.phonesOf.bind(phones);
    phones.phonesOf = async (emails) => {
      phones.phonesOf = phonesOf;
      const found = await phonesOf(emails);
      await put("iara", { revision: "wg_second" });
      return found;
    };
    await reader.readDue();
    expect(phones.kept).toEqual([]);
    expect(await reader.readDue()).toEqual({ ...idle, read: 1 });
    expect(phones.kept).toHaveLength(1);
  });

  it("leaves no box behind when the person takes the widget off during a reading", async () => {
    const { org, phones, put, reader } = await setup();
    phones.add("iara");
    const widget = PhoneWidget.parse((await put("iara")).json);
    const keep = phones.keep.bind(phones);
    phones.keep = async (...args) => {
      await org.call("iara", "DELETE", `/me/widgets/${widget.id}`);
      return keep(...args);
    };
    await reader.readDue();
    expect(phones.forgotten).toEqual([widget.id, widget.id]);
  });
});

describe("how often a widget reads", () => {
  it("rests at night in the person's own time", () => {
    const at = (iso: string, timeZone: string) => minutesToNextRead({ now: Date.parse(iso), timeZone, locale: "en" });
    expect(at("2026-12-29T15:00:00Z", "UTC")).toBe(15);
    expect(at("2026-12-29T23:30:00Z", "UTC")).toBe(60);
    expect(at("2026-12-29T23:30:00Z", "America/Sao_Paulo")).toBe(15);
    expect(at("2026-12-29T08:30:00Z", "America/Sao_Paulo")).toBe(60);
  });

  it("waits longer after each failure, up to two hours", () => {
    expect([1, 2, 3, 4, 9].map(minutesAfterFailure)).toEqual([15, 30, 60, 120, 120]);
  });
});
