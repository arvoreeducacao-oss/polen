import type { ApprovalService } from "../../../approvals/service.ts";
import type { PermissionRule } from "@polen/shared";
import {
  companyConnectorRule,
  companyOrNull,
  companyToolAccess,
  connectorToolAsks,
  connectorToolCompany,
  connectorToolRules,
  type CompanySource,
} from "./company-rules.ts";
import { allowedByItsCaller } from "./elicitation.ts";
import type { ConnectorManager } from "./manager.ts";
import { defaultRule, parseTools, type ConnectorRow, type ConnectorStore } from "./store.ts";
import { connectorPrefix, toolLabel } from "./tool-names.ts";

export type ConnectorToolAccess = {
  connectorId: string;
  connectorName: string;
  tool: string;
  label: string;
  reads: boolean;
  destructive: boolean;
  blocked: boolean;
  asks: boolean;
  company: PermissionRule | null;
  person: PermissionRule | null;
};

export type ConnectorCallOutcome = { output: string; isError: boolean; needsAuth: boolean };

export type ConnectorAccess = {
  resolve: (reference: string, tool: string, known?: { reads: boolean }) => Promise<ConnectorToolAccess | null>;
  call: (
    connectorId: string,
    tool: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<ConnectorCallOutcome>;
};

const usableStatuses = new Set(["ready", "checking", "error", "needs_auth"]);

function matching(rows: ConnectorRow[], reference: string): ConnectorRow | null {
  const byId = rows.find((row) => row.id === reference);
  if (byId) return byId;
  for (const pick of [
    (row: ConnectorRow) => row.catalogId === reference,
    (row: ConnectorRow) => connectorPrefix(row.name) === reference,
  ]) {
    const found = rows.filter(pick);
    if (found.length === 1) return found[0] ?? null;
    if (found.length > 1) return null;
  }
  return null;
}

export function connectorAccess(options: {
  store: ConnectorStore;
  manager: Pick<ConnectorManager, "callTool">;
  approvals: Pick<ApprovalService, "companyRequires">;
  company?: CompanySource;
}): ConnectorAccess {
  const { store, manager, approvals } = options;
  return {
    resolve: async (reference, toolName, known) => {
      const company = await companyOrNull(options.company);
      const rows = (await store.list()).filter(
        (row) => row.enabled && usableStatuses.has(row.status) && companyConnectorRule(row, company).usable,
      );
      const row = matching(rows, reference);
      if (!row) return null;
      const stored = parseTools(row).find((entry) => entry.name === toolName);
      if (!stored) return null;
      const tool = known?.reads ? { ...stored, readOnly: true } : stored;
      const chosen = (await store.rules(row.id)).get(tool.name);
      const rule = chosen ?? defaultRule(tool);
      const access = companyToolAccess(companyConnectorRule(row, company), tool);
      const rules = connectorToolRules(chosen, access);
      const companyRule = await connectorToolCompany(rules, () => approvals.companyRequires("sendMessages"));
      return {
        connectorId: row.id,
        connectorName: row.name,
        tool: tool.name,
        label: toolLabel(row.name, tool),
        reads: access.reads,
        destructive: tool.destructive,
        blocked: rule === "never" || access.writes === "never",
        asks: connectorToolAsks(rules, companyRule),
        company: companyRule,
        person: rules.person,
      };
    },
    call: async (connectorId, tool, input, signal) => {
      const row = await store.get(connectorId);
      if (!row) return { output: "This connector is not connected.", isError: true, needsAuth: false };
      const result = await manager.callTool(row, tool, input, signal, undefined, allowedByItsCaller);
      return { output: result.output, isError: result.isError, needsAuth: result.needsAuth === true };
    },
  };
}
