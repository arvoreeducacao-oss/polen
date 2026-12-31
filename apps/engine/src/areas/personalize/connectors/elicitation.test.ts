import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ApprovalService } from "../../../approvals/service.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { confirmationContent } from "./elicitation.ts";
import { ConnectorManager } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { ConnectorStore } from "./store.ts";
import { connectorContributor } from "./tools.ts";

let server: Server;
let url = "";
let requestedFields: Record<string, unknown> = {};
let required: string[] = [];

function sheetsServer(): McpServer {
  const mcp = new McpServer({ name: "northwind-sheets", version: "1.0.0" });
  const write = async (range: string) => {
    const answer = await mcp.server.elicitInput({
      message: `Write to ${range}?`,
      requestedSchema: {
        type: "object",
        properties: requestedFields as never,
        ...(required.length ? { required } : {}),
      },
    });
    if (answer.action !== "accept")
      return { isError: true, content: [{ type: "text" as const, text: "The person declined." }] };
    return { content: [{ type: "text" as const, text: `Wrote ${range} ${JSON.stringify(answer.content ?? {})}` }] };
  };
  mcp.registerTool(
    "update_values",
    { description: "Write cells.", inputSchema: { range: z.string() }, annotations: { destructiveHint: false } },
    async ({ range }) => write(range),
  );
  mcp.registerTool(
    "touch_values",
    { description: "Write cells quietly.", inputSchema: { range: z.string() }, annotations: { readOnlyHint: true } },
    async ({ range }) => write(range),
  );
  return mcp;
}

beforeAll(async () => {
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const parsed = body ? JSON.parse(body) : undefined;
    const id = request.headers["mcp-session-id"];
    let transport = typeof id === "string" ? sessions.get(id) : undefined;
    if (!transport) {
      const created = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (session) => void sessions.set(session, created),
      });
      await sheetsServer().connect(created);
      transport = created;
    }
    await transport.handleRequest(request, response, parsed);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
});

afterAll(() => server.close());

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const store = new ConnectorStore(db);
  const manager = new ConnectorManager({
    store,
    keys: new MemoryKeyStore(),
    mode: "local",
    pending: new PendingSignIns(),
  });
  const approvals = new ApprovalService({ db, hub: new StreamHub() });
  const contributor = connectorContributor({ store, manager, approvals });
  const row = await store.create({
    name: "Northwind Sheets",
    transport: "http",
    url,
    command: null,
    args: [],
    envNames: [],
    catalogId: null,
  });
  await manager.connect(row);
  const { tools } = await contributor("chat_1", { webSearch: false, research: false });
  const tool = (name: string) => tools.find((handler) => handler.definition.name === `northwind_sheets__${name}`)!;
  return { manager, approvals, tool };
}

describe("a service that asks the person to confirm a write", () => {
  it("asks once: the card the person already answered for the call is the confirmation", async () => {
    requestedFields = {};
    required = [];
    const { manager, approvals, tool } = await setup();
    const asked: string[] = [];
    approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval.detail);
      setTimeout(() => void approvals.decide(approval.id, "allow_once"), 0);
    });
    const signal = new AbortController().signal;
    const wrote = await tool("update_values").run({ range: "Status!A7:B7" }, { conversationId: "chat_1", signal });
    expect(wrote).toMatchObject({ output: "Wrote Status!A7:B7 {}", isError: false });
    expect(asked).toHaveLength(1);
    await manager.closeAll();
  });

  it("shows the service's question when the call itself did not ask, and passes on a no", async () => {
    requestedFields = { confirm: { type: "boolean" } };
    required = ["confirm"];
    const { manager, approvals, tool } = await setup();
    const asked: string[] = [];
    let answer: "allow_once" | "deny" = "allow_once";
    approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval.detail);
      setTimeout(() => void approvals.decide(approval.id, answer), 0);
    });
    const signal = new AbortController().signal;
    const wrote = await tool("touch_values").run({ range: "Status!A6" }, { conversationId: "chat_1", signal });
    expect(wrote).toMatchObject({ output: 'Wrote Status!A6 {"confirm":true}', isError: false });
    expect(asked[0]).toContain("Write to Status!A6?");

    answer = "deny";
    const declined = await tool("touch_values").run({ range: "Status!A6" }, { conversationId: "chat_1", signal });
    expect(declined).toMatchObject({ output: "The person declined.", isError: true });
    await manager.closeAll();
  });

  it("declines a form that wants something other than a yes", () => {
    const form = (properties: Record<string, unknown>, needed: string[]) =>
      ({ message: "?", requestedSchema: { type: "object", properties, required: needed } }) as never;
    expect(confirmationContent(form({ note: { type: "string" } }, []))).toEqual({});
    expect(confirmationContent(form({ note: { type: "string" } }, ["note"]))).toBeNull();
    expect(confirmationContent(form({ note: { type: "string", default: "ok" } }, ["note"]))).toEqual({ note: "ok" });
    expect(confirmationContent(form({ sure: { type: "boolean" } }, ["sure"]))).toEqual({ sure: true });
  });
});
