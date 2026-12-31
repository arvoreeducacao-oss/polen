import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { IdentityVerifier, requestTarget } from "@polen/identity";
import type { Approval, TaskNotification } from "@polen/shared";
import { createEngine } from "../app.ts";
import { testIdentity } from "../auth/test-identity.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { PushNotifier, agentNotification, approvalNotification, taskNotification } from "./push-notifier.ts";
import { brand } from "@polen/shared/brand";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const finished: TaskNotification = {
  kind: "task_run_finished",
  taskId: "task_northwind",
  taskTitle: "Weekly report",
  runId: "run_northwind",
  conversationId: "chat_1",
  status: "done",
  approvalId: null,
  path: "/c/chat_1",
  at: "2026-11-25T09:00:00.000Z",
};

const pending: Approval = {
  id: "apr_northwind",
  conversationId: "chat_1",
  messageId: null,
  kind: "command",
  title: "npm test -- --token=never",
  message: null,
  detail: "npm test -- --token=never",
  source: "Quote builder",
  status: "pending",
  decision: null,
  sessionAllowed: true,
  createdAt: new Date().toISOString(),
};

describe("agent notifications", () => {
  it("say what a call nobody answered was about, and how to call back", () => {
    const event = { messageId: "msg_1", titles: ["A proposta vence às 11h"], path: "/agents" };
    expect(agentNotification({ ...event, kind: "called" }, "pt-BR")).toEqual({
      type: "agent",
      tag: "agent_msg_1",
      title: "Seu agente ligou",
      body: "A proposta vence às 11h",
      url: "/agents",
      callBack: "/agents/voice?say=msg_1",
    });
    expect(agentNotification({ ...event, kind: "needs_you" }, "pt-BR")).not.toHaveProperty("callBack");
  });
});

describe("approval notifications", () => {
  it("say what kind of request is waiting and where, never the command", () => {
    expect(approvalNotification(pending, "pt-BR")).toEqual({
      type: "approval",
      tag: "apr_northwind",
      title: `O ${brand.name} precisa do seu ok`,
      body: "Rodar este comando? Em Quote builder.",
      url: "/c/chat_1#approval",
    });
    expect(JSON.stringify(approvalNotification(pending, "en"))).not.toContain("never");
  });

  it("use the request's own message in the person's language when it has one", () => {
    const task: Approval = {
      ...pending,
      kind: "tool",
      title: "Delete the task “Weekly report”?",
      message: { key: "tasks.approval.cancel", params: { title: "Weekly report" } },
      detail: "cancel_task",
      source: "Northwind planning",
    };
    expect(approvalNotification(task, "pt-BR").body).toBe("Apagar a tarefa “Weekly report”? Em Northwind planning.");
    expect(approvalNotification(task, "en").body).toBe("Delete the task “Weekly report”? In Northwind planning.");
    const unknown = { ...task, message: { key: "tasks.approval.removed_later", params: {} } };
    expect(approvalNotification(unknown, "en").body).toBe("Use this tool? In Northwind planning.");
  });

  it("call a question a question and show what the agent asks", () => {
    const question: Approval = {
      ...pending,
      kind: "question",
      title: "Which cover opens the deck?",
      message: { key: "question.waiting", params: { question: "Which cover opens the deck?" } },
      source: "",
    };
    expect(approvalNotification(question, "pt-BR")).toMatchObject({
      title: `O ${brand.name} tem uma pergunta`,
      body: "Which cover opens the deck?",
    });
    expect(approvalNotification(question, "en").title).toBe(`${brand.name} has a question`);
  });

  it("open an app's own window for a request an installed app makes", () => {
    const fromApp: Approval = { ...pending, kind: "tool", conversationId: "app:app_quotes" };
    expect(approvalNotification(fromApp, "en").url).toBe("/apps/app_quotes");
  });

  it("stay quiet for an incognito chat and send a linked computer's request to the list of computer requests", async () => {
    const sent: unknown[] = [];
    const notifier = new PushNotifier({
      gatewayUrl: "http://gateway.example.com",
      sign: (method, target) => ({ computer: "moss-northwind", header: `${method} ${target}` }),
      locale: async () => "en",
      incognito: async (conversationId) => conversationId === "chat_incognito",
      send: (async (_url: string | URL | Request, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 202 });
      }) as typeof fetch,
    });
    await notifier.notify({ ...pending, id: "apr_hidden", conversationId: "chat_incognito" });
    await notifier.notifyRelayed({ ...pending, id: "apr_desktop_hidden", incognito: true }, "Ada's laptop");
    await notifier.notifyRelayed({ ...pending, id: "apr_desktop" }, "Ada's laptop");
    await notifier.notify(pending);
    expect(sent).toEqual([
      {
        type: "approval",
        tag: "apr_desktop",
        title: `${brand.name} needs your OK`,
        body: "Run this command? In Ada's laptop · Quote builder.",
        url: "/settings/devices",
      },
      expect.objectContaining({ tag: "apr_northwind", url: "/c/chat_1#approval" }),
    ]);
  });

  it("say when a scheduled task finished, with its title and its chat, and nothing while it waits", () => {
    expect(taskNotification(finished, "pt-BR")).toEqual({
      type: "task",
      tag: "run_northwind",
      title: "Tarefa concluída",
      body: "Weekly report",
      url: "/c/chat_1",
      outcome: "done",
    });
    expect(taskNotification({ ...finished, status: "error" }, "en")?.title).toBe("Task failed");
    expect(taskNotification({ ...finished, status: "stopped" }, "en")?.title).toBe("Task stopped");
    expect(
      taskNotification(
        { ...finished, kind: "task_run_needs_approval", status: "waiting_approval", approvalId: "apr_1" },
        "en",
      ),
    ).toBeNull();
  });

  it("say when the person's agent wrote first or needs them, with the subjects and where they are", () => {
    expect(
      agentNotification(
        { kind: "needs_you", messageId: "msg_AB-1", titles: ["Renewal", "Trip"], path: "/agents" },
        "pt-BR",
      ),
    ).toEqual({
      type: "agent",
      tag: "agent_msg_ab_1",
      title: "Seu agente precisa de você",
      body: "Renewal, Trip",
      url: "/agents",
    });
    expect(agentNotification({ kind: "brief", messageId: "msg_1", titles: [], path: "/agents" }, "en")).toMatchObject({
      title: "Your morning brief is ready",
      body: "Open it to see your day.",
    });
    expect(
      agentNotification(
        { kind: "answered", messageId: "msg_2", titles: ["Feedback"], path: "/agents/me/subjects/subj_1" },
        "en",
      ),
    ).toMatchObject({ title: "Your agent answered", body: "Feedback", url: "/agents/me/subjects/subj_1" });
  });

  it("post finished scheduled runs to the gateway, signed, until detached", async () => {
    const sent: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    let emit: (notification: TaskNotification) => void = () => undefined;
    const notifier = new PushNotifier({
      gatewayUrl: "http://gateway.example.com",
      sign: (method, target) => ({ computer: "moss-northwind", header: `${method} ${target}` }),
      locale: async () => "en",
      send: (async (url: string | URL | Request, init?: RequestInit) => {
        sent.push({
          url: String(url),
          headers: init?.headers as Record<string, string>,
          body: JSON.parse(String(init?.body)),
        });
        return new Response("{}", { status: 202 });
      }) as typeof fetch,
    });
    const stop = notifier.attachTasks((listener) => {
      emit = listener;
      return () => {
        emit = () => undefined;
      };
    });
    emit({ ...finished, kind: "task_run_needs_approval", status: "waiting_approval", approvalId: "apr_1" });
    emit(finished);
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
    emit({ ...finished, runId: "run_later" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toMatch(/^http:\/\/gateway\.example\.com\/gateway\/internal\/notify\?sha256=[0-9a-f]{64}$/);
    expect(sent[0]?.headers["x-moss-computer"]).toBe("moss-northwind");
    expect(sent[0]?.body).toEqual({
      type: "task",
      tag: "run_northwind",
      title: "Task finished",
      body: "Weekly report",
      url: "/c/chat_1",
      outcome: "done",
    });
  });

  it("are sent to the gateway signed by the computer when an approval waits, and only then, never for an incognito chat", async () => {
    const received: { computer: string | undefined; body: unknown }[] = [];
    const identity = testIdentity("https://polen.example.com");
    const verifier = new IdentityVerifier({ key: identity.key, computer: identity.server.computer });
    const gateway = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      const target = requestTarget(request.url ?? "/");
      const header = request.headers["x-moss-identity"];
      const result = verifier.verify({
        method: request.method ?? "",
        target,
        header: Array.isArray(header) ? null : header,
      });
      const digest = new URL(target, "http://gateway.invalid").searchParams.get("sha256");
      if (result.ok && result.claims.person === null && digest === createHash("sha256").update(body).digest("hex")) {
        received.push({ computer: request.headers["x-moss-computer"] as string | undefined, body: JSON.parse(body) });
      }
      response.statusCode = 202;
      response.end("{}");
    });
    await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => gateway.close(() => resolve())));
    const dataDir = mkdtempSync(join(tmpdir(), "polen-push-"));
    const engine = await createEngine(
      {
        mode: "server",
        dataDir,
        host: "127.0.0.1",
        port: 4999,
        webDir: null,
        devOrigins: [],
        server: { ...identity.server, gatewayUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}` },
      },
      {
        keys: new MemoryKeyStore(),
        database: await openDatabase({ memory: true }),
        cliEnv: { PATH: "" },
        identityKey: identity.key,
      },
    );
    cleanups.push(() => {
      engine.close();
      rmSync(dataDir, { recursive: true, force: true });
    });
    const incognito = await engine.services.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    const hidden = engine.services.approvals.request({
      conversationId: incognito.id,
      messageId: null,
      kind: "network",
      title: "api.example.com",
      detail: "GET https://api.example.com/v1/private",
      source: "Quote builder",
      scopeKey: "api.example.com/private",
    });
    const conversation = await engine.services.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const decision = engine.services.approvals.request({
      conversationId: conversation.id,
      messageId: null,
      kind: "network",
      title: "api.example.com",
      detail: "GET https://api.example.com/v1/orders",
      source: "Quote builder",
      scopeKey: "api.example.com",
    });
    const deadline = Date.now() + 5000;
    while (received.length < 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    const first = (await engine.services.approvals.listPending()).find(
      (approval) => approval.conversationId === conversation.id,
    );
    for (const waiting of await engine.services.approvals.listPending()) {
      await engine.services.approvals.decide(waiting.id, "deny");
    }
    expect(await decision).toBe("deny");
    expect(await hidden).toBe("deny");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(received).toEqual([
      {
        computer: identity.server.computer,
        body: {
          type: "approval",
          tag: first?.id,
          title: `${brand.name} needs your OK`,
          body: "Reach the network? In Quote builder.",
          url: `/c/${conversation.id}#approval`,
        },
      },
    ]);
  });
});
