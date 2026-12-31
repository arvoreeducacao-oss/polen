import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { ProjectSettingsStore } from "../projects/store.ts";
import { ConnectPrompts } from "./connect-prompts.ts";
import { ConnectorManager, refusedForScope } from "./manager.ts";
import { connectorKey, PendingSignIns } from "./oauth.ts";
import { connectorRoutes, signInCallbackRoutes } from "./routes.ts";
import { ConnectorStore } from "./store.ts";
import { connectorContributor } from "./tools.ts";

const drive = "https://www.googleapis.com/auth/drive";
const mcpUrl = "https://drivemcp.googleapis.com/mcp/v1";
const refusal = "The caller's OAuth scopes do not allow it to modify the content of the file with id budget-2027.";

async function fakeGoogle(input: string | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  if (url.pathname === "/.well-known/oauth-protected-resource/mcp/v1")
    return Response.json({
      resource: mcpUrl,
      authorization_servers: ["https://accounts.google.com/"],
      scopes_supported: [drive, `${drive}.readonly`, `${drive}.file`],
    });
  if (url.hostname === "accounts.google.com" && url.pathname.startsWith("/.well-known/"))
    return Response.json({
      issuer: "https://accounts.google.com",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      token_endpoint: "https://oauth2.googleapis.com/token",
      jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
    });
  if (url.href !== mcpUrl) return new Response(null, { status: 404 });
  const token = new Headers(init?.headers).get("authorization");
  if (!token)
    return new Response(null, {
      status: 401,
      headers: {
        "www-authenticate":
          'Bearer resource_metadata="https://drivemcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1"',
      },
    });
  if ((init?.method ?? "GET") !== "POST") return new Response(null, { status: 405 });
  const message = JSON.parse(String(init?.body));
  const answer = (result: unknown) => Response.json({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize")
    return answer({
      protocolVersion: message.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "drive", version: "1.0.0" },
    });
  if (message.method === "tools/list")
    return answer({
      tools: [
        {
          name: "trash_file",
          description: "Moves a file to the trash.",
          inputSchema: { type: "object" },
          annotations: { readOnlyHint: false, destructiveHint: true },
        },
      ],
    });
  if (message.method === "tools/call")
    return token === "Bearer token-for-wider-code"
      ? answer({ content: [{ type: "text", text: "In the trash" }] })
      : answer({ content: [{ type: "text", text: refusal }], isError: true });
  return new Response(null, { status: 202 });
}

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const keys = new MemoryKeyStore();
  const store = new ConnectorStore(db);
  const pending = new PendingSignIns();
  const manager = new ConnectorManager({
    store,
    keys,
    mode: "server",
    pending,
    outbound: fakeGoogle,
    companyClients: {
      clientFor: async () => ({ managedId: "northwind-drive", clientId: "northwind.apps.googleusercontent.com" }),
      token: async (_managedId, form) =>
        Response.json({ access_token: `token-for-${form.code}`, token_type: "bearer", refresh_token: "refresh" }),
    },
  });
  const approvals = new ApprovalService({ db, hub: new StreamHub() });
  const prompts = new ConnectPrompts({ approvals, store, manager });
  const contributor = connectorContributor({ store, manager, approvals, prompts });
  const deps = { store, manager, pending, prompts };
  const routes = connectorRoutes({
    ...deps,
    projects: new ProjectSettingsStore(db),
    keys,
    mode: "server",
    fallbackOrigin: () => "http://127.0.0.1:0",
  });
  const callback = signInCallbackRoutes(deps);
  const cards: Approval[] = [];
  approvals.onChange((approval) => {
    if (approval.status === "pending" && approval.kind === "connector") cards.push(approval);
  });
  const row = await store.create({
    name: "Google Drive",
    transport: "http",
    url: mcpUrl,
    command: null,
    args: [],
    envNames: [],
    catalogId: "google-drive",
  });
  const first = await manager.connect(row, { redirectUrl: "http://127.0.0.1:4310/auth/mcp/callback" });
  const firstUrl = new URL(first.status === "needs_auth" ? (first.authUrl ?? "") : "");
  await manager.finishSignIn((await store.get(row.id))!, "usual-code");
  await store.setRule(row.id, "trash_file", "allow");
  const { tools } = await contributor("chat_1", { webSearch: false, research: false });
  const trash = tools.find((tool) => tool.definition.name === "google_drive__trash_file")!;
  const running = trash.run(
    { fileId: "budget-2027" },
    { conversationId: "chat_1", signal: new AbortController().signal },
  );
  await expect.poll(() => cards.length).toBe(1);
  const card = cards[0]!;
  const act = async (action: "connect" | "not_now") => {
    const answer = await routes.request(`/prompts/${card.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    return (await answer.json()) as { status: string; authUrl: string | null };
  };
  const token = () => JSON.parse(keys.get(connectorKey(row.id, "tokens")) ?? "{}").access_token;
  const status = async () => (await store.get(row.id))?.status;
  return { manager, callback, firstUrl, running, card, act, token, status };
}

describe("a change Google Drive refuses with the access the person gave", () => {
  it("asks that person for wider access and runs the call again once they give it", async () => {
    const { manager, callback, firstUrl, running, card, act, token, status } = await setup();
    expect(firstUrl.searchParams.get("scope")).toBe(`${drive}.readonly ${drive}.file`);
    expect(card.connector).toMatchObject({ name: "Google Drive", cause: "wider_access", state: "connect" });

    const asked = await act("connect");
    expect(asked.status).toBe("needs_auth");
    const authUrl = new URL(asked.authUrl ?? "");
    expect(authUrl.origin).toBe("https://accounts.google.com");
    expect(authUrl.searchParams.get("scope")).toBe(drive);
    expect(await status()).toBe("ready");
    expect(token()).toBe("token-for-usual-code");

    const state = authUrl.searchParams.get("state");
    await callback.request(`/callback?state=${state}&code=wider-code`);
    expect(await running).toMatchObject({ output: "In the trash", isError: false });
    expect(token()).toBe("token-for-wider-code");
    await manager.closeAll();
  });

  it("keeps the usual access when the person refuses on Google's page and then chooses not now", async () => {
    const { manager, callback, running, act, token, status } = await setup();
    const authUrl = new URL((await act("connect")).authUrl ?? "");
    await callback.request(`/callback?state=${authUrl.searchParams.get("state")}&error=access_denied`);
    expect(await status()).toBe("ready");
    await act("not_now");
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.output).toContain("chose not to give wider access to Google Drive");
    expect(await status()).toBe("ready");
    expect(token()).toBe("token-for-usual-code");
    await manager.closeAll();
  });

  it("tells a refusal about scopes from other refusals", () => {
    expect(refusedForScope(refusal)).toBe(true);
    expect(refusedForScope("Request had insufficient authentication scopes.")).toBe(true);
    expect(refusedForScope("The user does not have sufficient permissions for this file.")).toBe(false);
  });
});
