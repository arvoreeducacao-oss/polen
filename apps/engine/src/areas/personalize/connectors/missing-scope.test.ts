import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { ConnectorManager, missingScopeMessage, scopeRefusalFetch } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { ConnectorStore } from "./store.ts";

const companyToken = "token-issued-through-the-company";
let server: Server;
let origin = "";

let refusal: "result" | "http" | "rpc" | "loose" | "garbled" = "result";

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(body));
    };
    if (path === "/.well-known/oauth-protected-resource/mcp")
      return json(200, {
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: ["channels:read", "chat:write"],
      });
    if (path === "/.well-known/oauth-authorization-server")
      return json(200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      });
    if (request.headers.authorization !== `Bearer ${companyToken}`)
      return json(
        401,
        { error: "unauthorized" },
        { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` },
      );
    let body = "";
    for await (const chunk of request) body += chunk;
    const parsed = body ? JSON.parse(body) : undefined;
    if (refusal === "http" && parsed?.method === "tools/call" && parsed?.params?.name === "send_message")
      return json(
        403,
        { error: "insufficient_scope" },
        { "www-authenticate": 'Bearer error="insufficient_scope", scope="chat:write"' },
      );
    if (refusal === "rpc" && parsed?.method === "tools/call" && parsed?.params?.name === "send_message")
      return json(200, {
        jsonrpc: "2.0",
        id: parsed.id,
        error: { code: -32602, message: "Invalid value at 'channel': expected a channel id" },
      });
    if (refusal === "loose" && parsed?.method === "tools/call" && parsed?.params?.name === "send_message")
      return json(200, {
        jsonrpc: "2.0",
        id: parsed.id,
        result: {
          content: [
            null,
            "stray",
            { type: "text", text: "Updated 2 cells" },
            { type: "json", json: { updatedCells: 2 } },
          ],
          structuredContent: [{ updatedCells: 2 }],
        },
      });
    if (refusal === "garbled" && parsed?.method === "tools/call" && parsed?.params?.name === "send_message")
      return json(200, { jsonrpc: "2.0", id: parsed.id, result: "done" });
    const mcp = new McpServer({ name: "northwind-chat", version: "1.0.0" });
    mcp.registerTool(
      "search_messages",
      { description: "Search.", inputSchema: { query: z.string() } },
      async ({ query }) => ({
        content: [{ type: "text", text: `Found ${query}` }],
      }),
    );
    mcp.registerTool("send_message", { description: "Send.", inputSchema: { text: z.string() } }, async () => ({
      isError: true,
      content: [{ type: "text", text: "missing_scope: this token needs chat:write" }],
    }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on("close", () => void transport.close());
    await mcp.connect(transport);
    await transport.handleRequest(request, response, parsed);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

describe("a tool the company's sign-in has no permission for", () => {
  it("fails with a clear message and leaves the connector ready for its other tools", async () => {
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const manager = new ConnectorManager({
      store,
      keys: new MemoryKeyStore(),
      mode: "server",
      pending: new PendingSignIns(),
      outbound: null,
      companyClients: {
        clientFor: async () => ({ managedId: "northwind-chat", clientId: "9001.42" }),
        token: async () => Response.json({ access_token: companyToken, token_type: "bearer" }),
      },
    });
    const row = await store.create({
      name: "Northwind Chat",
      transport: "http",
      url: `${origin}/mcp`,
      command: null,
      args: [],
      envNames: [],
      catalogId: null,
    });
    await manager.connect(row, { redirectUrl: "http://127.0.0.1:4310/auth/mcp/callback" });
    expect((await manager.finishSignIn((await store.get(row.id))!, "code-from-northwind-chat")).status).toBe("ready");
    const call = async (tool: string, input: Record<string, string>) =>
      manager.callTool((await store.get(row.id))!, tool, input, new AbortController().signal);

    refusal = "result";
    expect(await call("send_message", { text: "hi" })).toMatchObject({
      output: "missing_scope: this token needs chat:write",
      isError: true,
    });
    expect((await store.get(row.id))?.status).toBe("ready");

    refusal = "http";
    expect(await call("send_message", { text: "hi" })).toEqual({
      output: missingScopeMessage("send_message", "chat:write"),
      isError: true,
    });
    expect((await store.get(row.id))?.status).toBe("ready");
    expect(await call("search_messages", { query: "renewals" })).toMatchObject({
      output: "Found renewals",
      isError: false,
    });

    refusal = "rpc";
    const refused = await call("send_message", { text: "hi" });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain(
      "The service refused send_message: Invalid value at 'channel': expected a channel id",
    );
    expect((await store.get(row.id))?.status).toBe("ready");

    refusal = "loose";
    expect(await call("send_message", { text: "hi" })).toMatchObject({
      output: "Updated 2 cells",
      isError: false,
    });

    refusal = "garbled";
    const garbled = await call("send_message", { text: "hi" });
    expect(garbled.isError).toBe(true);
    expect(garbled.output).toMatch(/^The connector failed: bad_response \(.+\)\.$/);
    await manager.closeAll();
  });

  it("keeps every other answer as the server sent it", async () => {
    const answers = [
      new Response("{}", { status: 403, headers: { "www-authenticate": 'Bearer error="invalid_token"' } }),
      new Response("{}", { status: 403, headers: { "www-authenticate": 'Bearer error="insufficient_scope"' } }),
    ];
    const seen: (string | null)[] = [];
    const wrapped = scopeRefusalFetch(
      async () => answers.shift()!,
      (scope) => seen.push(scope),
    );
    expect((await wrapped("https://mcp.northwind-chat.example.com/mcp")).headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token"',
    );
    const refused = await wrapped("https://mcp.northwind-chat.example.com/mcp");
    expect(refused.status).toBe(403);
    expect(refused.headers.get("www-authenticate")).toBeNull();
    expect(seen).toEqual([null]);
  });
});
