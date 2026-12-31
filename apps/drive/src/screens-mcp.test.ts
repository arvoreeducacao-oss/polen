import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { driveAppInternalApprovalPath, driveAppInternalAuthorizePath, type DriveItem } from "@polen/shared";
import type { RenderRequest, ScreenRenderer } from "./screen-render.ts";
import { applyEdits } from "./screens-mcp.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

const renders: RenderRequest[] = [];
const renderer: ScreenRenderer = {
  render: async (request) => {
    renders.push(request);
    return {
      png: new TextEncoder().encode(`png ${request.width}x${request.height}`),
      thumb: new TextEncoder().encode("thumb"),
      fontsMissing: request.width === 375 ? ["Averta"] : [],
    };
  },
  thumbnail: async () => new TextEncoder().encode("thumb"),
  inspect: async (request) => ({ size: { w: request.width, h: request.height }, el: request.el ?? null }),
  close: async () => {},
};

let drive: TestDrive;
let board: DriveItem;
let graceTool: string;

const redirectUri = "http://localhost:33418/callback";
const person = (who: Who) => ({ sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who });

async function signIn(who: Who, scope = "drive:read drive:write offline_access") {
  const registered = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "Claude Code" }),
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
  return String(((await exchanged.json()) as Record<string, unknown>).access_token);
}

let rpcId = 0;

type ToolAnswer = {
  isError: boolean;
  text: string;
  value: Record<string, unknown>;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
};

async function tool(accessToken: string, name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
  rpcId += 1;
  const response = await drive.raw("/drive/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await response.json()) as {
    result?: { content: ToolAnswer["content"]; isError?: boolean };
    error?: { message: string };
  };
  const content = json.result?.content ?? [];
  const text = content[0]?.text ?? json.error?.message ?? "";
  const isError = json.result?.isError === true || json.error !== undefined;
  return {
    isError,
    text,
    content,
    value: isError || !text.startsWith("{") ? {} : (JSON.parse(text) as Record<string, unknown>),
  };
}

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

const screenHtml = `<main data-el="page"><sb-part name="sidebar" active="orders"></sb-part><h1 data-el="title">Orders</h1><button data-el="new-order">New order</button></main>`;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"], { renderer });
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  board = (await drive.call("ada", "POST", "/folders", { title: "Northwind", parentId: null })).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  await drive.call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "viewer",
  });
  await setAppWrites("allow");
  graceTool = await signIn("grace");
});

afterAll(async () => {
  await drive.close();
});

describe("drawing screens from another AI tool", () => {
  it("draws a proposal, links and annotates it, and approves it into the file", async () => {
    const file = await tool(graceTool, "screens_create_file", {
      title: "Orders app",
      parentId: board.id,
      headHtml: "<style>:root{--ink:#123}</style>",
    });
    expect(file.isError).toBe(false);
    const fileId = String(file.value.id);
    expect(String(file.value.link)).toContain(`/drive/i/${fileId}`);

    const proposal = await tool(graceTool, "screens_create_proposal", {
      fileId,
      title: "How do people place an order?",
    });
    const proposalId = String(proposal.value.id);

    const part = await tool(graceTool, "screens_write_part", {
      fileId,
      name: "sidebar",
      html: `<nav data-el="sidebar"><a data-nav="orders">Orders</a></nav>`,
      note: "First sidebar",
    });
    expect(part.value).toMatchObject({ name: "sidebar", version: 1 });

    const list = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      name: "Order list",
      section: "Orders",
      html: screenHtml,
    });
    expect(list.value).toMatchObject({ number: 1, version: 1 });
    const listKey = String(list.value.screen);

    const detail = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      name: "Order detail",
      section: "Orders",
      after: listKey,
      html: `<main data-el="page"><h1 data-el="title">Order 1042</h1></main>`,
    });
    const detailKey = String(detail.value.screen);

    const edited = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      screen: listKey,
      edits: [{ old_string: ">New order<", new_string: ">Place an order<" }],
    });
    expect(edited.value).toMatchObject({ screen: listKey, version: 2 });
    expect(edited.content.at(-1)).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(renders.at(-1)?.html).toContain("Place an order");

    const linked = await tool(graceTool, "screens_link", {
      fileId,
      from: listKey,
      to: detailKey,
      el: "new-order",
      label: "Open the order",
    });
    expect(linked.isError).toBe(false);

    const noted = await tool(graceTool, "screens_comment", {
      itemId: proposalId,
      screen: listKey,
      els: ["new-order"],
      kind: "note",
      category: "Decision",
      body: "One button, because the list is short",
    });
    expect(noted.isError).toBe(false);

    const opened = await tool(graceTool, "screens_open", { fileId: proposalId });
    expect(opened.value.proposal).toMatchObject({ status: "draft" });
    expect(opened.value.screens).toEqual([
      expect.objectContaining({ key: listKey, number: 1, latest: 2, inProposal: 2, official: null }),
      expect.objectContaining({ key: detailKey, number: 2, inProposal: 1 }),
    ]);
    expect(opened.value.parts).toEqual([expect.objectContaining({ name: "sidebar", latest: 1 })]);

    const read = await tool(graceTool, "screens_read_screen", { fileId: proposalId, screen: listKey });
    expect(read.value.version).toBe(2);
    expect(String(read.value.html)).toContain("Place an order");
    expect(read.value.versions).toEqual([
      expect.objectContaining({ number: 2, madeBy: { type: "ai", model: "Claude Code" } }),
      expect.objectContaining({ number: 1, madeBy: { type: "ai", model: "Claude Code" } }),
    ]);
    expect(read.value.links).toEqual({
      leadsTo: [{ from: listKey, el: "new-order", to: detailKey, label: "Open the order" }],
      comesFrom: [],
    });
    expect(read.value.comments).toEqual([
      expect.objectContaining({ kind: "note", category: "Decision", els: ["new-order"], version: 2 }),
    ]);

    const composed = await tool(graceTool, "screens_composed_html", {
      fileId: proposalId,
      screen: listKey,
      version: 2,
    });
    expect(String(composed.value.html)).toContain("--ink:#123");
    expect(String(composed.value.html)).toContain('data-nav="orders"');

    const drawnBefore = renders.length;
    const shot = await tool(graceTool, "screens_screenshot", { fileId: proposalId, screen: listKey, version: 2 });
    expect(shot.isError).toBe(false);
    expect(shot.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(String(shot.content[1]?.data), "base64").toString()).toBe("png 1280x800");
    expect(renders).toHaveLength(drawnBefore);

    const phone = await tool(graceTool, "screens_screenshot", {
      fileId: proposalId,
      screen: listKey,
      version: 2,
      mobile: true,
    });
    expect(Buffer.from(String(phone.content[1]?.data), "base64").toString()).toBe("png 375x812");
    expect(phone.content[2]?.text).toContain("Averta");

    const measured = await tool(graceTool, "screens_inspect_screen", {
      fileId: proposalId,
      screen: listKey,
      el: "title",
    });
    expect(measured.value).toMatchObject({ screen: listKey, version: 2, el: "title", size: { w: 1280, h: 800 } });
    const found = await tool(graceTool, "screens_find_screens", { fileId: proposalId, query: "order" });
    expect((found.value.matches as { screen: string }[]).map((match) => match.screen)).toContain(detailKey);

    const approved = await tool(graceTool, "screens_approve", { proposalId, reason: "Live in the orders app" });
    expect(approved.value.proposal).toMatchObject({ status: "delivered", approved: 2 });

    const official = await tool(graceTool, "screens_open", { fileId });
    expect(official.value.screens).toEqual([
      expect.objectContaining({ key: listKey, official: 2 }),
      expect.objectContaining({ key: detailKey, official: 1 }),
    ]);
    expect(official.value.openProposals).toEqual([]);

    const archived = await tool(graceTool, "screens_archive_screen", {
      fileId,
      screen: detailKey,
      reason: "Not built",
    });
    expect(archived.value).toMatchObject({ screen: detailKey, archived: true });
    const restored = await tool(graceTool, "screens_archive_screen", { fileId, screen: detailKey, restore: true });
    expect(restored.value).toMatchObject({ screen: detailKey, archived: false });

    const proposals = await tool(graceTool, "screens_proposals", { fileId });
    expect(proposals.value.proposals).toEqual([expect.objectContaining({ id: proposalId, status: "delivered" })]);

    const readProposal = await tool(graceTool, "screens_read_proposal", { proposalId });
    const drawnScreens = readProposal.value.screens as {
      key: string;
      approved: boolean;
      comments: { id: string; kind: string }[];
    }[];
    expect(drawnScreens.map((screen) => [screen.key, screen.approved])).toEqual([
      [listKey, true],
      [detailKey, true],
    ]);
    const noteId = String(drawnScreens[0]?.comments.find((comment) => comment.kind === "note")?.id);

    const undone = await tool(graceTool, "screens_reopen", { proposalId, screen: listKey, reason: "Did not ship" });
    expect(undone.value.proposal).toMatchObject({ status: "in-review" });
    const afterUndo = await tool(graceTool, "screens_read_proposal", { proposalId });
    expect((afterUndo.value.screens as { key: string; approved: boolean }[]).map((screen) => screen.approved)).toEqual([
      false,
      true,
    ]);

    expect((await tool(graceTool, "screens_remove_note", { itemId: proposalId, noteId })).value).toEqual({
      removed: noteId,
    });
    expect((await tool(graceTool, "screens_remove_note", { itemId: proposalId, noteId })).isError).toBe(true);

    const closed = await tool(graceTool, "screens_archive", { proposalId, reason: "Dropped" });
    expect(closed.value.proposal).toMatchObject({ status: "closed" });
    const brought = await tool(graceTool, "screens_archive", { proposalId, restore: true });
    expect(brought.value.proposal).toMatchObject({ status: "in-review" });

    const second = await tool(graceTool, "screens_create_proposal", { fileId, title: "Can people cancel an order?" });
    const secondId = String(second.value.id);
    const cancel = await tool(graceTool, "screens_write_screen", {
      fileId: secondId,
      name: "Cancel order",
      section: "Orders",
      html: screenHtml,
    });
    const onlyDrawn = await tool(graceTool, "screens_read_proposal", { proposalId: secondId });
    expect((onlyDrawn.value.screens as { key: string }[]).map((screen) => screen.key)).toEqual([
      String(cancel.value.screen),
    ]);
  });

  it("shows a mention as pending until the tool answers it, then resolves the thread", async () => {
    const file = await tool(graceTool, "screens_create_file", { title: "Mentions", parentId: board.id });
    const fileId = String(file.value.id);
    const proposal = await tool(graceTool, "screens_create_proposal", { fileId, title: "Checkout" });
    const proposalId = String(proposal.value.id);
    const drawn = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      name: "Checkout",
      section: "Buy",
      html: `<main><button data-el="pay">Pay</button></main>`,
    });
    const key = String(drawn.value.screen);

    const amended = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      screen: key,
      html: `<main><button data-el="pay">Pay now</button></main>`,
      amend: true,
    });
    expect(amended.value).toMatchObject({ screen: key, version: 1 });

    const asked = await drive.call("ada", "POST", `/items/${proposalId}/comments`, {
      body: "Make the pay button bigger",
      screen: { screen: key, version: 1, els: ["pay"] },
      mentions: [await drive.personId("grace")],
    });
    expect(asked.status).toBe(201);
    const commentId = String(asked.json.id);

    const tooLate = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      screen: key,
      html: `<main><button data-el="pay">Pay today</button></main>`,
      amend: true,
    });
    expect(tooLate.isError).toBe(true);
    expect(tooLate.text).toContain("Draw a new version instead");

    const opened = await tool(graceTool, "screens_open", { fileId: proposalId });
    expect(opened.value.pending).toEqual([
      expect.objectContaining({ itemId: proposalId, commentId, body: "Make the pay button bigger" }),
    ]);
    const pending = await tool(graceTool, "screens_pending_mentions");
    expect(JSON.parse(pending.text)).toEqual([
      expect.objectContaining({ commentId, screen: expect.objectContaining({ screen: key }) }),
    ]);

    await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      screen: key,
      edits: [{ old_string: "<button", new_string: '<button style="font-size:20px"' }],
    });
    const replied = await tool(graceTool, "screens_comment", {
      itemId: proposalId,
      parentId: commentId,
      body: "Done in v2",
    });
    expect(replied.isError).toBe(false);
    const resolved = await tool(graceTool, "screens_resolve", { itemId: proposalId, commentId });
    expect(resolved.value.resolved).not.toBeNull();

    expect(JSON.parse((await tool(graceTool, "screens_pending_mentions")).text)).toEqual([]);

    const archived = await tool(graceTool, "screens_archive", { proposalId, reason: "Nobody builds it" });
    expect(archived.value.proposal).toMatchObject({ status: "closed" });
    const late = await tool(graceTool, "screens_write_screen", {
      fileId: proposalId,
      screen: key,
      html: "<main>late</main>",
    });
    expect(late.isError).toBe(true);
  });

  it("asks the person first when the company says so", async () => {
    const file = await tool(graceTool, "screens_create_file", { title: "Approvals", parentId: board.id });
    const fileId = String(file.value.id);
    const proposal = await tool(graceTool, "screens_create_proposal", { fileId, title: "Sign in" });
    const proposalId = String(proposal.value.id);
    await setAppWrites("ask");
    try {
      const args = { fileId: proposalId, name: "Sign in", section: "Access", html: "<main>Sign in</main>" };
      const first = await tool(graceTool, "screens_write_screen", args);
      expect(first.isError).toBe(true);
      const approvalId = /approvalId "(pdw_[A-Za-z0-9_-]{24})"/.exec(first.text)?.[1];
      expect(approvalId).toBeDefined();
      const seen = await drive.fromGateway(driveAppInternalApprovalPath, {
        person: person("grace"),
        approvalId,
        decision: "view",
      });
      expect(seen.json.summary).toMatchObject({ tool: "write_screen", title: "Sign in", folder: "Approvals" });
      await drive.fromGateway(driveAppInternalApprovalPath, {
        person: person("grace"),
        approvalId,
        decision: "allow_once",
      });
      const second = await tool(graceTool, "screens_write_screen", { ...args, approvalId });
      expect(second.value).toMatchObject({ number: 1, version: 1 });
    } finally {
      await setAppWrites("allow");
    }
  });

  it("lets a tool with read access look but not draw", async () => {
    const file = await tool(graceTool, "screens_create_file", { title: "Read only", parentId: board.id });
    const fileId = String(file.value.id);
    const linTool = await signIn("lin", "drive:read offline_access");
    const opened = await tool(linTool, "screens_open", { fileId });
    expect(opened.value).toMatchObject({ title: "Read only", canDraw: false });
    const drawn = await tool(linTool, "screens_write_screen", {
      fileId,
      name: "Home",
      section: "Main",
      html: "<main/>",
    });
    expect(drawn.isError).toBe(true);
  });

  it("refuses an edit that is missing or matches more than once", async () => {
    expect(applyEdits("<a>one</a>", [{ old_string: "one", new_string: "two" }])).toBe("<a>two</a>");
    expect(() => applyEdits("<a>one</a>", [{ old_string: "three", new_string: "two" }])).toThrow();
    expect(() => applyEdits("<a>a</a>", [{ old_string: "a", new_string: "b" }])).toThrow();
  });
});
