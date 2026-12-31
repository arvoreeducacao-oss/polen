import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { MessagePart, ModelOption } from "@polen/shared";
import { ChatRepository } from "../../../chat/repository.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { TurnRunner, type ToolHandler, type TurnBridgeContext } from "../../../chat/turn-runner.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import { openDatabase } from "../../../db/client.ts";
import { FileService } from "../../../files/service.ts";
import { ClaudeCodeAdapter } from "../../../providers/cli/claude-code.ts";
import type { ClaudeLauncher } from "../../../providers/cli/claude-run.ts";
import { CodexAdapter } from "../../../providers/cli/codex.ts";
import type { CodexLauncher } from "../../../providers/cli/codex-run.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../../../providers/types.ts";
import { ToolBridge, type BridgeCallEvent } from "../../../tools/bridge.ts";
import { UsageRecorder } from "../../../usage/recorder.ts";
import { AgentConsole } from "../agent-console.ts";
import { CodeGate } from "../gate.ts";
import type { CodeSessionRow } from "../schema.ts";
import { WorkspaceClaudeAdapter } from "./claude-code.ts";
import { WorkspaceCodexAdapter } from "./codex.ts";
import { permissionToolName } from "./permission-tool.ts";
import { mergeTools, type EngineDeps } from "./types.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  folders.push(dir);
  return dir;
}

function makeTool(
  name: string,
  options: {
    label?: string;
    output?: string;
    parts?: MessagePart[];
    images?: { mime: "image/png"; base64: string }[];
  } = {},
): ToolHandler {
  return {
    definition: { name, description: `Run ${name}.`, inputSchema: { properties: {} } },
    ...(options.label ? { label: options.label } : {}),
    run: async () => ({
      output: options.output ?? `${name}:ok`,
      isError: false,
      ...(options.parts ? { parts: options.parts } : {}),
      ...(options.images ? { images: options.images } : {}),
    }),
  };
}

function sessionRow(workPath: string, engine: "claude_code" | "codex"): CodeSessionRow {
  return {
    conversationId: "chat_northwind",
    folderPath: workPath,
    workPath,
    isGit: false,
    worktree: false,
    baseBranch: null,
    baseCommit: null,
    branch: null,
    runsOn: "cloud",
    permissionMode: "edits",
    planFirst: false,
    scratch: true,
    deviceId: null,
    prNumber: null,
    prUrl: null,
    prDraft: null,
    turnStartedAt: null,
    turnFinishedAt: null,
    engine,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function request(conversationId = "chat_northwind"): ProviderRequest {
  return {
    modelId: "claude-sonnet-5-5",
    system: "Help with the contract.",
    turns: [{ role: "user", seq: 1, blocks: [{ type: "text", text: "Check the channel and update the file." }] }],
    pendingRounds: [],
    tools: [],
    effort: null,
    supportsEffort: false,
    webSearch: false,
    conversationId,
    toolBridge: null,
    signal: new AbortController().signal,
  };
}

async function postBridge(bridge: ToolBridge, path: string, token: string, body: unknown): Promise<unknown> {
  const sessionId = path.split("/").pop() ?? "";
  const response = await bridge.routes().request(`/${sessionId}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return response.json();
}

describe("mergeTools", () => {
  it("keeps primary code tools first and never lets a turn tool shadow them", () => {
    const primary = [makeTool(permissionToolName), makeTool("bash")];
    const secondary = [makeTool(permissionToolName), makeTool("bash"), makeTool("northwind__read_channel")];
    const merged = mergeTools(primary, secondary);
    expect(merged.map((tool) => tool.definition.name)).toEqual([permissionToolName, "bash", "northwind__read_channel"]);
    expect(merged[0]).toBe(primary[0]);
    expect(merged[1]).toBe(primary[1]);
  });
});

describe("turn tools in WorkspaceClaudeAdapter", () => {
  it("exposes turn connectors alongside code tools in the cloud, routes calls and parts through the bridge, and avoids duplicate activities", async () => {
    const baseDir = tempDir("moss-claude-turn-");
    const workPath = join(baseDir, "work");
    mkdirSync(workPath);
    const bridge = new ToolBridge();
    const calls: BridgeCallEvent[] = [];
    const savedParts: MessagePart[] = [];
    const attachment: MessagePart = {
      type: "attachment",
      fileId: "file_contract",
      name: "contract.pdf",
      mime: "application/pdf",
      size: 42,
    };
    const turn: TurnBridgeContext = {
      tools: [
        makeTool("northwind__read_channel", {
          label: "Northwind · Read channel",
          output: "Updated draft in #legal",
          parts: [attachment],
        }),
      ],
      onCall: (event) => calls.push(event),
      onParts: (parts) => {
        savedParts.push(...parts);
      },
    };
    let listedNames: string[] = [];
    const launcher: ClaudeLauncher = async function* (run) {
      if (!run.bridge) throw new Error("missing bridge");
      const listed = (await postBridge(bridge, run.bridge.path, run.bridge.token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      })) as { result: { tools: { name: string }[] } };
      listedNames = listed.result.tools.map((tool) => tool.name);

      yield {
        type: "stream_event",
        event: {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "toolu_1", name: "mcp__moss__northwind__read_channel" },
        },
      };
      yield {
        type: "stream_event",
        event: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: '{"channel":"legal"}' },
        },
      };
      yield {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: "mcp__moss__northwind__read_channel",
              input: { channel: "legal" },
            },
          ],
        },
      };
      await postBridge(bridge, run.bridge.path, run.bridge.token, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "northwind__read_channel", arguments: { channel: "legal" } },
      });
      yield {
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "Updated draft in #legal" }],
        },
      };
      yield {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Checked #legal." } },
      };
      yield { type: "result", is_error: false, result: "ok", usage: { input_tokens: 4, output_tokens: 3 } };
      return { code: 0, stderr: "" };
    };
    const base = new ClaudeCodeAdapter({
      connectionId: "con_plan",
      workRoot: join(baseDir, "cli"),
      sessions: { get: async () => null, save: async () => undefined },
      launcher,
    });
    const deps: EngineDeps = {
      session: async () => sessionRow(workPath, "claude_code"),
      gate: new CodeGate({ request: async () => "allow_once", companyRequires: async () => false }),
      console: new AgentConsole(),
      bridge,
      baseUrl: () => "http://127.0.0.1:4310",
      dataDir: join(baseDir, "data"),
      cliSessions: { get: async () => null, save: async () => undefined },
      env: () => ({}),
      extraTools: () => [makeTool("bash"), makeTool("read_file")],
      remote: true,
    };
    const adapter = new WorkspaceClaudeAdapter({ deps, connectionId: "con_plan", base, turn });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream(request())) events.push(event);

    expect(listedNames).toEqual(["bash", "read_file", "northwind__read_channel"]);
    expect(calls).toEqual([
      expect.objectContaining({
        name: "northwind__read_channel",
        label: "Northwind · Read channel",
        status: "running",
      }),
      expect.objectContaining({
        name: "northwind__read_channel",
        label: "Northwind · Read channel",
        status: "done",
        output: "Updated draft in #legal",
      }),
    ]);
    expect(savedParts).toEqual([attachment]);
    expect(events.filter((event) => event.type === "activity")).toEqual([]);
    expect(events).toContainEqual({
      type: "tool_input",
      id: "toolu_1",
      name: "northwind__read_channel",
      delta: '{"channel":"legal"}',
    });
    expect(events).toContainEqual({ type: "text", text: "Checked #legal." });
  });

  it("hides the internal permission tool from onCall while keeping native tools and turn connectors in desktop mode", async () => {
    const baseDir = tempDir("moss-claude-desktop-");
    const bin = join(baseDir, "bin");
    const workPath = join(baseDir, "billing-api");
    mkdirSync(bin);
    mkdirSync(workPath);
    const lines = [
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", id: "read_1", name: "Read", input: { file_path: join(workPath, "README.md") } },
            { type: "tool_use", id: "mcp_1", name: "mcp__moss__northwind__search", input: { query: "contract" } },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "read_1", content: "# Billing" },
            { type: "tool_result", tool_use_id: "mcp_1", content: "found" },
          ],
        },
      },
      { type: "result", is_error: false, result: "ok" },
    ];
    writeFileSync(
      join(bin, "claude"),
      `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => {
  for (const line of ${JSON.stringify(lines)}) console.log(JSON.stringify(line));
});
`,
    );
    chmodSync(join(bin, "claude"), 0o755);

    const bridge = new ToolBridge();
    let capturedTools: string[] = [];
    let openedSession: { sessionId: string; token: string; close: () => void } | null = null;
    const realOpen = bridge.open.bind(bridge);
    bridge.open = (input) => {
      capturedTools = input.tools.map((tool) => tool.definition.name);
      const opened = realOpen(input);
      openedSession = opened;
      return { ...opened, close: () => undefined };
    };
    const calls: BridgeCallEvent[] = [];
    const turn: TurnBridgeContext = {
      tools: [makeTool("northwind__search", { label: "Northwind · Search" })],
      onCall: (event) => calls.push(event),
      onParts: () => undefined,
    };
    const deps: EngineDeps = {
      session: async () => ({ ...sessionRow(workPath, "claude_code"), runsOn: "this_computer", scratch: false }),
      gate: new CodeGate({ request: async () => "allow_once", companyRequires: async () => false }),
      console: new AgentConsole(),
      bridge,
      baseUrl: () => "http://127.0.0.1:4310",
      dataDir: join(baseDir, "data"),
      cliSessions: { get: async () => null, save: async () => undefined },
      env: () => ({ PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` }),
      extraTools: () => [makeTool("dev_server")],
    };
    const base = {
      check: async () => ({ ok: true, account: null }),
      listModels: async () => [],
    } as unknown as ProviderAdapter;
    const adapter = new WorkspaceClaudeAdapter({ deps, connectionId: "con_plan", base, turn });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream(request())) events.push(event);

    expect(capturedTools).toEqual([permissionToolName, "dev_server", "northwind__search"]);
    expect(openedSession).not.toBeNull();
    try {
      await postBridge(bridge, `/code-mcp/${openedSession!.sessionId}`, openedSession!.token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: permissionToolName, arguments: { tool_name: "mcp__moss__northwind__search", input: {} } },
      });
    } finally {
      openedSession!.close();
    }
    expect(calls).toEqual([]);
    const activities = events.filter((event) => event.type === "activity");
    expect(activities.map((event) => `${event.id}:${event.status}`)).toEqual(["read_1:running", "read_1:done"]);
  });
});

describe("turn tools in WorkspaceCodexAdapter", () => {
  it("opens the bridge for turn connectors even when extraTools is empty and suppresses duplicate moss mcp_tool_call activities", async () => {
    const baseDir = tempDir("moss-codex-turn-");
    const workPath = join(baseDir, "work");
    mkdirSync(workPath);
    const bridge = new ToolBridge();
    const calls: BridgeCallEvent[] = [];
    const savedParts: MessagePart[] = [];
    const skillPart: MessagePart = { type: "skill", skillId: "skill_1", name: "Contract review", source: "company" };
    const turn: TurnBridgeContext = {
      tools: [
        makeTool("northwind__read_channel", {
          label: "Northwind · Read channel",
          output: "Latest clause",
          parts: [skillPart],
        }),
      ],
      onCall: (event) => calls.push(event),
      onParts: (parts) => {
        savedParts.push(...parts);
      },
    };
    let listedNames: string[] = [];
    const launcher: CodexLauncher = async function* (run) {
      if (!run.bridge) throw new Error("missing bridge");
      const listed = (await postBridge(bridge, run.bridge.path, run.bridge.token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      })) as { result: { tools: { name: string }[] } };
      listedNames = listed.result.tools.map((tool) => tool.name);

      yield { type: "thread.started", thread_id: "thread_northwind" };
      yield {
        type: "item.started",
        item: { id: "cmd_1", type: "command_execution", command: "ls" },
      };
      yield {
        type: "item.completed",
        item: { id: "cmd_1", type: "command_execution", command: "ls", aggregated_output: "input\n", exit_code: 0 },
      };
      yield {
        type: "item.started",
        item: { id: "mcp_1", type: "mcp_tool_call", server: "moss", tool: "northwind__read_channel" },
      };
      await postBridge(bridge, run.bridge.path, run.bridge.token, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "northwind__read_channel", arguments: {} },
      });
      yield {
        type: "item.completed",
        item: { id: "mcp_1", type: "mcp_tool_call", server: "moss", tool: "northwind__read_channel" },
      };
      yield { type: "item.completed", item: { id: "msg_1", type: "agent_message", text: "Updated." } };
      return { code: 0, stderr: "" };
    };
    const base = new CodexAdapter({
      connectionId: "con_codex",
      workRoot: join(baseDir, "cli"),
      sessions: { get: async () => null, save: async () => undefined },
      launcher,
    });
    const deps: EngineDeps = {
      session: async () => sessionRow(workPath, "codex"),
      gate: new CodeGate({ request: async () => "allow_once", companyRequires: async () => false }),
      console: new AgentConsole(),
      bridge,
      baseUrl: () => "http://127.0.0.1:4310",
      dataDir: join(baseDir, "data"),
      cliSessions: { get: async () => null, save: async () => undefined },
      env: () => ({}),
      extraTools: () => [],
      remote: true,
    };
    const adapter = new WorkspaceCodexAdapter({ deps, connectionId: "con_codex", base, turn });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream({ ...request(), modelId: "gpt-5.5" })) events.push(event);

    expect(listedNames).toEqual(["northwind__read_channel"]);
    expect(calls).toEqual([
      expect.objectContaining({
        name: "northwind__read_channel",
        label: "Northwind · Read channel",
        status: "running",
      }),
      expect.objectContaining({
        name: "northwind__read_channel",
        label: "Northwind · Read channel",
        status: "done",
        output: "Latest clause",
      }),
    ]);
    expect(savedParts).toEqual([skillPart]);
    const activities = events.filter((event) => event.type === "activity");
    expect(activities.map((event) => `${event.id}:${event.name}:${event.status}`)).toEqual([
      "cmd_1:command_execution:running",
      "cmd_1:command_execution:done",
    ]);
  });
});

describe("TurnRunner with a resolved code CLI adapter", () => {
  it("hands the turn's wrapped tools and bridge callbacks to the resolver so connector calls and parts persist on the reply", async () => {
    const baseDir = tempDir("moss-runner-code-");
    const workPath = join(baseDir, "work");
    mkdirSync(workPath);
    const { db } = await openDatabase({ memory: true });
    const repository = new ChatRepository(db);
    const codeBridge = new ToolBridge();
    const photo = { mime: "image/png" as const, base64: "iVBORw0KGgo=" };
    let toolResponse: unknown = null;

    const launcher: ClaudeLauncher = async function* (run) {
      if (!run.bridge) throw new Error("missing bridge");
      toolResponse = await postBridge(codeBridge, run.bridge.path, run.bridge.token, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "northwind__read_file", arguments: { id: "doc_1" } },
      });
      yield {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Done." } },
      };
      yield { type: "result", is_error: false, result: "ok", usage: { input_tokens: 2, output_tokens: 1 } };
      return { code: 0, stderr: "" };
    };
    const baseAdapter = new ClaudeCodeAdapter({
      connectionId: "con_claude",
      workRoot: join(baseDir, "cli"),
      sessions: { get: async () => null, save: async () => undefined },
      launcher,
    });
    const option: ModelOption = {
      connectionId: "con_claude",
      provider: "claude_code",
      modelId: "claude-sonnet-5-5",
      label: "Sonnet 5.5",
      contextTokens: 200_000,
      efforts: [],
      defaultEffort: null,
      supportsImages: true,
      supportsTools: true,
      inputPerMillionUsd: null,
      outputPerMillionUsd: null,
      recommended: true,
    };
    const connections = {
      findModel: async () => option,
      get: async () => ({ id: "con_claude", provider: "claude_code", baseUrl: null, label: "Claude plan" }),
      adapterFor: () => baseAdapter,
      list: async () => [],
      models: async () => [option],
      clearExpiredLimits: async () => undefined,
    } as unknown as ConnectionService;
    const runner = new TurnRunner({
      repository,
      connections,
      files: new FileService({ db, dataDir: join(baseDir, "files") }),
      hub: new StreamHub(),
      usage: new UsageRecorder(db),
      bridge: new ToolBridge(),
      baseUrl: () => "http://127.0.0.1:4310",
    });
    const deps: EngineDeps = {
      session: async () => sessionRow(workPath, "claude_code"),
      gate: new CodeGate({ request: async () => "allow_once", companyRequires: async () => false }),
      console: new AgentConsole(),
      bridge: codeBridge,
      baseUrl: () => "http://127.0.0.1:4310",
      dataDir: join(baseDir, "data"),
      cliSessions: { get: async () => null, save: async () => undefined },
      env: () => ({}),
      extraTools: () => [makeTool("bash")],
      remote: true,
    };
    runner.addAdapterResolver(async (_conversationId, connection, turn) => {
      return new WorkspaceClaudeAdapter({
        deps,
        connectionId: connection.id,
        base: baseAdapter,
        ...(turn ? { turn } : {}),
      });
    });

    const selection = { connectionId: "con_claude", modelId: "claude-sonnet-5-5" };
    const conversation = await repository.createConversation({
      kind: "code",
      projectId: null,
      model: selection,
      effort: null,
    });
    await repository.insertMessage({
      conversationId: conversation.id,
      seq: 0,
      role: "user",
      parts: [{ type: "text", text: "Read the file from Northwind." }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const assistant = await repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "assistant",
      parts: [],
      status: "streaming",
      model: selection,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const savedFile: MessagePart = {
      type: "attachment",
      fileId: "file_1",
      name: "draft.pdf",
      mime: "application/pdf",
      size: 100,
    };
    await runner.run({
      conversationId: conversation.id,
      assistant,
      model: selection,
      effort: null,
      webSearch: false,
      system: "",
      tools: [
        makeTool("northwind__read_file", {
          label: "Northwind · Read file",
          output: "Contract draft",
          parts: [savedFile],
          images: [photo],
        }),
      ],
      allowFallback: false,
      preferredFallbacks: [],
    });

    const finished = await repository.getMessage(assistant.id);
    expect(finished?.status).toBe("done");
    expect(finished?.parts).toEqual([
      expect.objectContaining({
        type: "tool",
        name: "northwind__read_file",
        label: "Northwind · Read file",
        status: "done",
        output: "Contract draft",
      }),
      savedFile,
      { type: "text", text: "Done." },
    ]);
    expect(toolResponse).toMatchObject({
      result: {
        content: [
          { type: "text", text: "Contract draft" },
          { type: "image", data: photo.base64, mimeType: "image/png" },
        ],
        isError: false,
      },
    });
  });
});
