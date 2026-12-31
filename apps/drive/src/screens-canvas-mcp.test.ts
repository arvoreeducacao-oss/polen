import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { driveAppInternalAuthorizePath, type DriveItem } from "@polen/shared";
import type { BoardPictureRequest } from "./board-picture.ts";
import type { ScreenRenderer } from "./screen-render.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let folder: DriveItem;
let graceTool: string;
let linTool: string;
let fileId: string;
const boardPictures: BoardPictureRequest[] = [];
const pictureBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const renderer: ScreenRenderer = {
  render: async () => ({ png: pictureBytes, thumb: pictureBytes, fontsMissing: [] }),
  thumbnail: async () => pictureBytes,
  inspect: async () => ({}),
  board: async (request) => {
    boardPictures.push(request);
    return pictureBytes;
  },
  close: async () => {},
};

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

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"], { renderer });
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  folder = (await drive.call("ada", "POST", "/folders", { title: "Northwind", parentId: null })).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${folder.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  await drive.call("ada", "PUT", `/items/${folder.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "viewer",
  });
  await setAppWrites("allow");
  graceTool = await signIn("grace");
  linTool = await signIn("lin");
  const file = await tool(graceTool, "screens_create_file", { title: "Orders app", parentId: folder.id });
  fileId = String(file.value.id);
  await tool(graceTool, "screens_write_screen", {
    fileId,
    name: "Order list",
    section: "Orders",
    html: '<main data-el="page">Orders</main>',
  });
});

afterAll(async () => {
  await drive.close();
});

describe("the product guide and boards from another AI tool", () => {
  it("reads an empty guide, writes it whole and by edits, and says why an edit did not apply", async () => {
    const empty = await tool(graceTool, "screens_read_guide", { fileId });
    expect(empty.value).toMatchObject({ guide: "(empty: nobody taught anything yet)", version: 0 });

    const written = await tool(graceTool, "screens_write_guide", {
      fileId,
      text: "## Visual\n- tables use the --surface token",
      change: "learned from the order list review",
    });
    expect(written.value).toMatchObject({ saved: true, version: 1 });

    const edited = await tool(graceTool, "screens_write_guide", {
      fileId,
      edits: [{ old_string: "--surface", new_string: "--surface-2" }],
      change: "Ada asked for the darker surface",
    });
    expect(edited.value).toMatchObject({ version: 2 });

    const read = await tool(graceTool, "screens_read_guide", { fileId });
    expect(read.value.guide).toBe("## Visual\n- tables use the --surface-2 token");
    expect(read.value.updatedBy).toMatch(/^Claude Code via /);

    const missed = await tool(graceTool, "screens_write_guide", {
      fileId,
      edits: [{ old_string: "nowhere", new_string: "x" }],
      change: "try",
    });
    expect(missed.isError).toBe(true);
    expect(missed.text).toContain("exactly once");

    const both = await tool(graceTool, "screens_write_guide", { fileId, change: "nothing" });
    expect(both.isError).toBe(true);

    const reader = await tool(linTool, "screens_write_guide", { fileId, text: "mine", change: "mine" });
    expect(reader.isError).toBe(true);
  });

  it("creates a board, draws a flow on it and reads it back, whole or near a spot", async () => {
    const none = await tool(graceTool, "screens_read_board", { fileId });
    expect(none.value).toMatchObject({ boards: [] });

    const made = await tool(graceTool, "screens_create_board", { fileId, name: "Order flow" });
    expect(made.value).toMatchObject({ page: "order-flow", name: "Order flow" });

    const drawn = await tool(graceTool, "screens_write_board", {
      fileId,
      page: "Order flow",
      ops: [
        { op: "add", ref: "start", item: { type: "shape", shape: "ellipse", text: "Start", x: 0, y: 0 } },
        { op: "add", ref: "list", item: { type: "screen", screen: "order-list", x: 260, y: 0 } },
        { op: "connect", from: "start", to: "list", text: "opens" },
      ],
    });
    expect(drawn.value).toMatchObject({ page: "order-flow", rev: 1, changed: 0, deleted: [] });
    expect((drawn.value.added as unknown[]).length).toBe(3);

    const board = await tool(linTool, "screens_read_board", { fileId, page: "order-flow" });
    expect(board.value).toMatchObject({ page: "order-flow", rev: 1, count: 3 });
    const near = await tool(linTool, "screens_read_board", { fileId, page: "order-flow", near: [250, 0, 50, 50] });
    expect((near.value.items as { type: string }[]).map((item) => item.type)).toEqual(["screen"]);

    const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const richer = await tool(graceTool, "screens_write_board", {
      fileId,
      page: "order-flow",
      ops: [
        {
          op: "add",
          item: {
            type: "table",
            rows: [
              ["Order", "Status"],
              ["1042", "Paid"],
            ],
            x: 0,
            y: 400,
          },
        },
        { op: "add", item: { type: "image", image: pixel, text: "A dot", x: 400, y: 400 } },
        { op: "duplicate", where: { type: "shape" } },
      ],
    });
    expect(richer.isError).toBe(false);
    expect(
      (richer.value.added as { type: string; image?: string }[]).find((item) => item.type === "image")?.image,
    ).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(Object.keys(richer.value.copies as Record<string, string>)).toHaveLength(1);
    const found = await tool(linTool, "screens_read_board", { fileId, page: "order-flow", find: "paid" });
    expect((found.value.items as { type: string }[]).map((item) => item.type)).toEqual(["table"]);
    const shapes = await tool(linTool, "screens_read_board", { fileId, page: "order-flow", type: "shape" });
    expect(shapes.value.count).toBe(2);
    const web = await tool(graceTool, "screens_write_board", {
      fileId,
      page: "order-flow",
      ops: [{ op: "add", item: { type: "image", image: "https://northwind.example.com/a.png" } }],
    });
    expect(web.isError).toBe(true);
    expect(web.text).toContain("does not fetch pictures from the web");

    const listed = await tool(linTool, "screens_read_board", { fileId });
    expect(listed.value.boards).toEqual([{ key: "order-flow", name: "Order flow" }]);
  });

  it("pictures a board, or one part of it, with its pictures and screen cards", async () => {
    const whole = await tool(linTool, "screens_screenshot", { fileId, page: "order-flow" });
    expect(whole.isError).toBe(false);
    expect(JSON.parse(whole.text)).toMatchObject({ page: "order-flow", picture: [1600, expect.any(Number)] });
    expect(whole.content.find((part) => part.type === "image")?.mimeType).toBe("image/png");
    const sent = boardPictures.at(-1);
    expect(Object.keys(sent?.images ?? {})).toHaveLength(1);
    expect(Object.keys(sent?.thumbs ?? {})).toEqual(["order-list"]);
    expect(sent?.board.page).toBe("order-flow");

    const part = await tool(linTool, "screens_screenshot", { fileId, page: "order-flow", find: "paid" });
    expect(JSON.parse(part.text).items).toBe(1);
    const nothing = await tool(linTool, "screens_screenshot", { fileId, page: "order-flow", find: "zebra" });
    expect(nothing.isError).toBe(true);
    expect(nothing.text).toContain("nothing on this board matches");
    const neither = await tool(linTool, "screens_screenshot", { fileId });
    expect(neither.text).toContain("Pass screen to see a screen, or page to see a board.");
  });

  it("explains a bad op or a page that is not a board", async () => {
    const bad = await tool(graceTool, "screens_write_board", { fileId, page: "order-flow", ops: [{ op: "explode" }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('unknown op "explode"');
    const screens = await tool(graceTool, "screens_write_board", {
      fileId,
      page: "telas",
      ops: [{ op: "delete", id: "x" }],
    });
    expect(screens.isError).toBe(true);
    expect(screens.text).toContain("not a board");
    const missing = await tool(graceTool, "screens_read_board", { fileId, page: "nowhere" });
    expect(missing.text).toContain("boards: order-flow (Order flow)");
  });
});
