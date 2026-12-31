import { generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DesktopCallVerifier, signDesktopReturnState } from "@polen/identity/device";
import { translate } from "@polen/shared/i18n";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { returnThroughCompany } from "../../../relay/sign-in-return.ts";
import { ConnectorManager, tokenRequestForm } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { signInCallbackRoutes } from "./routes.ts";
import { ConnectorStore } from "./store.ts";

const companyToken = "token-issued-through-the-company";
let server: Server;
let origin = "";
const directTokenCalls: string[] = [];

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(body));
    };
    if (path === "/.well-known/oauth-protected-resource/mcp")
      return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
    if (path === "/.well-known/oauth-protected-resource/open-mcp")
      return json(200, { resource: `${origin}/open-mcp`, authorization_servers: [origin] });
    if (path === "/.well-known/oauth-authorization-server")
      return json(200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_post"],
      });
    if (path === "/token") {
      directTokenCalls.push(request.method ?? "");
      return json(401, { error: "invalid_client" });
    }
    if (path !== "/open-mcp" && request.headers.authorization !== `Bearer ${companyToken}`)
      return json(
        401,
        { error: "unauthorized" },
        { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` },
      );
    const mcp = new McpServer({ name: "northwind-chat", version: "1.0.0" });
    mcp.registerTool(
      "search_messages",
      { title: "Search messages", description: "Search messages.", inputSchema: { query: z.string() } },
      async ({ query }) => ({ content: [{ type: "text", text: `Found ${query}` }] }),
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on("close", () => void transport.close());
    await mcp.connect(transport);
    let body = "";
    for await (const chunk of request) body += chunk;
    await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

describe("signing in with the company's OAuth client", () => {
  it("asks for the company's client ID and trades the code through the company, never with the server directly", async () => {
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const traded: { managedId: string; form: Record<string, string> }[] = [];
    const manager = new ConnectorManager({
      store,
      keys: new MemoryKeyStore(),
      mode: "server",
      pending: new PendingSignIns(),
      outbound: null,
      companyClients: {
        clientFor: async (row) =>
          row.url === `${origin}/mcp` ? { managedId: "northwind-chat", clientId: "9001.42" } : null,
        token: async (managedId, form) => {
          traded.push({ managedId, form });
          return Response.json({ access_token: companyToken, token_type: "bearer" });
        },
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

    const first = await manager.connect(row, { redirectUrl: "http://127.0.0.1:4310/auth/mcp/callback" });
    expect(first.status).toBe("needs_auth");
    const authUrl = new URL(first.status === "needs_auth" ? (first.authUrl ?? "") : "");
    expect(`${authUrl.origin}${authUrl.pathname}`).toBe(`${origin}/authorize`);
    expect(authUrl.searchParams.get("client_id")).toBe("9001.42");

    const signedIn = await manager.finishSignIn((await store.get(row.id))!, "code-from-northwind-chat");
    expect(signedIn.status).toBe("ready");
    expect(traded).toHaveLength(1);
    expect(traded[0]?.managedId).toBe("northwind-chat");
    expect(traded[0]?.form).toMatchObject({
      grant_type: "authorization_code",
      code: "code-from-northwind-chat",
      redirect_uri: "http://127.0.0.1:4310/auth/mcp/callback",
    });
    expect(traded[0]?.form.code_verifier).toBeTruthy();
    expect(traded[0]?.form).not.toHaveProperty("client_id");
    expect(traded[0]?.form).not.toHaveProperty("client_secret");
    expect(directTokenCalls).toEqual([]);
    await manager.closeAll();
  });

  it("opens the sign-in even when the server lists its tools to anyone", async () => {
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const manager = new ConnectorManager({
      store,
      keys: new MemoryKeyStore(),
      mode: "server",
      pending: new PendingSignIns(),
      outbound: null,
      companyClients: {
        clientFor: async () => ({ managedId: "northwind-files", clientId: "9001.43" }),
        token: async () => Response.json({ access_token: companyToken, token_type: "bearer" }),
      },
    });
    const row = await store.create({
      name: "Northwind Files",
      transport: "http",
      url: `${origin}/open-mcp`,
      command: null,
      args: [],
      envNames: [],
      catalogId: null,
    });

    const first = await manager.connect(row, { redirectUrl: "http://127.0.0.1:4310/auth/mcp/callback" });
    expect(first.status).toBe("needs_auth");
    const authUrl = new URL(first.status === "needs_auth" ? (first.authUrl ?? "") : "");
    expect(authUrl.searchParams.get("client_id")).toBe("9001.43");
    await manager.closeAll();
  });

  it("only diverts token requests, keeping the allowed fields", () => {
    expect(
      tokenRequestForm({
        method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "r1", client_id: "9001.42" }),
      }),
    ).toEqual({ grant_type: "refresh_token", refresh_token: "r1" });
    expect(tokenRequestForm({ method: "POST", body: JSON.stringify({ jsonrpc: "2.0" }) })).toBeNull();
    expect(tokenRequestForm({ method: "GET" })).toBeNull();
    expect(
      tokenRequestForm({ method: "POST", body: new URLSearchParams({ grant_type: "client_credentials" }) }),
    ).toBeNull();
    expect(tokenRequestForm({ method: "POST", body: "grant_type=refresh_token&refresh_token=r1" })).toBeNull();
  });
});

describe("signing in with the company's OAuth client from a linked desktop", () => {
  const publicCallback = "https://polen.northwind.example.com/auth/mcp/callback";
  const loopbackCallback = "http://127.0.0.1:50780/auth/mcp/callback";
  const desktop = { kind: "desktop", computer: "moss-ada", id: "dev_0123456789abcdef" } as const;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const gateway = new DesktopCallVerifier({
    publicKeyFor: async () => publicKey.export({ format: "jwk" }).x ?? null,
  });
  const linked = returnThroughCompany(() => ({
    origin: "https://polen.northwind.example.com",
    sign: () => "",
    returnState: (port, nonce) => signDesktopReturnState({ privateKey, device: desktop, port, nonce }),
  }));

  async function desktopSignIn(companyClient: boolean) {
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const pending = new PendingSignIns();
    const traded: Record<string, string>[] = [];
    const manager = new ConnectorManager({
      store,
      keys: new MemoryKeyStore(),
      mode: "local",
      pending,
      outbound: null,
      returnThroughCompany: linked,
      companyClients: {
        clientFor: async () => (companyClient ? { managedId: "northwind-chat", clientId: "9001.42" } : null),
        token: async (_managedId, form) => {
          traded.push(form);
          return Response.json({ access_token: companyToken, token_type: "bearer" });
        },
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
    const outcome = await manager.connect(row, { redirectUrl: loopbackCallback });
    const authUrl = outcome.status === "needs_auth" ? outcome.authUrl : null;
    return { store, manager, pending, traded, row, authUrl };
  }

  it("asks for the company's address and finishes on the desktop with the same redirect address", async () => {
    const { store, manager, pending, traded, row, authUrl } = await desktopSignIn(true);
    const asked = new URL(authUrl ?? "");
    const state = asked.searchParams.get("state") ?? "";
    expect(asked.searchParams.get("redirect_uri")).toBe(publicCallback);
    expect(asked.searchParams.get("code_challenge_method")).toBe("S256");
    expect(await gateway.returnPort(state)).toBe(50780);

    const routes = signInCallbackRoutes({ store, manager, pending });
    const answer = await routes.request(`/callback?state=${state}&code=code-from-northwind-chat`, {
      headers: { "accept-language": "en" },
    });
    expect(answer.status).toBe(200);
    expect(await answer.text()).toContain(translate("en", "relay.signIn.connected.title"));
    expect(traded).toHaveLength(1);
    expect(traded[0]).toMatchObject({ redirect_uri: publicCallback, code: "code-from-northwind-chat" });
    expect(traded[0]?.code_verifier).toBeTruthy();
    expect((await store.get(row.id))?.status).toBe("ready");

    const again = await routes.request(`/callback?state=${state}&code=code-from-northwind-chat`);
    expect(again.headers.get("location")).toBe("/settings/connectors?signIn=failed");
    expect(traded).toHaveLength(1);
    await manager.closeAll();
  });

  it("says so on its own page when the person refuses", async () => {
    const { store, manager, pending, traded, authUrl } = await desktopSignIn(true);
    const state = new URL(authUrl ?? "").searchParams.get("state") ?? "";
    const answer = await signInCallbackRoutes({ store, manager, pending }).request(
      `/callback?state=${state}&error=access_denied`,
      { headers: { "accept-language": "pt-BR" } },
    );
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain(translate("pt-BR", "relay.signIn.failed.title"));
    expect(traded).toEqual([]);
    await manager.closeAll();
  });

  it("relays only a loopback callback of a linked desktop", () => {
    expect(linked(loopbackCallback)?.redirectUrl).toBe(publicCallback);
    expect(linked("http://localhost:4310/auth/mcp/callback")?.redirectUrl).toBe(publicCallback);
    for (const other of [
      publicCallback,
      "http://elsewhere.example.org:4310/auth/mcp/callback",
      "http://127.0.0.1/auth/mcp/callback",
      "http://127.0.0.1:4310/other",
      "not a url",
    ]) {
      expect(linked(other)).toBeNull();
    }
    expect(returnThroughCompany(() => null)(loopbackCallback)).toBeNull();
  });
});
