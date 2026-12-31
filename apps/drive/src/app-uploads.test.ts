import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  driveAppInternalApprovalPath,
  driveAppInternalAuthorizePath,
  type DriveItem,
  type DrivePagePublished,
} from "@polen/shared";
import { openTestDrive, testPublicUrl, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;

const redirectUri = "http://localhost:33418/callback";
const person = (who: Who) => ({ sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who });
const page = Buffer.from(`<!doctype html><title>Rollout</title><p>${"Northwind rollout plan. ".repeat(4000)}</p>`);
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function connect(who: Who, scope = "drive:read drive:write offline_access") {
  const registered = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "Northwind Notes" }),
  });
  const clientId = String(((await registered.json()) as Record<string, unknown>).client_id);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorized = await drive.fromGateway(driveAppInternalAuthorizePath, {
    person: person(who),
    params: {
      clientId,
      redirectUri,
      responseType: "code",
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
      scope,
      resource: null,
    },
    decision: "allow",
  });
  const exchanged = await drive.raw("/drive/apps/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: String(authorized.json.code),
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }).toString(),
  });
  const tokens = (await exchanged.json()) as Record<string, unknown>;
  return { access: String(tokens.access_token), refresh: String(tokens.refresh_token) };
}

async function signIn(who: Who, scope?: string) {
  return (await connect(who, scope)).access;
}

async function upload(accessToken: string | null, bytes: Uint8Array, sha256: string = digest(bytes)) {
  const response = await drive.raw(`/drive/app-blobs?sha256=${sha256}`, {
    method: "PUT",
    headers: {
      "content-type": "text/html",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: bytes,
  });
  return {
    status: response.status,
    challenge: response.headers.get("www-authenticate"),
    json: (await response.json()) as Record<string, unknown>,
  };
}

let rpcId = 0;

async function rpc(accessToken: string, method: string, params: Record<string, unknown>) {
  rpcId += 1;
  const response = await drive.raw("/drive/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method, params }),
  });
  return { status: response.status, json: (await response.json()) as { result?: Record<string, unknown> } };
}

async function uploadTool(accessToken: string, args: Record<string, unknown>) {
  const { json } = await rpc(accessToken, "tools/call", { name: "drive_upload_file", arguments: args });
  const result = json.result as { content: { text: string }[]; isError?: boolean } | undefined;
  const text = result?.content[0]?.text ?? "";
  const isError = result?.isError === true;
  return { isError, text, value: isError ? {} : (JSON.parse(text) as Record<string, unknown>) };
}

function sentWith(command: unknown): { token: string; path: string } {
  const found = /'Authorization: Bearer (pdu_[^']+)' '([^']+)'$/.exec(String(command));
  if (!found?.[1] || !found[2]) throw new Error(`no upload in: ${String(command)}`);
  const address = new URL(found[2]);
  expect(address.origin).toBe(testPublicUrl);
  expect(address.pathname).toBe("/gateway/drive/blobs");
  return { token: found[1], path: address.searchParams.get("sha256") ?? "" };
}

const filmOf = (label: string) => {
  const bytes = Buffer.from(`not really a film: ${label}`);
  return {
    bytes,
    args: { name: "our-year.mp4", mediaType: "video/mp4", size: bytes.byteLength, sha256: digest(bytes) },
  };
};

async function setAppWrites(value: "allow" | "ask" | "deny") {
  await drive.call("ada", "PUT", "/admin/policy", {
    sharing: "editors",
    teamFolders: "admins",
    trashDays: 30,
    offlineCopyDays: 30,
    aiReadsDrive: true,
    appWrites: value,
  });
}

async function publishWithBlob(who: Who, title: string, sha256: string) {
  const result = await drive.call(who, "POST", "/pages/publish", {
    title,
    folderId: null,
    tab: "plan",
    blob: { sha256, size: page.byteLength, mediaType: "text/html;charset=utf-8", name: "plan.html" },
  });
  return { status: result.status, json: result.json as unknown as DrivePagePublished };
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
});

afterAll(async () => {
  await drive.close();
});

describe("uploading a large page from another AI tool", () => {
  it("needs a token that may save", async () => {
    const missing = await upload(null, page);
    expect(missing.status).toBe(401);
    expect(missing.challenge).toContain(`${testPublicUrl}/.well-known/oauth-protected-resource/gateway/drive/mcp`);
    expect((await upload("not-a-token", page)).status).toBe(401);
    const reader = await upload(await signIn("grace", "drive:read offline_access"), page);
    expect(reader.status).toBe(403);
    expect(reader.challenge).toContain('scope="drive:write"');
  });

  it("refuses bytes that do not match their digest, and a malformed digest", async () => {
    const grace = await signIn("grace");
    expect((await upload(grace, page, digest(Buffer.from("something else")))).status).toBe(400);
    expect((await upload(grace, page, "not-a-digest")).status).toBe(400);
  });

  it("follows the company's rule for what other AI tools save", async () => {
    const grace = await signIn("grace");
    await setAppWrites("deny");
    const refused = await upload(grace, page);
    expect(refused.status).toBe(403);
    expect(refused.json.error_description).toBe("The company does not let other AI tools save to the Drive.");
    await setAppWrites("ask");
  });

  it("stores the page file for the person who uploaded it, who can then publish it, and nobody else", async () => {
    const grace = await signIn("grace");
    const stored = await upload(grace, page);
    expect(stored.status).toBe(201);
    expect(stored.json).toEqual({ sha256: digest(page), size: page.byteLength });

    const published = await publishWithBlob("grace", "Rollout plan", digest(page));
    expect(published.status).toBe(201);
    expect(published.json.created).toBe(true);
    expect(published.json.tab).toBe("plan");

    const stranger = await publishWithBlob("lin", "Borrowed plan", digest(page));
    expect(stranger.status).toBe(400);
  });

  it("limits how many files one connection uploads in a minute", async () => {
    const lin = await signIn("lin");
    const statuses: number[] = [];
    for (let index = 0; index < 21; index += 1) {
      statuses.push((await upload(lin, Buffer.from(`<p>${index}</p>`))).status);
    }
    expect(statuses.slice(0, 20).every((status) => status === 201)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe("uploading a file through the tools", () => {
  it("gives a command that sends the file, then saves it where only the person sees it", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const film = filmOf("first cut");
    const asked = await uploadTool(grace, { ...film.args, title: "Our year" });
    expect(asked.value.saved).toBe(false);
    const { token, path } = sentWith(asked.value.command);
    expect(path).toBe(film.args.sha256);
    expect((await upload(token, film.bytes)).status).toBe(201);

    const saved = await uploadTool(grace, { ...film.args, title: "Our year" });
    expect(saved.isError).toBe(false);
    const item = (await drive.call("grace", "GET", `/items/${String(saved.value.id)}`)).json as unknown as DriveItem;
    expect(item).toMatchObject({ kind: "file", title: "Our year", parentId: null, currentVersion: 1 });
    expect((await drive.call("lin", "GET", `/items/${String(saved.value.id)}`)).status).toBe(404);
    const stored = await drive.download("grace", String(saved.value.id), film.args.sha256);
    expect(Buffer.from(stored.bytes).equals(film.bytes)).toBe(true);
  });

  it("takes only the file it was asked for, and opens nothing else", async () => {
    const grace = await signIn("grace");
    const film = filmOf("second cut");
    const { token } = sentWith((await uploadTool(grace, film.args)).value.command);
    const other = filmOf("another film");
    expect((await upload(token, other.bytes)).status).toBe(401);
    expect((await upload(token, other.bytes, film.args.sha256)).status).not.toBe(201);
    expect((await rpc(token, "tools/list", {})).status).toBe(401);
    expect((await uploadTool(grace, film.args)).value.saved).toBe(false);
  });

  it("stops taking the file once the person ends the connection", async () => {
    const grace = await connect("grace");
    const film = filmOf("third cut");
    const { token } = sentWith((await uploadTool(grace.access, film.args)).value.command);
    await drive.raw("/drive/apps/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: grace.refresh }).toString(),
    });
    expect((await upload(token, film.bytes)).status).toBe(401);
  });

  it("asks the person before saving, like every other save", async () => {
    await setAppWrites("ask");
    const lin = await signIn("lin");
    const film = filmOf("a cut to approve");
    const { token } = sentWith((await uploadTool(lin, film.args)).value.command);
    expect((await upload(token, film.bytes)).status).toBe(201);
    const waiting = await uploadTool(lin, film.args);
    expect(waiting.isError).toBe(true);
    const approvalId = /approvalId "(pdw_[A-Za-z0-9_-]{24})"/.exec(waiting.text)?.[1] ?? "";
    const seen = await drive.fromGateway(driveAppInternalApprovalPath, {
      person: person("lin"),
      approvalId,
      decision: "allow_once",
    });
    expect(seen.json).toMatchObject({
      ok: true,
      summary: { tool: "create", title: "our-year.mp4", folder: null, bytes: film.args.size },
    });
    expect((await uploadTool(lin, { ...film.args, approvalId })).value.title).toBe("our-year.mp4");
    await setAppWrites("deny");
    expect((await uploadTool(lin, filmOf("refused").args)).text).toBe(
      "The company does not let other AI tools save to the Drive.",
    );
  });

  it("saves the next version of a file on top of the one the app read, for who may edit it", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const send = async (label: string, target: Record<string, unknown>) => {
      const film = filmOf(label);
      const args = { ...film.args, ...target };
      const asked = await uploadTool(grace, args);
      if (asked.isError) return asked;
      await upload(sentWith(asked.value.command).token, film.bytes);
      return uploadTool(grace, args);
    };
    const itemId = String((await send("v1", {})).value.id);
    expect((await send("v2", { itemId, baseVersion: 1 })).value).toMatchObject({ id: itemId, version: 2 });
    expect((await send("v3", { itemId, baseVersion: 1 })).text).toContain("newer version");
    const lin = await signIn("lin");
    expect((await uploadTool(lin, { ...filmOf("v4").args, itemId, baseVersion: 2 })).isError).toBe(true);
  });

  it("is offered only to a connection that may save", async () => {
    const reader = await rpc(await signIn("grace", "drive:read offline_access"), "tools/list", {});
    expect(JSON.stringify(reader.json)).not.toContain("drive_upload_file");
  });
});
