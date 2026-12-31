import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ModelOption, StreamEvent } from "@polen/shared";
import type { ConnectionService } from "../connections/service.ts";
import { openDatabase } from "../db/client.ts";
import { FileService } from "../files/service.ts";
import {
  ProviderError,
  type ProviderAdapter,
  type ProviderEvent,
  type ProviderRound,
  type ProviderTurn,
} from "../providers/types.ts";
import { ToolBridge } from "../tools/bridge.ts";
import { UsageRecorder } from "../usage/recorder.ts";
import { ChatRepository } from "./repository.ts";
import { StreamHub } from "./stream-hub.ts";
import { compactionRequest } from "./compaction.ts";
import { TurnRunner, failureCause, type EndedTurn, type ToolHandler } from "./turn-runner.ts";
import { showLiveViewTool } from "../areas/work/live-views/tool.ts";

const option: ModelOption = {
  connectionId: "con_test",
  provider: "custom",
  modelId: "test-small",
  label: "Test small",
  contextTokens: null,
  inputPerMillionUsd: null,
  outputPerMillionUsd: null,
  efforts: [],
  defaultEffort: null,
  supportsImages: false,
  supportsTools: true,
  recommended: true,
};

const greeting: ProviderEvent[] = [
  { type: "text", text: "Hello" },
  { type: "stop", reason: "end" },
];

async function setup(
  failWith?: Error,
  script: {
    rounds?: ProviderEvent[][];
    tools?: ToolHandler[];
    supportsImages?: boolean;
    contextTokens?: number;
    history?: { role: "user" | "assistant"; text: string }[];
    failFirstWith?: Error;
  } = {},
) {
  const { db } = await openDatabase({ memory: true });
  const calls = { stream: 0, pending: [] as ProviderRound[][], tools: [] as string[][], turns: [] as ProviderTurn[][] };
  const hub = new StreamHub();
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    async *stream(request): AsyncGenerator<ProviderEvent> {
      calls.stream += 1;
      calls.pending.push(structuredClone(request.pendingRounds));
      calls.tools.push(request.tools.map((tool) => tool.name));
      calls.turns.push(structuredClone(request.turns));
      if (failWith) throw failWith;
      if (script.failFirstWith && calls.stream === 1) throw script.failFirstWith;
      for (const event of script.rounds?.[calls.stream - 1] ?? greeting) {
        if (event.type === "tool_call") await new Promise((resolve) => setTimeout(resolve, 20));
        yield event;
      }
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  const connections = {
    findModel: async () => ({
      ...option,
      supportsImages: script.supportsImages ?? option.supportsImages,
      contextTokens: script.contextTokens ?? option.contextTokens,
    }),
    get: async () => ({ id: "con_test", provider: "custom", baseUrl: null, label: "Test key" }),
    adapterFor: () => adapter,
    list: async () => [],
    models: async () => [option],
    clearExpiredLimits: async () => undefined,
  } as unknown as ConnectionService;
  const repository = new ChatRepository(db);
  const runner = new TurnRunner({
    repository,
    connections,
    files: new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-runner-")) }),
    hub,
    usage: new UsageRecorder(db),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:0",
  });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: { connectionId: "con_test", modelId: "test-small" },
    effort: null,
  });
  const history = script.history ?? [];
  for (const [seq, message] of history.entries())
    await repository.insertMessage({
      conversationId: conversation.id,
      seq,
      role: message.role,
      parts: [{ type: "text", text: message.text }],
      status: "done",
      model: message.role === "assistant" ? { connectionId: "con_test", modelId: "test-small" } : null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
  const assistant = await repository.insertMessage({
    conversationId: conversation.id,
    seq: Math.max(1, history.length),
    role: "assistant",
    parts: [],
    status: "streaming",
    model: { connectionId: "con_test", modelId: "test-small" },
    modelLabel: null,
    connectionLabel: null,
    compareGroup: null,
  });
  const run = () =>
    runner.run({
      conversationId: conversation.id,
      assistant,
      model: { connectionId: "con_test", modelId: "test-small" },
      effort: null,
      webSearch: false,
      system: "",
      tools: script.tools ?? [],
      allowFallback: false,
      preferredFallbacks: [],
    });
  const events: StreamEvent[] = [];
  hub.subscribe(conversation.id, (event) => events.push(event));
  return { runner, repository, assistant, run, calls, events };
}

describe("TurnRunner errors", () => {
  it("says the computer was removed from the company, not that the AI could not be reached", async () => {
    const { repository, assistant, run } = await setup(new ProviderError("company_removed"));

    await run();

    const message = await repository.getMessage(assistant.id);
    expect(message?.status).toBe("error");
    expect(message?.errorCode).toBe("company_removed");
  });
});

async function withRefusedConnection(options: {
  autoChosen: boolean;
  beforeRefusal?: ProviderEvent[];
  tools?: ToolHandler[];
}) {
  const { db } = await openDatabase({ memory: true });
  const backup: ModelOption = { ...option, connectionId: "con_backup", modelId: "backup-model", label: "Backup" };
  const rows = [
    { id: "con_test", provider: "custom", baseUrl: null, label: "Plan", status: "ready" },
    { id: "con_backup", provider: "custom", baseUrl: null, label: "Key", status: "ready" },
  ];
  const used: string[] = [];
  const marked: { id: string; code: string }[] = [];
  const adapterOf = (id: string): ProviderAdapter => ({
    runsOwnTools: false,
    async *stream(): AsyncGenerator<ProviderEvent> {
      used.push(id);
      if (id === "con_test") {
        yield* options.beforeRefusal ?? [];
        throw new ProviderError("no_credit");
      }
      yield* greeting;
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  });
  const connections = {
    findModel: async (connectionId: string) => (connectionId === backup.connectionId ? backup : option),
    get: async (id: string) => rows.find((row) => row.id === id) ?? null,
    adapterFor: (row: { id: string }) => adapterOf(row.id),
    list: async () => rows,
    models: async () => [option, backup],
    clearExpiredLimits: async () => undefined,
    markError: async (id: string, code: string) => {
      marked.push({ id, code });
      const row = rows.find((item) => item.id === id);
      if (row) row.status = "error";
    },
  } as unknown as ConnectionService;
  const repository = new ChatRepository(db);
  const runner = new TurnRunner({
    repository,
    connections,
    files: new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-runner-")) }),
    hub: new StreamHub(),
    usage: new UsageRecorder(db),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:0",
  });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: { connectionId: "con_test", modelId: "test-small" },
    effort: null,
  });
  const assistant = await repository.insertMessage({
    conversationId: conversation.id,
    seq: 1,
    role: "assistant",
    parts: [],
    status: "streaming",
    model: { connectionId: "con_test", modelId: "test-small" },
    modelLabel: null,
    connectionLabel: null,
    compareGroup: null,
  });
  await runner.run({
    conversationId: conversation.id,
    assistant,
    model: { connectionId: "con_test", modelId: "test-small" },
    effort: null,
    webSearch: false,
    system: "",
    tools: options.tools ?? [],
    allowFallback: false,
    autoChosen: options.autoChosen,
    preferredFallbacks: [],
  });
  return { message: await repository.getMessage(assistant.id), used, marked };
}

describe("failureCause", () => {
  it("names the cause without repeating what an unknown error says", () => {
    const refused = Object.assign(new Error("spawn /home/person/claude E2BIG: Northwind contract"), { code: "E2BIG" });
    expect(failureCause(refused)).toBe("Error E2BIG");
    expect(failureCause(new TypeError("the person wrote this"))).toBe("TypeError");
    expect(failureCause(new ProviderError("unknown", { detail: "the CLI stopped without a result" }))).toBe(
      "unknown: the CLI stopped without a result",
    );
  });
});

describe("TurnRunner refused connection", () => {
  it("sets the refused connection aside and answers on the next one when Auto chose it", async () => {
    const { message, used, marked } = await withRefusedConnection({ autoChosen: true });

    expect(used).toEqual(["con_test", "con_backup"]);
    expect(marked).toEqual([{ id: "con_test", code: "no_credit" }]);
    expect(message?.status).toBe("done");
    expect(message?.parts).toContainEqual({
      type: "notice",
      code: "connection_switched",
      fromLabel: "Test small · Plan",
      toLabel: "Backup · Key",
      resetsAt: null,
    });
  });

  it("still answers on the next one when the first was refused while it wrote a file", async () => {
    const { message, used } = await withRefusedConnection({
      autoChosen: true,
      beforeRefusal: [{ type: "tool_input", id: "call_1", name: "create_document", delta: '{"title":"Plan' }],
      tools: [
        {
          definition: { name: "create_document", description: "Create a document.", inputSchema: {} },
          run: async () => ({ output: "Created.", isError: false }),
          preview: () => async () => null,
        },
      ],
    });

    expect(used).toEqual(["con_test", "con_backup"]);
    expect(message?.status).toBe("done");
    expect(message?.parts.flatMap((part) => (part.type === "tool" ? [part.status] : []))).toEqual(["error"]);
  });

  it("stops with a clear error when the person picked the connection and switching is off", async () => {
    const { message, used, marked } = await withRefusedConnection({ autoChosen: false });

    expect(used).toEqual(["con_test"]);
    expect(marked).toEqual([{ id: "con_test", code: "no_credit" }]);
    expect(message?.status).toBe("error");
    expect(message?.errorCode).toBe("no_credit");
  });
});

describe("TurnRunner end", () => {
  it("tells the listeners how the turn went: model calls, input tokens and tool parts", async () => {
    const lookup: ToolHandler = {
      definition: { name: "lookup", description: "Look something up", inputSchema: { type: "object" } },
      run: async () => ({ output: "found", isError: false }),
    };
    const { runner, run } = await setup(undefined, {
      tools: [lookup],
      rounds: [
        [
          { type: "tool_call", call: { id: "call_1", name: "lookup", input: {} } },
          { type: "usage", inputTokens: 1200, outputTokens: 30, costUsd: null },
          { type: "stop", reason: "tool_calls" },
        ],
        [
          { type: "text", text: "Done" },
          { type: "usage", inputTokens: 1500, outputTokens: 10, costUsd: null },
          { type: "stop", reason: "end" },
        ],
      ],
    });
    const ended: EndedTurn[] = [];
    runner.onTurnEnd(async (turn) => {
      ended.push(turn);
    });
    runner.onTurnEnd(async () => {
      throw new Error("listener failed");
    });

    await run();

    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ status: "done", modelCalls: 2, inputTokens: 2700 });
    expect(ended[0]?.parts.flatMap((part) => (part.type === "tool" ? [part.status] : []))).toEqual(["done"]);
    expect((ended[0]?.endedAt ?? 0) >= (ended[0]?.startedAt ?? 1)).toBe(true);
  });
});

describe("TurnRunner guards", () => {
  it("ends the turn with the guard's code before calling the model", async () => {
    const { runner, repository, assistant, run, calls } = await setup();
    runner.addGuard(async () => ({ block: "spend_limit" }));

    await run();

    const message = await repository.getMessage(assistant.id);
    expect(message?.status).toBe("error");
    expect(message?.errorCode).toBe("spend_limit");
    expect(calls.stream).toBe(0);
  });

  it("adds the guard's notice and still answers", async () => {
    const { runner, repository, assistant, run, calls } = await setup();
    runner.addGuard(async () => ({
      notice: { type: "notice", code: "spend_warning", fromLabel: "$8.00", toLabel: "$10.00", resetsAt: null },
    }));

    await run();

    const message = await repository.getMessage(assistant.id);
    expect(message?.status).toBe("done");
    expect(message?.parts.map((part) => part.type)).toEqual(["notice", "text"]);
    expect(calls.stream).toBe(1);
  });
});

describe("TurnRunner timing", () => {
  it("records when the answer finished, so the chat can say how long it worked", async () => {
    const { repository, assistant, run, events } = await setup();
    expect(assistant.finishedAt).toBeNull();

    await run();

    const message = await repository.getMessage(assistant.id);
    const finishedAt = Date.parse(message?.finishedAt ?? "");
    expect(finishedAt).toBeGreaterThanOrEqual(Date.parse(assistant.createdAt));
    const published = events.findLast((event) => event.type === "message");
    expect(published?.type === "message" ? published.message.finishedAt : null).toBe(message?.finishedAt);
  });
});

describe("TurnRunner live previews", () => {
  it("streams what a tool is writing and then names the version it saved", async () => {
    const tool: ToolHandler = {
      definition: { name: "create_document", description: "Create a document.", inputSchema: {} },
      run: async () => ({
        output: "Created.",
        isError: false,
        parts: [{ type: "artifact", artifactId: "art_plan", version: 1, title: "Plan", kind: "document" }],
      }),
      preview: () => async (input) => {
        const content = (input as { content?: unknown } | null)?.content;
        return typeof content === "string"
          ? {
              artifactId: null,
              kind: "document",
              title: "Plan",
              baseVersion: null,
              content,
              focus: null,
              activity: null,
            }
          : null;
      },
    };
    const { run, events } = await setup(undefined, {
      tools: [tool],
      rounds: [
        [
          { type: "tool_input", id: "call_1", name: "create_document", delta: '{"title":"Plan","content":"# Ship' },
          { type: "tool_input", id: "call_1", name: "create_document", delta: ' it"}' },
          { type: "tool_call", call: { id: "call_1", name: "create_document", input: { content: "# Ship it" } } },
          { type: "stop", reason: "tool_calls" },
        ],
        greeting,
      ],
    });

    await run();

    const steps = events.flatMap((event) =>
      event.type === "part" && event.part.type === "tool" ? [[event.index, event.part.status]] : [],
    );
    expect(steps).toEqual([
      [0, "running"],
      [0, "running"],
      [0, "done"],
    ]);
    expect(events.findIndex((event) => event.type === "part")).toBeLessThan(
      events.findIndex((event) => event.type === "artifact_preview"),
    );
    const previews = events.filter((event) => event.type === "artifact_preview");
    expect(previews.at(0)).toMatchObject({ toolCallId: "call_1", preview: { content: "# Ship it" }, result: null });
    expect(previews.at(-1)).toMatchObject({ preview: null, result: { artifactId: "art_plan", version: 1 } });
  });
});

describe("TurnRunner live views", () => {
  const viewInput = { title: "Northwind sales", html: "<h3>Northwind sales</h3>" };

  it("places a building view where the text stops and swaps in the finished view at the same place", async () => {
    const { run, events, repository, assistant } = await setup(undefined, {
      tools: [showLiveViewTool()],
      rounds: [
        [
          { type: "text", text: "Before." },
          { type: "tool_input", id: "call_1", name: "show_live_view", delta: '{"title":"Northwind sa' },
          { type: "tool_call", call: { id: "call_1", name: "show_live_view", input: viewInput } },
          { type: "stop", reason: "tool_calls" },
        ],
        [
          { type: "text", text: "After." },
          { type: "stop", reason: "end" },
        ],
      ],
    });

    await run();

    const shown = events.flatMap((event) =>
      event.type === "part" && event.part.type === "live_view" ? [{ index: event.index, part: event.part }] : [],
    );
    expect(shown.at(0)).toMatchObject({ index: 1, part: { status: "building", title: "Northwind sa" } });
    expect(shown.at(-1)).toMatchObject({ index: 1, part: { status: "ready", title: "Northwind sales" } });
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.parts.map((part) => (part.type === "live_view" ? part.status : part.type))).toEqual([
      "text",
      "ready",
      "text",
    ]);
  });

  it("leaves no view behind when the call fails", async () => {
    const { run, repository, assistant } = await setup(undefined, {
      tools: [showLiveViewTool()],
      rounds: [
        [
          { type: "text", text: "Before." },
          { type: "tool_input", id: "call_1", name: "show_live_view", delta: '{"title":"Northwind"' },
          { type: "tool_call", call: { id: "call_1", name: "show_live_view", input: { title: "Northwind" } } },
          { type: "stop", reason: "tool_calls" },
        ],
        [
          { type: "text", text: "It did not work." },
          { type: "stop", reason: "end" },
        ],
      ],
    });

    await run();

    const saved = await repository.getMessage(assistant.id);
    expect(saved?.parts.some((part) => part.type === "live_view")).toBe(false);
  });
});

describe("TurnRunner images from tools", () => {
  const photo = { mime: "image/jpeg", base64: "/9j/4AAQSkZJRgABAQ==" };
  const lookTwice: ProviderEvent[][] = [
    [
      { type: "tool_call", call: { id: "call_1", name: "drive_read", input: { itemId: "item_photo_001" } } },
      { type: "stop", reason: "tool_calls" },
    ],
    greeting,
  ];
  const driveRead: ToolHandler = {
    definition: { name: "drive_read", description: "Read a Drive item.", inputSchema: {} },
    run: async () => ({ output: "School visit", isError: false, images: [photo] }),
  };

  it("shows the image to a model that sees images in the same turn, and never stores its bytes", async () => {
    const { repository, assistant, run, calls } = await setup(undefined, {
      rounds: lookTwice,
      tools: [driveRead],
      supportsImages: true,
    });

    await run();

    expect(calls.pending[1]?.[0]?.toolResults).toEqual([
      { toolCallId: "call_1", output: "School visit", isError: false, images: [photo] },
    ]);
    const stored = (await repository.getMessage(assistant.id))?.rounds[0]?.toolResults[0];
    expect(stored).toEqual({
      toolCallId: "call_1",
      output: "School visit\n\n[The image from this result is no longer shown. Call the tool again to see it.]",
      isError: false,
    });
  });

  it("tells a model that cannot see images what it missed", async () => {
    const { run, calls } = await setup(undefined, { rounds: lookTwice, tools: [driveRead] });

    await run();

    expect(calls.pending[1]?.[0]?.toolResults).toEqual([
      {
        toolCallId: "call_1",
        output: "School visit\n\n[The tool returned an image, but this model cannot see images.]",
        isError: false,
      },
    ]);
  });
});

describe("TurnRunner step limit", () => {
  const step = (index: number, promptTokens?: number): ProviderEvent[] => [
    ...(promptTokens === undefined
      ? []
      : [{ type: "usage", inputTokens: promptTokens, outputTokens: 10, costUsd: null } as const]),
    { type: "tool_call", call: { id: `call_${index}`, name: "browse", input: { page: index } } },
    { type: "stop", reason: "tool_calls" },
  ];
  const browse: ToolHandler = {
    definition: { name: "browse", description: "Open a page.", inputSchema: {} },
    run: async () => ({ output: "Opened.", isError: false }),
  };
  const stepLimitNotice = { type: "notice", code: "step_limit", fromLabel: null, toLabel: null, resetsAt: null };

  it("keeps working through long tasks and adds no notice when the model finishes", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [browse],
      rounds: [...Array.from({ length: 30 }, (_, index) => step(index)), greeting],
    });

    await run();

    expect(calls.stream).toBe(31);
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.status).toBe("done");
    expect(saved?.parts.some((part) => part.type === "notice")).toBe(false);
  });

  it("summarizes the work so far when the context window is nearly full and keeps going", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [browse],
      contextTokens: 1_000,
      rounds: [
        step(0, 300),
        step(1, 850),
        [
          { type: "text", text: "Opened pages 0 and 1 of the portal. Next: page 2." },
          { type: "stop", reason: "end" },
        ],
        step(2, 200),
        greeting,
      ],
    });

    await run();

    expect(calls.stream).toBe(5);
    const summaryRequest = calls.turns[2] ?? [];
    expect(summaryRequest.at(-1)).toMatchObject({ role: "user", blocks: [{ type: "text", text: compactionRequest }] });
    expect(summaryRequest.at(-2)).toMatchObject({ role: "assistant" });
    expect(calls.turns[3]).toHaveLength(1);
    expect(JSON.stringify(calls.turns[3])).toContain("Opened pages 0 and 1 of the portal. Next: page 2.");
    expect(calls.pending[3]).toEqual([]);
    expect(calls.pending[4]?.map((round) => round.toolCalls[0]?.id)).toEqual(["call_2"]);
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.status).toBe("done");
    expect(saved?.parts.filter((part) => part.type === "compaction")).toEqual([
      { type: "compaction", status: "done", summary: "Opened pages 0 and 1 of the portal. Next: page 2.", round: 2 },
    ]);
    expect(saved?.parts.some((part) => part.type === "notice")).toBe(false);
  });

  it("pauses with a notice when the summary comes back empty", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [browse],
      contextTokens: 1_000,
      rounds: [step(0, 850), [{ type: "stop", reason: "end" }]],
    });

    await run();

    expect(calls.stream).toBe(2);
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.parts.find((part) => part.type === "compaction")).toMatchObject({ status: "failed" });
    expect(saved?.parts.at(-1)).toEqual({ ...stepLimitNotice, code: "context_full" });
  });

  it("pauses with a notice at the safety cap of tool rounds", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [browse],
      rounds: Array.from({ length: 210 }, (_, index) => step(index)),
    });

    await run();

    expect(calls.stream).toBe(200);
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.parts.at(-1)).toEqual(stepLimitNotice);
  }, 30_000);
});

describe("TurnRunner context size", () => {
  const reader = (output: string): ToolHandler => ({
    definition: { name: "read", description: "Read a source.", inputSchema: {} },
    run: async () => ({ output, isError: false }),
  });
  const readStep = (promptTokens: number): ProviderEvent[] => [
    { type: "usage", inputTokens: promptTokens, outputTokens: 10, costUsd: null },
    { type: "tool_call", call: { id: "call_read", name: "read", input: {} } },
    { type: "stop", reason: "tool_calls" },
  ];
  const summary: ProviderEvent[] = [
    { type: "text", text: "The person asked for the report. It was read." },
    { type: "stop", reason: "end" },
  ];
  const compactionParts = async (repository: ChatRepository, id: string) =>
    (await repository.getMessage(id))?.parts.filter((part) => part.type === "compaction") ?? [];

  it("summarizes at the fixed budget even when the model's window is much larger", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [reader("Read.")],
      contextTokens: 1_000_000,
      rounds: [readStep(160_000), summary, greeting],
    });

    await run();

    expect(calls.stream).toBe(3);
    expect(await compactionParts(repository, assistant.id)).toMatchObject([{ status: "done", round: 1 }]);
  });

  it("counts the tool result that just came back before sending it", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [reader("r".repeat(2_000))],
      contextTokens: 1_000,
      rounds: [readStep(500), summary, greeting],
    });

    await run();

    expect(calls.stream).toBe(3);
    expect(await compactionParts(repository, assistant.id)).toMatchObject([{ status: "done" }]);
  });

  it("cuts a very large tool result before the model reads it", async () => {
    const { run, calls } = await setup(undefined, {
      tools: [reader("r".repeat(200_000))],
      rounds: [readStep(100), greeting],
    });

    await run();

    const output = calls.pending[1]?.[0]?.toolResults[0]?.output ?? "";
    expect(output.length).toBeLessThan(61_000);
    expect(output).toContain("Output cut");
  });

  it("summarizes a history that is already too long before the first call, and keeps the new message as written", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      contextTokens: 1_000,
      history: [
        { role: "user", text: "a".repeat(4_000) },
        { role: "assistant", text: "Done." },
        { role: "user", text: "Now the next part." },
      ],
      rounds: [summary, greeting],
    });

    await run();

    expect(calls.stream).toBe(2);
    const request = calls.turns[0]?.at(-1);
    expect(request).toMatchObject({ role: "user" });
    expect(JSON.stringify(request)).toContain("Now the next part.");
    expect(JSON.stringify(request)).toContain(JSON.stringify(compactionRequest).slice(1, 40));
    expect(calls.turns[1]).toHaveLength(1);
    expect(JSON.stringify(calls.turns[1])).toContain("The person asked for the report. It was read.");
    expect(JSON.stringify(calls.turns[1])).toContain("Now the next part.");
    expect(await compactionParts(repository, assistant.id)).toMatchObject([{ status: "done", round: 0 }]);
    expect((await repository.getMessage(assistant.id))?.status).toBe("done");
  });

  it("summarizes and tries again once when the provider says the request is too large", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      failFirstWith: new ProviderError("too_large"),
      history: [
        { role: "user", text: "Read the report." },
        { role: "assistant", text: "Read." },
        { role: "user", text: "Now the next part." },
      ],
      rounds: [[], summary, greeting],
    });

    await run();

    expect(calls.stream).toBe(3);
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.status).toBe("done");
    expect(saved?.parts.filter((part) => part.type === "compaction")).toMatchObject([{ status: "done" }]);
  });

  it("keeps the too-large error when the new message alone is the problem", async () => {
    const { run, repository, assistant, calls } = await setup(undefined, {
      failFirstWith: new ProviderError("too_large"),
      history: [{ role: "user", text: "A very long paste." }],
    });

    await run();

    expect(calls.stream).toBe(1);
    const saved = await repository.getMessage(assistant.id);
    expect(saved?.status).toBe("error");
    expect(saved?.errorCode).toBe("too_large");
  });
});

describe("TurnRunner tools added during a turn", () => {
  it("offers a tool that another tool added and runs it in the next round", async () => {
    const seen: string[] = [];
    const ranTickets: unknown[] = [];
    const tickets: ToolHandler = {
      definition: { name: "tickets__list", description: "List tickets.", inputSchema: {} },
      run: async (input) => {
        ranTickets.push(input);
        return { output: "3 open tickets", isError: false };
      },
    };
    const connect: ToolHandler = {
      definition: { name: "connect_app", description: "Connect an app.", inputSchema: {} },
      run: async () => ({ output: "Connected.", isError: false, addTools: [tickets] }),
    };
    const { run, repository, assistant } = await setup(undefined, {
      tools: [connect],
      rounds: [
        [
          { type: "tool_call", call: { id: "call_1", name: "connect_app", input: { app: "tickets" } } },
          { type: "stop", reason: "tool_calls" },
        ],
        [
          { type: "tool_call", call: { id: "call_2", name: "tickets__list", input: { team: "Billing" } } },
          { type: "stop", reason: "tool_calls" },
        ],
        greeting,
      ],
    });

    await run();

    expect(ranTickets).toEqual([{ team: "Billing" }]);
    const saved = await repository.getMessage(assistant.id);
    for (const part of saved?.parts ?? []) if (part.type === "tool") seen.push(`${part.name}:${part.status}`);
    expect(seen).toEqual(["connect_app:done", "tickets__list:done"]);
  });

  it("reaches a connector tool through call_tool and saves it under its real name", async () => {
    const ran: unknown[] = [];
    const search: ToolHandler = {
      definition: { name: "mail__search", description: "Search mail.", inputSchema: {} },
      label: "Mail · Search",
      gated: true,
      run: async (input) => {
        ran.push(input);
        return { output: "2 threads", isError: false };
      },
    };
    const { run, repository, assistant, calls } = await setup(undefined, {
      tools: [search],
      rounds: [
        [
          { type: "tool_call", call: { id: "call_1", name: "describe_tools", input: { names: ["mail__search"] } } },
          { type: "stop", reason: "tool_calls" },
        ],
        [
          {
            type: "tool_call",
            call: { id: "call_2", name: "call_tool", input: { name: "mail__search", arguments: { query: "invoice" } } },
          },
          { type: "stop", reason: "tool_calls" },
        ],
        greeting,
      ],
    });

    await run();

    expect(calls.tools[0]).toEqual(["describe_tools", "call_tool"]);
    expect(ran).toEqual([{ query: "invoice" }]);
    const saved = await repository.getMessage(assistant.id);
    const tools = (saved?.parts ?? []).flatMap((part) =>
      part.type === "tool" ? [`${part.name}:${part.label ?? ""}:${JSON.stringify(part.input)}:${part.status}`] : [],
    );
    expect(tools).toEqual(['mail__search:Mail · Search:{"query":"invoice"}:done']);
  });

  it("lets an added tool take the place of a hidden tool with the same name", async () => {
    const ran: string[] = [];
    const definition = { name: "tickets__list", description: "List tickets.", inputSchema: {} };
    const hidden: ToolHandler = {
      definition,
      deferred: true,
      run: async () => {
        ran.push("hidden");
        return { output: "Open the app first.", isError: true };
      },
    };
    const shown: ToolHandler = {
      definition,
      run: async () => {
        ran.push("shown");
        return { output: "3 open tickets", isError: false };
      },
    };
    const connect: ToolHandler = {
      definition: { name: "connect_app", description: "Connect an app.", inputSchema: {} },
      run: async () => ({ output: "Connected.", isError: false, addTools: [shown] }),
    };
    const { run, calls } = await setup(undefined, {
      tools: [connect, hidden],
      rounds: [
        [
          { type: "tool_call", call: { id: "call_1", name: "connect_app", input: {} } },
          { type: "stop", reason: "tool_calls" },
        ],
        [
          { type: "tool_call", call: { id: "call_2", name: "tickets__list", input: {} } },
          { type: "stop", reason: "tool_calls" },
        ],
        greeting,
      ],
    });

    await run();

    expect(ran).toEqual(["shown"]);
    expect(calls.tools[0]).toEqual(["connect_app"]);
    expect(calls.tools[1]).toEqual(["connect_app", "tickets__list"]);
  });
});

async function designSetup(modelId: string) {
  const { db } = await openDatabase({ memory: true });
  let round = 0;
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    async *stream(): AsyncGenerator<ProviderEvent> {
      round += 1;
      if (round <= 2) {
        yield { type: "tool_call", call: { id: `call_${round}`, name: "create_deck", input: {} } };
        yield { type: "stop", reason: "tool_calls" };
        return;
      }
      yield { type: "text", text: "Done" };
      yield { type: "stop", reason: "end" };
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  const small = { ...option, modelId, label: "Haiku 5.5", recommended: false };
  const strong = { ...option, modelId: "claude-sonnet-5-5", label: "Sonnet 5.5", recommended: true };
  const connections = {
    findModel: async () => small,
    get: async () => ({ id: "con_test", provider: "custom", baseUrl: null, label: "Test key" }),
    adapterFor: () => adapter,
    list: async () => [],
    models: async () => [small, strong],
    clearExpiredLimits: async () => undefined,
  } as unknown as ConnectionService;
  const repository = new ChatRepository(db);
  const runner = new TurnRunner({
    repository,
    connections,
    files: new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-runner-")) }),
    hub: new StreamHub(),
    usage: new UsageRecorder(db),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:0",
  });
  const selection = { connectionId: "con_test", modelId };
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: selection,
    effort: null,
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
  await runner.run({
    conversationId: conversation.id,
    assistant,
    model: selection,
    effort: null,
    webSearch: false,
    system: "",
    tools: [
      {
        definition: { name: "create_deck", description: "Make slides", inputSchema: {} },
        run: async () => ({ output: "Created.", isError: false, design: true }),
      },
    ],
    allowFallback: false,
    preferredFallbacks: [],
  });
  const message = await repository.getMessage(assistant.id);
  return message?.parts.filter((part) => part.type === "notice") ?? [];
}

describe("TurnRunner design model", () => {
  it("suggests a stronger model once when a small model designs slides", async () => {
    expect(await designSetup("claude-haiku-5-5")).toEqual([
      { type: "notice", code: "design_model", fromLabel: "Haiku 5.5", toLabel: "Sonnet 5.5", resetsAt: null },
    ]);
  });

  it("says nothing when the model is not a small one", async () => {
    expect(await designSetup("claude-opus-5-5")).toEqual([]);
  });
});

describe("TurnRunner skill parts", () => {
  it("keeps one skill part per skill in a reply, however many tools name it", async () => {
    const brand = {
      type: "skill" as const,
      skillId: "skl_brand_kit_01",
      name: "northwind-brand",
      source: "company" as const,
    };
    const read: ToolHandler = {
      definition: { name: "read_skill_file", description: "Read a skill file.", inputSchema: {} },
      run: async () => ({ output: "ok", isError: false, parts: [brand] }),
    };
    const { run, repository, assistant } = await setup(undefined, {
      tools: [read],
      rounds: [
        [
          { type: "tool_call", call: { id: "call_1", name: "read_skill_file", input: { path: "tokens.css" } } },
          { type: "tool_call", call: { id: "call_2", name: "read_skill_file", input: { path: "logo.png" } } },
          { type: "stop", reason: "tool_calls" },
        ],
        greeting,
      ],
    });

    await run();

    const saved = await repository.getMessage(assistant.id);
    expect(saved?.parts.filter((part) => part.type === "skill")).toEqual([brand]);
  });
});

describe("TurnRunner output filters", () => {
  const value = "nw_live_7f3a9c21e5b84d06";
  const printsEnv: ToolHandler = {
    definition: { name: "bash", description: "Run a command.", inputSchema: {} },
    run: async () => ({ output: `NORTHWIND_CRM_KEY=${value}\nAPP_NAME=northwind-crm`, isError: false }),
  };
  const failsWithValue: ToolHandler = {
    definition: { name: "crm_call", description: "Call the CRM.", inputSchema: {} },
    run: async () => {
      throw new Error(`401 for token ${value}`);
    },
  };
  const hideValue = (text: string) => ({
    text: text.split(value).join("[hidden secret NORTHWIND_CRM_KEY]"),
    hidden: text.split(value).length - 1,
  });

  it("hides a filtered value from what the model reads and from the saved message", async () => {
    const { runner, run, calls, repository, assistant } = await setup(undefined, {
      tools: [printsEnv, failsWithValue],
      rounds: [
        [
          { type: "tool_call", call: { id: "call_1", name: "bash", input: { command: "env" } } },
          { type: "tool_call", call: { id: "call_2", name: "crm_call", input: {} } },
          { type: "stop", reason: "tool_calls" },
        ],
        greeting,
      ],
    });
    runner.addOutputFilter(hideValue);

    await run();

    expect(JSON.stringify(calls.pending[1])).not.toContain(value);
    expect(calls.pending[1]?.[0]?.toolResults[0]?.output).toBe(
      "NORTHWIND_CRM_KEY=[hidden secret NORTHWIND_CRM_KEY]\nAPP_NAME=northwind-crm",
    );
    expect(calls.pending[1]?.[0]?.toolResults[1]?.output).toBe("401 for token [hidden secret NORTHWIND_CRM_KEY]");
    expect(JSON.stringify(await repository.getMessage(assistant.id))).not.toContain(value);
  });
});
