import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  attachedImageNote,
  type Approval,
  type Connection,
  type MessagePart,
  type ModelOption,
  type StreamEvent,
} from "@polen/shared";
import { ApprovalService } from "../../approvals/service.ts";
import type { ChatService } from "../../chat/chat-service.ts";
import { ChatRepository } from "../../chat/repository.ts";
import { StreamHub } from "../../chat/stream-hub.ts";
import type { TurnRunner } from "../../chat/turn-runner.ts";
import type { ConnectionService } from "../../connections/service.ts";
import { openDatabase, type DatabaseHandle } from "../../db/client.ts";
import { SettingsService } from "../../settings/service.ts";
import { DriveClient } from "./client.ts";
import {
  PanelStream,
  canvasInstructions,
  contextLines,
  drewOf,
  panelHistory,
  type PanelTexts,
} from "./screens-ai-panel.ts";
import { ScreensToolsClient, canvasTools, type CanvasFile, type RemoteTool } from "./screens-ai-tools.ts";
import { ScreensAi, screensAiRoutes, type ScreensAiDeps } from "./screens-ai.ts";

const fileId = "file_northwind_01";
const proposalId = "prop_northwind_01";

const texts: PanelTexts = {
  toolLabel: (part) => part.name,
  approval: (approval) => `ask:${approval.title}`,
  failure: (code, status) => (status === "done" ? null : `${status}:${code ?? ""}`),
};

const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");

const canvas = (): CanvasFile => ({ fileId, title: "Student app", proposals: new Map([[proposalId, "sign-in"]]) });

const tool = (part: Partial<Extract<MessagePart, { type: "tool" }>>): Extract<MessagePart, { type: "tool" }> => ({
  type: "tool",
  id: "call_01",
  name: "screens_write_screen",
  title: null,
  input: { fileId: proposalId, name: "Sign in", section: "Onboarding" },
  output: null,
  status: "running",
  ...part,
});

describe("PanelStream", () => {
  it("turns the turn's events into the panel's lines, drawings and approvals", () => {
    const stream = new PanelStream({ conversationId: "chat_01", messageId: "msg_01", file: canvas(), texts });
    const seen = (event: StreamEvent) => stream.next(event);
    expect(seen({ type: "part", messageId: "msg_01", index: 0, part: { type: "reasoning", text: "Looking" } })).toEqual(
      {
        events: [{ type: "thinking", text: "Looking" }],
        done: false,
      },
    );
    expect(seen({ type: "delta", messageId: "msg_01", index: 0, text: " closer" }).events).toEqual([
      { type: "thinking", text: " closer" },
    ]);
    expect(
      seen({ type: "part", messageId: "msg_01", index: 1, part: { type: "text", text: "Drawing it." } }).events,
    ).toEqual([{ type: "text", text: "Drawing it." }]);
    expect(seen({ type: "delta", messageId: "msg_other", index: 1, text: "elsewhere" }).events).toEqual([]);
    expect(seen({ type: "part", messageId: "msg_01", index: 2, part: tool({}) }).events).toEqual([
      {
        type: "tool",
        id: "call_01",
        name: "write_screen",
        label: "screens_write_screen",
        detail: { proposal: "sign-in", name: "Sign in" },
      },
    ]);
    const approval: Approval = {
      id: "apr_01",
      conversationId: "chat_01",
      messageId: null,
      kind: "tool",
      title: "Draw",
      message: null,
      detail: "<main>",
      source: "Student app",
      status: "pending",
      decision: null,
      sessionAllowed: true,
      createdAt: "2026-12-02T10:00:00.000Z",
    };
    expect(seen({ type: "approval", approval }).events).toEqual([
      {
        type: "approval",
        id: "apr_01",
        text: "ask:Draw",
        detail: "<main>",
        sessionAllowed: true,
        alwaysAllowed: false,
      },
    ]);
    expect(seen({ type: "approval", approval: { ...approval, status: "allowed" } }).events).toEqual([
      { type: "approval_done", id: "apr_01", allowed: true },
    ]);
    const output = JSON.stringify({ screen: "sign-in", number: 3, version: 2 });
    expect(
      seen({ type: "part", messageId: "msg_01", index: 2, part: tool({ status: "done", output }) }).events,
    ).toEqual([
      { type: "tool_done", id: "call_01", error: false },
      { type: "drew", screen: "sign-in", version: 2, proposal: "sign-in" },
    ]);
    expect(seen({ type: "done", messageId: "msg_01", status: "done", errorCode: null })).toEqual({
      events: [{ type: "result", ok: true, error: null }],
      done: true,
    });
  });

  it("rebuilds the panel's history from the conversation", () => {
    const at = "2026-12-02T10:00:00.000Z";
    const history = panelHistory(
      [
        {
          id: "msg_00",
          conversationId: "chat_01",
          role: "user",
          parts: [{ type: "text", text: "Draw a sign-in screen" }],
          model: null,
          modelLabel: null,
          connectionLabel: null,
          status: "done",
          errorCode: null,
          usage: null,
          compareGroup: null,
          chosen: null,
          feedback: null,
          createdAt: at,
          seq: 1,
          rounds: [],
        },
        {
          id: "msg_01",
          conversationId: "chat_01",
          role: "assistant",
          parts: [
            { type: "text", text: "On it." },
            tool({ status: "done", output: JSON.stringify({ screen: "sign-in", version: 1 }) }),
            { type: "text", text: "Drew the sign-in screen." },
          ],
          model: { connectionId: "conn_01", modelId: "northwind-large" },
          modelLabel: "Northwind Large",
          connectionLabel: null,
          status: "done",
          errorCode: null,
          usage: null,
          compareGroup: null,
          chosen: null,
          feedback: null,
          createdAt: at,
          seq: 2,
          rounds: [],
        },
      ],
      canvas(),
      texts,
    );
    expect(history).toEqual([
      { role: "user", text: "Draw a sign-in screen", shown: "Draw a sign-in screen", at },
      {
        role: "assistant",
        text: "Drew the sign-in screen.",
        trail: [
          { kind: "note", text: "On it." },
          {
            kind: "tool",
            id: "call_01",
            name: "write_screen",
            label: "screens_write_screen",
            detail: { proposal: "sign-in", name: "Sign in" },
            done: true,
          },
        ],
        drew: [{ screen: "sign-in", version: 1, proposal: "sign-in" }],
        model: "Northwind Large",
        at,
      },
    ]);
  });
});

type Sent = { method: string; path: string; body: unknown };

function fakeDrive() {
  const sent: Sent[] = [];
  const remote: RemoteTool[] = [
    {
      name: "screens_read_screen",
      description: "Reads a screen.",
      inputSchema: { type: "object", properties: { fileId: { type: "string" }, screen: { type: "string" } } },
      annotations: { readOnlyHint: true },
    },
    {
      name: "screens_write_screen",
      description: "Draws a screen.",
      inputSchema: {
        type: "object",
        properties: { fileId: { type: "string" }, html: { type: "string" }, approvalId: { type: "string" } },
        required: ["fileId", "approvalId"],
      },
      annotations: { readOnlyHint: false },
    },
    { name: "screens_create_file", description: "Creates a file.", inputSchema: { type: "object" } },
  ];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/drive/api", "") + url.search;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    sent.push({ method, path, body });
    if (path === "/me")
      return Response.json({ id: "person_ada_0001", email: "ada@northwind.example.com", name: "Ada" });
    if (path === `/screens-files/${fileId}`)
      return Response.json({ item: { id: fileId, title: "Student app" }, fileId });
    if (path === "/screens-files/file_other_0001") return Response.json({ error: "not_found" }, { status: 404 });
    if (path === `/screens-files/${fileId}/proposals`) {
      return Response.json({ proposals: [{ id: proposalId, key: "sign-in" }] });
    }
    if (path.startsWith("/screens-tools/mcp") && body?.method === "tools/list") {
      return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: remote } });
    }
    if (path.startsWith("/screens-tools/mcp") && body?.method === "tools/call") {
      const params = body.params as { name: string };
      const content =
        params.name === "screens_write_screen"
          ? [
              { type: "text", text: JSON.stringify({ screen: "sign-in", version: 2 }, null, 2) },
              { type: "image", data: pngBase64, mimeType: "image/png" },
            ]
          : [{ type: "text", text: "{}" }];
      return Response.json({ jsonrpc: "2.0", id: 1, result: { content } });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const client = new DriveClient({
    baseUrl: "https://polen.northwind.example.com",
    sign: () => "signed",
    fetch: fetchImpl,
  });
  return { client, sent, remote };
}

describe("what the person is looking at", () => {
  it("names the screen, piece and proposal, and points at a comment without quoting it", () => {
    const lines = contextLines(
      { view: "canvas", proposal: "sign-in", screen: "sign-in", version: 2, el: "cta", comment: "note_root_0001" },
      canvas(),
      new Map([["sign-in", "Sign in"]]),
      { id: "note_root_0001", screen: "sign-in" },
    );
    expect(lines).toContain(`Proposal open: sign-in (id ${proposalId}).`);
    expect(lines).toContain('Screen selected: sign-in ("Sign in") v2.');
    expect(lines).toContain('Piece selected: data-el="cta".');
    expect(lines).toContain("comment note_root_0001 on screen sign-in");
    expect(contextLines({}, canvas(), new Map(), null)).toBe("");
  });

  it("tells the AI to follow and teach the product guide only when the guide tools are there", () => {
    const withGuide = canvasInstructions(canvas(), "Ada", new Set(["screens_read_guide", "screens_write_guide"]));
    expect(withGuide.join("\n")).toContain("Read it with screens_read_guide before you draw");
    expect(canvasInstructions(canvas(), "Ada", new Set(["screens_open"])).join("\n")).not.toContain(
      "screens_read_guide",
    );
    expect(contextLines({ board: "ideas", boardName: "Ideas", items: ["st_1"] }, canvas(), new Map(), null)).toContain(
      'Board open: page "ideas" ("Ideas"). Read it with screens_read_board',
    );
  });
});

describe("canvas tools", () => {
  it("only work on the open file, ask before each change and pass the model that drew", async () => {
    const drive = fakeDrive();
    const asked: unknown[] = [];
    const approvals = {
      request: async (request: unknown) => {
        asked.push(request);
        return asked.length === 1 ? "allow_once" : "deny";
      },
    } as unknown as ApprovalService;
    const client = new ScreensToolsClient(() => drive.client);
    const remote = await client.tools({ session: "chat_01", model: "Northwind Large" });
    expect(remote.map((entry) => entry.name)).toEqual(["screens_read_screen", "screens_write_screen"]);
    const tools = canvasTools({
      client,
      approvals,
      files: [canvas()],
      remote,
      session: "chat_01",
      model: "Northwind Large",
      refreshProposals: async () => undefined,
      approvalText: () => ({ key: "drive.screensAi.approval.other", params: { file: "Student app" } }),
    });
    const write = tools.find((entry) => entry.definition.name === "screens_write_screen");
    const read = tools.find((entry) => entry.definition.name === "screens_read_screen");
    if (!write || !read) throw new Error("missing tools");
    expect(write.definition.inputSchema).toEqual({
      properties: { fileId: { type: "string" }, html: { type: "string" } },
      required: ["fileId"],
    });
    const context = { conversationId: "chat_01", signal: new AbortController().signal };

    const elsewhere = await read.run({ fileId: "file_other_0001", screen: "home" }, context);
    expect(elsewhere.isError).toBe(true);
    expect(elsewhere.output).toContain(fileId);

    const reading = await read.run({ fileId, screen: "home" }, context);
    expect(reading).toEqual({ output: "{}", isError: false });
    expect(asked).toHaveLength(0);

    const drawn = await write.run({ fileId: proposalId, html: "<main></main>", approvalId: "pdw_x" }, context);
    expect(drawn).toEqual({
      output: `${JSON.stringify({ screen: "sign-in", version: 2 }, null, 2)}\n\n${attachedImageNote}`,
      isError: false,
      images: [{ mime: "image/png", base64: pngBase64 }],
      parts: [
        {
          type: "screens",
          itemId: proposalId,
          proposal: "sign-in",
          title: "Student app",
          file: "Student app",
          screen: "sign-in",
          version: 2,
        },
      ],
    });
    expect(drewOf(tool({ input: { fileId: proposalId }, output: drawn.output, status: "done" }), canvas())).toEqual({
      type: "drew",
      screen: "sign-in",
      version: 2,
      proposal: "sign-in",
    });
    expect(asked[0]).toMatchObject({
      conversationId: "chat_01",
      kind: "tool",
      scopeKey: "drive-screens:write",
      detail: "<main></main>",
    });
    const call = drive.sent.find(
      (entry) => (entry.body as { params?: { name?: string } } | null)?.params?.name === "screens_write_screen",
    );
    expect(call?.path).toBe("/screens-tools/mcp?session=chat_01&model=Northwind+Large");
    expect(call?.body).toMatchObject({
      params: { name: "screens_write_screen", arguments: { fileId: proposalId, html: "<main></main>" } },
    });

    const refused = await write.run({ fileId, html: "<main>2</main>" }, context);
    expect(refused).toEqual({ output: "The person did not allow this change.", isError: true });
  });
});

describe("one always-allow for every Screens change", () => {
  it("covers every Screens write on every file once the person picks it", async () => {
    const handle = await openDatabase({ memory: true });
    const kept = new Set<string>();
    const approvals = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      standing: { has: async (scope) => kept.has(scope), remember: async (scope) => void kept.add(scope) },
    });
    const asked: string[] = [];
    approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval.id);
      void approvals.decide(approval.id, "allow_always");
    });
    const drive = fakeDrive();
    const client = new ScreensToolsClient(() => drive.client);
    const writes: RemoteTool[] = ["screens_write_screen", "screens_comment"].map((name) => ({
      name,
      description: name,
      inputSchema: { type: "object", properties: { fileId: { type: "string" }, itemId: { type: "string" } } },
      annotations: { readOnlyHint: false },
    }));
    const toolsOn = (file: CanvasFile) =>
      canvasTools({
        client,
        approvals,
        files: [file],
        remote: writes,
        session: "chat_01",
        model: "Northwind Large",
        refreshProposals: async () => undefined,
        approvalText: () => ({ key: "drive.screensAi.approval.other", params: { file: file.title } }),
      });
    const other: CanvasFile = { fileId: "file_northwind_02", title: "Teacher app", proposals: new Map() };
    const draw = toolsOn(canvas()).find((entry) => entry.definition.name === "screens_write_screen");
    const comment = toolsOn(other).find((entry) => entry.definition.name === "screens_comment");
    if (!draw || !comment) throw new Error("missing tools");
    const first = await draw.run(
      { fileId, html: "<main></main>" },
      { conversationId: "chat_01", signal: new AbortController().signal },
    );
    expect(first.isError).toBe(false);
    expect(asked).toHaveLength(1);
    const later = await comment.run(
      { itemId: other.fileId, body: "Bigger title" },
      { conversationId: "chat_02", signal: new AbortController().signal },
    );
    expect(later.isError).toBe(false);
    expect(asked).toHaveLength(1);
    expect([...kept]).toEqual(["drive-screens:write"]);
    handle.close();
  });
});

describe("the AI panel's routes", () => {
  let handle: DatabaseHandle;
  let deps: ScreensAiDeps;
  let app: ReturnType<typeof screensAiRoutes>;
  const hub = new StreamHub();
  const sentTexts: string[] = [];
  const decided: string[] = [];

  const model: ModelOption = {
    connectionId: "conn_01",
    provider: "anthropic",
    modelId: "northwind-large",
    label: "Northwind Large",
    contextTokens: null,
    inputPerMillionUsd: null,
    outputPerMillionUsd: null,
    efforts: [],
    defaultEffort: null,
    supportsImages: false,
    supportsTools: true,
    recommended: true,
  };

  beforeAll(async () => {
    handle = await openDatabase({ memory: true });
    const repository = new ChatRepository(handle.db);
    const drive = fakeDrive();
    const chat = {
      send: async (conversationId: string, body: { text: string }) => {
        sentTexts.push(body.text);
        const assistant = { id: "msg_answer_01" };
        setTimeout(() => {
          hub.publish(conversationId, {
            type: "part",
            messageId: "msg_answer_01",
            index: 0,
            part: { type: "text", text: "Done" },
          });
          hub.publish(conversationId, { type: "done", messageId: "msg_answer_01", status: "done", errorCode: null });
        }, 5);
        return { user: { id: "msg_user_01" }, assistants: [assistant] };
      },
    } as unknown as ChatService;
    deps = {
      drive: () => drive.client,
      chat,
      repository,
      runner: { isRunning: () => false, stop: () => undefined } as unknown as TurnRunner,
      hub,
      approvals: {
        pendingById: (id: string) => (id === "apr_wait_01" ? { id, conversationId: currentConversation() } : null),
        decide: async (id: string, decision: string) => {
          decided.push(`${id}:${decision}`);
          return { status: decision === "deny" ? "denied" : "allowed" };
        },
      } as unknown as ApprovalService,
      connections: {
        list: async () => [{ id: "conn_01", status: "ready", label: "Northwind key" }] as unknown as Connection[],
        models: async () => [model],
      } as unknown as ConnectionService,
      settings: new SettingsService(handle.db),
    };
    ai = new ScreensAi(deps);
    app = screensAiRoutes(ai, deps);
  });

  let ai: ScreensAi;
  const currentConversation = () => conversation;
  let conversation = "";

  afterAll(() => handle.close());

  const post = (path: string, body: unknown) =>
    app.request(`/${fileId}/api/ai/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "accept-language": "pt-BR" },
      body: JSON.stringify(body),
    });

  it("reports the person's models, in their language", async () => {
    const status = await app.request(`/${fileId}/api/ai/status`, { headers: { "accept-language": "pt-BR" } });
    expect(status.status).toBe(200);
    const body = (await status.json()) as Record<string, unknown> & { texts: Record<string, string> };
    expect(body).toMatchObject({
      connected: true,
      model: "conn_01|northwind-large",
      models: [{ id: "conn_01|northwind-large", name: "Northwind Large", hint: "Northwind key" }],
    });
    expect(body.texts.connectButton).toBe("Conectar um modelo");
    expect((await app.request("/file_other_0001/api/ai/status")).status).toBe(404);
  });

  it("runs a request as a conversation of the person and streams it to the panel", async () => {
    const answer = await post("chat", {
      text: "Draw a shorter sign-in",
      model: "conn_01|northwind-large",
      context: { view: "canvas", proposal: "sign-in", screen: "sign-in", version: 1 },
    });
    expect(answer.status).toBe(200);
    const lines = (await answer.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string });
    expect(lines.map((line) => line.type)).toEqual(["start", "text", "result"]);
    expect(sentTexts).toEqual(["Draw a shorter sign-in"]);
    const entry = await ai.chats.get(fileId);
    expect(entry?.conversationId).toBeTruthy();
    conversation = entry?.conversationId ?? "";
    expect(await ai.chats.fileOf(conversation)).toBe(fileId);

    const contributed = await ai.contributor()(conversation, { webSearch: false, research: false });
    expect(contributed.tools.map((entry) => entry.definition.name)).toEqual([
      "screens_read_screen",
      "screens_write_screen",
    ]);
    expect(contributed.instructions.join("\n")).toContain(`fileId ${fileId}`);
    expect(contributed.instructions.join("\n")).toContain(`Proposal open: sign-in (id ${proposalId})`);
  });

  it("answers an approval of this canvas and nothing else", async () => {
    expect((await post("approvals/apr_wait_01", { decision: "allow_once" })).status).toBe(200);
    expect((await post("approvals/apr_other_01", { decision: "allow_once" })).status).toBe(404);
    expect(decided).toEqual(["apr_wait_01:allow_once"]);
  });

  it("starts over on reset and keeps the chosen model", async () => {
    expect((await post("reset", {})).status).toBe(200);
    expect(await ai.chats.get(fileId)).toEqual({
      conversationId: null,
      model: { connectionId: "conn_01", modelId: "northwind-large" },
    });
    expect((await post("model", { model: "conn_09|unknown" })).status).toBe(400);
  });
});
