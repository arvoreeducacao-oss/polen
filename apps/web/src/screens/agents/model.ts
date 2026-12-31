import {
  CompanyAgentSlug,
  maxAgentDailyCapMicros,
  type AgentSlackChannel,
  type CompanyAgent,
  type CompanyAgentPolicy,
  type CompanyAgentWrites,
  type CompanyAgentRole,
  type CompanyConnectorWrites,
  type ManagedCompanyConnector,
  type ManagedConnectorTool,
} from "@polen/shared";
import { toolStanding, toolWrites } from "../company/managed-connectors-section.tsx";

export type AgentView = Omit<CompanyAgent, "instructions"> & {
  instructions: string | null;
  myRole: CompanyAgentRole | null;
};

export const agentRoles: readonly CompanyAgentRole[] = ["owner", "editor", "operator"];

export const agentTabs = ["all", "mine"] as const;
export type AgentTab = (typeof agentTabs)[number];

const tabParams: Record<AgentTab, string | null> = { all: null, mine: "mine" };

export function agentTabOf(param: string | null): AgentTab {
  return agentTabs.find((tab) => tabParams[tab] === param) ?? "all";
}

export function agentTabParam(tab: AgentTab): string | null {
  return tabParams[tab];
}

type NamedMember = { email: string; name?: string | null };

export function memberName(member: NamedMember): string {
  const given = member.name?.trim();
  if (given) return given;
  const local = member.email.split("@")[0] ?? member.email;
  const words = local.split(/[._-]+/).filter(Boolean);
  if (words.length === 0) return member.email;
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export function memberInitials(member: NamedMember): string {
  const words = memberName(member).split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function ownerOf(agent: AgentView): AgentView["members"][number] | null {
  return agent.members.find((member) => member.role === "owner") ?? null;
}

export function sortedMembers(agent: AgentView): AgentView["members"] {
  return [...agent.members].sort(
    (left, right) =>
      agentRoles.indexOf(left.role) - agentRoles.indexOf(right.role) ||
      memberName(left).localeCompare(memberName(right)),
  );
}

export function agentsLookedAfterBy<T extends AgentView>(agents: readonly T[], email: string | null): T[] {
  if (!email) return [];
  const mine = email.toLowerCase();
  return agents.filter((agent) => agent.members.some((member) => member.email.toLowerCase() === mine));
}

export function slugFromName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

export function isAgentSlug(slug: string): boolean {
  return CompanyAgentSlug.safeParse(slug).success && slug === slug.trim();
}

export const agentTones = ["key", "warn", "accent", "local"] as const;
export type AgentTone = (typeof agentTones)[number];

export function agentTone(slug: string): AgentTone {
  let hash = 0;
  for (const char of slug) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return agentTones[hash % agentTones.length] ?? "key";
}

export function canServeAgent(connector: ManagedCompanyConnector): boolean {
  return connector.identity !== "person";
}

export function connectorsOf(agent: Pick<AgentView, "id">, connectors: readonly ManagedCompanyConnector[]) {
  return connectors.filter((connector) => canServeAgent(connector) && (connector.agentIds ?? []).includes(agent.id));
}

export function connectorsToAdd(agent: Pick<AgentView, "id">, connectors: readonly ManagedCompanyConnector[]) {
  return connectors.filter((connector) => canServeAgent(connector) && !(connector.agentIds ?? []).includes(agent.id));
}

export function agentToolWrites(
  connector: ManagedCompanyConnector,
  tool: ManagedConnectorTool,
  policy: CompanyAgentPolicy,
): CompanyAgentWrites {
  const standing = toolStanding(connector, tool);
  if (standing === "pending") return "never";
  if (standing === "read") return policy.reads;
  return toolWrites(connector, tool) === "never" ? "never" : policy.writes;
}

export function canChooseToolWrites(
  connector: ManagedCompanyConnector,
  tool: ManagedConnectorTool,
  policy: CompanyAgentPolicy,
  writes: CompanyAgentWrites,
): boolean {
  if (toolStanding(connector, tool) !== "write") return false;
  return writes === "never" || policy.writes === "allowed";
}

export function companyRuleFor(
  connector: ManagedCompanyConnector,
  tool: ManagedConnectorTool,
  writes: CompanyAgentWrites,
): CompanyConnectorWrites {
  if (writes === "never") return "never";
  return toolWrites(connector, tool) === "allowed" ? "allowed" : "ask";
}

export type ToolTally = { total: number; on: number; pending: number } & Record<CompanyAgentWrites, number>;

export function toolTally(connectors: readonly ManagedCompanyConnector[], policy: CompanyAgentPolicy): ToolTally {
  const tally: ToolTally = { total: 0, on: 0, pending: 0, allowed: 0, never: 0 };
  for (const connector of connectors) {
    for (const tool of connector.tools ?? []) {
      tally.total += 1;
      if (toolStanding(connector, tool) === "pending") {
        tally.pending += 1;
        continue;
      }
      tally[agentToolWrites(connector, tool, policy)] += 1;
    }
  }
  tally.on = tally.allowed;
  return tally;
}

export const maxDailyCapDollars = maxAgentDailyCapMicros / 1_000_000;

export function capMicrosFrom(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  if (!text.trim() || !Number.isFinite(value) || value < 0 || value > maxDailyCapDollars) return null;
  return Math.round(value * 1_000_000);
}

export function capDollarsText(micros: number): string {
  const dollars = micros / 1_000_000;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}

export function spentShare(agent: Pick<CompanyAgent, "todaySpendMicros" | "dailyCapMicros">): number {
  if (agent.dailyCapMicros <= 0) return agent.todaySpendMicros > 0 ? 1 : 0;
  return Math.min(1, agent.todaySpendMicros / agent.dailyCapMicros);
}

const relativeUnits: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

export function sinceText(iso: string, now: number, locale: string, justNow: string): string {
  const distance = Math.max(0, now - new Date(iso).getTime());
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  for (const [unit, size] of relativeUnits) {
    if (distance >= size) return format.format(-Math.floor(distance / size), unit);
  }
  return justNow;
}

export type WherePlace =
  { kind: "slack"; id: string; label: string } | { kind: "whatsapp"; id: "whatsapp" } | { kind: "api"; id: "api" };

export function channelLabel(channel: Pick<AgentSlackChannel, "channelId" | "name">): string {
  return `#${channel.name ?? channel.channelId}`;
}

export function placesOf(agent: Pick<AgentView, "places">): WherePlace[] {
  const places: WherePlace[] = agent.places.slackChannels
    .filter((channel) => channel.enabled)
    .map((channel) => ({ kind: "slack", id: channel.channelId, label: channelLabel(channel) }));
  if (agent.places.whatsapp?.enabled) places.push({ kind: "whatsapp", id: "whatsapp" });
  if (agent.places.api.keys > 0) places.push({ kind: "api", id: "api" });
  return places;
}

export function webhookDelivered(status: string | null): boolean {
  return status !== null && /^2[0-9]{2}$/.test(status);
}

export function connectorTally(connector: ManagedCompanyConnector, policy: CompanyAgentPolicy): ToolTally {
  return toolTally([connector], policy);
}

export function isHttpApi(connector: ManagedCompanyConnector): boolean {
  return connector.kind === "http_api";
}

export function allowedSendersFrom(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}
