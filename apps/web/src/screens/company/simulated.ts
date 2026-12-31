import {
  connectorCatalog,
  defaultCompanyPolicies,
  defaultEmailNotificationChoices,
  type CompanyAuditEvent,
  type CompanyChatEntry,
  type CompanyConnection,
  type CompanyConnector,
  type CompanyConnectorRequest,
  type CompanyConnectors,
  type CompanyDevice,
  type CompanyGroup,
  type CompanyModelKind,
  type CompanyModelPrice,
  type CompanyModelRule,
  type CompanyPersonRow,
  type CompanyPolicies,
  type CompanySkill,
  type CreatedSkillPublishKey,
  type CompanySlackApp,
  type CompanySpendLimit,
  type CompanyTaskModels,
  type CompanyUsage,
  type HttpApiConfig,
  type HttpApiOperation,
  type ManagedCompanyConnector,
  type ManagedConnectorOAuthClientInput,
  type ManagedConnectorPendingTool,
  type ManagedConnectorTool,
  type ManagedConnectorToolKind,
  type MyCompany,
  type MyEmailNotifications,
  type SkillPublishKey,
} from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import type { CompanyApi } from "./api.ts";
import { audienceReachesAnyone } from "./prices.ts";
import { brand } from "@polen/shared/brand";

export const simulatedScenarios = ["normal", "empty", "setup", "gateway", "slow", "error", "member", "none"] as const;
export type SimulatedScenario = (typeof simulatedScenarios)[number];

function scenario(): SimulatedScenario {
  if (typeof window === "undefined") return "normal";
  const value = new URLSearchParams(window.location.search).get("simulate");
  return simulatedScenarios.find((item) => item === value) ?? "normal";
}

const dollars = (value: number) => Math.round(value * 1_000_000);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

export function settle<T>(value: () => T): Promise<T> {
  const current = scenario();
  if (current === "slow") return new Promise(() => undefined);
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (current === "error") {
        reject(new ApiError(503, "unavailable"));
        return;
      }
      try {
        resolve(value());
      } catch (error) {
        reject(error instanceof Error ? error : new ApiError(500, "unknown"));
      }
    }, 260);
  });
}

const missing = () => new ApiError(404, "not_found");

let groups: CompanyGroup[] = [
  { id: "grp-engineering", name: "Engineering", members: 46, monthSpendMicros: dollars(3310) },
  { id: "grp-sales00", name: "Sales", members: 38, monthSpendMicros: dollars(690) },
  { id: "grp-success", name: "Customer Success", members: 31, monthSpendMicros: dollars(640) },
  { id: "grp-product", name: "Product", members: 18, monthSpendMicros: dollars(320) },
  { id: "grp-leaders", name: "Leadership", members: 9, monthSpendMicros: dollars(410) },
];

const groupRef = (groupId: string) => ({
  id: groupId,
  name: groups.find((item) => item.id === groupId)?.name ?? groupId,
});

function person(idValue: string, name: string, groupIds: string[], extra: Partial<CompanyPersonRow>): CompanyPersonRow {
  return {
    id: idValue,
    name,
    email: `${name.toLowerCase().replace(/\s+/g, ".")}@northwind.example.com`,
    groups: groupIds.map(groupRef),
    role: "member",
    fixedAdmin: false,
    access: "active",
    monthSpendMicros: 0,
    limitShare: null,
    lastActiveAt: hoursAgo(2),
    manager: null,
    ...extra,
  };
}

let people: CompanyPersonRow[] = [
  person("per-iara00", "Iara Teles", ["grp-product", "grp-leaders"], {
    role: "admin",
    fixedAdmin: true,
    monthSpendMicros: dollars(38.4),
    limitShare: 0.26,
    lastActiveAt: hoursAgo(0),
  }),
  person("per-davi00", "Davi Rocha", ["grp-engineering"], {
    role: "admin",
    manager: { id: "per-iara00", name: "Iara Teles" },
    monthSpendMicros: dollars(212),
    limitShare: 0.71,
    lastActiveAt: hoursAgo(3),
  }),
  person("per-lia000", "Lia Moreno", ["grp-success"], {
    manager: { id: "per-iara00", name: "Iara Teles" },
    monthSpendMicros: dollars(55.2),
    limitShare: 0.92,
    lastActiveAt: hoursAgo(5),
  }),
  person("per-bruno0", "Bruno Sato", ["grp-sales00"], { monthSpendMicros: dollars(12), limitShare: 0.2 }),
  person("per-helena", "Helena Prado", ["grp-engineering"], {
    manager: { id: "per-davi00", name: "Davi Rocha" },
    monthSpendMicros: dollars(96),
    limitShare: 0.32,
    lastActiveAt: hoursAgo(26),
  }),
  person("per-caio00", "Caio Mendes", ["grp-sales00"], {
    lastActiveAt: null,
    manager: { id: "per-davi00", name: "Davi Rocha" },
  }),
  person("per-rita00", "Rita Faria", [], {
    access: "removed",
    monthSpendMicros: dollars(4),
    lastActiveAt: hoursAgo(24 * 9),
  }),
];

function managesAbove(personId: string, candidateId: string): boolean {
  const seen = new Set<string>();
  let current = people.find((item) => item.id === candidateId)?.manager?.id ?? null;
  while (current !== null && !seen.has(current)) {
    if (current === personId) return true;
    seen.add(current);
    current = people.find((item) => item.id === current)?.manager?.id ?? null;
  }
  return false;
}

const davi = { id: "per-davi00", name: "Davi Rocha" };

let connections: CompanyConnection[] = [
  {
    id: "con-anthropic",
    provider: "anthropic",
    label: "Anthropic",
    baseUrl: null,
    addedAt: "2026-11-03T13:10:00.000Z",
    addedBy: davi,
    keyReplacedAt: null,
    audience: { everyone: true },
    models: [
      { id: "claude-opus-5-5", label: "Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Haiku 5.5" },
    ],
    monthSpendMicros: dollars(3720),
    status: "working",
    failure: null,
  },
  {
    id: "con-openai00",
    provider: "openai",
    label: "OpenAI",
    baseUrl: null,
    addedAt: "2026-11-03T13:14:00.000Z",
    addedBy: davi,
    keyReplacedAt: null,
    audience: { everyone: true },
    models: [{ id: "gpt-5.5", label: "GPT-5.5" }],
    monthSpendMicros: dollars(1480),
    status: "working",
    failure: null,
  },
  {
    id: "con-google00",
    provider: "google",
    label: "Google",
    baseUrl: null,
    addedAt: "2026-11-12T16:40:00.000Z",
    addedBy: { id: "per-iara00", name: "Iara Teles" },
    keyReplacedAt: null,
    audience: { everyone: false, groupIds: ["grp-engineering", "grp-product"] },
    models: [{ id: "gemini-3-pro", label: "Gemini 3 Pro" }],
    monthSpendMicros: dollars(500),
    status: "working",
    failure: null,
  },
  {
    id: "con-openrouter",
    provider: "openrouter",
    label: "OpenRouter",
    baseUrl: null,
    addedAt: "2026-11-18T09:05:00.000Z",
    addedBy: davi,
    keyReplacedAt: null,
    audience: { everyone: false, groupIds: ["grp-engineering"] },
    models: [{ id: "meta-llama/llama-4-70b", label: "Llama 4 70B" }],
    monthSpendMicros: 0,
    status: "failing",
    failure: { reason: "key_refused", at: hoursAgo(20) },
  },
];

function perMillion(input: number, output: number): CompanyModelPrice {
  return {
    inputMicrosPerMillion: Math.round(input * 1_000_000),
    outputMicrosPerMillion: Math.round(output * 1_000_000),
  };
}

function modelRow(
  connectionId: string,
  modelId: string,
  label: string,
  costly: boolean,
  audience: CompanyModelRule["audience"],
  price: CompanyModelPrice | null,
  knownPrice: CompanyModelPrice | null = price,
): CompanyModelRule {
  const connection = connections.find((item) => item.id === connectionId);
  return {
    key: `model:${connectionId}:${modelId}`,
    kind: "model",
    provider: connection?.provider ?? null,
    connectionId,
    modelId,
    label,
    costly,
    audience,
    price,
    knownPrice,
  };
}

const gatewayListing: [string, string, number | null, number | null, CompanyModelKind, boolean][] = [
  ["anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", 2, 10, "chat", false],
  ["anthropic/claude-haiku-5.5", "Claude Haiku 5.5", 0.1, 0.5, "chat", true],
  ["anthropic/claude-opus-5", "Claude Opus 5", 5, 25, "chat", false],
  ["anthropic/claude-haiku-5.5-batch", "Claude Haiku 5.5 Batch", 0.05, 0.25, "batch", false],
  ["openai/gpt-5.5", "GPT-5.5", 5, 30, "chat", true],
  ["openai/gpt-5.5-mini", "GPT-5.5 mini", 0.25, 2, "chat", false],
  ["openai/text-embedding-3-large", "Text Embedding 3 Large", 0.13, 0, "embedding", false],
  ["google/gemini-3-pro", "Gemini 3 Pro", 2, 12, "chat", true],
  ["google/gemini-3-flash", "Gemini 3 Flash", 0.5, 3, "chat", false],
  ["google/imagen-4", "Imagen 4", null, null, "image", false],
  ["alibaba/qwen3.5-plus", "Qwen 3.5 Plus", 0.4, 2.4, "chat", true],
  ["alibaba/qwen3-embedding-4b", "Qwen3 Embedding 4B", 0.02, 0, "embedding", false],
  ["deepseek/deepseek-v3.2", "DeepSeek V3.2", 0.27, 0.4, "chat", false],
  ["meta/llama-4-maverick", "Llama 4 Maverick", 0.15, 0.6, "chat", false],
  ["mistral/mistral-large-3", "Mistral Large 3", 0.5, 1.5, "chat", false],
  ["moonshotai/kimi-k2", "Kimi K2", 0.6, 2.5, "chat", false],
];

const gatewayRules: CompanyModelRule[] = gatewayListing.map(
  ([modelId, label, input, output, modelKind, tiered]): CompanyModelRule => {
    const price = input === null || output === null ? null : perMillion(input, output);
    return {
      key: `model:con-gateway:${modelId}`,
      kind: "model",
      provider: "vercel",
      connectionId: "con-gateway",
      modelId,
      label,
      costly: false,
      audience: { everyone: false, groupIds: [] },
      price,
      knownPrice: price,
      modelKind,
      owner: modelId.slice(0, modelId.indexOf("/")),
      tiered,
    };
  },
);

const nobody = { everyone: false, groupIds: [] };

const modelRules: CompanyModelRule[] = [
  modelRow(
    "con-anthropic",
    "claude-opus-5-5",
    "Opus 5.5",
    true,
    { everyone: false, groupIds: ["grp-engineering", "grp-leaders"] },
    perMillion(5, 25),
  ),
  modelRow("con-anthropic", "claude-sonnet-5-5", "Sonnet 5.5", false, { everyone: true }, perMillion(3, 15)),
  modelRow("con-anthropic", "claude-haiku-5-5", "Haiku 5.5", false, { everyone: true }, perMillion(1, 5)),
  modelRow("con-openai00", "gpt-5.5", "GPT-5.5", false, { everyone: true }, perMillion(1.1, 9), perMillion(1.25, 10)),
  modelRow(
    "con-google00",
    "gemini-3-pro",
    "Gemini 3 Pro",
    false,
    { everyone: false, groupIds: ["grp-engineering"] },
    perMillion(2, 12),
  ),
  modelRow("con-google00", "gemini-3-flash", "Gemini 3 Flash", false, nobody, perMillion(0.5, 3)),
  modelRow("con-openrouter", "meta-llama/llama-4-70b", "Llama 4 70B", false, nobody, null),
  {
    key: "engine:claude_code",
    kind: "engine",
    provider: null,
    connectionId: null,
    modelId: null,
    label: "Claude Code",
    costly: false,
    audience: { everyone: false, groupIds: ["grp-engineering"] },
    price: null,
    knownPrice: null,
  },
  {
    key: "engine:codex",
    kind: "engine",
    provider: null,
    connectionId: null,
    modelId: null,
    label: "Codex",
    costly: false,
    audience: { everyone: false, groupIds: ["grp-engineering"] },
    price: null,
    knownPrice: null,
  },
];

const aiTasks: CompanyTaskModels = {};

let limits: CompanySpendLimit[] = [
  {
    subject: { kind: "default" },
    name: null,
    perPersonMicros: dollars(60),
    totalMicros: null,
    monthSpendMicros: dollars(1980),
  },
  {
    subject: { kind: "group", id: "grp-engineering" },
    name: "Engineering",
    perPersonMicros: dollars(300),
    totalMicros: dollars(4000),
    monthSpendMicros: dollars(3310),
  },
  {
    subject: { kind: "group", id: "grp-leaders" },
    name: "Leadership",
    perPersonMicros: dollars(150),
    totalMicros: null,
    monthSpendMicros: dollars(410),
  },
];

function usage(month: string): CompanyUsage {
  const [year, index] = month.split("-").map(Number);
  const days = Array.from({ length: 25 }, (_, day) => {
    const date = new Date(Date.UTC(year ?? 2026, (index ?? 1) - 1, day + 1));
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    return {
      day: date.toISOString().slice(0, 10),
      spentMicros: dollars((weekend ? 30 : 180 + day * 6) + ((day * 37) % 50)),
    };
  });
  return {
    month,
    spentMicros: dollars(5700),
    limitsMicros: dollars(9000),
    reach: { using: 168, total: 214 },
    topModel: { label: "Sonnet 5.5", provider: "anthropic", share: 0.42 },
    nearLimit: 7,
    days,
    groups: groups.map((item) => ({
      id: item.id,
      name: item.name,
      spentMicros: item.monthSpendMicros,
      limitMicros:
        limits.find((limit) => limit.subject.kind === "group" && limit.subject.id === item.id)?.totalMicros ?? null,
    })),
    people: people
      .filter((item) => item.monthSpendMicros > 0)
      .sort((a, b) => b.monthSpendMicros - a.monthSpendMicros)
      .slice(0, 5)
      .map((item) => ({
        id: item.id,
        name: item.name,
        spentMicros: item.monthSpendMicros,
        limitMicros: item.limitShare ? Math.round(item.monthSpendMicros / item.limitShare) : null,
      })),
    incognito: { chats: 38, people: 11, spentMicros: dollars(46) },
  };
}

const ref = (target: CompanyPersonRow) => ({ id: target.id, name: target.name, email: target.email });
function replacePerson(next: CompanyPersonRow): CompanyPersonRow {
  people = people.map((item) => (item.id === next.id ? next : item));
  return next;
}

const byId = (personId: string) => {
  const found = people.find((item) => item.id === personId);
  if (!found) throw missing();
  return found;
};

const chats: CompanyChatEntry[] = [
  {
    id: "chat-invoice",
    startedAt: hoursAgo(1),
    at: hoursAgo(0.4),
    person: ref(byId("per-iara00")),
    device: { kind: "desktop", name: "Iara's MacBook" },
    title: "Fix rounding in invoice totals",
    place: { kind: "repo", name: "billing-api" },
    messages: 14,
    files: 0,
    engine: "claude_code",
    model: { label: "Claude Code", source: "plan" },
    costMicros: null,
    incognito: false,
    content: "kept",
  },
  {
    id: "chat-incog-1",
    startedAt: hoursAgo(0.9),
    at: hoursAgo(0.7),
    person: ref(byId("per-lia000")),
    device: { kind: "computer", name: "Cloud computer" },
    title: null,
    place: null,
    messages: 6,
    files: 0,
    engine: "moss",
    model: { label: "Sonnet 5.5", source: "company" },
    costMicros: 380_000,
    incognito: true,
    content: "none",
  },
  {
    id: "chat-harbor",
    startedAt: hoursAgo(2),
    at: hoursAgo(1.3),
    person: ref(byId("per-bruno0")),
    device: { kind: "computer", name: "Cloud computer" },
    title: "Proposal for Harbor Schools",
    place: null,
    messages: 22,
    files: 2,
    engine: "moss",
    model: { label: "GPT-5.5", source: "company" },
    costMicros: 710_000,
    incognito: false,
    content: "kept",
  },
  {
    id: "chat-import",
    startedAt: hoursAgo(3),
    at: hoursAgo(1.9),
    person: ref(byId("per-davi00")),
    device: { kind: "computer", name: "Cloud computer" },
    title: "Nightly import retries",
    place: { kind: "repo", name: "data-pipelines" },
    messages: 31,
    files: 0,
    engine: "codex",
    model: { label: "Codex", source: "company" },
    costMicros: 3_400_000,
    incognito: false,
    content: "kept",
  },
  {
    id: "chat-incog-2",
    startedAt: hoursAgo(17.2),
    at: hoursAgo(17),
    person: ref(byId("per-helena")),
    device: { kind: "desktop", name: "Helena's ThinkPad" },
    title: null,
    place: null,
    messages: 3,
    files: 0,
    engine: "moss",
    model: { label: "Opus 5.5", source: "company" },
    costMicros: 940_000,
    incognito: true,
    content: "none",
  },
  {
    id: "chat-churn",
    startedAt: hoursAgo(20),
    at: hoursAgo(19),
    person: ref(byId("per-iara00")),
    device: { kind: "computer", name: "Cloud computer" },
    title: "Churn by plan, Q3",
    place: null,
    messages: 9,
    files: 1,
    engine: "moss",
    model: { label: "Sonnet 5.5", source: "company" },
    costMicros: 520_000,
    incognito: false,
    content: "kept",
  },
];

const events: CompanyAuditEvent[] = [
  {
    seq: 6,
    at: hoursAgo(0.5),
    category: "access",
    actor: { kind: "person", id: "per-iara00", name: "Iara Teles" },
    action: "chat_viewed",
    object: { kind: "chat", id: "chat-import", label: "Nightly import retries" },
    detail: { owner: "Davi Rocha" },
    from: { kind: "computer", name: null },
  },
  {
    seq: 5,
    at: hoursAgo(1.1),
    category: "settings",
    actor: { kind: "person", id: "per-davi00", name: "Davi Rocha" },
    action: "connection_key_replaced",
    object: { kind: "connection", id: "con-openrouter", label: "OpenRouter" },
    detail: {},
    from: { kind: "computer", name: null },
  },
  {
    seq: 4,
    at: hoursAgo(18),
    category: "settings",
    actor: { kind: "person", id: "per-iara00", name: "Iara Teles" },
    action: "limits_changed",
    object: { kind: "group", id: "grp-engineering", label: "Engineering" },
    detail: { perPersonMicros: dollars(300) },
    from: { kind: "desktop", name: "Iara's MacBook" },
  },
  {
    seq: 3,
    at: hoursAgo(26),
    category: "access",
    actor: { kind: "person", id: "per-davi00", name: "Davi Rocha" },
    action: "device_removed",
    object: { kind: "device", id: null, label: "MacBook Air" },
    detail: { owner: "Bruno Sato" },
    from: { kind: "desktop", name: "Davi's ThinkPad" },
  },
  {
    seq: 2,
    at: hoursAgo(30),
    category: "settings",
    actor: { kind: "system", id: null, name: brand.name },
    action: "limit_reached",
    object: { kind: "person", id: "per-rita00", label: "Rita Faria" },
    detail: {},
    from: { kind: "automatic", name: null },
  },
];

let policies: CompanyPolicies = defaultCompanyPolicies;
let policiesVersion = 1;

const devices: CompanyDevice[] = [
  {
    id: "dev-iara-mac",
    kind: "desktop",
    name: "MacBook Pro",
    os: null,
    person: { id: "per-iara00", name: "Iara Teles" },
    client: { kind: "desktop", version: null, outdated: false },
    notifications: true,
    lastSeenAt: hoursAgo(0),
  },
  {
    id: "dev-iara-phone",
    kind: "phone",
    name: "",
    os: null,
    person: { id: "per-iara00", name: "Iara Teles" },
    client: { kind: "web_app", version: null, outdated: false },
    notifications: true,
    lastSeenAt: hoursAgo(0.2),
  },
  {
    id: "dev-iara-chrome",
    kind: "desktop",
    name: "Mac · Chrome",
    os: "macOS",
    person: { id: "per-iara00", name: "Iara Teles" },
    client: { kind: "browser", version: null, outdated: false },
    notifications: false,
    lastSeenAt: hoursAgo(0.5),
  },
  {
    id: "dev-davi-thinkpad",
    kind: "desktop",
    name: "ThinkPad X1",
    os: null,
    person: davi,
    client: { kind: "desktop", version: null, outdated: false },
    notifications: false,
    lastSeenAt: hoursAgo(4),
  },
  {
    id: "dev-lia-pixel",
    kind: "phone",
    name: "",
    os: null,
    person: { id: "per-lia000", name: "Lia Moreno" },
    client: { kind: "installed_app", version: null, outdated: false },
    notifications: true,
    lastSeenAt: hoursAgo(22),
  },
  {
    id: "dev-lia-cloud",
    kind: "computer",
    name: "",
    os: null,
    person: { id: "per-lia000", name: "Lia Moreno" },
    client: { kind: "cloud", version: null, outdated: false },
    notifications: false,
    lastSeenAt: hoursAgo(1),
  },
  {
    id: "dev-bruno-air",
    kind: "desktop",
    name: "MacBook Air",
    os: null,
    person: { id: "per-bruno0", name: "Bruno Sato" },
    client: { kind: "desktop", version: null, outdated: true },
    notifications: false,
    lastSeenAt: hoursAgo(24 * 41),
  },
];

let connectorSettings: Pick<CompanyConnectors, "custom" | "ownSkills"> = { custom: "blocked", ownSkills: true };

let connectorRequests: CompanyConnectorRequest[] = [
  {
    id: "request-1",
    name: "Pricing tools",
    url: "https://tools.northwind.example/mcp",
    person: { id: "person-helena", name: "Helena Prado", email: "helena@northwind.example.com" },
    createdAt: new Date(Date.now() - 26 * 3_600_000).toISOString(),
  },
];

const connectors: CompanyConnector[] = [
  {
    id: "google",
    name: "Google Drive and Gmail",
    description: "",
    audience: { everyone: true },
    writes: "ask",
    readOnly: false,
  },
  {
    id: "slack",
    name: "Slack",
    description: "",
    audience: { everyone: true },
    writes: "ask",
    readOnly: false,
  },
  {
    id: "github",
    name: "GitHub",
    description: "",
    audience: { everyone: false, groupIds: ["grp-engineering"] },
    writes: "ask",
    readOnly: false,
  },
  {
    id: "notion",
    name: "Notion",
    description: "",
    audience: { everyone: true },
    writes: "allowed",
    readOnly: false,
  },
  {
    id: "warehouse",
    name: "Postgres",
    description: "",
    audience: { everyone: false, groupIds: ["grp-product", "grp-leaders"] },
    writes: "never",
    readOnly: true,
  },
  {
    id: "address-crm",
    name: "Northwind CRM",
    description: "",
    audience: { everyone: true },
    writes: "ask",
    readOnly: false,
    url: "https://crm.northwind.example/mcp",
  },
];

const hubPendingTools: ManagedConnectorPendingTool[] = [
  { name: "export_customers", title: "Export customers", readOnly: true, destructive: false, reviewed: null },
  {
    name: "list_open_tickets",
    title: "List open tickets",
    readOnly: true,
    destructive: true,
    reviewed: { kind: "read", readOnly: true, destructive: false },
  },
];

const hubTools: ManagedConnectorTool[] = [
  { name: "search_customers", title: "Search customers", readOnly: true, destructive: false },
  { name: "get_invoice", title: "Get an invoice", readOnly: true, destructive: false },
  { name: "list_open_tickets", title: "List open tickets", readOnly: true, destructive: true },
  { name: "create_ticket", title: "Create a ticket", readOnly: false, destructive: false },
  { name: "refund_invoice", title: "Refund an invoice", readOnly: false, destructive: true },
  { name: "export_customers", title: "Export customers", readOnly: true, destructive: false },
];

function kindsByHint(tools: readonly ManagedConnectorTool[]): Record<string, ManagedConnectorToolKind> {
  return Object.fromEntries(
    tools.map((tool): [string, ManagedConnectorToolKind] => [tool.name, tool.readOnly ? "read" : "write"]),
  );
}

const crmTools: ManagedConnectorTool[] = [
  { name: "search_contacts", title: "Search contacts", readOnly: true, destructive: false },
  { name: "get_deal", title: "Get a deal", readOnly: true, destructive: false },
  { name: "update_deal", title: "Update a deal", readOnly: false, destructive: false },
  { name: "create_note", title: "Add a note", readOnly: false, destructive: false },
];

const ordersOperations: HttpApiOperation[] = [
  {
    name: "find_order",
    description: "Finds an order by its number",
    method: "GET",
    path: "/orders/{number}",
    standing: "read",
  },
  {
    name: "list_orders",
    description: "Lists the latest orders of a customer",
    method: "GET",
    path: "/orders",
    standing: "read",
  },
  {
    name: "refund_order",
    description: "Refunds an order",
    method: "POST",
    path: "/orders/{number}/refund",
    standing: "write",
  },
];

let managedConnectors: ManagedCompanyConnector[] = [
  {
    id: "address-northwind-hub",
    name: "Northwind Hub",
    url: "http://hub.northwind.svc:8080/mcp",
    catalogId: null,
    identity: "polen",
    audienceClaim: null,
    audience: { everyone: true },
    agentIds: ["agt-it-help"],
    hasSecret: false,
    tools: hubTools,
    toolRules: { create_ticket: "ask" },
    toolKinds: kindsByHint(hubTools.filter((tool) => !hubPendingTools.some((pending) => pending.name === tool.name))),
    pendingTools: hubPendingTools,
    toolsListedAt: hoursAgo(3),
    addedAt: hoursAgo(72),
  },
  {
    id: "linear",
    name: "Linear",
    url: "https://mcp.linear.app/mcp",
    catalogId: "linear",
    identity: "person",
    audienceClaim: null,
    audience: { everyone: false, groupIds: ["grp-engineering"] },
    hasSecret: false,
    tools: null,
    toolRules: {},
    toolKinds: {},
    pendingTools: [],
    toolsListedAt: null,
    addedAt: hoursAgo(48),
  },
  httpApiConnector(
    "address-orders-api",
    "Orders",
    "https://orders.northwind.example.com",
    { kind: "header", header: "x-api-key" },
    ordersOperations,
    "agt-it-help",
    hoursAgo(26),
  ),
  {
    id: "hubspot",
    name: "HubSpot",
    url: "https://mcp.hubspot.com/",
    catalogId: "hubspot",
    identity: "shared",
    audienceClaim: null,
    audience: { everyone: false, groupIds: ["grp-sales00"] },
    agentIds: ["agt-it-help"],
    hasSecret: true,
    tools: crmTools,
    toolRules: { update_deal: "allowed", create_note: "allowed" },
    toolKinds: kindsByHint(crmTools),
    pendingTools: [],
    toolsListedAt: hoursAgo(20),
    addedAt: hoursAgo(30),
  },
];

function httpApiConnector(
  id: string,
  name: string,
  url: string,
  auth: HttpApiConfig["auth"],
  operations: HttpApiOperation[],
  agentId: string,
  addedAt: string,
): ManagedCompanyConnector {
  const tools = operations.map((operation): ManagedConnectorTool => ({
    name: operation.name,
    title: operation.name.replace(/_/g, " "),
    readOnly: operation.standing === "read",
    destructive: false,
  }));
  return {
    id,
    name,
    url,
    catalogId: null,
    identity: "polen",
    audienceClaim: null,
    audience: { everyone: false, groupIds: [] },
    agentIds: [agentId],
    kind: "http_api",
    httpApi: { auth, operations },
    hasSecret: auth.kind !== "none",
    tools,
    toolRules: Object.fromEntries(
      operations.filter((operation) => operation.standing === "write").map((operation) => [operation.name, "never"]),
    ),
    toolKinds: kindsByHint(tools),
    pendingTools: [],
    toolsListedAt: addedAt,
    addedAt,
  };
}

const simulatedListedTools: ManagedConnectorTool[] = [
  { name: "search", title: "Search", readOnly: true, destructive: false },
  { name: "read_record", title: "Read a record", readOnly: true, destructive: false },
  { name: "update_record", title: "Update a record", readOnly: false, destructive: false },
];

function findManaged(connectorId: string): ManagedCompanyConnector {
  const found = managedConnectors.find((item) => item.id === connectorId);
  if (!found) throw missing();
  return found;
}

function simulatedOAuthClientId(client: ManagedConnectorOAuthClientInput | null | undefined): string | null {
  if (!client) return null;
  if ("clientId" in client) return client.clientId;
  return findManaged(client.sameAs).oauthClientId ?? null;
}

function replaceManaged(next: ManagedCompanyConnector): ManagedCompanyConnector {
  managedConnectors = managedConnectors.map((item) => (item.id === next.id ? next : item));
  return next;
}

let skills: CompanySkill[] = [
  {
    id: "skl-writing",
    name: "Northwind writing style",
    description: "Plain words, short sentences, the Northwind way of naming things",
    mode: "always",
    audience: { everyone: true },
    publishedAt: "2026-11-10T12:00:00.000Z",
    publishedBy: { id: "per-iara00", name: "Iara Teles" },
    version: 1,
    managed: false,
    files: [],
  },
  {
    id: "skl-proposal",
    name: "Sales proposal",
    description: "Turns a call summary into a proposal with the current price list",
    mode: "optional",
    audience: { everyone: false, groupIds: ["grp-sales00"] },
    publishedAt: "2026-11-19T15:30:00.000Z",
    publishedBy: davi,
    version: 1,
    managed: false,
    files: [],
  },
  {
    id: "skl-onboarding",
    name: "New account for someone joining",
    description: "Steps for the account, the groups and the laptop",
    mode: "optional",
    audience: { everyone: false, groupIds: [] },
    publishedAt: "2026-11-24T09:00:00.000Z",
    publishedBy: davi,
    version: 1,
    managed: false,
    files: [],
  },
  {
    id: "skl-refunds",
    name: "Refund policy",
    description: "When a refund is allowed and how to word the answer",
    mode: "optional",
    audience: { everyone: true },
    publishedAt: "2026-11-26T09:00:00.000Z",
    publishedBy: davi,
    version: 1,
    managed: false,
    files: [],
  },
  {
    id: "skl-brand",
    name: "northwind-brand",
    description: "Logo, colors and fonts for every Northwind screen",
    mode: "always",
    audience: { everyone: true },
    publishedAt: "2026-12-01T10:00:00.000Z",
    publishedBy: davi,
    version: 4,
    managed: true,
    files: [{ path: "fonts/northwind-sans.woff2", size: 48_210, sha256: "c".repeat(64) }],
  },
];

let skillPublishKeys: SkillPublishKey[] = [
  {
    id: "spk-design00",
    name: "Design team repository",
    prefix: "psk_Nw4k",
    createdBy: davi,
    createdAt: "2026-11-30T14:00:00.000Z",
    lastUsedAt: "2026-12-01T10:00:00.000Z",
    revokedAt: null,
  },
];

export function simulatedConnectionModels(connectionId: string | null): { id: string; label: string }[] {
  const found = connections.find((item) => item.id === connectionId);
  return (found?.models ?? []).map((model) => ({ id: model.id, label: model.label || model.id }));
}

export function simulatedSkillSummary(skillId: string): { id: string; name: string; description: string } | null {
  const found = skills.find((skill) => skill.id === skillId);
  return found ? { id: found.id, name: found.name, description: found.description } : null;
}

function me(): MyCompany | null {
  if (scenario() === "none") return null;
  const admin = scenario() !== "member";
  const self = admin ? byId("per-iara00") : byId("per-lia000");
  const today = new Date();
  return {
    version: "sim-1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { ...ref(self), role: admin ? "admin" : "member", groups: self.groups },
    connections: connections
      .filter((item) => item.status === "working")
      .map((item) => ({
        id: item.id,
        provider: item.provider,
        label: item.label,
        models: item.models.map((model) => ({ ...model, costly: model.id.includes("opus") })),
        engines:
          item.provider === "anthropic" || item.provider === "openai" ? ["chat", "claude_code", "codex"] : ["chat"],
      })),
    limit: {
      spentMicros: self.monthSpendMicros,
      limitMicros: dollars(admin ? 150 : 60),
      warnAtPercent: 80,
      state: !admin ? "warning" : "ok",
      resetsAt: new Date(today.getFullYear(), today.getMonth() + 1, 1).toISOString(),
      source: admin ? "group" : "default",
      groupId: admin ? "grp-leaders" : null,
    },
    policies,
    connectors: { allowed: [], custom: "blocked" },
    skills: [],
    ownSkills: true,
  };
}

const empty = () => scenario() === "empty";
const slackDisconnected: CompanySlackApp = {
  configured: false,
  teamId: null,
  teamName: null,
  botUserId: null,
  botName: null,
  updatedAt: null,
};

let slackApp: CompanySlackApp = {
  configured: true,
  teamId: "T0NORTHWIND",
  teamName: "Northwind",
  botUserId: "U0POLENBOT",
  botName: "polen",
  updatedAt: "2026-11-25T14:30:00.000Z",
};

const settingUp = () => scenario() === "setup";
const throughGateway = () => scenario() === "gateway";
const unassigned: CompanyModelRule["audience"] = { everyone: false, groupIds: [] };

let simulatedNotifications: MyEmailNotifications = {
  email: "iara@northwind.example.com",
  available: true,
  choices: { ...defaultEmailNotificationChoices },
  locale: null,
};

export const simulatedCompanyApi: CompanyApi = {
  me: () => Promise.resolve(me()),
  notifications: () => settle(() => simulatedNotifications),
  saveNotifications: (change) =>
    settle(() => {
      const { locale, ...choices } = change;
      simulatedNotifications = {
        ...simulatedNotifications,
        choices: { ...simulatedNotifications.choices, ...choices },
        locale: locale ?? simulatedNotifications.locale,
      };
      return simulatedNotifications;
    }),
  people: (filter) =>
    settle(() => {
      const text = filter.query?.trim().toLowerCase() ?? "";
      const found = empty()
        ? []
        : people.filter(
            (item) =>
              (!filter.role || item.role === filter.role) &&
              (!filter.groupId || item.groups.some((group) => group.id === filter.groupId)) &&
              (!text || (item.name ?? "").toLowerCase().includes(text) || item.email.includes(text)),
          );
      return { people: found, total: empty() ? 0 : 214 - (people.length - found.length), nextCursor: null };
    }),
  setRole: (personId, role) =>
    settle(() => {
      const found = byId(personId);
      if (found.fixedAdmin) throw new ApiError(403, "fixed_admin");
      if (role === "member" && people.filter((item) => item.role === "admin").length <= 1)
        throw new ApiError(409, "last_admin");
      return replacePerson({ ...found, role });
    }),
  setManager: (personId, managerId) =>
    settle(() => {
      const found = byId(personId);
      if (managerId === null) return replacePerson({ ...found, manager: null });
      const manager = byId(managerId);
      if (manager.id === found.id || manager.access === "removed" || managesAbove(found.id, manager.id))
        throw new ApiError(400, "invalid");
      return replacePerson({ ...found, manager: { id: manager.id, name: manager.name } });
    }),
  setAccess: (personId, access) =>
    settle(() => {
      const found = byId(personId);
      if (access === "removed") {
        if (found.id === "per-iara00") throw new ApiError(409, "own_access");
        if (found.fixedAdmin) throw new ApiError(403, "fixed_admin");
        const activeAdmins = people.filter((item) => item.role === "admin" && item.access === "active");
        if (found.role === "admin" && activeAdmins.length <= 1) throw new ApiError(409, "last_admin");
      }
      return replacePerson({ ...found, access });
    }),
  groups: () => settle(() => (empty() ? [] : groups)),
  createGroup: (name) =>
    settle(() => {
      if (groups.some((item) => item.name.toLowerCase() === name.toLowerCase())) throw new ApiError(409, "name_taken");
      const created = { id: `grp-${Date.now().toString(36)}`, name, members: 0, monthSpendMicros: 0 };
      groups = [...groups, created];
      return created;
    }),
  renameGroup: (groupId, name) =>
    settle(() => {
      const found = groups.find((item) => item.id === groupId);
      if (!found) throw missing();
      if (groups.some((item) => item.id !== groupId && item.name.toLowerCase() === name.toLowerCase()))
        throw new ApiError(409, "name_taken");
      found.name = name;
      for (const item of people)
        item.groups = item.groups.map((group) => (group.id === groupId ? { ...group, name } : group));
      return found;
    }),
  removeGroup: (groupId) =>
    settle(() => {
      groups = groups.filter((item) => item.id !== groupId);
      for (const item of people) item.groups = item.groups.filter((group) => group.id !== groupId);
    }),
  groupMembers: (groupId) =>
    settle(() => people.filter((item) => item.groups.some((group) => group.id === groupId)).map(ref)),
  changeMembers: (groupId, change) =>
    settle(() => {
      const found = groups.find((item) => item.id === groupId);
      if (!found) throw missing();
      let added = 0;
      let removed = 0;
      for (const item of people) {
        const inside = item.groups.some((group) => group.id === groupId);
        if (change.add.includes(item.id) && !inside) {
          item.groups = [...item.groups, { id: found.id, name: found.name }];
          added += 1;
        }
        if (change.remove.includes(item.id) && inside) {
          item.groups = item.groups.filter((group) => group.id !== groupId);
          removed += 1;
        }
      }
      found.members = Math.max(0, found.members + added - removed);
      return { members: found.members };
    }),
  connections: () => settle(() => ({ connections: empty() ? [] : connections, people: 214 })),
  checkKey: (body) =>
    settle(() =>
      body.key.includes("bad")
        ? { ok: false as const, reason: "key_refused" as const }
        : body.key.includes("quota")
          ? { ok: false as const, reason: "quota" as const }
          : { ok: true as const, models: [] },
    ),
  createConnection: (body) =>
    settle(() => {
      if (body.key.includes("bad")) throw new ApiError(400, "invalid");
      const created: CompanyConnection = {
        id: `con-${Date.now().toString(36)}`,
        provider: body.provider,
        label: body.label ?? body.provider,
        baseUrl: body.baseUrl ?? null,
        addedAt: new Date().toISOString(),
        addedBy: { id: "per-iara00", name: "Iara Teles" },
        keyReplacedAt: null,
        audience: body.audience,
        models: [],
        monthSpendMicros: 0,
        status: "working",
        failure: null,
      };
      connections = [...connections, created];
      return created;
    }),
  updateConnection: (connectionId, body) =>
    settle(() => {
      const found = connections.find((item) => item.id === connectionId);
      if (!found) throw missing();
      if (body.audience) found.audience = body.audience;
      if (body.label) found.label = body.label;
      return found;
    }),
  replaceKey: (connectionId, key) =>
    settle(() => {
      const found = connections.find((item) => item.id === connectionId);
      if (!found) throw missing();
      if (key.includes("bad")) throw new ApiError(400, "invalid");
      found.status = "working";
      found.failure = null;
      found.keyReplacedAt = new Date().toISOString();
      return found;
    }),
  removeConnection: (connectionId) =>
    settle(() => {
      connections = connections.filter((item) => item.id !== connectionId);
    }),
  refreshModels: (connectionId) =>
    settle(() => {
      const found = connections.find((item) => item.id === connectionId);
      if (!found) throw missing();
      return found;
    }),
  modelRules: () =>
    settle(() => ({
      rows: empty()
        ? []
        : throughGateway()
          ? gatewayRules
          : settingUp()
            ? modelRules.map((rule) => ({ ...rule, audience: unassigned }))
            : modelRules,
      groups: groups.map((item) => ({ id: item.id, name: item.name })),
    })),
  setModelRule: (key, change) =>
    settle(() => {
      const found = [...modelRules, ...gatewayRules].find((item) => item.key === key);
      if (!found) throw missing();
      const price = change.price === null ? found.knownPrice : (change.price ?? found.price);
      const audience = change.audience ?? found.audience;
      if (found.kind === "model" && price === null && audienceReachesAnyone(audience))
        throw new ApiError(400, "price_required");
      found.price = price;
      found.audience = audience;
      return found;
    }),
  limits: () => settle(() => ({ warnAtPercent: 80, limits: empty() || settingUp() || throughGateway() ? [] : limits })),
  aiTasks: () => settle(() => ({ tasks: { ...aiTasks } })),
  setAiTask: (kind, model) =>
    settle(() => {
      if (
        model &&
        !modelRules.some((rule) => rule.connectionId === model.connectionId && rule.modelId === model.modelId)
      )
        throw missing();
      if (model) aiTasks[kind] = model;
      else delete aiTasks[kind];
      return { tasks: { ...aiTasks } };
    }),
  putLimit: (body) =>
    settle(() => {
      const same = (limit: CompanySpendLimit) => JSON.stringify(limit.subject) === JSON.stringify(body.subject);
      const current = limits.find(same);
      const name =
        body.subject.kind === "group"
          ? groupRef(body.subject.id).name
          : body.subject.kind === "person"
            ? byId(body.subject.id).name
            : null;
      const next: CompanySpendLimit = {
        subject: body.subject,
        name,
        perPersonMicros: body.perPersonMicros,
        totalMicros: body.totalMicros,
        monthSpendMicros: current?.monthSpendMicros ?? 0,
      };
      limits = [...limits.filter((limit) => !same(limit)), next];
      return next;
    }),
  removePersonLimit: (personId) =>
    settle(() => {
      limits = limits.filter((limit) => !(limit.subject.kind === "person" && limit.subject.id === personId));
    }),
  usage: (month) =>
    settle(() =>
      empty()
        ? { ...usage(month), spentMicros: 0, days: [], groups: [], people: [], nearLimit: 0, topModel: null }
        : usage(month),
    ),
  usageCsvUrl: () => "#",
  chats: (filter) =>
    settle(() => {
      const text = filter.query?.trim().toLowerCase() ?? "";
      return {
        entries: empty()
          ? []
          : chats.filter(
              (entry) =>
                (filter.incognito || !entry.incognito) &&
                (!text ||
                  (entry.person.name ?? "").toLowerCase().includes(text) ||
                  (entry.title ?? "").toLowerCase().includes(text)),
            ),
        nextCursor: null,
      };
    }),
  chat: (entryId) =>
    settle(() => {
      const entry = chats.find((item) => item.id === entryId && !item.incognito);
      if (!entry) throw missing();
      return {
        entry,
        messages: [
          {
            id: "m1",
            role: "user",
            at: entry.startedAt,
            text: "Which plan lost more customers in Q3, and why?",
            steps: [],
            files: [],
            model: null,
            costMicros: null,
          },
          {
            id: "m2",
            role: "assistant",
            at: entry.at,
            text: "Starter lost the most: 312 accounts, 6.1% of the plan. Team lost 4.2%, Business 1.8%.",
            steps: [{ kind: "read", summary: "Read churn-by-plan-q3.xlsx" }],
            files: [],
            model: entry.model,
            costMicros: entry.costMicros,
          },
        ],
      };
    }),
  chatsCsvUrl: () => "#",
  events: (filter) =>
    settle(() => ({
      events: empty() ? [] : events.filter((item) => !filter.category || item.category === filter.category),
      nextCursor: null,
    })),
  eventsCsvUrl: () => "#",
  policies: () => settle(() => ({ version: String(policiesVersion), people: 214, policies })),
  putPolicies: (version, next) =>
    settle(() => {
      if (version !== String(policiesVersion)) throw new ApiError(409, "conflict");
      policies = next;
      policiesVersion += 1;
      return { version: String(policiesVersion), people: 214, policies };
    }),
  devices: (filter) =>
    settle(() => {
      const text = filter.query?.trim().toLowerCase() ?? "";
      const list = empty()
        ? []
        : devices.filter(
            (device) =>
              (!filter.kind || device.kind === filter.kind) &&
              (!text ||
                device.name.toLowerCase().includes(text) ||
                (device.person.name ?? "").toLowerCase().includes(text)),
          );
      return {
        counts: empty() ? { desktops: 0, phones: 0, computers: 0 } : { desktops: 186, phones: 97, computers: 152 },
        devices: list,
        nextCursor: null,
      };
    }),
  removeDevice: (deviceId) =>
    settle(() => {
      const index = devices.findIndex((device) => device.id === deviceId);
      if (index < 0) throw missing();
      if (devices[index]?.kind === "computer") throw new ApiError(400, "not_removable");
      devices.splice(index, 1);
    }),
  connectors: () => settle(() => ({ connectors: empty() ? [] : [...connectors], ...connectorSettings })),
  updateConnector: (connectorId, body) =>
    settle(() => {
      const found = connectors.find((item) => item.id === connectorId);
      if (!found) throw missing();
      if (body.audience) found.audience = body.audience;
      if (body.writes && !found.readOnly) found.writes = body.writes;
      return found;
    }),
  addConnector: (body) =>
    settle(() => {
      const url = new URL(body.url).toString();
      const existing = connectors.find((item) => item.url === url);
      if (existing) return existing;
      const added: CompanyConnector = {
        id: `address-${connectors.length}`,
        name: body.name,
        description: "",
        audience: { everyone: true },
        writes: "ask",
        readOnly: false,
        url,
      };
      connectors.push(added);
      return added;
    }),
  askConnector: (body) =>
    settle(() => {
      const self = me()?.person;
      if (!self) throw new ApiError(403, "no_company");
      const url = new URL(body.url).toString();
      if (connectors.some((item) => item.url === url)) throw new ApiError(409, "already_allowed");
      const mine = connectorRequests.find((item) => item.url === url && item.person.id === self.id);
      if (mine) return { id: mine.id, name: mine.name, url: mine.url };
      const asked: CompanyConnectorRequest = {
        id: `request-${connectorRequests.length + 10}`,
        name: body.name,
        url,
        person: { id: self.id, name: self.name, email: self.email },
        createdAt: new Date().toISOString(),
      };
      connectorRequests.unshift(asked);
      return { id: asked.id, name: asked.name, url: asked.url };
    }),
  connectorRequests: () => settle(() => (empty() ? [] : [...connectorRequests])),
  approveConnectorRequest: (requestId) =>
    settle(() => {
      const found = connectorRequests.find((item) => item.id === requestId);
      if (!found) throw missing();
      connectorRequests = connectorRequests.filter((item) => item.url !== found.url);
      const added: CompanyConnector = {
        id: `address-${connectors.length}`,
        name: found.name,
        description: "",
        audience: { everyone: true },
        writes: "ask",
        readOnly: false,
        url: found.url,
      };
      connectors.push(added);
      return added;
    }),
  declineConnectorRequest: (requestId) =>
    settle(() => {
      if (!connectorRequests.some((item) => item.id === requestId)) throw missing();
      connectorRequests = connectorRequests.filter((item) => item.id !== requestId);
    }),
  removeConnector: (connectorId) =>
    settle(() => {
      const index = connectors.findIndex((item) => item.id === connectorId && item.url);
      if (index === -1) throw missing();
      connectors.splice(index, 1);
    }),
  managedConnectors: () => settle(() => (empty() ? [] : [...managedConnectors])),
  addManagedConnector: (body) =>
    settle(() => {
      if (body.source === "http_api") {
        const id = `address-${managedConnectors.length + 10}`;
        const added = httpApiConnector(
          id,
          body.name,
          body.baseUrl,
          body.auth.kind === "none"
            ? { kind: "none" }
            : body.auth.kind === "bearer"
              ? { kind: "bearer" }
              : { kind: "header", header: body.auth.header },
          body.operations,
          body.agentIds[0] ?? "",
          new Date().toISOString(),
        );
        managedConnectors = [...managedConnectors, added];
        return added;
      }
      if (body.identity === "shared" && !body.secret) throw new ApiError(400, "invalid");
      const entry = body.source === "catalog" ? connectorCatalog.find((item) => item.id === body.catalogId) : null;
      if (body.source === "catalog" && (!entry || entry.transport !== "http")) throw new ApiError(400, "invalid");
      const url = body.source === "url" ? new URL(body.url).toString() : (entry?.url ?? null);
      const id = body.source === "catalog" ? body.catalogId : `address-${managedConnectors.length + 10}`;
      if (managedConnectors.some((item) => item.id === id || (url && item.url === url))) {
        throw new ApiError(409, "conflict");
      }
      const listed = body.identity === "person" ? null : simulatedListedTools;
      const added: ManagedCompanyConnector = {
        id,
        name: body.source === "url" ? body.name : (entry?.name ?? id),
        url,
        catalogId: body.source === "catalog" ? body.catalogId : null,
        identity: body.identity,
        audienceClaim: body.source === "url" ? (body.audienceClaim ?? null) : null,
        audience: body.audience,
        hasSecret: Boolean(body.secret),
        oauthClientId: body.identity === "person" ? simulatedOAuthClientId(body.oauthClient) : null,
        tools: listed,
        toolRules: {},
        toolKinds: listed ? kindsByHint(listed) : {},
        pendingTools: [],
        toolsListedAt: listed ? new Date().toISOString() : null,
        addedAt: new Date().toISOString(),
      };
      managedConnectors = [...managedConnectors, added];
      return added;
    }),
  updateManagedConnector: (connectorId, body) =>
    settle(() => {
      const found = findManaged(connectorId);
      return replaceManaged({
        ...found,
        ...(body.name ? { name: body.name } : {}),
        ...(body.audience ? { audience: body.audience } : {}),
        ...(body.agentIds ? { agentIds: body.agentIds } : {}),
        ...(body.identity ? { identity: body.identity } : {}),
        ...(body.audienceClaim !== undefined ? { audienceClaim: body.audienceClaim } : {}),
        ...(body.secret !== undefined ? { hasSecret: body.secret !== null } : {}),
        ...(body.oauthClient !== undefined ? { oauthClientId: simulatedOAuthClientId(body.oauthClient) } : {}),
        ...(body.widgetUrl !== undefined ? { widgetUrl: body.widgetUrl } : {}),
      });
    }),
  removeManagedConnector: (connectorId) =>
    settle(() => {
      findManaged(connectorId);
      managedConnectors = managedConnectors.filter((item) => item.id !== connectorId);
    }),
  refreshManagedTools: (connectorId) =>
    settle(() => {
      const found = findManaged(connectorId);
      if (found.identity === "person") throw new ApiError(409, "person_signs_in");
      return replaceManaged({
        ...found,
        tools: found.tools ?? simulatedListedTools,
        toolKinds: found.tools ? found.toolKinds : kindsByHint(simulatedListedTools),
        toolsListedAt: new Date().toISOString(),
      });
    }),
  setManagedToolRule: (connectorId, tool, writes) =>
    settle(() => {
      const found = findManaged(connectorId);
      if (!found.tools?.some((item) => item.name === tool)) throw missing();
      return replaceManaged({ ...found, toolRules: { ...found.toolRules, [tool]: writes } });
    }),
  reviewManagedTool: (connectorId, tool, kind) =>
    settle(() => {
      const found = findManaged(connectorId);
      if (!found.tools?.some((item) => item.name === tool)) throw missing();
      return replaceManaged({
        ...found,
        toolKinds: { ...found.toolKinds, [tool]: kind },
        pendingTools: (found.pendingTools ?? []).filter((item) => item.name !== tool),
      });
    }),
  updateConnectorSettings: (body) =>
    settle(() => {
      connectorSettings = { ...connectorSettings, ...body };
      return { connectors, ...connectorSettings };
    }),
  skills: () => settle(() => (empty() ? [] : skills)),
  publishSkill: (body) =>
    settle(() => {
      const created: CompanySkill = {
        id: `skl-${Date.now().toString(36)}`,
        name: body.name,
        description: body.description,
        mode: body.mode,
        audience: body.audience,
        publishedAt: new Date().toISOString(),
        publishedBy: { id: "per-iara00", name: "Iara Teles" },
        version: 1,
        managed: false,
        files: [],
      };
      skills = [...skills, created];
      return created;
    }),
  updateSkill: (skillId, body) =>
    settle(() => {
      const found = skills.find((item) => item.id === skillId);
      if (!found) throw missing();
      if (body.name) found.name = body.name;
      if (body.description !== undefined) found.description = body.description;
      if (body.mode) found.mode = body.mode;
      if (body.audience) found.audience = body.audience;
      found.version += 1;
      return found;
    }),
  publishSkillPackage: (archive, settings) =>
    settle(() => {
      const created: CompanySkill = {
        id: `skl-${Date.now().toString(36)}`,
        name: settings.name ?? "skill-package",
        description: "",
        mode: settings.mode,
        audience: settings.audience,
        publishedAt: new Date().toISOString(),
        publishedBy: { id: "per-iara00", name: "Iara Teles" },
        version: 1,
        managed: false,
        files: [{ path: "skill.zip", size: archive.size, sha256: "0".repeat(64) }],
      };
      skills = [...skills, created];
      return created;
    }),
  replaceSkillPackage: (skillId, archive) =>
    settle(() => {
      const found = skills.find((item) => item.id === skillId);
      if (!found) throw missing();
      found.version += 1;
      found.files = [{ path: "skill.zip", size: archive.size, sha256: "0".repeat(64) }];
      return found;
    }),
  removeSkill: (skillId) =>
    settle(() => {
      skills = skills.filter((item) => item.id !== skillId);
    }),
  fonts: () => settle(() => []),
  skillPublishKeys: () => settle(() => (empty() ? [] : skillPublishKeys)),
  createSkillPublishKey: (name) =>
    settle(() => {
      const token = `psk_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .slice(0, 43)}`;
      const stored: SkillPublishKey = {
        id: `spk-${Date.now().toString(36)}`,
        name,
        prefix: token.slice(0, 8),
        createdBy: { id: "per-iara00", name: "Iara Teles" },
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      };
      skillPublishKeys = [...skillPublishKeys, stored];
      return { ...stored, token } satisfies CreatedSkillPublishKey;
    }),
  revokeSkillPublishKey: (keyId) =>
    settle(() => {
      const found = skillPublishKeys.find((item) => item.id === keyId);
      if (!found) throw missing();
      found.revokedAt = new Date().toISOString();
      return found;
    }),
  slackApp: () => settle(() => (empty() || settingUp() ? slackDisconnected : slackApp)),
  saveSlackApp: (body) =>
    settle(() => {
      if (body.botToken.includes("refused")) throw new ApiError(400, "slack_bot_token_refused");
      slackApp = {
        configured: true,
        teamId: "T0NORTHWIND",
        teamName: "Northwind",
        botUserId: "U0POLENBOT",
        botName: "polen",
        updatedAt: new Date().toISOString(),
      };
      return slackApp;
    }),
  removeSlackApp: () =>
    settle(() => {
      if (!slackApp.configured) throw missing();
      slackApp = slackDisconnected;
    }),
};
