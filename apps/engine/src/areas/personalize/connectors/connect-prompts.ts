import {
  connectorCatalog,
  type ApprovalConnector,
  type CatalogConnector,
  type ConnectPromptResult,
} from "@polen/shared";
import type { ApprovalService } from "../../../approvals/service.ts";
import { companyConnectorRule, companyOrNull, type CompanySource } from "./company-rules.ts";
import type { ConnectorManager } from "./manager.ts";
import type { ConnectorRow, ConnectorStore } from "./store.ts";

export type ConnectTarget = { connectorId: string } | { catalogId: string };

export type ConnectPromptOutcome = "connected" | "not_now" | "asked" | "blocked" | "unavailable";

export type ConnectCandidate = { id: string; name: string; target: ConnectTarget };

type Described = {
  row: ConnectorRow | null;
  entry: CatalogConnector | null;
  name: string;
  url: string | null;
  blocked: boolean;
};

const maxCandidates = 60;

function remoteCatalog(): CatalogConnector[] {
  return connectorCatalog.filter((entry) => entry.transport === "http" && entry.url && !entry.companyClientOnly);
}

function isReady(row: ConnectorRow): boolean {
  return row.enabled && row.status === "ready";
}

export function promptOutcomeText(
  outcome: ConnectPromptOutcome,
  name: string,
  cause: ApprovalConnector["cause"] = "needed",
): string {
  if (outcome === "not_now" && cause === "wider_access")
    return `The person chose not to give wider access to ${name} now, so this change was not made. Do not ask for it again in this answer. ${name} still works for everything its current access allows. Say plainly what you could not do.`;
  switch (outcome) {
    case "connected":
      return `The person connected ${name}. Continue the request with its tools.`;
    case "not_now":
      return `The person chose not to connect ${name} now. Do not ask for it again in this answer. Go on without it and say plainly what you could not do.`;
    case "asked":
      return `${name} is blocked by the person's company. The person asked an admin to allow it. Stop here and say you can go on once an admin allows it.`;
    case "blocked":
      return `${name} is blocked by the person's company and the person did not ask to allow it. Go on without it and say plainly what you could not do.`;
    case "unavailable":
      return `${name} cannot be connected from here. Do not try another way to reach it; say plainly what you could not do.`;
  }
}

export class ConnectPrompts {
  private readonly approvals: ApprovalService;
  private readonly store: ConnectorStore;
  private readonly manager: ConnectorManager;
  private readonly company: CompanySource | undefined;
  private readonly asked = new Set<string>();

  constructor(options: {
    approvals: ApprovalService;
    store: ConnectorStore;
    manager: ConnectorManager;
    company?: CompanySource;
  }) {
    this.approvals = options.approvals;
    this.store = options.store;
    this.manager = options.manager;
    this.company = options.company;
  }

  async candidates(): Promise<ConnectCandidate[]> {
    const rows = await this.store.list();
    const fromRows = rows
      .filter((row) => row.transport === "http" && !isReady(row) && (row.status === "needs_auth" || !row.enabled))
      .map((row) => ({ id: row.id, name: row.name, target: { connectorId: row.id } }));
    const taken = new Set(rows.flatMap((row) => (row.catalogId ? [row.catalogId] : [])));
    const fromCatalog = remoteCatalog()
      .filter((entry) => !taken.has(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.name, target: { catalogId: entry.id } }));
    return [...fromRows, ...fromCatalog].slice(0, maxCandidates);
  }

  async ask(input: {
    conversationId: string;
    target: ConnectTarget;
    reason: string;
    cause?: ApprovalConnector["cause"];
    signal: AbortSignal;
  }): Promise<{ outcome: ConnectPromptOutcome; name: string; row: ConnectorRow | null }> {
    const described = await this.describe(input.target);
    if (!described) return { outcome: "unavailable", name: "", row: null };
    if (described.row && isReady(described.row) && !described.blocked && (input.cause ?? "needed") === "needed")
      return { outcome: "connected", name: described.name, row: described.row };
    let approvalId: string | null = null;
    const decision = await this.approvals.request(
      {
        conversationId: input.conversationId,
        messageId: null,
        kind: "connector",
        title: described.name,
        detail: "",
        source: described.name,
        scopeKey: `connector:${described.row?.id ?? described.entry?.id ?? described.name}`,
        connector: {
          connectorId: described.row?.id ?? null,
          catalogId: described.row?.catalogId ?? described.entry?.id ?? null,
          name: described.name,
          url: described.url,
          reason: input.reason.slice(0, 300),
          cause: input.cause ?? "needed",
          state: described.blocked ? "blocked" : "connect",
        },
      },
      input.signal,
      (approval) => {
        approvalId = approval.id;
      },
    );
    const asked = approvalId !== null && this.asked.delete(approvalId);
    if (decision !== "deny") {
      const row = await this.findRow(input.target, described);
      return { outcome: "connected", name: described.name, row };
    }
    if (asked) return { outcome: "asked", name: described.name, row: null };
    return { outcome: described.blocked ? "blocked" : "not_now", name: described.name, row: null };
  }

  async act(
    approvalId: string,
    action: "connect" | "not_now" | "asked",
    redirectUrl: string,
  ): Promise<ConnectPromptResult | { error: "not_found" | "company_blocked" | "not_blocked" }> {
    const approval = this.approvals.pendingById(approvalId);
    if (!approval || approval.kind !== "connector" || !approval.connector) return { status: "closed", authUrl: null };
    const connector = approval.connector;
    if (action === "not_now") {
      await this.approvals.settleConnector(approvalId, "deny");
      return { status: "closed", authUrl: null };
    }
    if (action === "asked") {
      if (connector.state !== "blocked") return { error: "not_blocked" };
      this.asked.add(approvalId);
      await this.approvals.updateConnector(approvalId, { ...connector, state: "asked" });
      await this.approvals.settleConnector(approvalId, "deny");
      return { status: "closed", authUrl: null };
    }
    const target: ConnectTarget = connector.connectorId
      ? { connectorId: connector.connectorId }
      : { catalogId: connector.catalogId ?? "" };
    const described = await this.describe(target);
    if (!described) return { error: "not_found" };
    if (described.blocked) return { error: "company_blocked" };
    let row = described.row ?? (await this.createFromCatalog(described.entry));
    if (!row) return { error: "not_found" };
    if (connector.connectorId !== row.id)
      await this.approvals.updateConnector(approvalId, { ...connector, connectorId: row.id });
    if (!row.enabled) {
      await this.store.update(row.id, { enabled: true });
      row = { ...row, enabled: true };
    }
    if (connector.cause === "wider_access") {
      const authUrl = await this.manager.askWiderAccess(row, { redirectUrl, conversationId: approval.conversationId });
      return authUrl ? { status: "needs_auth", authUrl } : { status: "error", authUrl: null };
    }
    const outcome = await this.manager.connect(row, { redirectUrl, conversationId: approval.conversationId });
    if (outcome.status === "ready") {
      await this.approvals.settleConnector(approvalId, "allow_once");
      return { status: "connected", authUrl: null };
    }
    if (outcome.status === "needs_auth" && outcome.authUrl) return { status: "needs_auth", authUrl: outcome.authUrl };
    return { status: "error", authUrl: null };
  }

  async signedIn(connectorId: string): Promise<void> {
    const waiting = (await this.approvals.listPending()).filter(
      (approval) => approval.kind === "connector" && approval.connector?.connectorId === connectorId,
    );
    for (const approval of waiting) await this.approvals.settleConnector(approval.id, "allow_once");
  }

  private async describe(target: ConnectTarget): Promise<Described | null> {
    const company = await companyOrNull(this.company);
    if ("connectorId" in target) {
      const row = await this.store.get(target.connectorId);
      if (!row || row.transport !== "http") return null;
      return { row, entry: null, name: row.name, url: row.url, blocked: !companyConnectorRule(row, company).usable };
    }
    const entry = remoteCatalog().find((item) => item.id === target.catalogId);
    if (!entry) return null;
    const row = (await this.store.list()).find((item) => item.catalogId === entry.id) ?? null;
    const facts = row ?? { catalogId: entry.id, transport: "http" as const, url: entry.url, command: null, args: [] };
    return {
      row,
      entry,
      name: row?.name ?? entry.name,
      url: row?.url ?? entry.url,
      blocked: !companyConnectorRule(facts, company).usable,
    };
  }

  private async findRow(target: ConnectTarget, described: Described): Promise<ConnectorRow | null> {
    if ("connectorId" in target) return this.store.get(target.connectorId);
    if (described.row) return this.store.get(described.row.id);
    return (await this.store.list()).find((row) => row.catalogId === target.catalogId) ?? null;
  }

  private async createFromCatalog(entry: CatalogConnector | null): Promise<ConnectorRow | null> {
    if (!entry?.url) return null;
    return this.store.create({
      name: entry.name,
      transport: "http",
      url: entry.url,
      command: null,
      args: [],
      envNames: [],
      catalogId: entry.id,
    });
  }
}
