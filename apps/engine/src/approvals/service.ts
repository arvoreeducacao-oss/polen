import { AsyncLocalStorage } from "node:async_hooks";
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { Hono } from "hono";
import {
  ApprovalConnector,
  ApprovalDecider,
  ApprovalMessage,
  ApprovalQuestion,
  ApprovalSecret,
  DecideApprovalBody,
  type Approval,
  type ApprovalChoice,
  type ApprovalDecision,
  type ApprovalKind,
  type ApprovalPlace,
  type CompanyPolicies,
  type PermissionRule,
} from "@polen/shared";
import type { StreamHub } from "../chat/stream-hub.ts";
import type { Database } from "../db/client.ts";
import { approvals } from "../db/schema.ts";
import { parseJson } from "../http/validation.ts";
import { newId, nowIso } from "../ids.ts";
import { ParkedCallStore, type ParkedAnswer, type ParkedCall } from "./parked-calls.ts";

export type ApprovalRequest = {
  conversationId: string;
  messageId: string | null;
  kind: ApprovalKind;
  title: string;
  message?: ApprovalMessage;
  detail: string;
  source: string;
  scopeKey: string;
  label?: string;
  company?: PermissionRule | null;
  person?: PermissionRule | null;
  remember?: () => Promise<void>;
  connector?: ApprovalConnector;
  secret?: ApprovalSecret;
  question?: ApprovalQuestion;
  needsPerson?: boolean;
  permission?: boolean;
  onAllowEverything?: () => void;
};

export type RunningCall = {
  conversationId: string;
  tool: string;
  input: unknown;
  ownRun: boolean;
  grants?: readonly string[];
};

export type CallStanding = "parked" | "permission" | "refused" | "unanswered";

type CallState = Omit<RunningCall, "grants"> & { grants: ReadonlySet<string>; standing: CallStanding | null };

export const ownRunWaitMs = 2 * 60_000;
export const refusedPermissionMs = 7 * 24 * 60 * 60_000;

export type StandingRules = {
  has: (subject: string) => Promise<boolean>;
  remember: (subject: string, label: string, kind: ApprovalKind, conversationId: string) => Promise<void>;
};

const noStandingRules: StandingRules = { has: async () => false, remember: async () => undefined };

type Settled = { decision: ApprovalDecision; choice: string | null };
type Parked = { permission: boolean; keep: () => Promise<void>; sessionKey: string | null };
type Pending = { approval: Approval; resolve: (settled: Settled) => void; parked?: Parked };

export type CompanyAsk = keyof CompanyPolicies["alwaysAsk"];
export type CompanyPoliciesSource = () => Promise<CompanyPolicies | null>;
export type AllowEverythingSource = () => Promise<boolean>;
export type AgentRule = { rule: "ask"; place: ApprovalPlace | null } | { rule: "allow" };
export type AgentRuleSource = (request: ApprovalRequest) => Promise<AgentRule | null>;

const companyAskFor: Partial<Record<ApprovalKind, CompanyAsk>> = { publish: "publishCode", command: "runCommands" };
const settledByTheirOwnRoute: ReadonlySet<ApprovalKind> = new Set(["connector", "secret", "question"]);

export function settledOnItsOwnScreen(kind: ApprovalKind): boolean {
  return settledByTheirOwnRoute.has(kind);
}

export function allowForGood(approval: Approval): { decision: ApprovalDecision; choice?: string } | null {
  if (settledOnItsOwnScreen(approval.kind)) return null;
  const choices = approval.choices ?? [];
  if (choices.length > 0) {
    const always = choices.find((offered) => /(^|_)always$/i.test(offered.value));
    return always ? { decision: "allow_once", choice: always.value } : null;
  }
  return approval.alwaysAllowed === true && !approval.place ? { decision: "allow_always" } : null;
}
type Listener = (approval: Approval) => void;

function staysWithThePerson(request: ApprovalRequest): boolean {
  return request.kind === "tool" && /^(company-)?mcp:/.test(request.scopeKey);
}

function sessionKeyOf(request: Pick<ApprovalRequest, "conversationId" | "kind" | "scopeKey">): string {
  return `${request.conversationId}\u0000${request.kind}\u0000${request.scopeKey}`;
}

export class ApprovalService {
  private readonly db: Database;
  private readonly hub: StreamHub;
  private readonly pending = new Map<string, Pending>();
  private readonly sessionGrants = new Set<string>();
  private readonly listeners = new Set<Listener>();
  private readonly policies: CompanyPoliciesSource;
  private readonly standing: StandingRules;
  private readonly allowEverything: AllowEverythingSource;
  private readonly autonomous: () => Promise<boolean>;
  private readonly agentRule: AgentRuleSource;
  private readonly ownRunWaitMs: number;
  private readonly calls = new AsyncLocalStorage<CallState>();
  private parking: Promise<unknown> = Promise.resolve();
  readonly parked: ParkedCallStore;

  constructor(options: {
    db: Database;
    hub: StreamHub;
    policies?: CompanyPoliciesSource;
    standing?: StandingRules;
    allowEverything?: AllowEverythingSource;
    autonomous?: () => Promise<boolean>;
    agentRule?: AgentRuleSource;
    ownRunWaitMs?: number;
  }) {
    this.db = options.db;
    this.hub = options.hub;
    this.policies = options.policies ?? (async () => null);
    this.standing = options.standing ?? noStandingRules;
    this.allowEverything = options.allowEverything ?? (async () => false);
    this.autonomous = options.autonomous ?? (async () => false);
    this.agentRule = options.agentRule ?? (async () => null);
    this.ownRunWaitMs = options.ownRunWaitMs ?? ownRunWaitMs;
    this.parked = new ParkedCallStore(options.db);
  }

  async duringCall<T>(call: RunningCall, run: () => Promise<T>): Promise<{ result: T; standing: CallStanding | null }> {
    const state: CallState = { ...call, grants: new Set(call.grants), standing: null };
    const result = await this.calls.run(state, run);
    return { result, standing: state.standing };
  }

  inThisCall<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
    const state = this.calls.getStore();
    return state ? (...args) => this.calls.run(state, () => run(...args)) : run;
  }

  private callOf(request: ApprovalRequest): CallState | null {
    const call = this.calls.getStore();
    return call?.conversationId === request.conversationId ? call : null;
  }

  allowedForGood(scopeKey: string): Promise<boolean> {
    return this.standing.has(scopeKey).catch(() => false);
  }

  parksNow(conversationId: string): boolean {
    return this.calls.getStore()?.conversationId === conversationId;
  }

  grantedNow(conversationId: string, scopeKeys: readonly string[]): boolean {
    const call = this.calls.getStore();
    return call?.conversationId === conversationId && scopeKeys.some((key) => call.grants.has(key));
  }

  async companyRequires(ask: CompanyAsk): Promise<boolean> {
    try {
      return (await this.policies())?.alwaysAsk[ask] === true;
    } catch {
      return false;
    }
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async companyRule(request: ApprovalRequest): Promise<PermissionRule | null> {
    if (request.company === "deny") return "deny";
    if (settledByTheirOwnRoute.has(request.kind) || request.company === "ask") return "ask";
    const ask = companyAskFor[request.kind];
    return ask && (await this.companyRequires(ask)) ? "ask" : (request.company ?? null);
  }

  private async personRule(request: ApprovalRequest): Promise<PermissionRule | null> {
    if (request.person !== undefined) return request.person;
    return (await this.standing.has(request.scopeKey).catch(() => false)) ? "allow" : null;
  }

  async request(
    request: ApprovalRequest,
    signal?: AbortSignal,
    onCreated?: (approval: Approval) => void,
  ): Promise<ApprovalDecision> {
    const company = await this.companyRule(request);
    if (company === "deny") return "deny";
    if (this.grantedNow(request.conversationId, [request.scopeKey]) && (await this.personRule(request)) !== "deny")
      return "allow_once";
    const agent = await this.agentRuleFor(request);
    const forced = agent?.rule === "ask";
    if (company === "allow" && !forced) return "allow_once";
    if (agent?.rule === "allow" && company !== "ask" && (await this.personRule(request)) !== "deny")
      return "allow_always";
    if (await this.isAutonomous()) return "deny";
    if (forced && (await this.personRule(request)) === "deny") return "deny";
    const personChooses = company !== "ask" && !forced;
    const grantKey = sessionKeyOf(request);
    if (personChooses) {
      const person = await this.personRule(request);
      if (person === "deny") return "deny";
      if (person === "allow") return "allow_always";
      if (this.sessionGrants.has(grantKey)) return "allow_session";
      if (request.needsPerson !== true && (await this.allowsEverything())) {
        await this.record(request, {
          personChooses,
          status: "allowed",
          decision: "allow_once",
          decidedBy: "allow_everything",
        });
        request.onAllowEverything?.();
        return "allow_once";
      }
    }
    const { decision } = await this.waitForPerson(
      request,
      { personChooses, place: agent?.rule === "ask" ? agent.place : null },
      signal,
      onCreated,
    );
    if (!personChooses) return decision;
    if (decision === "allow_session") this.sessionGrants.add(grantKey);
    if (decision === "allow_always") await this.keep(request).catch(() => undefined);
    return decision;
  }

  async choose(request: ApprovalRequest, choices: ApprovalChoice[], signal?: AbortSignal): Promise<string | null> {
    if (choices.length === 0) return null;
    if ((await this.companyRule(request)) === "deny" || (await this.isAutonomous())) return null;
    const settled = await this.waitForPerson(request, { personChooses: false, choices }, signal);
    return settled.decision === "deny" ? null : settled.choice;
  }

  private async waitForPerson(
    request: ApprovalRequest,
    shown: { personChooses: boolean; place?: ApprovalPlace | null; choices?: ApprovalChoice[] },
    signal?: AbortSignal,
    onCreated?: (approval: Approval) => void,
  ): Promise<Settled> {
    const call = this.callOf(request);
    if (call && !shown.choices && staysWithThePerson(request)) return this.park(request, shown, call);
    const limit = call?.ownRun ? AbortSignal.timeout(this.ownRunWaitMs) : null;
    const settled = await this.waitHere(
      request,
      shown,
      limit ? (signal ? AbortSignal.any([signal, limit]) : limit) : signal,
      onCreated,
    );
    if (call && limit?.aborted && !signal?.aborted && settled.decision === "deny") call.standing = "unanswered";
    return settled;
  }

  private park(
    request: ApprovalRequest,
    shown: { personChooses: boolean; place?: ApprovalPlace | null },
    call: CallState,
  ): Promise<Settled> {
    const add = () => this.parkOne(request, { personChooses: shown.personChooses, place: shown.place ?? null }, call);
    const next = this.parking.then(add, add);
    this.parking = next.catch(() => undefined);
    return next.then((): Settled => ({ decision: "deny", choice: null }));
  }

  private async parkOne(
    request: ApprovalRequest,
    shown: { personChooses: boolean; place: ApprovalPlace | null },
    call: CallState,
  ): Promise<void> {
    const permission = request.permission === true;
    if (permission && (await this.parked.hasWaitingPermission(request.scopeKey))) {
      call.standing = "permission";
      return;
    }
    if (!permission && (await this.parked.hasWaitingCall(call))) {
      call.standing = "parked";
      return;
    }
    if (permission && call.ownRun) {
      const since = new Date(Date.now() - refusedPermissionMs).toISOString();
      if (await this.parked.permissionRefusedSince(request.scopeKey, since)) {
        call.standing = "refused";
        return;
      }
    }
    const approval = await this.record(request, { ...shown, status: "pending", decision: null, decidedBy: null });
    try {
      await this.parked.add({
        approvalId: approval.id,
        conversationId: call.conversationId,
        tool: call.tool,
        input: call.input,
        title: request.title,
        source: request.source,
        scopeKey: request.scopeKey,
        grants: [...call.grants],
        permission,
        place: shown.place,
        createdAt: approval.createdAt,
      });
    } catch (error) {
      await this.db.update(approvals).set({ status: "expired" }).where(eq(approvals.id, approval.id));
      throw error;
    }
    this.pending.set(approval.id, {
      approval,
      resolve: () => undefined,
      parked: { permission, keep: () => this.keep(request), sessionKey: sessionKeyOf(request) },
    });
    call.standing = permission ? "permission" : "parked";
    this.emit(approval);
  }

  private async waitHere(
    request: ApprovalRequest,
    shown: { personChooses: boolean; place?: ApprovalPlace | null; choices?: ApprovalChoice[] },
    signal?: AbortSignal,
    onCreated?: (approval: Approval) => void,
  ): Promise<Settled> {
    const approval = await this.record(request, { ...shown, status: "pending", decision: null, decidedBy: null });
    let resolveDecision: (settled: Settled) => void = () => undefined;
    const decided = new Promise<Settled>((resolve) => {
      resolveDecision = resolve;
    });
    this.pending.set(approval.id, { approval, resolve: resolveDecision });
    const expire = () => {
      if (this.pending.has(approval.id)) void this.finish(approval.id, "deny", "expired", null);
    };
    if (signal?.aborted) expire();
    else signal?.addEventListener("abort", expire, { once: true });
    onCreated?.(approval);
    if (this.pending.has(approval.id)) this.emit(approval);
    return decided;
  }

  private async agentRuleFor(request: ApprovalRequest): Promise<AgentRule | null> {
    try {
      return await this.agentRule(request);
    } catch {
      return { rule: "ask", place: null };
    }
  }

  private async isAutonomous(): Promise<boolean> {
    try {
      return (await this.autonomous()) === true;
    } catch {
      return false;
    }
  }

  private async allowsEverything(): Promise<boolean> {
    try {
      return (await this.allowEverything()) === true;
    } catch {
      return false;
    }
  }

  private async record(
    request: ApprovalRequest,
    state: {
      personChooses: boolean;
      status: Approval["status"];
      decision: ApprovalDecision | null;
      decidedBy: ApprovalDecider | null;
      place?: ApprovalPlace | null;
      choices?: ApprovalChoice[];
    },
  ): Promise<Approval> {
    const createdAt = nowIso();
    const approval: Approval = {
      id: newId("apr"),
      conversationId: request.conversationId,
      messageId: request.messageId,
      kind: request.kind,
      title: request.title,
      message: request.message ?? null,
      detail: request.detail,
      source: request.source,
      status: state.status,
      decision: state.decision,
      sessionAllowed: state.personChooses,
      alwaysAllowed: state.personChooses,
      decidedBy: state.decidedBy,
      connector: request.connector ?? null,
      secret: request.secret ?? null,
      question: request.question ?? null,
      createdAt,
    };
    const { message, connector, secret, question, ...columns } = approval;
    await this.db.insert(approvals).values({
      ...columns,
      messageJson: message ? JSON.stringify(message) : null,
      connectorJson: connector ? JSON.stringify(connector) : null,
      secretJson: secret ? JSON.stringify(secret) : null,
      questionJson: question ? JSON.stringify(question) : null,
      scopeKey: request.scopeKey,
      decidedAt: state.status === "pending" ? null : createdAt,
    });
    return {
      ...approval,
      ...(state.place ? { place: state.place } : {}),
      ...(state.choices ? { choices: state.choices } : {}),
    };
  }

  private async keep(request: ApprovalRequest): Promise<void> {
    if (request.remember) return request.remember();
    await this.standing.remember(
      request.scopeKey,
      request.label ?? request.title,
      request.kind,
      request.conversationId,
    );
  }

  async decide(id: string, decision: ApprovalDecision, choice?: string): Promise<Approval | null> {
    const entry = this.pending.get(id);
    if (!entry) return null;
    if (settledByTheirOwnRoute.has(entry.approval.kind) && decision !== "deny") return null;
    const asked = entry.parked?.permission && decision === "allow_once" ? "allow_session" : decision;
    const effective =
      (asked === "allow_session" && !entry.approval.sessionAllowed) ||
      (asked === "allow_always" && entry.approval.alwaysAllowed !== true)
        ? "allow_once"
        : asked;
    const choices = entry.approval.choices ?? [];
    const chosen = choice === undefined ? choices[0] : choices.find((offered) => offered.value === choice);
    if (choices.length > 0 && effective !== "deny" && !chosen) return null;
    return this.finish(
      id,
      effective,
      effective === "deny" ? "denied" : "allowed",
      "person",
      effective === "deny" ? null : (chosen?.value ?? null),
    );
  }

  hasPending(): boolean {
    return [...this.pending.values()].some((entry) => !entry.parked);
  }

  isParked(id: string): boolean {
    return this.pending.get(id)?.parked !== undefined;
  }

  async postpone(id: string): Promise<Approval | null> {
    return this.isParked(id) ? this.finish(id, "deny", "denied", "person", null, "later") : null;
  }

  async withdraw(id: string): Promise<Approval | null> {
    return this.isParked(id) ? this.finish(id, "deny", "expired", null, null, "withdrawn") : null;
  }

  pendingById(id: string): Approval | null {
    return this.pending.get(id)?.approval ?? null;
  }

  async settleConnector(id: string, decision: ApprovalDecision): Promise<Approval | null> {
    const entry = this.pending.get(id);
    if (!entry || entry.approval.kind !== "connector") return null;
    return this.finish(id, decision, decision === "deny" ? "denied" : "allowed", "person");
  }

  async settleSecret(id: string, decision: ApprovalDecision): Promise<Approval | null> {
    const entry = this.pending.get(id);
    if (!entry || entry.approval.kind !== "secret") return null;
    return this.finish(id, decision, decision === "deny" ? "denied" : "allowed", "person");
  }

  async settleQuestion(id: string, decision: ApprovalDecision): Promise<Approval | null> {
    const entry = this.pending.get(id);
    if (!entry || entry.approval.kind !== "question") return null;
    return this.finish(id, decision, decision === "deny" ? "denied" : "allowed", "person");
  }

  async updateConnector(id: string, connector: ApprovalConnector): Promise<Approval | null> {
    const entry = this.pending.get(id);
    if (!entry || entry.approval.kind !== "connector") return null;
    const approval: Approval = { ...entry.approval, connector };
    entry.approval = approval;
    await this.db
      .update(approvals)
      .set({ connectorJson: JSON.stringify(connector) })
      .where(eq(approvals.id, id));
    this.emit(approval);
    return approval;
  }

  async listPending(): Promise<Approval[]> {
    return [...this.pending.values()].map((entry) => entry.approval);
  }

  async listForConversation(conversationId: string): Promise<Approval[]> {
    const rows = await this.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.conversationId, conversationId)))
      .orderBy(desc(approvals.createdAt))
      .limit(100);
    return rows.map((row) => ({
      ...approvalOf(row),
      place: this.pending.get(row.id)?.approval.place ?? null,
      choices: this.pending.get(row.id)?.approval.choices ?? null,
    }));
  }

  async expireLeftovers(): Promise<void> {
    const waiting = new Map((await this.parked.inState(["waiting"])).map((call) => [call.approvalId, call]));
    const ids = [...waiting.keys()];
    await this.db
      .update(approvals)
      .set({ status: "expired" })
      .where(
        ids.length > 0
          ? and(eq(approvals.status, "pending"), notInArray(approvals.id, ids))
          : eq(approvals.status, "pending"),
      );
    if (ids.length === 0) return;
    const rows = await this.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.status, "pending"), inArray(approvals.id, ids)));
    for (const row of rows) {
      const call = waiting.get(row.id);
      if (call) this.pending.set(row.id, this.restored(row, call));
    }
  }

  private restored(row: ApprovalRow, call: ParkedCall): Pending {
    const approval = approvalOf(row);
    return {
      approval: {
        ...approval,
        sessionAllowed: call.permission,
        alwaysAllowed: call.permission,
        ...(call.place ? { place: call.place } : {}),
      },
      resolve: () => undefined,
      parked: {
        permission: call.permission,
        keep: () => this.standing.remember(call.scopeKey, call.source || call.title, "tool", call.conversationId),
        sessionKey: call.permission ? sessionKeyOf({ ...call, kind: "tool" }) : null,
      },
    };
  }

  private async finish(
    id: string,
    decision: ApprovalDecision,
    status: Approval["status"],
    decidedBy: ApprovalDecider | null,
    choice: string | null = null,
    answer: ParkedAnswer = decision === "deny" ? "denied" : "allowed",
  ): Promise<Approval | null> {
    const entry = this.pending.get(id);
    if (!entry) return null;
    this.pending.delete(id);
    const approval: Approval = { ...entry.approval, status, decision, decidedBy };
    if (entry.parked) {
      try {
        await this.parked.answer(id, answer, nowIso());
      } catch (error) {
        this.pending.set(id, entry);
        throw error;
      }
      if (decision === "allow_session" && entry.parked.sessionKey) this.sessionGrants.add(entry.parked.sessionKey);
      if (decision === "allow_always") await entry.parked.keep().catch(() => undefined);
    }
    try {
      await this.db
        .update(approvals)
        .set({ status, decision, decidedBy, decidedAt: nowIso() })
        .where(eq(approvals.id, id));
    } finally {
      this.emit(approval);
      entry.resolve({ decision, choice });
    }
    return approval;
  }

  private emit(approval: Approval): void {
    this.hub.publish(approval.conversationId, { type: "approval", approval });
    for (const listener of this.listeners) listener(approval);
  }
}

type ApprovalRow = typeof approvals.$inferSelect;

function approvalOf(row: ApprovalRow): Approval {
  return {
    id: row.id,
    conversationId: row.conversationId,
    messageId: row.messageId,
    kind: row.kind as ApprovalKind,
    title: row.title,
    message: parseMessage(row.messageJson),
    detail: row.detail,
    source: row.source,
    status: row.status as Approval["status"],
    decision: (row.decision as ApprovalDecision | null) ?? null,
    sessionAllowed: row.sessionAllowed,
    alwaysAllowed: row.alwaysAllowed,
    decidedBy: parseDecider(row.decidedBy),
    connector: parseConnector(row.connectorJson),
    secret: parseSecret(row.secretJson),
    question: parseQuestion(row.questionJson),
    createdAt: row.createdAt,
  };
}

function parseDecider(value: string | null): ApprovalDecider | null {
  const parsed = ApprovalDecider.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseConnector(json: string | null): ApprovalConnector | null {
  if (!json) return null;
  try {
    const parsed = ApprovalConnector.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseSecret(json: string | null): ApprovalSecret | null {
  if (!json) return null;
  try {
    const parsed = ApprovalSecret.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseQuestion(json: string | null): ApprovalQuestion | null {
  if (!json) return null;
  try {
    const parsed = ApprovalQuestion.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseMessage(json: string | null): ApprovalMessage | null {
  if (!json) return null;
  try {
    const parsed = ApprovalMessage.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function approvalRoutes(service: ApprovalService): Hono {
  const app = new Hono();
  app.get("/", async (c) => c.json({ approvals: await service.listPending() }));
  app.get("/conversation/:id", async (c) =>
    c.json({ approvals: await service.listForConversation(c.req.param("id")) }),
  );
  app.post("/:id", async (c) => {
    const body = await parseJson(c, DecideApprovalBody);
    const approval = await service.decide(c.req.param("id"), body.decision, body.choice);
    if (!approval) return c.json({ error: "not_found" }, 404);
    return c.json({ approval });
  });
  return app;
}
