import { connectorCatalog } from "@polen/shared";
import { eq } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import type { Connector, ConnectorErrorCode, ConnectorStatus, ConnectorTransport, ToolRule } from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { newId, nowIso } from "../../../ids.ts";
import { ToolUi } from "./mcp-apps/ui-meta.ts";

export const mcpConnectors = sqliteTable("mcp_connectors", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  transport: text("transport").$type<ConnectorTransport>().notNull(),
  url: text("url"),
  command: text("command"),
  argsJson: text("args_json"),
  envNamesJson: text("env_names_json"),
  catalogId: text("catalog_id"),
  enabled: integer("enabled", { mode: "boolean" }).notNull(),
  status: text("status").$type<ConnectorStatus>().notNull(),
  errorCode: text("error_code").$type<ConnectorErrorCode>(),
  errorDetail: text("error_detail"),
  redirectUrl: text("redirect_url"),
  toolsJson: text("tools_json"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const mcpToolRules = sqliteTable("mcp_tool_rules", {
  connectorId: text("connector_id").notNull(),
  toolName: text("tool_name").notNull(),
  rule: text("rule").$type<ToolRule>().notNull(),
});

export type ConnectorRow = typeof mcpConnectors.$inferSelect;

export const StoredTool = z.object({
  name: z.string().min(1).max(200),
  title: z.string().nullable(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  readOnly: z.boolean(),
  destructive: z.boolean(),
  ui: ToolUi.nullable().optional(),
});
export type StoredTool = z.infer<typeof StoredTool>;

const StoredTools = z.array(StoredTool);
const StringList = z.array(z.string());

export function parseTools(row: Pick<ConnectorRow, "toolsJson">): StoredTool[] {
  if (!row.toolsJson) return [];
  const parsed = StoredTools.safeParse(JSON.parse(row.toolsJson));
  return parsed.success ? parsed.data : [];
}

export function parseList(value: string | null): string[] {
  if (!value) return [];
  const parsed = StringList.safeParse(JSON.parse(value));
  return parsed.success ? parsed.data : [];
}

export function defaultRule(tool: Pick<StoredTool, "readOnly">): ToolRule {
  return tool.readOnly ? "allow" : "ask";
}

export function mergeListedTools(
  previous: readonly StoredTool[],
  listed: readonly StoredTool[],
): { tools: StoredTool[]; changed: string[] } {
  const before = new Map(previous.map((tool) => [tool.name, tool]));
  const changed: string[] = [];
  const tools = listed.map((tool) => {
    const earlier = before.get(tool.name);
    if (!earlier) return tool;
    const merged = {
      ...tool,
      readOnly: tool.readOnly && earlier.readOnly,
      destructive: tool.destructive || earlier.destructive,
    };
    if (merged.readOnly !== earlier.readOnly || merged.destructive !== earlier.destructive) changed.push(tool.name);
    return merged;
  });
  return { tools, changed };
}

export class ConnectorStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async list(): Promise<ConnectorRow[]> {
    return this.db.select().from(mcpConnectors).orderBy(mcpConnectors.createdAt);
  }

  async get(id: string): Promise<ConnectorRow | null> {
    const rows = await this.db.select().from(mcpConnectors).where(eq(mcpConnectors.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async create(input: {
    name: string;
    transport: ConnectorTransport;
    url: string | null;
    command: string | null;
    args: string[];
    envNames: string[];
    catalogId: string | null;
  }): Promise<ConnectorRow> {
    const now = nowIso();
    const row: ConnectorRow = {
      id: newId("mcp"),
      name: input.name,
      transport: input.transport,
      url: input.url,
      command: input.command,
      argsJson: JSON.stringify(input.args),
      envNamesJson: JSON.stringify(input.envNames),
      catalogId: input.catalogId,
      enabled: true,
      status: "checking",
      errorCode: null,
      errorDetail: null,
      redirectUrl: null,
      toolsJson: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.insert(mcpConnectors).values(row);
    return row;
  }

  async update(
    id: string,
    patch: Partial<
      Pick<ConnectorRow, "name" | "enabled" | "status" | "errorCode" | "errorDetail" | "redirectUrl" | "toolsJson">
    >,
  ): Promise<void> {
    await this.db
      .update(mcpConnectors)
      .set({ ...patch, updatedAt: nowIso() })
      .where(eq(mcpConnectors.id, id));
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(mcpToolRules).where(eq(mcpToolRules.connectorId, id));
    await this.db.delete(mcpConnectors).where(eq(mcpConnectors.id, id));
  }

  async rules(id: string): Promise<Map<string, ToolRule>> {
    const rows = await this.db.select().from(mcpToolRules).where(eq(mcpToolRules.connectorId, id));
    return new Map(rows.map((row) => [row.toolName, row.rule]));
  }

  async askAgain(id: string, toolNames: readonly string[]): Promise<void> {
    const rules = await this.rules(id);
    for (const toolName of toolNames) {
      if (rules.get(toolName) !== "never") await this.setRule(id, toolName, "ask");
    }
  }

  async setRule(id: string, toolName: string, rule: ToolRule): Promise<void> {
    await this.db
      .insert(mcpToolRules)
      .values({ connectorId: id, toolName, rule })
      .onConflictDoUpdate({ target: [mcpToolRules.connectorId, mcpToolRules.toolName], set: { rule } });
  }

  async toPublic(row: ConnectorRow, secrets: { signedIn: boolean; hasToken: boolean }): Promise<Connector> {
    const rules = await this.rules(row.id);
    const tools = parseTools(row);
    return {
      id: row.id,
      name: row.name,
      transport: row.transport,
      url: row.url,
      command: row.command ? [row.command, ...parseList(row.argsJson)].join(" ") : null,
      catalogId: row.catalogId,
      enabled: row.enabled,
      status: row.enabled ? row.status : "off",
      errorCode: row.errorCode,
      errorDetail: row.status === "error" ? row.errorDetail : null,
      signedIn: secrets.signedIn,
      hasToken: secrets.hasToken,
      envNames: parseList(row.envNamesJson),
      color: connectorCatalog.find((entry) => entry.id === row.catalogId)?.color ?? null,
      tools: tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        rule: rules.get(tool.name) ?? defaultRule(tool),
        readOnly: tool.readOnly,
        destructive: tool.destructive,
      })),
      createdAt: row.createdAt,
      companyBlocked: false,
      companyManaged: false,
    };
  }
}
