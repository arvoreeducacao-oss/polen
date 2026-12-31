import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { driveAppInternalAuthorizePath, type DriveItem } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { indexPendingItems } from "./search.ts";
import { blobRefOf, openTestDrive, testPublicUrl, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let board: DriveItem;
let plan: DriveItem;
let secret: DriveItem;

const redirectUri = "http://localhost:33418/callback";
const resource = `${testPublicUrl}/gateway/drive/mcp`;

const message = (id: string, role: "user" | "assistant", text: string) => ({
  id,
  role,
  text,
  attachments: [],
  model: null,
  createdAt: "2026-11-25T12:00:00.000Z",
});

const person = (who: Who) => ({ sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who });

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function register(redirectUris: string[] = [redirectUri], name: unknown = "Claude Code") {
  const response = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: redirectUris, client_name: name, token_endpoint_auth_method: "none" }),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

function params(clientId: string, challenge: string, overrides: Record<string, unknown> = {}) {
  return {
    clientId,
    redirectUri,
    responseType: "code",
    codeChallenge: challenge,
    codeChallengeMethod: "S256",
    scope: "drive:read drive:write offline_access",
    resource,
    ...overrides,
  };
}

async function authorize(who: Who, clientId: string, challenge: string, overrides: Record<string, unknown> = {}) {
  return drive.fromGateway(driveAppInternalAuthorizePath, {
    person: person(who),
    params: params(clientId, challenge, overrides),
    decision: "allow",
  });
}

async function token(body: Record<string, string>) {
  const response = await drive.raw("/drive/apps/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

async function signIn(who: Who, scope = "drive:read drive:write offline_access") {
  const client = (await register()).json;
  const clientId = String(client.client_id);
  const { verifier, challenge } = pkce();
  const code = String((await authorize(who, clientId, challenge, { scope })).json.code);
  const tokens = await token({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
  });
  return { clientId, tokens: tokens.json };
}

let rpcId = 0;

async function mcp(accessToken: string | null, method: string, body: Record<string, unknown> = {}) {
  rpcId += 1;
  const response = await drive.raw("/drive/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params: body }),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    json: (text ? JSON.parse(text) : null) as Record<string, unknown> | null,
  };
}

async function tool(accessToken: string, name: string, args: Record<string, unknown> = {}) {
  const answer = await mcp(accessToken, "tools/call", { name, arguments: args });
  const result = answer.json?.result as { content: { text: string }[]; isError?: boolean } | undefined;
  const text = result?.content[0]?.text ?? "";
  return { isError: result?.isError === true, text, value: result?.isError ? null : (JSON.parse(text) as unknown) };
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  board = (await drive.call("ada", "POST", "/folders", { title: "Board", parentId: null })).json as DriveItem;
  plan = (
    await drive.call("ada", "POST", "/items", {
      title: "Pricing plan",
      parentId: board.id,
      manifest: { kind: "conversation", messages: [message("m1", "user", "Nonprofits get 30% off the yearly plan.")] },
    })
  ).json as DriveItem;
  secret = (
    await drive.call("ada", "POST", "/items", {
      title: "Salary review",
      parentId: null,
      manifest: { kind: "conversation", messages: [message("m2", "user", "Nonprofits salary bands are private.")] },
    })
  ).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "viewer",
  });
  await indexPendingItems(drive.database, drive.blobs);
});

afterAll(async () => {
  await drive.close();
});

describe("discovery", () => {
  it("describes the resource and the authorization server at the public address", async () => {
    const resourceMetadata = (await (await drive.raw("/drive/apps/resource-metadata")).json()) as Record<
      string,
      unknown
    >;
    expect(resourceMetadata.resource).toBe(resource);
    expect(resourceMetadata.authorization_servers).toEqual([`${testPublicUrl}/gateway/drive`]);
    const server = (await (await drive.raw("/drive/apps/server-metadata")).json()) as Record<string, unknown>;
    expect(server).toMatchObject({
      issuer: `${testPublicUrl}/gateway/drive`,
      authorization_endpoint: `${testPublicUrl}/gateway/drive/oauth/authorize`,
      token_endpoint: `${testPublicUrl}/gateway/drive/oauth/token`,
      registration_endpoint: `${testPublicUrl}/gateway/drive/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  });

  it("answers an MCP call without a token with the challenge that points to the metadata", async () => {
    const answer = await mcp(null, "tools/list");
    expect(answer.status).toBe(401);
    expect(answer.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${testPublicUrl}/.well-known/oauth-protected-resource/gateway/drive/mcp"`,
    );
    const wrong = await mcp("pda_not-a-real-token", "tools/list");
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });
});

describe("registration", () => {
  it("takes only public clients that return to https or to this computer", async () => {
    const good = await register(["https://claude.example.com/callback", "http://127.0.0.1/cb"], "Claude\u0007 Code");
    expect(good.status).toBe(201);
    expect(good.json.client_name).toBe("Claude Code");
    expect(good.json.token_endpoint_auth_method).toBe("none");
    expect((await register(["http://evil.example.com/cb"])).json.error).toBe("invalid_redirect_uri");
    expect((await register(["javascript:alert(1)"])).json.error).toBe("invalid_redirect_uri");
    expect((await register(["https://claude.example.com/cb#frag"])).json.error).toBe("invalid_redirect_uri");
    expect((await register([])).json.error).toBe("invalid_client_metadata");
    const secretClient = await drive.raw("/drive/apps/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: "client_secret_basic" }),
    });
    expect(secretClient.status).toBe(400);
  });
});

describe("authorization", () => {
  it("only answers the gateway, and refuses requests it cannot send back", async () => {
    const unsigned = await drive.raw(driveAppInternalAuthorizePath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ person: person("ada"), params: params("x", "y"), decision: "allow" }),
    });
    expect(unsigned.status).toBe(401);
    const clientId = String((await register()).json.client_id);
    const { challenge } = pkce();
    expect((await authorize("ada", "pdapp_unknown", challenge)).json).toEqual({
      ok: false,
      error: "invalid_client",
      redirectable: false,
    });
    expect((await authorize("ada", clientId, challenge, { redirectUri: "https://evil.example.com/cb" })).json).toEqual({
      ok: false,
      error: "invalid_redirect_uri",
      redirectable: false,
    });
    expect((await authorize("ada", clientId, challenge, { codeChallengeMethod: "plain" })).json.error).toBe(
      "invalid_request",
    );
    expect((await authorize("ada", clientId, challenge, { scope: "drive:admin" })).json.error).toBe("invalid_scope");
    expect(
      (await authorize("ada", clientId, challenge, { resource: "https://other.example.com/mcp" })).json.error,
    ).toBe("invalid_request");
    const loopbackPort = await authorize("ada", clientId, challenge, {
      redirectUri: "http://localhost:51234/callback",
    });
    expect(loopbackPort.json.ok).toBe(true);
  });

  it("refuses people outside the company and people who left", async () => {
    const clientId = String((await register()).json.client_id);
    const { challenge } = pkce();
    const outsider = await drive.fromGateway(driveAppInternalAuthorizePath, {
      person: { sub: "x", email: "eve@elsewhere.example.com", name: "Eve" },
      params: params(clientId, challenge),
      decision: "check",
    });
    expect(outsider.json).toEqual({ ok: false, error: "access_denied", redirectable: true });
    await drive.database.query("UPDATE people SET active = false WHERE email = $1", ["lin@northwind.example.com"]);
    expect((await authorize("lin", clientId, challenge)).json.error).toBe("access_denied");
    await drive.database.query("UPDATE people SET active = true WHERE email = $1", ["lin@northwind.example.com"]);
  });
});

describe("tokens", () => {
  it("trades a code once, with the right verifier, for a short token and a refresh token", async () => {
    const clientId = String((await register()).json.client_id);
    const { verifier, challenge } = pkce();
    const code = String((await authorize("grace", clientId, challenge)).json.code);
    const wrongVerifier = await token({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: pkce().verifier,
    });
    expect(wrongVerifier.json.error).toBe("invalid_grant");
    const codeTwo = String((await authorize("grace", clientId, challenge)).json.code);
    const traded = await token({
      grant_type: "authorization_code",
      code: codeTwo,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    });
    expect(traded.status).toBe(200);
    expect(traded.json).toMatchObject({ token_type: "Bearer", expires_in: 900 });
    expect(String(traded.json.access_token)).toMatch(/^pda_/);
    expect(String(traded.json.refresh_token)).toMatch(/^pdr_/);
    expect((await mcp(String(traded.json.access_token), "tools/list")).status).toBe(200);
    const again = await token({
      grant_type: "authorization_code",
      code: codeTwo,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    });
    expect(again.json.error).toBe("invalid_grant");
    expect((await mcp(String(traded.json.access_token), "tools/list")).status).toBe(401);
  });

  it("rotates the refresh token and drops the whole sign-in when an old one comes back", async () => {
    const { clientId, tokens } = await signIn("grace");
    const first = String(tokens.refresh_token);
    const rotated = await token({ grant_type: "refresh_token", refresh_token: first, client_id: clientId });
    expect(rotated.status).toBe(200);
    const fresh = String(rotated.json.access_token);
    expect((await mcp(fresh, "tools/list")).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: first, client_id: clientId })).json.error).toBe(
      "invalid_grant",
    );
    expect((await mcp(fresh, "tools/list")).status).toBe(401);
    expect(
      (
        await token({
          grant_type: "refresh_token",
          refresh_token: String(rotated.json.refresh_token),
          client_id: clientId,
        })
      ).json.error,
    ).toBe("invalid_grant");
  });

  it("stops answering once the token is revoked or the person leaves", async () => {
    const signedIn = await signIn("grace");
    const access = String(signedIn.tokens.access_token);
    await drive.raw("/drive/apps/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: String(signedIn.tokens.refresh_token) }).toString(),
    });
    expect((await mcp(access, "tools/list")).status).toBe(401);
    const later = await signIn("grace");
    await drive.database.query("UPDATE people SET active = false WHERE email = $1", ["grace@northwind.example.com"]);
    expect((await mcp(String(later.tokens.access_token), "tools/list")).status).toBe(401);
    await drive.database.query("UPDATE people SET active = true WHERE email = $1", ["grace@northwind.example.com"]);
  });

  it("gives no refresh token without offline_access and refuses unknown grant types", async () => {
    const { tokens } = await signIn("grace", "drive:read");
    expect(tokens.refresh_token).toBeUndefined();
    expect((await token({ grant_type: "password", username: "a", password: "b" })).json.error).toBe(
      "unsupported_grant_type",
    );
  });
});

describe("MCP tools", () => {
  it("offers the saving tools only to a connection allowed to save", async () => {
    const names = async (scope: string) => {
      const { tokens } = await signIn("grace", scope);
      const listed = await mcp(String(tokens.access_token), "tools/list");
      return ((listed.json?.result as { tools: { name: string }[] }).tools ?? []).map((item) => item.name).sort();
    };
    const reading = [
      "drive_comments",
      "drive_design_read",
      "drive_design_screenshot",
      "drive_list",
      "drive_open_alias",
      "drive_outline",
      "drive_read",
      "drive_search",
      "drive_whoami",
      "screens_composed_html",
      "screens_find_screens",
      "screens_inspect_screen",
      "screens_open",
      "screens_pending_mentions",
      "screens_proposals",
      "screens_read_board",
      "screens_read_guide",
      "screens_read_part",
      "screens_read_proposal",
      "screens_read_screen",
      "screens_screenshot",
    ];
    expect(await names("drive:read")).toEqual(reading);
    expect(await names("drive:read drive:write")).toEqual(
      [
        ...reading,
        "drive_add_image",
        "drive_board_edit",
        "drive_comment",
        "drive_create",
        "drive_create_folder",
        "drive_deck_edit",
        "drive_delete_comment",
        "drive_design_copy_frames",
        "drive_design_create",
        "drive_design_edit",
        "drive_document_edit",
        "drive_edit_comment",
        "drive_import_page",
        "drive_presentation_edit",
        "drive_publish_page",
        "drive_rename",
        "drive_resolve_comment",
        "drive_save_version",
        "drive_set_status",
        "drive_spreadsheet_edit",
        "drive_upload_file",
        "screens_approve",
        "screens_archive",
        "screens_archive_screen",
        "screens_arrange",
        "screens_comment",
        "screens_create_board",
        "screens_create_file",
        "screens_create_proposal",
        "screens_link",
        "screens_link_part_copies",
        "screens_remove_note",
        "screens_reopen",
        "screens_resolve",
        "screens_update_parts",
        "screens_write_board",
        "screens_write_guide",
        "screens_write_part",
        "screens_write_screen",
      ].sort(),
    );
  });

  it("acts as the person who signed in, with exactly what they can open", async () => {
    const grace = String((await signIn("grace")).tokens.access_token);
    const lin = String((await signIn("lin")).tokens.access_token);
    const whoami = await tool(grace, "drive_whoami");
    expect(whoami.value).toMatchObject({ person: { email: "grace@northwind.example.com" }, aiReadsDrive: true });

    const found = (await tool(grace, "drive_search", { query: "nonprofits" })).value as { id: string; link: string }[];
    expect(found.map((item) => item.id)).toEqual([plan.id]);
    expect(found[0]?.link).toBe(`${testPublicUrl}/drive/i/${plan.id}`);
    expect((await tool(lin, "drive_search", { query: "nonprofits" })).value).toEqual([]);

    const read = (await tool(grace, "drive_read", { itemId: plan.id })).value as { text: string };
    expect(read.text).toContain("30% off");
    const hidden = await tool(grace, "drive_read", { itemId: secret.id });
    expect(hidden.isError).toBe(true);
    expect(hidden.text).toBe("Not found, or you cannot open it.");

    const home = (await tool(grace, "drive_list")).value as { sharedWithMe: { id: string }[]; myFiles: unknown[] };
    expect(home.sharedWithMe.map((item) => item.id)).toEqual([board.id]);
    const inside = (await tool(grace, "drive_list", { folderId: board.id })).value as { items: { id: string }[] };
    expect(inside.items.map((item) => item.id)).toEqual([plan.id]);
    expect((await tool(lin, "drive_list", { folderId: board.id })).isError).toBe(true);
  });

  it("records every read with the app that made it", async () => {
    const grace = String((await signIn("grace")).tokens.access_token);
    await tool(grace, "drive_read", { itemId: plan.id });
    const events = await drive.database.query<{ device_id: string }>(
      "SELECT device_id FROM audit_events WHERE action = 'item.read_by_ai' ORDER BY seq DESC LIMIT 1",
    );
    expect(events.rows[0]?.device_id).toMatch(/^app:/);
    const authorized = await drive.database.query<{ count: string }>(
      "SELECT count(*) AS count FROM audit_events WHERE action = 'app.authorized'",
    );
    expect(Number(authorized.rows[0]?.count)).toBeGreaterThan(0);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });

  it("hands an image file back as the image itself", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
    const ref = blobRefOf(jpeg, "visit.jpg", "image/jpeg");
    await drive.upload("ada", ref.sha256, jpeg);
    const visit = (
      await drive.call("ada", "POST", "/items", {
        title: "School visit",
        parentId: board.id,
        manifest: { kind: "file", blob: ref },
      })
    ).json as DriveItem;
    const grace = String((await signIn("grace")).tokens.access_token);
    const answer = await mcp(grace, "tools/call", { name: "drive_read", arguments: { itemId: visit.id } });
    const content = (answer.json?.result as { content: Record<string, unknown>[] }).content;
    expect(content).toHaveLength(2);
    expect(content[1]).toEqual({ type: "image", data: Buffer.from(jpeg).toString("base64"), mimeType: "image/jpeg" });
  });

  it("refuses a token without the read scope", async () => {
    const { tokens } = await signIn("grace", "drive:write");
    expect((await mcp(String(tokens.access_token), "tools/list")).status).toBe(403);
  });
});
