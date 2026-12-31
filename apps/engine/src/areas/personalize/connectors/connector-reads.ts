import type { ConnectorAccess, ConnectorCallOutcome } from "./app-access.ts";
import { companyOrNull, managedForRow, type CompanySource } from "./company-rules.ts";
import { companyCalledConnectors, type ManagedConnectorTools } from "./managed.ts";
import { parseTools, type ConnectorStore } from "./store.ts";
import { connectorPrefix, toolName } from "./tool-names.ts";

export type ReadableTool = {
  place: "own" | "company";
  connectorId: string;
  connectorName: string;
  tool: string;
  feedsWidgets: string | null;
};

export type FoundTool = { tool: ReadableTool } | { refused: "unknown" | "changes" | "asks" };

export type ConnectorReads = {
  find: (conversationId: string, name: string) => Promise<FoundTool>;
  read: (tool: ReadableTool, input: Record<string, unknown>, signal: AbortSignal) => Promise<ConnectorCallOutcome>;
};

function isNamed(name: string, connector: { id: string; name: string }, tool: string): boolean {
  const prefix = connectorPrefix(connector.name);
  return toolName(prefix, tool) === name || toolName(`${prefix}_${connector.id.slice(-4)}`, tool) === name;
}

export function connectorReads(options: {
  store: ConnectorStore;
  access: ConnectorAccess;
  managed: Pick<ManagedConnectorTools, "listed" | "call">;
  company: CompanySource;
  widgetToolReads: (connectorId: string, tool: string) => Promise<boolean>;
  chosenIn: (conversationId: string) => Promise<string[] | null>;
}): ConnectorReads {
  const { store, access, managed } = options;

  const own = async (name: string, chosen: string[] | null): Promise<FoundTool | null> => {
    const company = await companyOrNull(options.company);
    for (const row of await store.list()) {
      if (!row.enabled || (chosen && !chosen.includes(row.id))) continue;
      const tool = parseTools(row).find((entry) => isNamed(name, row, entry.name));
      if (!tool) continue;
      const shared = managedForRow(row, company);
      const feedsWidgets = shared?.feedsWidgets ? shared.id : null;
      const reads =
        !tool.readOnly &&
        feedsWidgets !== null &&
        (await options.widgetToolReads(feedsWidgets, tool.name).catch(() => false));
      const found = await access.resolve(row.id, tool.name, { reads });
      if (!found || found.blocked) continue;
      if (!found.reads) return { refused: "changes" };
      if (found.asks) return { refused: "asks" };
      return {
        tool: {
          place: "own",
          connectorId: row.id,
          connectorName: row.name,
          tool: tool.name,
          feedsWidgets,
        },
      };
    }
    return null;
  };

  const fromCompany = async (name: string): Promise<FoundTool | null> => {
    for (const connector of companyCalledConnectors(await companyOrNull(options.company))) {
      const tool = (await managed.listed(connector.id)).find((entry) => isNamed(name, connector, entry.name));
      if (!tool) continue;
      if (!tool.readOnly) return { refused: "changes" };
      return {
        tool: {
          place: "company",
          connectorId: connector.id,
          connectorName: connector.name,
          tool: tool.name,
          feedsWidgets: connector.id,
        },
      };
    }
    return null;
  };

  return {
    find: async (conversationId, name) => {
      const chosen = await options.chosenIn(conversationId);
      const found = (await own(name, chosen)) ?? (chosen ? null : await fromCompany(name));
      return found ?? { refused: "unknown" };
    },
    read: async (tool, input, signal) => {
      if (tool.place === "own") return access.call(tool.connectorId, tool.tool, input, signal);
      const called = await managed.call(tool.connectorId, tool.tool, input, signal);
      return { output: called.output, isError: called.isError, needsAuth: false };
    },
  };
}
