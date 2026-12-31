import { describe, expect, it } from "vitest";
import type { MessagePart } from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import type { StoredMessage } from "../../chat/repository.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { DriveClient } from "./client.ts";
import { openScreensDraftTool, openScreensFileTool, screensChatContributor } from "./screens-chat.ts";

const fileId = "file_northwind_01";
const proposalId = "prop_northwind_01";
const otherFileId = "file_northwind_02";
const folderId = "folder_drafts_01";
const draftId = "file_draft_0001";
const context = { conversationId: "chat_01", signal: new AbortController().signal };
const request = { webSearch: false, research: false };

const opened = {
  title: "Student app",
  link: `https://polen.northwind.example.com/drive/i/${fileId}`,
  sections: [{ key: "home", name: "Home", screens: ["home-phone", "home-empty"] }],
  parts: [{ name: "student-kit" }],
  openProposals: [{ id: proposalId }],
  pending: [],
};

const folderItem = (id: string, kind: "folder" | "screens", title: string) => ({
  id,
  kind,
  title,
  parentId: kind === "folder" ? null : folderId,
  ownerId: null,
  ownerName: null,
  teamFolder: kind === "folder",
  currentVersion: 0,
  access: { owner: false, role: "editor" },
  starred: false,
  createdAt: "2026-11-25T12:00:00.000Z",
  updatedAt: "2026-11-25T12:00:00.000Z",
  trashedAt: null,
});

function fakeDrive(options: { canDraw?: boolean; draftKept?: boolean; readOnly?: boolean } = {}) {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/drive/api", "");
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    if (path === `/screens-files/${fileId}`)
      return Response.json({ item: { id: fileId, title: "Student app" }, fileId });
    if (path === `/screens-files/${proposalId}`) {
      return Response.json({ item: { id: proposalId, title: "A calmer home" }, fileId });
    }
    if (path === `/screens-files/${fileId}/proposals`) {
      return Response.json({ proposals: [{ id: proposalId, key: "calmer-home", title: "A calmer home" }] });
    }
    if (path === `/screens-files/${draftId}`)
      return Response.json({ item: { id: draftId, title: "Student app" }, fileId: draftId });
    if (path === `/screens-files/${draftId}/proposals`) return Response.json({ proposals: [] });
    if (path === `/items/${folderId}`) return Response.json(folderItem(folderId, "folder", "Screen drafts"));
    if (path === `/folders/${folderId}/children`) {
      return Response.json({ items: options.draftKept ? [folderItem(draftId, "screens", "Student app")] : [] });
    }
    if (path.startsWith("/screens-tools/mcp") && body?.method === "tools/list") {
      const tools = [
        {
          name: "screens_open",
          description: "Opens a file.",
          inputSchema: { type: "object", properties: { fileId: { type: "string" } } },
          annotations: { readOnlyHint: true },
        },
        {
          name: "screens_write_screen",
          description: "Draws a screen.",
          inputSchema: { type: "object", properties: { fileId: { type: "string" }, html: { type: "string" } } },
          annotations: { readOnlyHint: false },
        },
      ];
      const listed = options.readOnly ? tools.filter((tool) => tool.annotations.readOnlyHint) : tools;
      return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: listed } });
    }
    if (path.startsWith("/screens-tools/mcp") && body?.method === "tools/call") {
      const params = body.params as { name: string; arguments: Record<string, unknown> };
      calls.push(params);
      const text =
        params.name === "screens_open"
          ? JSON.stringify({ ...opened, canDraw: params.arguments.fileId === draftId || options.canDraw !== false })
          : params.name === "screens_read_guide"
            ? JSON.stringify({ guide: "Buttons say what they do.", version: 3 })
            : params.name === "screens_create_file"
              ? JSON.stringify({ id: draftId, link: `https://polen.northwind.example.com/drive/i/${draftId}` })
              : JSON.stringify({ screen: "home-phone", version: 2 });
      return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }] } });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const client = new DriveClient({
    baseUrl: "https://polen.northwind.example.com",
    sign: () => "signed",
    fetch: fetchImpl,
  });
  return { client, calls };
}

function openedIn(id: string): StoredMessage {
  const part: MessagePart = {
    type: "tool",
    id: "call_01",
    name: openScreensFileTool,
    title: null,
    input: { fileId: id },
    output: "Opened",
    status: "done",
  };
  return { role: "assistant", parts: [part], modelLabel: "Northwind Large" } as unknown as StoredMessage;
}

function setup(
  options: {
    history?: StoredMessage[];
    canvasChat?: boolean;
    canDraw?: boolean;
    draftKept?: boolean;
    readOnly?: boolean;
  } = {},
) {
  const drive = fakeDrive(options);
  const asked: unknown[] = [];
  const approvals = {
    request: async (entry: unknown) => {
      asked.push(entry);
      return "allow_once";
    },
  } as unknown as ApprovalService;
  const contributor = screensChatContributor({
    drive: () => drive.client,
    approvals,
    repository: { listMessages: async () => options.history ?? [] },
    isCanvasChat: async () => options.canvasChat === true,
  });
  return { contributor, drive, asked };
}

const named = (tools: ToolHandler[], name: string) => {
  const found = tools.find((tool) => tool.definition.name === name);
  if (!found) throw new Error(`missing ${name}`);
  return found;
};

describe("Screens files in a chat", () => {
  it("offers the opening tool and keeps the drawing tools hidden until a file opens, and nothing in a panel chat", async () => {
    const fresh = await setup().contributor("chat_01", request);
    expect(fresh.tools.map((tool) => [tool.definition.name, tool.deferred === true])).toEqual([
      [openScreensFileTool, false],
      [openScreensDraftTool, false],
      ["screens_open", true],
      ["screens_write_screen", true],
    ]);
    expect(fresh.instructions).toEqual([]);
    const early = await named(fresh.tools, "screens_write_screen").run({ fileId, html: "<main></main>" }, context);
    expect(early).toEqual({ output: "No Screens file is open in this chat yet. Open one first.", isError: true });
    expect(await setup({ canvasChat: true }).contributor("chat_01", request)).toEqual({ instructions: [], tools: [] });
  });

  it("only reads Screens files when the company made them read only, and sends new screens to a design", async () => {
    const fresh = await setup({ readOnly: true }).contributor("chat_01", request);
    expect(fresh.tools.map((tool) => [tool.definition.name, tool.deferred === true])).toEqual([
      [openScreensFileTool, false],
      ["screens_open", true],
    ]);
    expect(named(fresh.tools, openScreensFileTool).definition.description).toContain("read only");
    const reopened = await setup({ readOnly: true, history: [openedIn(fileId)] }).contributor("chat_01", request);
    expect(reopened.instructions.join(" ")).toContain("new screens go in a design");
    expect(reopened.tools.map((tool) => tool.definition.name)).not.toContain(openScreensDraftTool);
  });

  it("opens a file, sums it up and adds the drawing tools for that file and its proposals", async () => {
    const { contributor, asked } = await setup();
    const { tools } = await contributor("chat_01", request);
    const result = await named(tools, openScreensFileTool).run({ fileId: proposalId }, context);
    expect(result.isError).toBe(false);
    expect(result.output).toContain(`Opened the Screens file "Student app" (fileId ${fileId})`);
    expect(result.output).toContain("home: Home, 2");
    expect(result.output).toContain("Shared parts: student-kit.");
    expect(result.output).toContain(
      "Product guide, what people taught about drawing this product; follow it:\nButtons say what they do.",
    );
    expect(result.output).toContain("This person can draw in this file.");
    const added = "addTools" in result ? (result.addTools ?? []) : [];
    expect(added.map((tool) => tool.definition.name)).toEqual(["screens_open", "screens_write_screen"]);
    const write = named(added, "screens_write_screen");
    const elsewhere = await write.run({ fileId: otherFileId, html: "<main></main>" }, context);
    expect(elsewhere.isError).toBe(true);
    expect(asked).toHaveLength(0);
    const drawn = await write.run({ fileId: proposalId, html: "<main></main>" }, context);
    expect(drawn.isError).toBe(false);
    expect(drawn.parts).toEqual([
      {
        type: "screens",
        itemId: proposalId,
        proposal: "calmer-home",
        title: "A calmer home",
        file: "Student app",
        screen: "home-phone",
        version: 2,
      },
    ]);
    const straight = await write.run({ fileId, html: "<main></main>" }, context);
    expect(straight.parts).toBeUndefined();
    const looked = await named(added, "screens_open").run({ fileId: proposalId }, context);
    expect(looked.parts).toBeUndefined();
    expect(asked[0]).toMatchObject({
      scopeKey: "drive-screens:write",
      message: { key: "drive.screensAi.approval.screens_write_screen", params: { file: "Student app" } },
    });
  });

  it("keeps the files opened earlier in the chat on the next turns", async () => {
    const { contributor } = await setup({ history: [openedIn(fileId)] });
    const next = await contributor("chat_01", request);
    expect(next.tools.map((tool) => tool.definition.name)).toEqual([
      openScreensFileTool,
      openScreensDraftTool,
      "screens_open",
      "screens_write_screen",
    ]);
    expect(next.instructions).toEqual([
      `Screens files open in this chat: "Student app" (fileId ${fileId}). The screens_ tools work on them and their proposals.`,
    ]);
  });

  it("says when the file cannot be opened", async () => {
    const { contributor } = await setup();
    const { tools } = await contributor("chat_01", request);
    const result = await named(tools, openScreensFileTool).run({ fileId: otherFileId }, context);
    expect(result).toEqual({
      output: "That Screens file does not exist, or this person cannot open it.",
      isError: true,
    });
  });

  it("says when the person can only comment, and opens their copy in a folder, created from the file once", async () => {
    const { contributor, drive, asked } = await setup({ canDraw: false });
    const { tools } = await contributor("chat_01", request);
    const product = await named(tools, openScreensFileTool).run({ fileId }, context);
    expect(product.output).toContain("This person can only read and comment on this file");
    const draft = await named(tools, openScreensDraftTool).run({ fileId: proposalId, folderId }, context);
    expect(draft.isError).toBe(false);
    expect(draft.output).toContain(`Created the copy of "Student app" in the folder "Screen drafts"`);
    expect(draft.output).toContain(`(fileId ${draftId})`);
    expect(draft.output).toContain("This person can draw in this file.");
    expect(asked[0]).toMatchObject({
      scopeKey: "drive-screens:write",
      message: {
        key: "drive.screensAi.approval.screens_create_file",
        params: { file: "Screen drafts", target: "Student app" },
      },
    });
    expect(drive.calls.find((call) => call.name === "screens_create_file")?.arguments).toEqual({
      title: "Student app",
      parentId: folderId,
      copyFrom: fileId,
    });
    const added = "addTools" in draft ? (draft.addTools ?? []) : [];
    const drawn = await named(added, "screens_write_screen").run({ fileId: draftId, html: "<main></main>" }, context);
    expect(drawn.isError).toBe(false);

    const next = await setup({
      draftKept: true,
      history: [
        {
          role: "assistant",
          parts: [
            {
              type: "tool",
              id: "call_02",
              name: openScreensDraftTool,
              title: null,
              input: { fileId, folderId },
              output: String(draft.output),
              status: "done",
            },
          ],
          modelLabel: "Northwind Large",
        } as unknown as StoredMessage,
      ],
    }).contributor("chat_01", request);
    expect(next.instructions[0]).toContain(`(fileId ${draftId})`);
  });

  it("opens the copy the folder already keeps without creating another", async () => {
    const { contributor, drive, asked } = await setup({ canDraw: false, draftKept: true });
    const { tools } = await contributor("chat_01", request);
    const draft = await named(tools, openScreensDraftTool).run({ fileId, folderId }, context);
    expect(draft.output).toContain(`Found the copy of "Student app" in the folder "Screen drafts".`);
    expect(drive.calls.map((call) => call.name)).toEqual(["screens_open"]);
    expect(asked).toHaveLength(0);
  });
});
