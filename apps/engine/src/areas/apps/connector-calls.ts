import { createHash } from "node:crypto";
import { appConversationId } from "@polen/shared";
import type {
  AppConnectorCallBody,
  AppConnectorCallResult,
  AppConnectorInfo,
  AppConnectorRule,
  AppConnectorTarget,
  AppConnectorUse,
  Approval,
  InstalledApp,
} from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import type { ConnectorAccess, ConnectorToolAccess } from "../personalize/connectors/app-access.ts";
import type { AppRepository } from "./repository.ts";

type Decided = { appId: string; version: number; callKey: string; allowed: boolean; at: number };
type Asked = Omit<Decided, "allowed" | "at"> & { controller: AbortController };

const decidedRetentionMs = 15 * 60 * 1000;
const callTimeoutMs = 2 * 60 * 1000;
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

function targetOf(target: ConnectorToolAccess): AppConnectorTarget {
  return {
    connectorId: target.connectorId,
    connectorName: target.connectorName,
    tool: target.tool,
    label: target.label,
  };
}

export class AppConnectorCalls {
  private readonly access: ConnectorAccess | null;
  private readonly approvals: ApprovalService;
  private readonly apps: AppRepository;
  private readonly now: () => number;
  private readonly decided = new Map<string, Decided>();
  private readonly asked = new Map<string, Asked>();

  constructor(options: {
    access: ConnectorAccess | null;
    approvals: ApprovalService;
    apps: AppRepository;
    now?: () => number;
  }) {
    this.access = options.access;
    this.approvals = options.approvals;
    this.apps = options.apps;
    this.now = options.now ?? Date.now;
  }

  async call(app: InstalledApp, body: AppConnectorCallBody): Promise<AppConnectorCallResult> {
    this.forgetOld();
    const declared = app.connectors.some((use) => use.connectorId === body.connectorId && use.tool === body.tool);
    if (!declared) return { status: "denied", reason: "not_declared" };
    const target = this.access ? await this.access.resolve(body.connectorId, body.tool) : null;
    if (!target) return { status: "denied", reason: "not_connected" };
    if (target.blocked) return { status: "denied", reason: "blocked" };
    const callKey = createHash("sha256")
      .update(`${target.connectorId}\u0000${target.tool}\u0000${stableJson(body.input)}`)
      .digest("hex");
    const needsApproval = !target.reads || target.person === "ask" || target.company === "ask";
    if (!needsApproval) return this.run(target, body.input);
    if (body.approvalId) {
      const answered = this.answered(body.approvalId, app, callKey);
      if (answered === "allowed") return this.run(target, body.input);
      if (answered !== null) return answered === "pending" ? this.pendingResult(body.approvalId, target) : answered;
    }
    const approval = await this.ask(app, target, body.input, callKey);
    if (approval === "granted") return this.run(target, body.input);
    return approval
      ? { status: "needs_approval", approval, connector: targetOf(target) }
      : { status: "denied", reason: "person_denied" };
  }

  withdraw(app: InstalledApp, approvalId: string): boolean {
    const asked = this.asked.get(approvalId);
    if (!asked || asked.appId !== app.id || asked.version !== app.version) return false;
    if (!this.approvals.pendingById(approvalId)) return false;
    asked.controller.abort();
    this.asked.delete(approvalId);
    this.decided.set(approvalId, {
      appId: asked.appId,
      version: asked.version,
      callKey: asked.callKey,
      allowed: false,
      at: this.now(),
    });
    return true;
  }

  async describe(uses: AppConnectorUse[]): Promise<AppConnectorInfo[]> {
    return Promise.all(
      uses.map(async (use) => {
        const target = this.access ? await this.access.resolve(use.connectorId, use.tool) : null;
        if (!target || target.blocked)
          return {
            ...use,
            connectorName: target?.connectorName ?? null,
            label: target?.label ?? null,
            access: "unavailable" as const,
          };
        return {
          ...use,
          connectorName: target.connectorName,
          label: target.label,
          access: target.reads ? ("read" as const) : ("write" as const),
        };
      }),
    );
  }

  async rules(app: InstalledApp): Promise<AppConnectorRule[]> {
    const rows = await this.apps.connectorRules(app.id, app.version);
    return Promise.all(
      rows.map(async (row) => {
        const target = this.access ? await this.access.resolve(row.connectorId, row.tool) : null;
        return { ...row, connectorName: target?.connectorName ?? null, label: target?.label ?? null };
      }),
    );
  }

  private pendingResult(approvalId: string, target: ConnectorToolAccess): AppConnectorCallResult {
    const approval = this.approvals.pendingById(approvalId);
    if (!approval) return { status: "denied", reason: "person_denied" };
    return { status: "needs_approval", approval, connector: targetOf(target) };
  }

  private answered(
    approvalId: string,
    app: InstalledApp,
    callKey: string,
  ): AppConnectorCallResult | "allowed" | "pending" | null {
    const decided = this.decided.get(approvalId);
    if (decided && decided.appId === app.id && decided.version === app.version && decided.callKey === callKey) {
      this.decided.delete(approvalId);
      return decided.allowed ? "allowed" : { status: "denied", reason: "person_denied" };
    }
    const asked = this.asked.get(approvalId);
    const pending = this.approvals.pendingById(approvalId);
    if (asked && pending && asked.appId === app.id && asked.version === app.version && asked.callKey === callKey) {
      return "pending";
    }
    return null;
  }

  private async ask(
    app: InstalledApp,
    target: ConnectorToolAccess,
    input: Record<string, unknown>,
    callKey: string,
  ): Promise<Approval | "granted" | null> {
    const appAllows =
      target.company !== "ask" &&
      (await this.apps.hasConnectorRule(app.id, app.version, target.connectorId, target.tool));
    let approvalId: string | null = null;
    let announce: (approval: Approval) => void = () => undefined;
    const created = new Promise<Approval>((resolve) => {
      announce = resolve;
    });
    const controller = new AbortController();
    const decision = this.approvals.request(
      {
        conversationId: appConversationId(app.id),
        messageId: null,
        kind: "tool",
        title: target.label,
        detail: describeInput(input),
        source: app.name,
        scopeKey: `app:${app.id}:${app.version}:mcp:${target.connectorId}:${target.tool}`,
        company: target.company,
        person: appAllows ? "allow" : null,
        remember: () => this.apps.addConnectorRule(app.id, app.version, target.connectorId, target.tool),
      },
      controller.signal,
      (approval) => {
        approvalId = approval.id;
        this.asked.set(approval.id, { appId: app.id, version: app.version, callKey, controller });
        announce(approval);
      },
    );
    const settled = decision.then(async (choice) => {
      const allowed = choice !== "deny";
      if (!approvalId) return allowed ? ("granted" as const) : null;
      this.asked.delete(approvalId);
      this.decided.set(approvalId, { appId: app.id, version: app.version, callKey, allowed, at: this.now() });
      return null;
    });
    settled.catch(() => undefined);
    return Promise.race([created, settled]);
  }

  private async run(target: ConnectorToolAccess, input: Record<string, unknown>): Promise<AppConnectorCallResult> {
    if (!this.access) return { status: "denied", reason: "not_connected" };
    const outcome = await this.access.call(target.connectorId, target.tool, input, AbortSignal.timeout(callTimeoutMs));
    if (outcome.needsAuth) return { status: "denied", reason: "signed_out" };
    return { status: "ok", result: { output: outcome.output, isError: outcome.isError } };
  }

  private forgetOld(): void {
    const cutoff = this.now() - decidedRetentionMs;
    for (const [id, entry] of this.decided) if (entry.at < cutoff) this.decided.delete(id);
  }
}
