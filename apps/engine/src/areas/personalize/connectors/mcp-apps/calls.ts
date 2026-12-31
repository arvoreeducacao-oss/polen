import { createHash } from "node:crypto";
import {
  appMayCallTool,
  isAppResourceUri,
  type Approval,
  type ManagedConnectorLiveTool,
  type McpAppResourceReadResult,
  type McpAppToolCallBody,
  type McpAppToolCallResult,
  type McpCallResult,
  type PermissionRule,
} from "@polen/shared";
import type { ApprovalService } from "../../../../approvals/service.ts";
import { companyToolScope } from "../managed.ts";
import type { ConnectorToolAccess } from "../app-access.ts";
import { allowedByItsCaller } from "../elicitation.ts";
import type { ConnectorManager } from "../manager.ts";
import { parseTools, type ConnectorStore } from "../store.ts";
import { toolLabel } from "../tool-names.ts";
import type { StoredMcpApp } from "./store.ts";
import { appMayCall } from "./ui-meta.ts";

type Decided = { appId: string; callKey: string; allowed: boolean; at: number };
type Asked = Omit<Decided, "allowed" | "at"> & { controller: AbortController };

const decidedRetentionMs = 15 * 60 * 1000;
const callTimeoutMs = 2 * 60 * 1000;
const resourceTimeoutMs = 20_000;
const maxDetailLength = 4000;

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function describeInput(input: Record<string, unknown>): string {
  const text = JSON.stringify(input, null, 2);
  return text.length > maxDetailLength ? `${text.slice(0, maxDetailLength)}\n…` : text;
}

export type McpAppAccess = {
  resolve: (connectorId: string, tool: string) => Promise<ConnectorToolAccess | null>;
};

export type McpAppCompany = {
  listed: (id: string) => Promise<ManagedConnectorLiveTool[]>;
  call: (
    id: string,
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<{ output: string; isError: boolean; result?: McpCallResult }>;
  read: (id: string, uri: string, signal: AbortSignal) => Promise<unknown[] | null>;
  companyRule: (tool: ManagedConnectorLiveTool) => Promise<PermissionRule | null>;
};

type AppCallTarget = {
  label: string;
  needsApproval: boolean;
  scopeKey: string;
  company: PermissionRule | null;
  person?: PermissionRule | null;
  remember?: () => Promise<void>;
  run: (args: Record<string, unknown>) => Promise<McpAppToolCallResult>;
};

function textResult(text: string, isError: boolean): McpCallResult {
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

export class McpAppCalls {
  private readonly access: McpAppAccess;
  private readonly company: McpAppCompany | null;
  private readonly store: Pick<ConnectorStore, "get" | "setRule">;
  private readonly manager: Pick<ConnectorManager, "callTool" | "readResource">;
  private readonly approvals: ApprovalService;
  private readonly now: () => number;
  private readonly decided = new Map<string, Decided>();
  private readonly asked = new Map<string, Asked>();

  constructor(options: {
    access: McpAppAccess;
    store: Pick<ConnectorStore, "get" | "setRule">;
    manager: Pick<ConnectorManager, "callTool" | "readResource">;
    approvals: ApprovalService;
    company?: McpAppCompany | null;
    now?: () => number;
  }) {
    this.company = options.company ?? null;
    this.access = options.access;
    this.store = options.store;
    this.manager = options.manager;
    this.approvals = options.approvals;
    this.now = options.now ?? Date.now;
  }

  async callTool(app: StoredMcpApp, body: McpAppToolCallBody): Promise<McpAppToolCallResult> {
    this.forgetOld();
    const target =
      app.source === "company" ? await this.companyTarget(app, body.name) : await this.localTarget(app, body.name);
    if ("status" in target) return target;
    const callKey = createHash("sha256")
      .update(`${app.source}\u0000${app.connectorId}\u0000${body.name}\u0000${stableJson(body.arguments)}`)
      .digest("hex");
    if (!target.needsApproval) return target.run(body.arguments);
    if (body.approvalId) {
      const answered = this.answered(body.approvalId, app, callKey);
      if (answered === "allowed") return target.run(body.arguments);
      if (answered === "pending") {
        const approval = this.approvals.pendingById(body.approvalId);
        return approval ? { status: "needs_approval", approval } : { status: "denied", reason: "person_denied" };
      }
      if (answered) return answered;
    }
    const asked = await this.ask(app, target, body.arguments, callKey);
    if (asked === "granted") return target.run(body.arguments);
    return asked ? { status: "needs_approval", approval: asked } : { status: "denied", reason: "person_denied" };
  }

  withdraw(app: StoredMcpApp, approvalId: string): boolean {
    const asked = this.asked.get(approvalId);
    if (!asked || asked.appId !== app.id) return false;
    if (!this.approvals.pendingById(approvalId)) return false;
    asked.controller.abort();
    this.asked.delete(approvalId);
    this.decided.set(approvalId, { appId: asked.appId, callKey: asked.callKey, allowed: false, at: this.now() });
    return true;
  }

  async readResource(app: StoredMcpApp, uri: string): Promise<McpAppResourceReadResult> {
    if (app.source === "company" && !isAppResourceUri(uri)) return { status: "denied", reason: "blocked" };
    const signal = AbortSignal.timeout(resourceTimeoutMs);
    const contents = await this.readFrom(app, uri, signal);
    if (!contents) return { status: "denied", reason: "not_connected" };
    return {
      status: "ok",
      contents: contents.filter(
        (entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry),
      ),
    };
  }

  private async readFrom(app: StoredMcpApp, uri: string, signal: AbortSignal): Promise<unknown[] | null> {
    if (app.source === "company") return this.company ? this.company.read(app.connectorId, uri, signal) : null;
    const row = await this.store.get(app.connectorId);
    return row ? this.manager.readResource(row, uri, signal) : null;
  }

  private async localTarget(app: StoredMcpApp, name: string): Promise<AppCallTarget | McpAppToolCallResult> {
    const row = await this.store.get(app.connectorId);
    const tool = row ? parseTools(row).find((entry) => entry.name === name) : undefined;
    if (!row || !tool) return { status: "denied", reason: "not_connected" };
    if (!appMayCall(tool.ui)) return { status: "denied", reason: "not_app_tool" };
    const access = await this.access.resolve(app.connectorId, name);
    if (!access) return { status: "denied", reason: "not_connected" };
    if (access.blocked) return { status: "denied", reason: "blocked" };
    return {
      label: access.label,
      needsApproval: access.asks,
      scopeKey: `mcp:${access.connectorId}:${access.tool}`,
      company: access.company,
      person: access.person,
      remember: () => this.store.setRule(access.connectorId, access.tool, "allow"),
      run: async (args) => {
        const current = await this.store.get(app.connectorId);
        if (!current) return { status: "denied", reason: "not_connected" };
        const outcome = await this.manager.callTool(
          current,
          name,
          args,
          AbortSignal.timeout(callTimeoutMs),
          undefined,
          allowedByItsCaller,
        );
        if (outcome.needsAuth) return { status: "denied", reason: "signed_out" };
        return { status: "ok", result: outcome.result ?? textResult(outcome.output, outcome.isError) };
      },
    };
  }

  private async companyTarget(app: StoredMcpApp, name: string): Promise<AppCallTarget | McpAppToolCallResult> {
    const company = this.company;
    if (!company) return { status: "denied", reason: "not_connected" };
    const tool = (await company.listed(app.connectorId)).find((entry) => entry.name === name);
    if (!tool) return { status: "denied", reason: "not_connected" };
    if (!appMayCallTool(tool.ui)) return { status: "denied", reason: "not_app_tool" };
    const writes = tool.readOnly ? "allowed" : tool.writes;
    if (writes === "never") return { status: "denied", reason: "blocked" };
    return {
      label: toolLabel(app.connectorName, tool),
      needsApproval: !tool.readOnly,
      scopeKey: companyToolScope(app.connectorId, tool.name),
      company: await company.companyRule(tool),
      run: async (args) => {
        const outcome = await company.call(app.connectorId, name, args, AbortSignal.timeout(callTimeoutMs));
        return { status: "ok", result: outcome.result ?? textResult(outcome.output, outcome.isError) };
      },
    };
  }

  private answered(
    approvalId: string,
    app: StoredMcpApp,
    callKey: string,
  ): McpAppToolCallResult | "allowed" | "pending" | null {
    const decided = this.decided.get(approvalId);
    if (decided && decided.appId === app.id && decided.callKey === callKey) {
      this.decided.delete(approvalId);
      return decided.allowed ? "allowed" : { status: "denied", reason: "person_denied" };
    }
    const asked = this.asked.get(approvalId);
    if (asked && asked.appId === app.id && asked.callKey === callKey && this.approvals.pendingById(approvalId)) {
      return "pending";
    }
    return null;
  }

  private async ask(
    app: StoredMcpApp,
    target: AppCallTarget,
    input: Record<string, unknown>,
    callKey: string,
  ): Promise<Approval | "granted" | null> {
    let approvalId: string | null = null;
    let announce: (approval: Approval) => void = () => undefined;
    const created = new Promise<Approval>((resolve) => {
      announce = resolve;
    });
    const controller = new AbortController();
    const decision = this.approvals.request(
      {
        conversationId: app.conversationId,
        messageId: null,
        kind: "tool",
        title: target.label,
        detail: describeInput(input),
        source: app.connectorName,
        scopeKey: target.scopeKey,
        company: target.company,
        ...(target.person !== undefined ? { person: target.person } : {}),
        ...(target.remember ? { remember: target.remember } : {}),
      },
      controller.signal,
      (approval) => {
        approvalId = approval.id;
        this.asked.set(approval.id, { appId: app.id, callKey, controller });
        announce(approval);
      },
    );
    const settled = decision.then(async (choice) => {
      const allowed = choice !== "deny";
      if (!approvalId) return allowed ? ("granted" as const) : null;
      this.asked.delete(approvalId);
      this.decided.set(approvalId, { appId: app.id, callKey, allowed, at: this.now() });
      return null;
    });
    settled.catch(() => undefined);
    return Promise.race([created, settled]);
  }

  private forgetOld(): void {
    const cutoff = this.now() - decidedRetentionMs;
    for (const [id, entry] of this.decided) if (entry.at < cutoff) this.decided.delete(id);
  }
}
