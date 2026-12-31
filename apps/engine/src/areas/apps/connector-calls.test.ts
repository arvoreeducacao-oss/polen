import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConnectorCallBody, AppConnectorCallResult, InstalledApp } from "@polen/shared";
import type { ConnectorAccess, ConnectorToolAccess } from "../personalize/connectors/app-access.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { AppConnectorCalls } from "./connector-calls.ts";
import { AppRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  current?.close();
  current = null;
});

function clockThatTimesOutSignals() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
    return controller.signal;
  });
}

const appCode = `export default function Queue() {
  polen.connectors.call("requests", "list_requests", {});
  polen.connectors.call("requests", "assign_request", { id: "R-1" });
  polen.connectors.call("requests", "close_all", {});
  return null;
}`;

const tools: Record<string, Omit<ConnectorToolAccess, "connectorId" | "connectorName" | "tool" | "label">> = {
  list_requests: {
    reads: true,
    destructive: false,
    blocked: false,
    asks: false,
    company: null,
    person: null,
  },
  assign_request: {
    reads: false,
    destructive: false,
    blocked: false,
    asks: false,
    company: null,
    person: null,
  },
  close_all: {
    reads: false,
    destructive: true,
    blocked: false,
    asks: false,
    company: null,
    person: null,
  },
};

function fakeAccess(overrides: Partial<Record<string, Partial<ConnectorToolAccess>>> = {}) {
  const calls: { tool: string; input: Record<string, unknown> }[] = [];
  let needsAuth = false;
  const access: ConnectorAccess = {
    resolve: async (reference, tool) => {
      const base = tools[tool];
      if ((reference !== "requests" && reference !== "mcp_requests") || !base) return null;
      return {
        connectorId: "mcp_requests",
        connectorName: "Requests",
        tool,
        label: `Requests · ${tool}`,
        ...base,
        ...overrides[tool],
      };
    },
    call: async (_connectorId, tool, input) => {
      calls.push({ tool, input });
      return { output: `done ${tool}`, isError: false, needsAuth };
    },
  };
  return {
    access,
    calls,
    signOut: () => {
      needsAuth = true;
    },
  };
}

async function setup(overrides: Parameters<typeof fakeAccess>[0] = {}) {
  current = await testEngine();
  const { db } = current.engine.database;
  const artifacts = new ArtifactRepository(db);
  const repository = new AppRepository(db, artifacts);
  const artifact = await artifacts.create({
    conversationId: null,
    projectId: null,
    title: "Support queue",
    kind: "react",
    language: "jsx",
    content: appCode,
  });
  const installed = await repository.install({
    artifactId: artifact.id,
    name: "Support queue",
    icon: { glyph: "list-checks", color: "#2E6B47" },
  });
  if (!installed.ok) throw new Error("install_failed");
  const fake = fakeAccess(overrides);
  const approvals = current.engine.services.approvals;
  const calls = new AppConnectorCalls({ access: fake.access, approvals, apps: repository });
  const app = async (): Promise<InstalledApp> => {
    const loaded = await repository.get(installed.app.id);
    if (!loaded) throw new Error("app_missing");
    return loaded.app;
  };
  const call = async (tool: string, input: AppConnectorCallBody["input"] = {}, approvalId?: string) =>
    calls.call(await app(), { connectorId: "requests", tool, input, ...(approvalId ? { approvalId } : {}) });
  return { ...current, artifacts, artifact, repository, approvals, fake, calls, call, app };
}

function approvalOf(result: AppConnectorCallResult) {
  if (result.status !== "needs_approval") throw new Error(`expected an approval, got ${result.status}`);
  return result.approval;
}

describe("app connector calls", () => {
  it("run a read tool the person allows without asking", async () => {
    const { call, fake, approvals } = await setup();
    expect(await call("list_requests")).toEqual({
      status: "ok",
      result: { output: "done list_requests", isError: false },
    });
    expect(fake.calls).toHaveLength(1);
    expect(await approvals.listPending()).toEqual([]);
  });

  it("refuse tools the code does not declare, missing connectors and blocked tools", async () => {
    const context = await setup({ list_requests: { blocked: true } });
    const app = await context.app();
    const calls = new AppConnectorCalls({
      access: context.fake.access,
      approvals: context.approvals,
      apps: context.repository,
    });
    expect(await calls.call(app, { connectorId: "requests", tool: "delete_everything", input: {} })).toEqual({
      status: "denied",
      reason: "not_declared",
    });
    expect(await calls.call(app, { connectorId: "other", tool: "list_requests", input: {} })).toEqual({
      status: "denied",
      reason: "not_declared",
    });
    expect(await context.call("list_requests")).toEqual({ status: "denied", reason: "blocked" });
    const disconnected = new AppConnectorCalls({
      access: null,
      approvals: context.approvals,
      apps: context.repository,
    });
    expect(await disconnected.call(app, { connectorId: "requests", tool: "list_requests", input: {} })).toEqual({
      status: "denied",
      reason: "not_connected",
    });
    expect(context.fake.calls).toEqual([]);
  });

  it("ask before a read tool the person set to ask", async () => {
    const { call, fake } = await setup({ list_requests: { person: "ask" } });
    expect((await call("list_requests")).status).toBe("needs_approval");
    expect(fake.calls).toEqual([]);
  });

  it("run a write at once while Allow everything is on, unless the company asks about it", async () => {
    const { call, fake, engine } = await setup({ close_all: { company: "ask" } });
    await engine.services.settings.write("allow_everything", { on: true, changedAt: new Date().toISOString() });
    expect(await call("assign_request", { id: "R-1" })).toEqual({
      status: "ok",
      result: { output: "done assign_request", isError: false },
    });
    expect((await call("close_all")).status).toBe("needs_approval");
    expect(fake.calls.map((made) => made.tool)).toEqual(["assign_request"]);
  });

  it("send every write through the approval gate and run it once per allowed approval", async () => {
    const { call, fake, approvals, app } = await setup();
    const input = { id: "R-1", owner: "Ana Lima" };
    const approval = approvalOf(await call("assign_request", input));
    const installed = await app();
    expect(approval).toMatchObject({
      conversationId: `app:${installed.id}`,
      kind: "tool",
      title: "Requests · assign_request",
      source: "Support queue",
      sessionAllowed: true,
      alwaysAllowed: true,
      status: "pending",
    });
    expect(approval.detail).toContain("Ana Lima");
    expect(fake.calls).toEqual([]);
    const stillPending = await call("assign_request", input, approval.id);
    expect(approvalOf(stillPending).id).toBe(approval.id);
    await approvals.decide(approval.id, "allow_once");
    expect((await call("assign_request", input, approval.id)).status).toBe("ok");
    expect(fake.calls).toEqual([{ tool: "assign_request", input }]);
    const replay = await call("assign_request", input, approval.id);
    expect(approvalOf(replay).id).not.toBe(approval.id);
    expect(fake.calls).toHaveLength(1);
  });

  it("keep the request waiting past the old fifteen minutes until the person answers", async () => {
    const { call, fake, approvals } = await setup();
    clockThatTimesOutSignals();
    const input = { id: "R-1" };
    const approval = approvalOf(await call("assign_request", input));
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(approvals.pendingById(approval.id)).toMatchObject({ id: approval.id, status: "pending" });
    expect(approvalOf(await call("assign_request", input, approval.id)).id).toBe(approval.id);
    expect(fake.calls).toEqual([]);
    await approvals.decide(approval.id, "allow_once");
    expect((await call("assign_request", input, approval.id)).status).toBe("ok");
    expect(fake.calls).toEqual([{ tool: "assign_request", input }]);
  });

  it("end a pending request as expired when its app withdraws it, and ignore a withdraw from another app", async () => {
    const { call, calls, fake, approvals, app } = await setup();
    const input = { id: "R-1" };
    const approval = approvalOf(await call("assign_request", input));
    const installed = await app();
    expect(calls.withdraw({ ...installed, id: "app_other" }, approval.id)).toBe(false);
    expect(calls.withdraw({ ...installed, version: installed.version + 1 }, approval.id)).toBe(false);
    expect(approvals.pendingById(approval.id)).toMatchObject({ id: approval.id, status: "pending" });
    expect(calls.withdraw(installed, approval.id)).toBe(true);
    expect(approvals.pendingById(approval.id)).toBeNull();
    expect(await call("assign_request", input, approval.id)).toEqual({ status: "denied", reason: "person_denied" });
    await vi.waitFor(async () => {
      const stored = await approvals.listForConversation(`app:${installed.id}`);
      expect(stored).toEqual([expect.objectContaining({ id: approval.id, status: "expired", decision: "deny" })]);
    });
    expect(await approvals.listPending()).toEqual([]);
    expect(calls.withdraw(installed, approval.id)).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it("not withdraw a request the person already answered", async () => {
    const { call, calls, fake, approvals, app } = await setup();
    const input = { id: "R-1" };
    const approval = approvalOf(await call("assign_request", input));
    await approvals.decide(approval.id, "allow_once");
    expect(calls.withdraw(await app(), approval.id)).toBe(false);
    expect((await call("assign_request", input, approval.id)).status).toBe("ok");
    expect(fake.calls).toEqual([{ tool: "assign_request", input }]);
  });

  it("not reuse an approval for a different input or app version", async () => {
    const { call, fake, approvals, artifacts, artifact } = await setup();
    const approval = approvalOf(await call("assign_request", { id: "R-1" }));
    await approvals.decide(approval.id, "allow_once");
    expect((await call("assign_request", { id: "R-2" }, approval.id)).status).toBe("needs_approval");
    await artifacts.addVersion(artifact.id, { content: `${appCode}\n` });
    expect((await call("assign_request", { id: "R-1" }, approval.id)).status).toBe("needs_approval");
    expect(fake.calls).toEqual([]);
  });

  it("refuse the call when the person says no", async () => {
    const { call, fake, approvals } = await setup();
    const approval = approvalOf(await call("assign_request", { id: "R-1" }));
    await approvals.decide(approval.id, "deny");
    expect(await call("assign_request", { id: "R-1" }, approval.id)).toEqual({
      status: "denied",
      reason: "person_denied",
    });
    expect(fake.calls).toEqual([]);
  });

  it("tell the window which connector and tool the approval is about", async () => {
    const { call } = await setup();
    const result = await call("assign_request", { id: "R-1" });
    expect(result).toMatchObject({
      status: "needs_approval",
      connector: {
        connectorId: "mcp_requests",
        connectorName: "Requests",
        tool: "assign_request",
        label: "Requests · assign_request",
      },
    });
  });

  it("describe the declared connectors with their access", async () => {
    const { repository, fake, approvals, app } = await setup({ close_all: { blocked: true } });
    const calls = new AppConnectorCalls({ access: fake.access, approvals, apps: repository });
    const installed = await app();
    expect(await calls.describe([...installed.connectors, { connectorId: "other", tool: "x" }])).toEqual([
      expect.objectContaining({ tool: "list_requests", connectorName: "Requests", access: "read" }),
      expect.objectContaining({ tool: "assign_request", access: "write" }),
      expect.objectContaining({ tool: "close_all", access: "unavailable" }),
      { connectorId: "other", tool: "x", connectorName: null, label: null, access: "unavailable" },
    ]);
  });

  it("keep always in this app for one tool and one version only", async () => {
    const { call, fake, approvals, artifacts, artifact, repository, app } = await setup();
    const approval = approvalOf(await call("assign_request", { id: "R-1" }));
    await approvals.decide(approval.id, "allow_always");
    const calls = new AppConnectorCalls({ access: fake.access, approvals, apps: repository });
    expect(await calls.rules(await app())).toEqual([
      expect.objectContaining({
        connectorId: "mcp_requests",
        connectorName: "Requests",
        tool: "assign_request",
        label: "Requests · assign_request",
        version: 1,
      }),
    ]);
    expect((await call("assign_request", { id: "R-1" }, approval.id)).status).toBe("ok");
    expect((await call("assign_request", { id: "R-9" })).status).toBe("ok");
    expect(fake.calls).toHaveLength(2);
    await artifacts.addVersion(artifact.id, { content: `${appCode}\n` });
    expect((await call("assign_request", { id: "R-9" })).status).toBe("needs_approval");
  });

  it("offer always for any tool, destructive ones too, and only once when the company asks", async () => {
    const destructive = await setup();
    const approval = approvalOf(await destructive.call("close_all"));
    expect(approval.alwaysAllowed).toBe(true);
    await destructive.approvals.decide(approval.id, "allow_always");
    expect((await destructive.call("close_all", {}, approval.id)).status).toBe("ok");
    expect((await destructive.call("close_all")).status).toBe("ok");
    destructive.close();
    current = null;
    const locked = await setup({ assign_request: { company: "ask" } });
    expect(approvalOf(await locked.call("assign_request", { id: "R-1" })).alwaysAllowed).toBe(false);
  });

  it("say the connector needs a sign-in instead of returning its error", async () => {
    const { call, fake } = await setup();
    fake.signOut();
    expect(await call("list_requests")).toEqual({ status: "denied", reason: "signed_out" });
  });

  it("let the person take back always in this app", async () => {
    const { call, approvals, repository, app } = await setup();
    const approval = approvalOf(await call("assign_request", { id: "R-1" }));
    await approvals.decide(approval.id, "allow_always");
    await call("assign_request", { id: "R-1" }, approval.id);
    const installed = await app();
    expect(await repository.removeConnectorRule(installed.id, 1, "mcp_requests", "assign_request")).toBe(true);
    expect((await call("assign_request", { id: "R-2" })).status).toBe("needs_approval");
  });

  it("answer through the route, with zod on the body", async () => {
    const { send, get, app } = await setup();
    const installed = await app();
    const path = `/api/apps/${installed.id}/connector-call`;
    const undeclared = await send(path, "POST", { connectorId: "requests", tool: "delete_everything" });
    expect(await undeclared.json()).toEqual({ status: "denied", reason: "not_declared" });
    const unknown = await send(path, "POST", { connectorId: "requests", tool: "list_requests" });
    expect(await unknown.json()).toEqual({ status: "denied", reason: "not_connected" });
    expect((await send(path, "POST", { connectorId: "requests; rm -rf", tool: "x" })).status).toBe(400);
    expect((await send(path, "POST", { connectorId: "requests", tool: "x", input: [] })).status).toBe(400);
    expect(await (await get(`/api/apps/${installed.id}/connector-rules`)).json()).toEqual({ rules: [] });
    expect((await send(`/api/apps/${installed.id}/connector-rules/mcp_requests/assign_request`, "DELETE")).status).toBe(
      404,
    );
    expect((await send("/api/apps/app_missing/connector-call", "POST", { connectorId: "a", tool: "b" })).status).toBe(
      404,
    );
  });

  it("answer a withdraw through the route, and 404 for an app that does not exist", async () => {
    const { send, app } = await setup();
    const installed = await app();
    const path = (appId: string) => `/api/apps/${appId}/approvals/apr_missing/withdraw`;
    const answer = await send(path(installed.id), "POST");
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ withdrawn: false });
    const missing = await send(path("app_missing"), "POST");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });
});
