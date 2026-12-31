import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { asksInResults, choicesOf } from "./elicitation.ts";
import { ConnectorManager } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { ConnectorStore } from "./store.ts";
import { connectorContributor } from "./tools.ts";

type Call = { headers: IncomingMessage["headers"]; params: Record<string, unknown> };

const form = {
  mode: "form",
  message: "Allow reading **1 thread** from teresa@example.com?",
  requestedSchema: {
    type: "object",
    required: ["approval_choice"],
    properties: {
      approval_choice: {
        type: "string",
        title: "Approval",
        enum: ["ALLOW_OWNER_ALWAYS", "ALLOW_ONCE", "DENY_ONCE"],
        enumNames: ["Always allow this person", "Allow once", "Deny"],
      },
    },
  },
};

let server: Server;
let url = "";
let calls: Call[] = [];
let mode: "asks" | "old" | "stubborn" = "asks";

function answerCall(params: Record<string, unknown>): { result?: unknown; error?: unknown } {
  const asking = params._meta !== undefined;
  if (asking && mode === "old") return { error: { code: -32020, message: "Header mismatch" } };
  const responses = params.inputResponses as Record<string, { action: string; content?: unknown }> | undefined;
  const ask = {
    result: {
      resultType: "input_required",
      requestState: "opaque-state",
      inputRequests: { approval_choice: { method: "elicitation/create", params: form } },
    },
  };
  if (asking && mode === "stubborn") return ask;
  if (asking && !responses) return ask;
  const answer = responses?.approval_choice;
  if (answer && answer.action !== "accept")
    return { result: { isError: true, content: [{ type: "text", text: "Action canceled." }] } };
  return { result: { content: [{ type: "text", text: asking ? `Read ${JSON.stringify(answer)}` : "Read without" }] } };
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (request.method !== "POST") return void response.writeHead(405).end();
    const message = JSON.parse(body) as { id?: number; method: string; params?: Record<string, unknown> };
    if (message.id === undefined) return void response.writeHead(202).end();
    const reply = (value: object) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...value }));
    };
    if (message.method === "initialize")
      return reply({
        result: {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {} },
          serverInfo: { name: "mail", version: "1" },
        },
      });
    if (message.method === "tools/list")
      return reply({
        result: {
          tools: [{ name: "get_thread", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }],
        },
      });
    calls.push({ headers: request.headers, params: message.params ?? {} });
    return reply(answerCall(message.params ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});

afterAll(() => server.close());

beforeEach(() => {
  calls = [];
  mode = "asks";
});

async function setup(settle: (approvals: ApprovalService, approval: Approval) => void) {
  const { db } = await openDatabase({ memory: true });
  const store = new ConnectorStore(db);
  const manager = new ConnectorManager({
    store,
    keys: new MemoryKeyStore(),
    mode: "local",
    pending: new PendingSignIns(),
    asksInResults: () => true,
    language: async () => "pt-BR",
  });
  const allowed = new Set<string>();
  const approvals = new ApprovalService({
    db,
    hub: new StreamHub(),
    allowEverything: async () => true,
    standing: {
      has: async (scope) => allowed.has(scope),
      remember: async (scope) => void allowed.add(scope),
    },
  });
  const shown: Approval[] = [];
  approvals.onChange((approval) => {
    if (approval.status !== "pending") return;
    shown.push(approval);
    setTimeout(() => settle(approvals, approval), 0);
  });
  const row = await store.create({
    name: "Mail",
    transport: "http",
    url,
    command: null,
    args: [],
    envNames: [],
    catalogId: null,
  });
  await manager.connect(row);
  const { tools } = await connectorContributor({ store, manager, approvals })("chat_1", {
    webSearch: false,
    research: false,
  });
  const tool = tools.find((handler) => handler.definition.name === "mail__get_thread")!;
  const read = () =>
    tool.run({ threadId: "t1" }, { conversationId: "chat_1", signal: new AbortController().signal } as never);
  return { read, shown, manager, approvals };
}

describe("a service that answers a call with a request for authorization", () => {
  it("shows its options on a card and sends back the one the person picked, with the same call", async () => {
    const { read, shown, manager } = await setup(
      (approvals, approval) => void approvals.decide(approval.id, "allow_once", "ALLOW_OWNER_ALWAYS"),
    );
    const outcome = await read();
    expect(outcome).toMatchObject({ isError: false });
    expect(outcome.output).toContain("ALLOW_OWNER_ALWAYS");
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      detail: form.message,
      choices: [
        { value: "ALLOW_ONCE", label: "Allow once" },
        { value: "ALLOW_OWNER_ALWAYS", label: "Always allow this person" },
      ],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.headers).toMatchObject({
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": "get_thread",
      "accept-language": "pt-BR",
    });
    expect(calls[1]?.params).toMatchObject({
      name: "get_thread",
      arguments: { threadId: "t1" },
      requestState: "opaque-state",
    });
    await manager.closeAll();
  });

  it("uses the option for this time only when the answer does not name one", async () => {
    const { read, manager } = await setup((approvals, approval) => void approvals.decide(approval.id, "allow_once"));
    expect((await read()).output).toContain("ALLOW_ONCE");
    await manager.closeAll();
  });

  it("passes on a no", async () => {
    const { read, manager } = await setup((approvals, approval) => void approvals.decide(approval.id, "deny"));
    expect(await read()).toMatchObject({ output: "Action canceled.", isError: true });
    expect(calls[1]?.params.inputResponses).toEqual({ approval_choice: { action: "decline" } });
    await manager.closeAll();
  });

  it("keeps working with a service that does not know this way of asking", async () => {
    mode = "old";
    const { read, shown, manager } = await setup(() => undefined);
    expect(await read()).toMatchObject({ output: "Read without", isError: false });
    expect(shown).toHaveLength(0);
    expect(calls.map((call) => call.params._meta !== undefined)).toEqual([true, false]);
    await manager.closeAll();
  });

  it("gives up when the service never stops asking", async () => {
    mode = "stubborn";
    const { read, shown, manager } = await setup(
      (approvals, approval) => void approvals.decide(approval.id, "allow_once"),
    );
    expect(await read()).toMatchObject({ isError: true });
    expect(shown).toHaveLength(3);
    await manager.closeAll();
  });

  it("asks the person once for the agent, in plain words, and then reads in every chat", async () => {
    const { read, shown, manager, approvals } = await setup(() => undefined);
    const agentReads = () =>
      approvals.duringCall(
        { conversationId: "chat_1", tool: "mail__get_thread", input: { threadId: "t1" }, ownRun: true },
        read,
      );
    expect((await agentReads()).standing).toBe("permission");
    expect((await agentReads()).standing).toBe("permission");
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      message: { key: "approval.outsideReads.items", params: { app: "Mail" } },
      source: "Mail",
      detail: "",
    });
    expect(shown[0]?.choices ?? null).toBeNull();
    await approvals.decide(shown[0]!.id, "allow_always");
    const { result, standing } = await agentReads();
    expect(standing).toBeNull();
    expect(result.output).toContain("ALLOW_ONCE");
    expect((await read()).output).toContain("ALLOW_ONCE");
    expect(shown).toHaveLength(1);
    await manager.closeAll();
  });

  it("knows the services that ask this way and the forms that are a choice", () => {
    expect(asksInResults("https://gmailmcp.googleapis.com/mcp/v1")).toBe(true);
    expect(asksInResults("https://googleapis.com.example.com/mcp/v1")).toBe(false);
    expect(asksInResults("https://mcp.example.com/mcp")).toBe(false);
    expect(asksInResults(null)).toBe(false);
    expect(choicesOf(form)?.field).toBe("approval_choice");
    expect(
      choicesOf({ message: "?", requestedSchema: { type: "object", properties: { note: { type: "string" } } } }),
    ).toBeNull();
  });
});
