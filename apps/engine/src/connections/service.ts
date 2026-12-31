import { mkdirSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  anthropicModelBehindGateway,
  knownModel,
  reasoningEfforts,
  modelDisplayName,
  providers,
  type CodeEngine,
  type CompanyEngine,
  type Connection,
  type CreateConnectionBody,
  type DetectedPlan,
  type ModelOption,
  type ProviderId,
  type UpdateConnectionBody,
} from "@polen/shared";
import type { Database } from "../db/client.ts";
import { cliSessions, connections, conversations } from "../db/schema.ts";
import { newId, nowIso } from "../ids.ts";
import { connectionKeyName, type KeyStore } from "../keystore/key-store.ts";
import { CompanyAdapter, companyConnectionId, orgConnectionIdOf } from "../company/adapter.ts";
import type { CompanyClient } from "../company/client.ts";
import { AnthropicAdapter } from "../providers/anthropic.ts";
import { ClaudeCodeAdapter } from "../providers/cli/claude-code.ts";
import { CodexAdapter } from "../providers/cli/codex.ts";
import { GeminiCliAdapter } from "../providers/cli/gemini-cli.ts";
import { OpenAiCompatibleAdapter } from "../providers/openai-compatible.ts";
import type { OutboundFetch } from "../net/outbound-fetch.ts";
import type { CliSessionStore, DiscoveredModel, ProviderAdapter, UsageWindow } from "../providers/types.ts";

export type ConnectionRow = typeof connections.$inferSelect;

type CompanyRow = ConnectionRow & { engines: CodeEngine[] };

export type DesktopConnections = {
  owns: (id: string) => boolean;
  rows: () => ConnectionRow[];
  adapter: (id: string, shared: { workRoot: string; sessions: CliSessionStore }) => ProviderAdapter | null;
};

const companyPositionBase = 10_000;
const companyCreatedAt = new Date(0).toISOString();

function codeEngineOf(engine: CompanyEngine): CodeEngine {
  return engine === "chat" ? "moss_agent" : engine;
}

const StoredModels = z.array(
  z.object({
    modelId: z.string(),
    label: z.string(),
    contextTokens: z.number().nullable(),
    supportsEffort: z.boolean(),
    supportsImages: z.boolean(),
    inputPerMillionUsd: z.number().nullable(),
    outputPerMillionUsd: z.number().nullable(),
  }),
);

const StoredWindow = z.object({
  status: z.enum(["allowed", "allowed_warning", "rejected"]),
  utilization: z.number().nullable(),
  resetsAt: z.string().nullable(),
  window: z.string().nullable(),
});

export class ConnectionError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export class ConnectionService {
  private readonly db: Database;
  private readonly keys: KeyStore;
  private readonly workRoot: string;
  private readonly cliEnv: NodeJS.ProcessEnv;
  private readonly planShell: boolean;
  private readonly company: CompanyClient | null;
  private readonly desktop: DesktopConnections | null;
  private readonly outbound: OutboundFetch | null;

  constructor(options: {
    db: Database;
    keys: KeyStore;
    workRoot: string;
    cliEnv?: NodeJS.ProcessEnv;
    planShell?: boolean;
    company?: CompanyClient | null;
    desktop?: DesktopConnections | null;
    outbound?: OutboundFetch | null;
  }) {
    this.db = options.db;
    this.outbound = options.outbound ?? null;
    this.company = options.company ?? null;
    this.desktop = options.desktop ?? null;
    this.keys = options.keys;
    this.workRoot = options.workRoot;
    this.cliEnv = options.cliEnv ?? process.env;
    this.planShell = options.planShell ?? true;
    mkdirSync(this.workRoot, { recursive: true, mode: 0o700 });
  }

  async list(): Promise<Connection[]> {
    const rows = await this.db.select().from(connections).orderBy(connections.position);
    const company = await this.companyRows();
    return [
      ...rows.map((row) => this.toConnection(row)),
      ...company.map((row) => this.toConnection(row)),
      ...(await this.desktopRows()).map((row) => this.toConnection(row)),
    ];
  }

  private async desktopRows(): Promise<ConnectionRow[]> {
    const rows = this.desktop?.rows() ?? [];
    if (rows.length === 0 || !this.company) return rows;
    const company = await this.company.me().catch(() => null);
    if (!company) return this.company.place() === null ? rows : [];
    const bring = company.policies.bring;
    return rows.filter((row) => (row.kind === "local" ? bring.localModels : bring.ownPlans));
  }

  async get(id: string): Promise<ConnectionRow | null> {
    if (orgConnectionIdOf(id) !== null) return (await this.companyRows()).find((row) => row.id === id) ?? null;
    if (this.desktop?.owns(id)) return (await this.desktopRows()).find((row) => row.id === id) ?? null;
    return (await this.db.query.connections.findFirst({ where: eq(connections.id, id) })) ?? null;
  }

  private async companyRows(): Promise<CompanyRow[]> {
    const company = await this.company?.me();
    if (!company) return [];
    const blocked = company.limit.state === "blocked";
    return company.connections.map((connection, index) => ({
      id: companyConnectionId(connection.id),
      provider: connection.provider,
      kind: "company",
      label: connection.label,
      baseUrl: null,
      account: company.company.name,
      status: blocked ? "limited" : "ready",
      errorCode: null,
      limitResetsAt: blocked ? company.limit.resetsAt : null,
      usageWindow: null,
      position: companyPositionBase + index,
      modelsJson: JSON.stringify(
        connection.models.map((model): DiscoveredModel => {
          const known = knownModel(connection.provider, model.id);
          return {
            modelId: model.id,
            label: modelDisplayName(model.label, model.id),
            contextTokens:
              (known ?? anthropicModelBehindGateway(connection.provider, model.id))?.contextTokens ??
              model.contextTokens ??
              null,
            supportsEffort: reasoningEfforts(connection.provider, model.id).length > 0,
            supportsImages:
              (known ?? anthropicModelBehindGateway(connection.provider, model.id))?.supportsImages ?? false,
            inputPerMillionUsd: null,
            outputPerMillionUsd: null,
          };
        }),
      ),
      createdAt: companyCreatedAt,
      engines: connection.engines.map(codeEngineOf),
    }));
  }

  private assertOwnConnection(id: string): void {
    if (orgConnectionIdOf(id) !== null || this.desktop?.owns(id)) throw new ConnectionError("not_found");
  }

  async create(body: CreateConnectionBody): Promise<Connection> {
    const info = providers[body.provider];
    if (info.needsKey && !body.apiKey) throw new ConnectionError("missing_key");
    const baseUrl = body.baseUrl ?? info.defaultBaseUrl ?? null;
    if (info.needsBaseUrl && !baseUrl) throw new ConnectionError("missing_base_url");
    if (info.kind === "plan") {
      const existing = await this.db.query.connections.findFirst({ where: eq(connections.provider, body.provider) });
      if (existing) return this.toConnection((await this.refresh(existing.id)) ?? existing);
    }
    const all = await this.db.select({ id: connections.id }).from(connections);
    const id = newId("con");
    await this.db.insert(connections).values({
      id,
      provider: body.provider,
      kind: info.kind,
      label: body.label ?? info.name,
      baseUrl,
      account: null,
      status: "checking",
      errorCode: null,
      limitResetsAt: null,
      usageWindow: null,
      position: all.length,
      modelsJson: null,
      createdAt: nowIso(),
    });
    if (body.apiKey) this.keys.set(connectionKeyName(id), body.apiKey);
    const refreshed = await this.refresh(id);
    if (!refreshed) throw new ConnectionError("not_found");
    return this.toConnection(refreshed);
  }

  async update(id: string, body: UpdateConnectionBody): Promise<Connection> {
    this.assertOwnConnection(id);
    const row = await this.get(id);
    if (!row) throw new ConnectionError("not_found");
    if (body.apiKey) this.keys.set(connectionKeyName(id), body.apiKey);
    await this.db
      .update(connections)
      .set({
        ...(body.label ? { label: body.label } : {}),
        ...(body.baseUrl ? { baseUrl: body.baseUrl } : {}),
        ...(body.position !== undefined ? { position: body.position } : {}),
      })
      .where(eq(connections.id, id));
    const refreshed = body.apiKey || body.baseUrl ? await this.refresh(id) : await this.get(id);
    if (!refreshed) throw new ConnectionError("not_found");
    return this.toConnection(refreshed);
  }

  async reorder(ids: string[]): Promise<void> {
    for (const [position, id] of ids.filter((item) => orgConnectionIdOf(item) === null).entries()) {
      await this.db.update(connections).set({ position }).where(eq(connections.id, id));
    }
  }

  async remove(id: string): Promise<void> {
    this.assertOwnConnection(id);
    this.keys.delete(connectionKeyName(id));
    await this.db.delete(cliSessions).where(eq(cliSessions.connectionId, id));
    await this.db.delete(connections).where(eq(connections.id, id));
  }

  async refresh(id: string): Promise<ConnectionRow | null> {
    const row = await this.get(id);
    if (!row) return null;
    await this.db.update(connections).set({ status: "checking" }).where(eq(connections.id, id));
    const adapter = this.adapterFor(row);
    const result = await adapter.check().catch(() => ({ ok: false as const, code: "unknown" as const }));
    if (!result.ok) {
      await this.db.update(connections).set({ status: "error", errorCode: result.code }).where(eq(connections.id, id));
      return this.get(id);
    }
    const models = await adapter.listModels().catch((): DiscoveredModel[] => []);
    await this.db
      .update(connections)
      .set({
        status: models.length > 0 ? "ready" : "error",
        errorCode: models.length > 0 ? null : "no_models",
        account: result.account,
        modelsJson: JSON.stringify(models),
        limitResetsAt: null,
      })
      .where(eq(connections.id, id));
    return this.get(id);
  }

  async detectPlans(): Promise<DetectedPlan[]> {
    const planProviders: ProviderId[] = ["claude_code", "codex", "gemini_cli"];
    return Promise.all(
      planProviders.map(async (provider) => {
        const adapter = this.adapterFor({ id: "detect", provider, baseUrl: null });
        const result = await adapter.check().catch(() => ({ ok: false as const, code: "unknown" as const }));
        return {
          provider,
          installed: result.ok || result.code !== "cli_missing",
          signedIn: result.ok,
          account: result.ok ? result.account : null,
          version: null,
        };
      }),
    );
  }

  async checkPlan(provider: ProviderId): Promise<{ signedIn: boolean; account: string | null }> {
    const adapter = this.adapterFor({ id: "detect", provider, baseUrl: null });
    const result = await adapter.check().catch(() => ({ ok: false as const, code: "unknown" as const }));
    return result.ok ? { signedIn: true, account: result.account } : { signedIn: false, account: null };
  }

  async refreshProvider(provider: ProviderId): Promise<void> {
    const rows = await this.db
      .select({ id: connections.id })
      .from(connections)
      .where(eq(connections.provider, provider));
    for (const row of rows) await this.refresh(row.id);
  }

  private async isIncognitoChat(conversationId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ incognito: conversations.incognito })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    return row?.incognito ?? false;
  }

  adapterFor(row: Pick<ConnectionRow, "id" | "provider" | "baseUrl">): ProviderAdapter {
    const desktopAdapter = this.desktop?.owns(row.id)
      ? this.desktop.adapter(row.id, { workRoot: this.workRoot, sessions: this.cliSessionStore() })
      : null;
    if (desktopAdapter) return desktopAdapter;
    const orgConnectionId = orgConnectionIdOf(row.id);
    if (orgConnectionId !== null && this.company) {
      const models = "modelsJson" in row ? StoredModels.safeParse(JSON.parse(String(row.modelsJson ?? "[]"))) : null;
      return new CompanyAdapter({
        client: this.company,
        orgConnectionId,
        provider: row.provider,
        models: models?.success ? models.data : [],
        isIncognito: (conversationId) => this.isIncognitoChat(conversationId),
      });
    }
    const apiKey = this.keys.get(connectionKeyName(row.id));
    const outbound = this.outbound ? { outbound: this.outbound } : {};
    switch (row.provider) {
      case "anthropic":
        return new AnthropicAdapter({ apiKey: apiKey ?? "", baseUrl: row.baseUrl, ...outbound });
      case "openai":
      case "google":
      case "openrouter":
      case "vercel":
      case "mistral":
      case "custom":
      case "ollama":
      case "lmstudio":
        return new OpenAiCompatibleAdapter({ provider: row.provider, apiKey, baseUrl: row.baseUrl, ...outbound });
      case "claude_code":
        return new ClaudeCodeAdapter({
          connectionId: row.id,
          workRoot: this.workRoot,
          sessions: this.cliSessionStore(),
          env: this.cliEnv,
        });
      case "codex":
        return new CodexAdapter({
          connectionId: row.id,
          workRoot: this.workRoot,
          sessions: this.cliSessionStore(),
          env: this.cliEnv,
          shell: this.planShell,
        });
      case "gemini_cli":
        return new GeminiCliAdapter({ workRoot: this.workRoot, env: this.cliEnv });
    }
  }

  async models(): Promise<ModelOption[]> {
    const rows = [
      ...(await this.db.select().from(connections).orderBy(connections.position)),
      ...(await this.companyRows()),
      ...(await this.desktopRows()),
    ];
    const options: ModelOption[] = [];
    for (const row of rows) {
      if (row.status === "error" || !row.modelsJson) continue;
      const parsed = StoredModels.safeParse(JSON.parse(row.modelsJson));
      if (!parsed.success) continue;
      for (const model of sortModels(row.provider, parsed.data)) {
        const known = knownModel(row.provider, model.modelId);
        options.push({
          connectionId: row.id,
          provider: row.provider,
          modelId: model.modelId,
          label: modelDisplayName(model.label, model.modelId),
          contextTokens: model.contextTokens,
          inputPerMillionUsd: row.kind === "api_key" ? model.inputPerMillionUsd : null,
          outputPerMillionUsd: row.kind === "api_key" ? model.outputPerMillionUsd : null,
          efforts: model.supportsEffort ? (known?.efforts ?? ["low", "medium", "high"]) : [],
          defaultEffort: model.supportsEffort ? (known?.defaultEffort ?? "medium") : null,
          supportsImages: model.supportsImages,
          supportsTools: true,
          recommended: Boolean(known?.recommended),
        });
      }
    }
    return options;
  }

  async findModel(connectionId: string, modelId: string): Promise<ModelOption | null> {
    return (
      (await this.models()).find((model) => model.connectionId === connectionId && model.modelId === modelId) ?? null
    );
  }

  async recordUsageWindow(id: string, window: UsageWindow): Promise<void> {
    await this.db
      .update(connections)
      .set({
        usageWindow: JSON.stringify(window),
        ...(window.status === "rejected" ? { status: "limited", limitResetsAt: window.resetsAt } : {}),
      })
      .where(eq(connections.id, id));
  }

  async markLimited(id: string, resetsAt: string | null): Promise<void> {
    await this.db.update(connections).set({ status: "limited", limitResetsAt: resetsAt }).where(eq(connections.id, id));
  }

  async clearExpiredLimits(): Promise<void> {
    const limited = await this.db.select().from(connections).where(eq(connections.status, "limited"));
    for (const row of limited) {
      if (!row.limitResetsAt || Date.parse(row.limitResetsAt) <= Date.now()) {
        await this.db
          .update(connections)
          .set({ status: "ready", limitResetsAt: null })
          .where(eq(connections.id, row.id));
      }
    }
  }

  async markError(id: string, errorCode: Connection["errorCode"]): Promise<void> {
    await this.db.update(connections).set({ status: "error", errorCode }).where(eq(connections.id, id));
  }

  usageWindowOf(row: ConnectionRow): UsageWindow | null {
    if (!row.usageWindow) return null;
    const parsed = StoredWindow.safeParse(JSON.parse(row.usageWindow));
    return parsed.success ? parsed.data : null;
  }

  private cliSessionStore(): CliSessionStore {
    return {
      get: async (conversationId, connectionId) => {
        const row = await this.db.query.cliSessions.findFirst({
          where: and(eq(cliSessions.conversationId, conversationId), eq(cliSessions.connectionId, connectionId)),
        });
        return row ? { sessionId: row.sessionId, seenSeq: row.seenSeq } : null;
      },
      save: async (conversationId, connectionId, session) => {
        await this.db
          .insert(cliSessions)
          .values({
            conversationId,
            connectionId,
            sessionId: session.sessionId,
            seenSeq: session.seenSeq,
            updatedAt: nowIso(),
          })
          .onConflictDoUpdate({
            target: [cliSessions.conversationId, cliSessions.connectionId],
            set: { sessionId: session.sessionId, seenSeq: session.seenSeq, updatedAt: nowIso() },
          });
      },
    };
  }

  private toConnection(row: ConnectionRow): Connection {
    return {
      id: row.id,
      provider: row.provider,
      kind: row.kind,
      label: row.label,
      baseUrl: row.baseUrl,
      account: row.account,
      status: row.status,
      errorCode: row.errorCode,
      limitResetsAt: row.limitResetsAt,
      usageWindow: this.usageWindowOf(row),
      position: row.position,
      hasKey: row.kind === "company" ? false : this.keys.get(connectionKeyName(row.id)) !== null,
      createdAt: row.createdAt,
      ...("engines" in row && Array.isArray(row.engines) ? { engines: row.engines as CodeEngine[] } : {}),
    };
  }
}

function sortModels(provider: ProviderId, models: DiscoveredModel[]): DiscoveredModel[] {
  if (provider !== "anthropic") return models;
  const preferred = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"];
  const rank = (id: string) => {
    const index = preferred.indexOf(id);
    return index === -1 ? preferred.length : index;
  };
  return [...models].sort((a, b) => rank(a.modelId) - rank(b.modelId));
}
