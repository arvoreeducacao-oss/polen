import { isLockedAgentTool, type CatalogConnector, type Connector, type ConnectorTool } from "@polen/shared";

const shownWithoutSearch = 6;

export const agentHourChoices = [1, 2, 3, 4, 6] as const;

function toolName(tool: ConnectorTool): string {
  const title = tool.title?.trim() || tool.name.replace(/[_-]+/g, " ").trim();
  return title.charAt(0).toLowerCase() + title.slice(1);
}

export function connectorAbilities(connector: Connector): { alone: string[]; asks: string[] } {
  const usable = connector.tools.filter((tool) => tool.rule !== "never" && !isLockedAgentTool(tool.name));
  return {
    alone: usable.filter((tool) => tool.rule === "allow").map(toolName),
    asks: usable.filter((tool) => tool.rule === "ask").map(toolName),
  };
}

export type ConnectorNeed = "off" | "signIn" | null;

export function connectorNeed(connector: Pick<Connector, "enabled" | "status">): ConnectorNeed {
  if (!connector.enabled || connector.status === "off") return "off";
  return connector.status === "needs_auth" || connector.status === "error" ? "signIn" : null;
}

export function agentConnectors(
  data: { connectors: Connector[]; catalog: CatalogConnector[] } | undefined,
  query = "",
): { all: Connector[]; connected: Connector[]; available: CatalogConnector[] } {
  const search = query.trim().toLowerCase();
  const matches = (name: string) => !search || name.toLowerCase().includes(search);
  const all = (data?.connectors ?? []).filter((connector) => !connector.companyBlocked);
  const taken = new Set(all.map((connector) => connector.catalogId).filter(Boolean));
  return {
    all,
    connected: all.filter((connector) => matches(connector.name)),
    available: (data?.catalog ?? [])
      .filter((entry) => !taken.has(entry.id) && entry.transport === "http" && entry.url)
      .filter((entry) => matches(entry.name))
      .slice(0, search ? undefined : shownWithoutSearch),
  };
}
