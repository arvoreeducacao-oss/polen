import { describe, expect, it } from "vitest";
import type { ManagedCompanyConnector } from "@polen/shared";
import {
  agentToolWrites,
  allowedSendersFrom,
  channelLabel,
  isHttpApi,
  placesOf,
  sinceText,
  webhookDelivered,
  agentTabOf,
  agentTabParam,
  agentTone,
  agentsLookedAfterBy,
  capDollarsText,
  capMicrosFrom,
  canChooseToolWrites,
  companyRuleFor,
  connectorsOf,
  connectorsToAdd,
  isAgentSlug,
  memberInitials,
  memberName,
  ownerOf,
  slugFromName,
  sortedMembers,
  spentShare,
  toolTally,
  type AgentView,
} from "./model.ts";

function agent(overrides: Partial<AgentView> = {}): AgentView {
  return {
    id: "agt-tech-requests",
    slug: "tech-requests",
    name: "Tech requests",
    description: "",
    instructions: "",
    status: "active",
    dailyCapMicros: 20_000_000,
    email: "tech-requests@agents.northwind.example.com",
    members: [
      { email: "helena.prado@northwind.example.com", role: "editor", name: null },
      { email: "davi.rocha@northwind.example.com", role: "owner", name: null },
      { email: "caio.mendes@northwind.example.com", role: "operator", name: null },
    ],
    groups: [],
    skills: [],
    policy: { browser: true, commands: true, reads: "allowed", writes: "allowed" },
    connectionId: null,
    modelId: null,
    myRole: null,
    todaySpendMicros: 5_000_000,
    places: { slackChannels: [], api: { keys: 0 }, webhook: null, whatsapp: null },
    createdAt: "2026-11-20T13:00:00.000Z",
    updatedAt: "2026-11-20T13:00:00.000Z",
    ...overrides,
  };
}

function connector(overrides: Partial<ManagedCompanyConnector> = {}): ManagedCompanyConnector {
  return {
    id: "address-northwind-hub",
    name: "Northwind Hub",
    url: "http://hub.northwind.svc:8080/mcp",
    catalogId: null,
    identity: "polen",
    audienceClaim: null,
    audience: { everyone: true },
    agentIds: ["agt-tech-requests"],
    hasSecret: false,
    tools: [
      { name: "search_customers", title: "Search customers", readOnly: true, destructive: false },
      { name: "create_ticket", title: "Create a ticket", readOnly: false, destructive: false },
      { name: "refund_invoice", title: "Refund an invoice", readOnly: false, destructive: true },
      { name: "close_ticket", title: "Close a ticket", readOnly: false, destructive: false },
      { name: "export_customers", title: "Export customers", readOnly: true, destructive: false },
    ],
    toolRules: { create_ticket: "ask", close_ticket: "allowed" },
    toolKinds: { search_customers: "read", create_ticket: "write", refund_invoice: "write", close_ticket: "write" },
    pendingTools: [{ name: "export_customers", title: null, readOnly: true, destructive: false, reviewed: null }],
    toolsListedAt: "2026-11-20T13:00:00.000Z",
    addedAt: "2026-11-20T13:00:00.000Z",
    ...overrides,
  };
}

describe("agent tabs", () => {
  it("reads the tab from the address and writes it back", () => {
    expect(agentTabOf(null)).toBe("all");
    expect(agentTabOf("mine")).toBe("mine");
    expect(agentTabOf("my-requests")).toBe("all");
    expect(agentTabOf("anything")).toBe("all");
    expect(agentTabParam("all")).toBeNull();
    expect(agentTabParam("mine")).toBe("mine");
  });
});

describe("members", () => {
  it("uses the given name, or makes one from the email", () => {
    expect(memberName({ email: "davi.rocha@northwind.example.com", name: "Davi R." })).toBe("Davi R.");
    expect(memberName({ email: "davi.rocha@northwind.example.com" })).toBe("Davi Rocha");
    expect(memberName({ email: "lia_moreno-silva@northwind.example.com", name: " " })).toBe("Lia Moreno Silva");
    expect(memberInitials({ email: "davi.rocha@northwind.example.com" })).toBe("DR");
    expect(memberInitials({ email: "iara@northwind.example.com" })).toBe("I");
  });

  it("finds the owner and lists the owner first", () => {
    expect(ownerOf(agent())?.email).toBe("davi.rocha@northwind.example.com");
    expect(ownerOf(agent({ members: [] }))).toBeNull();
    expect(sortedMembers(agent()).map((member) => member.role)).toEqual(["owner", "editor", "operator"]);
  });

  it("lists the agents a person is on, whatever the case of the email", () => {
    const agents = [agent(), agent({ id: "agt-logistics", slug: "logistics", members: [] })];
    expect(agentsLookedAfterBy(agents, "Caio.Mendes@northwind.example.com").map((item) => item.slug)).toEqual([
      "tech-requests",
    ]);
    expect(agentsLookedAfterBy(agents, null)).toEqual([]);
  });
});

describe("slugs", () => {
  it("turns a name into an address the service accepts", () => {
    expect(slugFromName("Pedidos de Tecnologia")).toBe("pedidos-de-tecnologia");
    expect(slugFromName("  Comunicação & Marca!  ")).toBe("comunicacao-marca");
    expect(slugFromName("a".repeat(50))).toHaveLength(40);
    expect(isAgentSlug(slugFromName("Logística"))).toBe(true);
    expect(isAgentSlug("-bad")).toBe(false);
    expect(isAgentSlug("Bad")).toBe(false);
    expect(isAgentSlug("")).toBe(false);
  });

  it("gives each agent a stable tone", () => {
    expect(agentTone("tech-requests")).toBe(agentTone("tech-requests"));
  });
});

describe("connectors", () => {
  it("splits the company connectors into the agent's and the ones it can still get", () => {
    const linked = connector();
    const shared = connector({ id: "hubspot", identity: "shared", agentIds: [] });
    const personal = connector({ id: "linear", identity: "person", agentIds: ["agt-tech-requests"] });
    const all = [linked, shared, personal];
    expect(connectorsOf(agent(), all).map((item) => item.id)).toEqual(["address-northwind-hub"]);
    expect(connectorsToAdd(agent(), all).map((item) => item.id)).toEqual(["hubspot"]);
  });

  it("counts tools by what the agent may do, never looser than the agent's rules", () => {
    const alone = agent().policy;
    expect(toolTally([connector()], alone)).toEqual({ total: 5, on: 3, pending: 1, allowed: 3, never: 1 });
    expect(toolTally([connector()], { browser: true, commands: true, reads: "never", writes: "never" })).toEqual({
      total: 5,
      on: 0,
      pending: 1,
      allowed: 0,
      never: 4,
    });
    expect(toolTally([connector({ tools: null })], alone)).toEqual({
      total: 0,
      on: 0,
      pending: 0,
      allowed: 0,
      never: 0,
    });
  });
});

describe("agent rules on a tool", () => {
  const hub = connector();
  const tool = (name: string) => hub.tools?.find((item) => item.name === name) ?? hub.tools![0]!;
  const alone = { browser: true, commands: true, reads: "allowed", writes: "allowed" } as const;
  const writesNever = { browser: true, commands: true, reads: "allowed", writes: "never" } as const;
  const readsNever = { browser: true, commands: true, reads: "never", writes: "allowed" } as const;

  it("is only allowed or never, and a company ask counts as allowed", () => {
    expect(agentToolWrites(hub, tool("close_ticket"), alone)).toBe("allowed");
    expect(agentToolWrites(hub, tool("create_ticket"), alone)).toBe("allowed");
    expect(agentToolWrites(hub, tool("refund_invoice"), alone)).toBe("never");
    expect(agentToolWrites(hub, tool("close_ticket"), writesNever)).toBe("never");
    expect(agentToolWrites(hub, tool("search_customers"), alone)).toBe("allowed");
    expect(agentToolWrites(hub, tool("search_customers"), readsNever)).toBe("never");
    expect(agentToolWrites(hub, tool("search_customers"), writesNever)).toBe("allowed");
    expect(agentToolWrites(hub, tool("export_customers"), alone)).toBe("never");
  });

  it("lets only a tool that writes be set, and allowed only when the agent may write", () => {
    expect(canChooseToolWrites(hub, tool("create_ticket"), alone, "allowed")).toBe(true);
    expect(canChooseToolWrites(hub, tool("create_ticket"), alone, "never")).toBe(true);
    expect(canChooseToolWrites(hub, tool("create_ticket"), writesNever, "allowed")).toBe(false);
    expect(canChooseToolWrites(hub, tool("create_ticket"), writesNever, "never")).toBe(true);
    expect(canChooseToolWrites(hub, tool("search_customers"), alone, "allowed")).toBe(false);
  });

  it("maps the agent's choice to the company rule people share", () => {
    expect(companyRuleFor(hub, tool("create_ticket"), "allowed")).toBe("ask");
    expect(companyRuleFor(hub, tool("close_ticket"), "allowed")).toBe("allowed");
    expect(companyRuleFor(hub, tool("refund_invoice"), "allowed")).toBe("ask");
    expect(companyRuleFor(hub, tool("close_ticket"), "never")).toBe("never");
  });
});

describe("daily cap", () => {
  it("reads dollars typed by the person", () => {
    expect(capMicrosFrom("20")).toBe(20_000_000);
    expect(capMicrosFrom("2,5")).toBe(2_500_000);
    expect(capMicrosFrom("")).toBeNull();
    expect(capMicrosFrom("-1")).toBeNull();
    expect(capMicrosFrom("ten")).toBeNull();
    expect(capMicrosFrom("10001")).toBeNull();
    expect(capDollarsText(20_000_000)).toBe("20");
    expect(capDollarsText(2_500_000)).toBe("2.50");
  });

  it("measures how much of today's limit is spent", () => {
    expect(spentShare(agent())).toBe(0.25);
    expect(spentShare(agent({ todaySpendMicros: 50_000_000 }))).toBe(1);
    expect(spentShare(agent({ dailyCapMicros: 0, todaySpendMicros: 0 }))).toBe(0);
  });
});

describe("where an agent answers", () => {
  it("lists the enabled Slack channels, then WhatsApp, then the API", () => {
    const places = agent({
      places: {
        slackChannels: [
          { channelId: "C0ITHELP1", name: "it-help", mode: "all", enabled: true },
          { channelId: "C0QUIET01", name: "quiet", mode: "mention", enabled: false },
          { channelId: "C0NONAME1", name: null, mode: "mention", enabled: true },
        ],
        api: { keys: 2 },
        webhook: null,
        whatsapp: {
          displayPhone: "+1 555 0100",
          enabled: true,
          anyone: false,
          allowedSenders: 3,
          lastInboundAt: null,
          lastError: null,
        },
      },
    });
    expect(placesOf(places)).toEqual([
      { kind: "slack", id: "C0ITHELP1", label: "#it-help" },
      { kind: "slack", id: "C0NONAME1", label: "#C0NONAME1" },
      { kind: "whatsapp", id: "whatsapp" },
      { kind: "api", id: "api" },
    ]);
  });

  it("is empty for an agent with no place, and skips a WhatsApp that is off or an API with no key", () => {
    expect(placesOf(agent())).toEqual([]);
    const off = agent({
      places: {
        slackChannels: [],
        api: { keys: 0 },
        webhook: null,
        whatsapp: {
          displayPhone: "+1 555 0100",
          enabled: false,
          anyone: true,
          allowedSenders: 0,
          lastInboundAt: null,
          lastError: null,
        },
      },
    });
    expect(placesOf(off)).toEqual([]);
  });

  it("names a channel by its name, or by its id when the name is not known", () => {
    expect(channelLabel({ channelId: "C0ITHELP1", name: "it-help" })).toBe("#it-help");
    expect(channelLabel({ channelId: "C0ITHELP1", name: null })).toBe("#C0ITHELP1");
  });

  it("calls a webhook delivered only for a 2xx status", () => {
    expect(webhookDelivered("200")).toBe(true);
    expect(webhookDelivered("204")).toBe(true);
    expect(webhookDelivered("500")).toBe(false);
    expect(webhookDelivered("timeout")).toBe(false);
    expect(webhookDelivered(null)).toBe(false);
  });

  it("reads the allowed numbers typed in one box, without repeats", () => {
    expect(allowedSendersFrom("+15550100, +15550101\n+15550100;  +15550102")).toEqual([
      "+15550100",
      "+15550101",
      "+15550102",
    ]);
    expect(allowedSendersFrom("  ")).toEqual([]);
  });
});

describe("time since", () => {
  const now = new Date("2026-12-05T12:00:00.000Z").getTime();

  it("uses the largest unit that fits", () => {
    expect(sinceText("2026-12-05T11:18:00.000Z", now, "en", "just now")).toBe("42 min. ago");
    expect(sinceText("2026-12-05T09:00:00.000Z", now, "en", "just now")).toBe("3 hr. ago");
    expect(sinceText("2026-12-03T12:00:00.000Z", now, "en", "just now")).toBe("2 days ago");
  });

  it("says just now under a minute, even for a time in the future", () => {
    expect(sinceText("2026-12-05T11:59:40.000Z", now, "en", "just now")).toBe("just now");
    expect(sinceText("2026-12-05T12:05:00.000Z", now, "en", "just now")).toBe("just now");
  });
});

describe("outside API connectors", () => {
  it("tells the ones made from an HTTP API from the ones that speak MCP", () => {
    expect(isHttpApi(connector({ kind: "http_api" }))).toBe(true);
    expect(isHttpApi(connector({ kind: "mcp" }))).toBe(false);
    expect(isHttpApi(connector())).toBe(false);
  });
});
