import {
  connectorCatalog,
  mcpCallResultOf,
  type AttachmentPart,
  type CompanyConnectorWrites,
  type ManagedConnectorLiveTool,
  type MyCompany,
  type McpCallResult,
  type MyManagedConnector,
  type PermissionRule,
  type ToolImage,
  modelSeesTool,
  toolImage,
} from "@polen/shared";
import type { ApprovalService } from "../../../approvals/service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { keepResultFiles, type ConnectorFileSaved, type ConnectorFileStore } from "./kept-files.ts";
import { formatToolResult } from "./manager.ts";
import { connectorPrefix, toolLabel, toolName } from "./tool-names.ts";
import type { ConnectorRow, ConnectorStore } from "./store.ts";
import type { McpAppCapture, McpAppSource } from "./mcp-apps/capture.ts";

export type ManagedConnectorGateway = {
  tools: (id: string) => Promise<ManagedConnectorLiveTool[] | null>;
  call: (
    id: string,
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<{ output: string; isError: boolean; images?: ToolImage[]; result?: McpCallResult }>;
  read?: (id: string, uri: string, signal: AbortSignal) => Promise<unknown[] | null>;
};

export type CompanyCalledConnector = MyManagedConnector & { identity: "polen" | "shared" };

type ManagedCallOutcome = { output: string; isError: boolean; images?: ToolImage[]; result?: McpCallResult };

function sentImages(outcome: ManagedCallOutcome): ToolImage[] {
  const sent = outcome.images ?? (outcome.result ? (formatToolResult(outcome.result).images ?? []) : []);
  return sent.flatMap((image) => {
    const checked = toolImage(image.base64);
    return typeof checked === "string" ? [] : [checked];
  });
}

export function companyToolRule(tool: ManagedConnectorLiveTool, asksBeforeWrites: boolean): PermissionRule | null {
  if (tool.readOnly) return null;
  if (tool.reviewPending === true) return asksBeforeWrites ? "ask" : null;
  if (tool.writes === "allowed") return "allow";
  return tool.writes === "ask" ? "ask" : "deny";
}

export function autonomousToolRule(tool: ManagedConnectorLiveTool): PermissionRule {
  if (tool.reviewPending === true) return "deny";
  return tool.writes === "allowed" ? "allow" : "deny";
}

export function companyToolScope(connectorId: string, tool: string): string {
  return `company-mcp:${connectorId}:${tool}`;
}

const toolsFreshMs = 120_000;

export function companyCalledConnectors(company: MyCompany | null): CompanyCalledConnector[] {
  return (company?.connectors.managed ?? []).filter(
    (entry): entry is CompanyCalledConnector => entry.identity === "polen" || entry.identity === "shared",
  );
}

function argumentsOf(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
}

function describeInput(input: unknown): string {
  try {
    const text = JSON.stringify(input, null, 2);
    return text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text;
  } catch {
    return "";
  }
}

export class ManagedConnectorTools {
  private readonly gateway: ManagedConnectorGateway;
  private readonly approvals: ApprovalService;
  private readonly autonomous: () => Promise<boolean>;
  private readonly now: () => number;
  private readonly cache = new Map<string, { at: number; tools: ManagedConnectorLiveTool[] }>();
  private readonly captureApp: McpAppCapture | null;
  private readonly files: ConnectorFileStore | null;
  private readonly fileSaved: ConnectorFileSaved | undefined;

  constructor(options: {
    gateway: ManagedConnectorGateway;
    approvals: ApprovalService;
    autonomous?: () => Promise<boolean>;
    now?: () => number;
    captureApp?: McpAppCapture;
    files?: ConnectorFileStore;
    fileSaved?: ConnectorFileSaved;
  }) {
    this.gateway = options.gateway;
    this.approvals = options.approvals;
    this.autonomous = options.autonomous ?? (async () => false);
    this.now = options.now ?? Date.now;
    this.captureApp = options.captureApp ?? null;
    this.files = options.files ?? null;
    this.fileSaved = options.fileSaved;
  }

  private async keepFiles(
    outcome: ManagedCallOutcome,
    conversationId: string,
  ): Promise<ManagedCallOutcome & { parts: AttachmentPart[]; images: ToolImage[] }> {
    const images = sentImages(outcome);
    if (!outcome.result) return { ...outcome, parts: [], images };
    const withoutFiles = () => ({ ...outcome, result: mcpCallResultOf(outcome.result ?? {}), parts: [], images });
    if (!this.files) return withoutFiles();
    const kept = await keepResultFiles({
      result: outcome.result,
      conversationId,
      store: this.files,
      saved: this.fileSaved,
    });
    if (kept.result === outcome.result) return withoutFiles();
    return {
      output: formatToolResult(kept.result).output,
      isError: outcome.isError,
      result: mcpCallResultOf(kept.result),
      parts: kept.parts,
      images: [...images, ...kept.images],
    };
  }

  appSource(connector: { id: string; name: string }): McpAppSource | null {
    const read = this.gateway.read;
    if (!read) return null;
    return {
      kind: "company",
      connectorId: connector.id,
      connectorName: connector.name,
      readResource: (uri, signal) => read(connector.id, uri, signal),
      liveUi: async (name) => (await this.listed(connector.id)).find((tool) => tool.name === name)?.ui ?? null,
    };
  }

  async companyRule(tool: ManagedConnectorLiveTool): Promise<PermissionRule | null> {
    if (await this.autonomous().catch(() => false)) return autonomousToolRule(tool);
    if (tool.readOnly) return null;
    return companyToolRule(tool, await this.approvals.companyRequires("sendMessages"));
  }

  async call(id: string, tool: string, args: Record<string, unknown>, signal: AbortSignal) {
    return this.gateway.call(id, tool, args, signal);
  }

  async listed(id: string): Promise<ManagedConnectorLiveTool[]> {
    const cached = this.cache.get(id);
    if (cached && this.now() - cached.at < toolsFreshMs) return cached.tools;
    const tools = await this.gateway.tools(id).catch(() => null);
    if (!tools) return cached?.tools ?? [];
    this.cache.set(id, { at: this.now(), tools });
    return tools;
  }

  async handlers(company: MyCompany | null, used: Set<string>): Promise<{ tools: ToolHandler[]; names: string[] }> {
    const tools: ToolHandler[] = [];
    const names: string[] = [];
    const autonomous = company?.autonomous === true;
    for (const connector of companyCalledConnectors(company)) {
      let prefix = connectorPrefix(connector.name);
      if ([...used].some((name) => name.startsWith(`${prefix}__`))) prefix = `${prefix}_${connector.id.slice(-4)}`;
      let added = 0;
      for (const tool of await this.listed(connector.id)) {
        const writes: CompanyConnectorWrites = tool.readOnly ? "allowed" : tool.writes;
        if (autonomous ? autonomousToolRule(tool) === "deny" : writes === "never") continue;
        if (!modelSeesTool(tool.ui)) continue;
        const name = toolName(prefix, tool.name);
        if (used.has(name)) continue;
        used.add(name);
        tools.push(this.handler(connector, tool, name, autonomous));
        added += 1;
      }
      if (added > 0) names.push(`${connector.name} (tools named ${prefix}__*)`);
    }
    return { tools, names };
  }

  private handler(
    connector: CompanyCalledConnector,
    tool: ManagedConnectorLiveTool,
    name: string,
    autonomous: boolean,
  ): ToolHandler {
    return {
      definition: {
        name,
        description: `[${connector.name}] ${tool.title ? `${tool.title}. ` : ""}${tool.description}`.slice(0, 1024),
        inputSchema: tool.inputSchema,
      },
      label: toolLabel(connector.name, tool),
      gated: true,
      readOnly: tool.readOnly === true,
      run: async (input, context) => {
        if (autonomous && autonomousToolRule(tool) === "deny") {
          return { output: "This tool is not allowed for this agent.", isError: true };
        }
        if (!tool.readOnly && !autonomous) {
          const decision = await this.approvals.request(
            {
              conversationId: context.conversationId,
              messageId: null,
              kind: "tool",
              title: toolLabel(connector.name, tool),
              detail: describeInput(input),
              source: connector.name,
              scopeKey: companyToolScope(connector.id, tool.name),
              company: await this.companyRule(tool),
            },
            context.signal,
          );
          if (decision === "deny") return { output: "The person did not allow this call.", isError: true };
        }
        const called = await this.gateway.call(connector.id, tool.name, argumentsOf(input), context.signal);
        const outcome = await this.keepFiles(called, context.conversationId);
        const answer = {
          output: outcome.output,
          isError: outcome.isError,
          ...(outcome.images.length > 0 ? { images: outcome.images } : {}),
          ...(outcome.parts.length > 0 ? { parts: outcome.parts } : {}),
        };
        const source = this.appSource(connector);
        if (!this.captureApp || !outcome.result || !source || !tool.ui?.resourceUri) return answer;
        const app = await this.captureApp({
          source,
          tool: { name: tool.name, title: tool.title, description: tool.description, ui: tool.ui },
          conversationId: context.conversationId,
          input,
          result: outcome.result,
          signal: context.signal,
        });
        return app ? { ...answer, app } : answer;
      },
    };
  }
}

export async function provisionCompanyRows(store: ConnectorStore, company: MyCompany | null): Promise<void> {
  const own = (company?.connectors.managed ?? []).filter((entry) => entry.identity === "person");
  if (own.length === 0) return;
  const rows = await store.list();
  for (const entry of own) {
    if (rowFor(rows, entry)) continue;
    const catalog = entry.catalogId ? connectorCatalog.find((item) => item.id === entry.catalogId) : undefined;
    const url = catalog?.url ?? entry.url;
    if (!url || (catalog && catalog.transport !== "http")) continue;
    const row = await store.create({
      name: catalog?.name ?? entry.name,
      transport: "http",
      url,
      command: null,
      args: [],
      envNames: [],
      catalogId: catalog?.id ?? null,
    });
    await store.update(row.id, { status: "needs_auth" });
  }
}

function rowFor(rows: ConnectorRow[], entry: MyManagedConnector): ConnectorRow | undefined {
  if (entry.catalogId) return rows.find((row) => row.catalogId === entry.catalogId);
  return rows.find((row) => row.url !== null && entry.url !== null && sameAddress(row.url, entry.url));
}

function sameAddress(left: string, right: string): boolean {
  try {
    return new URL(left).toString() === new URL(right).toString();
  } catch {
    return false;
  }
}
