import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { McpAppCsp, McpAppPermission, McpCallResult } from "@polen/shared";
import type { Database } from "../../../../db/client.ts";
import { newId, nowIso } from "../../../../ids.ts";
import type { AppDocument } from "./ui-meta.ts";

export type McpAppSourceKind = "local" | "company";

export const mcpApps = sqliteTable("mcp_apps", {
  id: text("id").primaryKey(),
  source: text("source").$type<McpAppSourceKind>().notNull().default("local"),
  conversationId: text("conversation_id").notNull(),
  connectorId: text("connector_id").notNull(),
  connectorName: text("connector_name").notNull(),
  tool: text("tool").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  resourceUri: text("resource_uri").notNull(),
  documentHash: text("document_hash").notNull(),
  cspJson: text("csp_json").notNull(),
  permissionsJson: text("permissions_json").notNull(),
  prefersBorder: integer("prefers_border", { mode: "boolean" }).notNull(),
  inputJson: text("input_json").notNull(),
  resultJson: text("result_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const mcpAppDocuments = sqliteTable("mcp_app_documents", {
  hash: text("hash").primaryKey(),
  html: text("html").notNull(),
  createdAt: text("created_at").notNull(),
});

export type StoredMcpApp = {
  id: string;
  source: McpAppSourceKind;
  conversationId: string;
  connectorId: string;
  connectorName: string;
  tool: string;
  title: string;
  description: string | null;
  resourceUri: string;
  csp: McpAppCsp;
  permissions: McpAppPermission[];
  prefersBorder: boolean;
  input: Record<string, unknown>;
  result: McpCallResult;
  createdAt: string;
};

export type NewMcpApp = Omit<StoredMcpApp, "id" | "createdAt" | "csp" | "permissions" | "prefersBorder"> & {
  document: AppDocument;
};

const Input = z.record(z.string(), z.unknown());
const Permissions = z.array(McpAppPermission);

function parsed<T>(schema: z.ZodType<T>, text: string, fallback: T): T {
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? result.data : fallback;
  } catch {
    return fallback;
  }
}

function toStored(row: typeof mcpApps.$inferSelect): StoredMcpApp {
  return {
    id: row.id,
    source: row.source === "company" ? "company" : "local",
    conversationId: row.conversationId,
    connectorId: row.connectorId,
    connectorName: row.connectorName,
    tool: row.tool,
    title: row.title,
    description: row.description,
    resourceUri: row.resourceUri,
    csp: parsed(McpAppCsp, row.cspJson, {}),
    permissions: parsed(Permissions, row.permissionsJson, []),
    prefersBorder: row.prefersBorder,
    input: parsed(Input, row.inputJson, {}),
    result: parsed(McpCallResult, row.resultJson, { content: [] }),
    createdAt: row.createdAt,
  };
}

export class McpAppStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async add(app: NewMcpApp): Promise<StoredMcpApp> {
    const createdAt = nowIso();
    const hash = createHash("sha256").update(app.document.html).digest("hex");
    await this.db
      .insert(mcpAppDocuments)
      .values({ hash, html: app.document.html, createdAt })
      .onConflictDoNothing({ target: mcpAppDocuments.hash });
    const row: typeof mcpApps.$inferInsert = {
      id: newId("mapp"),
      source: app.source,
      conversationId: app.conversationId,
      connectorId: app.connectorId,
      connectorName: app.connectorName,
      tool: app.tool,
      title: app.title,
      description: app.description,
      resourceUri: app.resourceUri,
      documentHash: hash,
      cspJson: JSON.stringify(app.document.csp),
      permissionsJson: JSON.stringify(app.document.permissions),
      prefersBorder: app.document.prefersBorder,
      inputJson: JSON.stringify(app.input),
      resultJson: JSON.stringify(app.result),
      createdAt,
    };
    await this.db.insert(mcpApps).values(row);
    const { document, ...rest } = app;
    return {
      ...rest,
      id: row.id,
      csp: document.csp,
      permissions: document.permissions,
      prefersBorder: document.prefersBorder,
      createdAt,
    };
  }

  async get(id: string): Promise<StoredMcpApp | null> {
    const [row] = await this.db.select().from(mcpApps).where(eq(mcpApps.id, id)).limit(1);
    return row ? toStored(row) : null;
  }

  async document(id: string): Promise<{ app: StoredMcpApp; html: string } | null> {
    const [row] = await this.db
      .select({ app: mcpApps, html: mcpAppDocuments.html })
      .from(mcpApps)
      .innerJoin(mcpAppDocuments, eq(mcpAppDocuments.hash, mcpApps.documentHash))
      .where(eq(mcpApps.id, id))
      .limit(1);
    return row ? { app: toStored(row.app), html: row.html } : null;
  }
}
