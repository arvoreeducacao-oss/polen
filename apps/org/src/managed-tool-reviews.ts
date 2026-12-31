import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  ManagedConnectorToolKind,
  type CompanyAgentPolicy,
  type CompanyAgentWrites,
  type CompanyConnectorWrites,
  type ManagedCompanyConnector,
  type ManagedConnectorLiveTool,
  type ManagedConnectorPendingTool,
  type ManagedConnectorTool,
} from "@polen/shared";

export type ToolReview = { kind: ManagedConnectorToolKind; readOnly: boolean; destructive: boolean };
export type ToolStanding = ManagedConnectorToolKind | "pending";
export type ReviewedFrom = ManagedConnectorToolKind | "new" | "changed";

type Reviewable = Pick<ManagedCompanyConnector, "tools" | "toolRules" | "toolKinds" | "pendingTools">;
type ToolWithSchema = ManagedConnectorTool & { description: string; inputSchema: Record<string, unknown> };

const ReviewRow = z.object({
  connector_id: z.string(),
  tool_name: z.string(),
  reads: z.boolean(),
  read_only_hint: z.boolean(),
  destructive_hint: z.boolean(),
});

const toolColumns = `tool(name text, "readOnly" boolean, destructive boolean)`;

export async function reviewsByConnector(sql: Sql): Promise<Map<string, Map<string, ToolReview>>> {
  const result = await sql.query(
    "SELECT connector_id, tool_name, reads, read_only_hint, destructive_hint FROM org_managed_connector_tool_reviews",
  );
  const byConnector = new Map<string, Map<string, ToolReview>>();
  for (const raw of result.rows) {
    const row = ReviewRow.parse(raw);
    const reviews = byConnector.get(row.connector_id) ?? new Map<string, ToolReview>();
    reviews.set(row.tool_name, {
      kind: row.reads ? "read" : "write",
      readOnly: row.read_only_hint,
      destructive: row.destructive_hint,
    });
    byConnector.set(row.connector_id, reviews);
  }
  return byConnector;
}

function sameHints(tool: ManagedConnectorTool, review: ToolReview): boolean {
  return tool.readOnly === review.readOnly && tool.destructive === review.destructive;
}

export function reviewedTools(
  tools: readonly ManagedConnectorTool[] | null,
  reviews: ReadonlyMap<string, ToolReview>,
): { toolKinds: Record<string, ManagedConnectorToolKind>; pendingTools: ManagedConnectorPendingTool[] } {
  const kinds: [string, ManagedConnectorToolKind][] = [];
  const pendingTools: ManagedConnectorPendingTool[] = [];
  for (const tool of tools ?? []) {
    const review = reviews.get(tool.name);
    if (review && sameHints(tool, review)) {
      kinds.push([tool.name, review.kind]);
      continue;
    }
    pendingTools.push({
      name: tool.name,
      title: tool.title,
      readOnly: tool.readOnly,
      destructive: tool.destructive,
      reviewed: review ? { kind: review.kind, readOnly: review.readOnly, destructive: review.destructive } : null,
    });
  }
  return { toolKinds: Object.fromEntries(kinds), pendingTools };
}

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function pendingEntry(connector: Reviewable, name: string): ManagedConnectorPendingTool | undefined {
  return connector.pendingTools?.find((tool) => tool.name === name);
}

export function toolStanding(connector: Reviewable, name: string): ToolStanding {
  if (pendingEntry(connector, name)) return "pending";
  const kind = ManagedConnectorToolKind.safeParse(own(connector.toolKinds, name));
  return kind.success ? kind.data : "pending";
}

export function reviewedFrom(connector: Reviewable, name: string): ReviewedFrom {
  const standing = toolStanding(connector, name);
  if (standing !== "pending") return standing;
  return pendingEntry(connector, name)?.reviewed ? "changed" : "new";
}

function pendingWouldRead(connector: Reviewable, tool: ManagedConnectorTool): boolean {
  const reviewed = pendingEntry(connector, tool.name)?.reviewed ?? null;
  return reviewed ? reviewed.kind === "read" : tool.readOnly;
}

export function companyToolWrites(connector: Reviewable, tool: ManagedConnectorTool): CompanyConnectorWrites {
  const standing = toolStanding(connector, tool.name);
  if (standing === "read") return "allowed";
  const named = own(connector.toolRules, tool.name);
  if (standing === "write") return named ?? "never";
  if (named) return named === "allowed" ? "ask" : named;
  return pendingWouldRead(connector, tool) ? "ask" : "never";
}

export function agentToolWrites(
  connector: Reviewable,
  tool: ManagedConnectorTool,
  policy: CompanyAgentPolicy,
): CompanyAgentWrites {
  const standing = toolStanding(connector, tool.name);
  if (standing === "pending") return "never";
  if (standing === "read") return policy.reads;
  const named = own(connector.toolRules, tool.name) ?? "never";
  return named === "never" ? "never" : policy.writes;
}

export function agentToolRules(connector: Reviewable, policy: CompanyAgentPolicy): Record<string, CompanyAgentWrites> {
  return Object.fromEntries(
    (connector.tools ?? []).map((tool) => [tool.name, agentToolWrites(connector, tool, policy)]),
  );
}

export function companyToolRules(connector: Reviewable): Record<string, CompanyConnectorWrites> {
  const pending = connector.pendingTools ?? [];
  const pendingNames = new Set(pending.map((tool) => tool.name));
  return Object.fromEntries([
    ...Object.entries(connector.toolRules).filter(([name]) => !pendingNames.has(name)),
    ...pending.map((tool): [string, CompanyConnectorWrites] => [tool.name, companyToolWrites(connector, tool)]),
  ]);
}

export function companyKnownTools(connector: Reviewable): { name: string; readOnly: boolean }[] | null {
  if (!connector.tools) return null;
  return connector.tools.map((tool) => ({ name: tool.name, readOnly: toolStanding(connector, tool.name) === "read" }));
}

export function companyLiveTool(
  connector: Reviewable,
  tool: ToolWithSchema,
  policy: CompanyAgentPolicy | null = null,
): ManagedConnectorLiveTool {
  const reviewed = pendingEntry(connector, tool.name)?.reviewed ?? null;
  const standing = toolStanding(connector, tool.name);
  return {
    ...tool,
    readOnly: standing === "read",
    destructive: tool.destructive || reviewed?.destructive === true,
    writes: policy ? agentToolWrites(connector, tool, policy) : companyToolWrites(connector, tool),
    reviewPending: standing === "pending" && !Object.hasOwn(connector.toolRules, tool.name),
  };
}

export async function pinFirstListing(sql: Sql, id: string, tools: readonly ManagedConnectorTool[]): Promise<void> {
  const first = await sql.query(
    "UPDATE org_managed_connectors SET tools_pinned_at = now() WHERE id = $1 AND tools_pinned_at IS NULL RETURNING id",
    [id],
  );
  if (first.rows.length === 0) return;
  await sql.query(
    `INSERT INTO org_managed_connector_tool_reviews (connector_id, tool_name, reads, read_only_hint, destructive_hint)
     SELECT $1, tool.name, tool."readOnly", tool."readOnly", tool.destructive
     FROM jsonb_to_recordset($2::jsonb) AS ${toolColumns}
     ON CONFLICT DO NOTHING`,
    [id, JSON.stringify(tools)],
  );
}

export async function saveToolReview(
  sql: Sql,
  id: string,
  tool: ManagedConnectorTool,
  kind: ManagedConnectorToolKind,
  reviewer: string,
): Promise<void> {
  await sql.query(
    `INSERT INTO org_managed_connector_tool_reviews
       (connector_id, tool_name, reads, read_only_hint, destructive_hint, reviewed_by, reviewed_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (connector_id, tool_name) DO UPDATE SET reads = EXCLUDED.reads,
       read_only_hint = EXCLUDED.read_only_hint, destructive_hint = EXCLUDED.destructive_hint,
       reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at`,
    [id, tool.name, kind === "read", tool.readOnly, tool.destructive, reviewer],
  );
}
