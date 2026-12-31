import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { describe, expect, it } from "vitest";
import {
  OpenAiCompatibleAdapter,
  ReasoningDetails,
  googleThoughtSignature,
  listedAsChat,
  lowestPerMillionUsd,
  pushRounds,
  skipThoughtSignature,
  callBoundary,
  toChatMessages,
} from "./openai-compatible.ts";
import type { ProviderEvent, ProviderRequest } from "./types.ts";

describe("prices listed by a gateway", () => {
  it("reads OpenRouter's per-token prices as dollars per million", () => {
    expect(lowestPerMillionUsd("0.000003", undefined)).toBeCloseTo(3);
    expect(lowestPerMillionUsd("0", undefined)).toBe(0);
  });

  it("takes the AI Gateway price at its lowest tier", () => {
    expect(lowestPerMillionUsd("0.0000001", [{ cost: "0.0000001" }, { cost: "0.0000005" }])).toBeCloseTo(0.1);
  });

  it("has no price when the list gives none or a negative one", () => {
    expect(lowestPerMillionUsd(undefined, undefined)).toBeNull();
    expect(lowestPerMillionUsd("-1", undefined)).toBeNull();
  });

  it("keeps only language models when the gateway says the type", () => {
    expect(listedAsChat({})).toBe(true);
    expect(listedAsChat({ type: "language" })).toBe(true);
    expect(listedAsChat({ type: "embedding" })).toBe(false);
    expect(listedAsChat({ type: "image" })).toBe(false);
  });
});

describe("tool results sent to OpenAI-compatible models", () => {
  it("answers each call with text, then shows the images in one user message after the results", () => {
    const photo = { mime: "image/jpeg", base64: "/9j/4AAQSkZJRgABAQ==" };
    const messages: ChatCompletionMessageParam[] = [];
    pushRounds(messages, [
      {
        text: "",
        toolCalls: [
          { id: "call_1", name: "drive_read", input: { itemId: "item_photo_001" } },
          { id: "call_2", name: "drive_read", input: { itemId: "item_policy_01" } },
        ],
        toolResults: [
          { toolCallId: "call_1", output: "School visit", isError: false, images: [photo] },
          { toolCallId: "call_2", output: "Discount policy", isError: false },
        ],
        native: null,
      },
    ]);
    expect(messages.slice(1)).toEqual([
      { role: "tool", tool_call_id: "call_1", content: "School visit" },
      { role: "tool", tool_call_id: "call_2", content: "Discount policy" },
      {
        role: "user",
        content: [
          { type: "text", text: "Images returned by tool call call_1:" },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${photo.base64}` } },
        ],
      },
    ]);
  });
});

describe("thinking a gateway streams back", () => {
  it("joins the streamed pieces of each reasoning block and keeps its signature", () => {
    const details = new ReasoningDetails();
    details.add([{ type: "reasoning.text", text: "Compare the ", index: 0, format: "anthropic-claude-v1" }]);
    details.add([{ type: "reasoning.text", text: "two plans.", index: 0 }]);
    details.add([{ type: "reasoning.text", signature: "sig_northwind", index: 0 }]);
    details.add("not a list");
    expect(details.list()).toEqual([
      {
        type: "reasoning.text",
        text: "Compare the two plans.",
        index: 0,
        format: "anthropic-claude-v1",
        signature: "sig_northwind",
      },
    ]);
  });

  it("sends the thinking back only to the model that wrote it", () => {
    const round = {
      text: "",
      toolCalls: [{ id: "call_1", name: "drive_read", input: { itemId: "item_plan_001" } }],
      toolResults: [{ toolCallId: "call_1", output: "Plan", isError: false }],
      native: {
        provider: "custom" as const,
        modelId: "anthropic/claude-haiku-5.5",
        content: {
          text: "",
          calls: [],
          reasoningDetails: [{ type: "reasoning.text", text: "Read the plan.", index: 0 }],
        },
      },
    };
    const same: ChatCompletionMessageParam[] = [];
    pushRounds(same, [round], { provider: "custom", modelId: "anthropic/claude-haiku-5.5" });
    expect(same[0]).toMatchObject({
      role: "assistant",
      reasoning_details: [{ type: "reasoning.text", text: "Read the plan." }],
    });
    const other: ChatCompletionMessageParam[] = [];
    pushRounds(other, [round], { provider: "custom", modelId: "openai/gpt-5.5" });
    expect(other[0]).not.toHaveProperty("reasoning_details");
  });
});

describe("thought signatures Gemini asks back with each tool call", () => {
  const signedRound = (modelId: string) => ({
    text: "",
    toolCalls: [
      { id: "call_1", name: "search_emails", input: { query: "Northwind" } },
      { id: "call_2", name: "list_events", input: {} },
    ],
    toolResults: [
      { toolCallId: "call_1", output: "No e-mails", isError: false },
      { toolCallId: "call_2", output: "No events", isError: false },
    ],
    native: {
      provider: "google" as const,
      modelId,
      content: { text: "", calls: [], thoughtSignatures: { call_1: "sig_ana_souza" } },
    },
  });

  function sentCalls(messages: ChatCompletionMessageParam[]) {
    const assistant = messages.find((message) => message.role === "assistant");
    return assistant && "tool_calls" in assistant ? assistant.tool_calls : undefined;
  }

  it("reads the signature Gemini puts on a streamed tool call", () => {
    expect(
      googleThoughtSignature({ index: 0, extra_content: { google: { thought_signature: "sig_ana_souza" } } }),
    ).toBe("sig_ana_souza");
    expect(googleThoughtSignature({ index: 0, function: { name: "search_emails" } })).toBeNull();
  });

  it("sends the signature back to the Gemini model that wrote it", () => {
    const messages: ChatCompletionMessageParam[] = [];
    pushRounds(messages, [signedRound("gemini-flash-latest")], { provider: "google", modelId: "gemini-flash-latest" });
    expect(sentCalls(messages)).toEqual([
      expect.objectContaining({ id: "call_1", extra_content: { google: { thought_signature: "sig_ana_souza" } } }),
      expect.not.objectContaining({ extra_content: expect.anything() }),
    ]);
  });

  it("marks the first call of a round another model wrote so Gemini accepts it", () => {
    const messages: ChatCompletionMessageParam[] = [];
    pushRounds(messages, [signedRound("gemini-pro-latest")], { provider: "google", modelId: "gemini-flash-latest" });
    expect(sentCalls(messages)).toEqual([
      expect.objectContaining({ id: "call_1", extra_content: { google: { thought_signature: skipThoughtSignature } } }),
      expect.not.objectContaining({ extra_content: expect.anything() }),
    ]);
  });

  it("sends no signature to other providers", () => {
    const messages: ChatCompletionMessageParam[] = [];
    pushRounds(messages, [signedRound("gemini-flash-latest")], {
      provider: "openrouter",
      modelId: "gemini-flash-latest",
    });
    expect(sentCalls(messages)?.every((call) => !("extra_content" in call))).toBe(true);
  });

  it("keeps the signature of a streamed call in the round it stores", async () => {
    const events = await streamedEvents([
      {
        index: 0,
        id: "call_1",
        type: "function",
        function: { name: "search_emails", arguments: '{"query":"Northwind"}' },
        extra_content: { google: { thought_signature: "sig_ana_souza" } },
      },
    ]);
    const native = events.find((event) => event.type === "native");
    expect(native).toMatchObject({ native: { content: { thoughtSignatures: { call_1: "sig_ana_souza" } } } });
  });
});

describe("tool calls streamed by OpenAI-compatible models", () => {
  it("keeps parallel calls apart when the model streams them all at the same index", async () => {
    const events = await streamedEvents([
      {
        index: 0,
        id: "call_1",
        type: "function",
        function: { name: "agent_conversations", arguments: '{"hours":24}' },
      },
      { index: 0, id: "call_2", type: "function", function: { name: "list_events", arguments: "{}" } },
    ]);
    expect(events.filter((event) => event.type === "tool_call")).toEqual([
      { type: "tool_call", call: { id: "call_1", name: "agent_conversations", input: { hours: 24 } } },
      { type: "tool_call", call: { id: "call_2", name: "list_events", input: {} } },
    ]);
  });

  it("joins a call whose arguments arrive in pieces", async () => {
    const events = await streamedEvents([
      { index: 0, id: "call_1", type: "function", function: { name: "search_emails", arguments: '{"query":' } },
      { index: 0, function: { arguments: '"Northwind"}' } },
    ]);
    expect(events.filter((event) => event.type === "tool_call")).toEqual([
      { type: "tool_call", call: { id: "call_1", name: "search_emails", input: { query: "Northwind" } } },
    ]);
  });

  it("keeps the id a call was first shown with when the model sends its own id late", async () => {
    const events = await streamedEvents([
      { index: 0, type: "function", function: { name: "search_emails", arguments: '{"query":' } },
      { index: 0, id: "call_late", function: { arguments: '"Northwind"}' } },
    ]);
    const ids = events.flatMap((event) =>
      event.type === "tool_input" ? [event.id] : event.type === "tool_call" ? [event.call.id] : [],
    );
    expect(ids).toEqual(["call_0", "call_0", "call_0"]);
  });

  it("starts a new call when a name follows finished arguments without an id", () => {
    expect(callBoundary({ id: "", name: "list_events", args: "{}" }, { function: { name: "read_email" } })).toBe("new");
    expect(callBoundary({ id: "", name: "list_", args: "" }, { function: { name: "events" } })).toBe("same");
  });

  it("waits for new arguments before a repeated name starts another call of the same tool", () => {
    const current = { id: "", name: "list_events", args: "{}" };
    expect(callBoundary(current, { function: { name: "list_events" } })).toBe("repeated_name");
    expect(callBoundary(current, { function: { name: "list_events", arguments: "" } })).toBe("repeated_name");
    expect(callBoundary(current, { function: { name: "list_events", arguments: '{"day":' } })).toBe("new");
    expect(callBoundary(current, { function: { arguments: '{"day":' } }, "list_events")).toBe("new");
    expect(callBoundary(current, { function: { arguments: "" } }, "list_events")).toBe("same");
  });

  it("keeps two calls of the same tool apart when their names and arguments come in separate pieces", async () => {
    const events = await streamedEvents([
      { index: 0, type: "function", function: { name: "list_events" } },
      { index: 0, function: { arguments: '{"day":"monday"}' } },
      { index: 0, type: "function", function: { name: "list_events" } },
      { index: 0, function: { arguments: '{"day":"tuesday"}' } },
    ]);
    expect(events.filter((event) => event.type === "tool_call")).toEqual([
      { type: "tool_call", call: { id: "call_0", name: "list_events", input: { day: "monday" } } },
      { type: "tool_call", call: { id: "call_1", name: "list_events", input: { day: "tuesday" } } },
    ]);
  });

  it("keeps one call when the model repeats its name at the end", async () => {
    const events = await streamedEvents([
      { index: 0, type: "function", function: { name: "list_events", arguments: '{"day":"monday"}' } },
      { index: 0, type: "function", function: { name: "list_events", arguments: "" } },
    ]);
    expect(events.filter((event) => event.type === "tool_call")).toEqual([
      { type: "tool_call", call: { id: "call_0", name: "list_events", input: { day: "monday" } } },
    ]);
  });
});

async function streamedEvents(toolCallDeltas: Record<string, unknown>[]): Promise<ProviderEvent[]> {
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: "chunk", object: "chat.completion.chunk", created: 1, model: "gemini-flash-latest", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const body = [
    ...toolCallDeltas.map((toolCall) => chunk({ role: "assistant", tool_calls: [toolCall] })),
    chunk({}, "tool_calls"),
    "data: [DONE]\n\n",
  ].join("");
  const adapter = new OpenAiCompatibleAdapter({
    provider: "google",
    apiKey: "test-key",
    baseUrl: null,
    fetch: async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
  });
  const events: ProviderEvent[] = [];
  for await (const event of adapter.stream({
    modelId: "gemini-flash-latest",
    system: "You help Ana Souza.",
    turns: [{ role: "user", blocks: [{ type: "text", text: "Any e-mail from Northwind?" }] }],
    pendingRounds: [],
    tools: [{ name: "search_emails", description: "Search e-mails", inputSchema: { properties: {} } }],
    supportsEffort: false,
    effort: null,
    signal: new AbortController().signal,
  } as unknown as ProviderRequest))
    events.push(event);
  return events;
}

describe("turn context sent to OpenAI-compatible models", () => {
  const request = (context: string, pendingRounds: ProviderRequest["pendingRounds"]): ProviderRequest => ({
    modelId: "test-model",
    system: "You are a helpful assistant.",
    context,
    turns: [
      { role: "user", blocks: [{ type: "text", text: "Hi" }], seq: 0 },
      {
        role: "assistant",
        rounds: [{ text: "Hello", toolCalls: [], toolResults: [], native: null }],
        seq: 1,
        connectionId: null,
      },
      { role: "user", blocks: [{ type: "text", text: "What is on my calendar?" }], seq: 2 },
    ],
    pendingRounds,
    tools: [],
    effort: null,
    supportsEffort: false,
    webSearch: false,
    conversationId: "chat_one",
    toolBridge: null,
    signal: new AbortController().signal,
  });

  it("keeps the system prompt fixed and puts the context in the latest person message", () => {
    const first = toChatMessages(request("Now it is 10:01", []), "custom");
    const second = toChatMessages(request("Now it is 10:02", []), "custom");
    expect(first[0]).toEqual(second[0]);
    expect(first[0]?.content).toBe("You are a helpful assistant.");
    expect(JSON.stringify(first[1])).not.toContain("10:01");
    expect(JSON.stringify(first.at(-1))).toContain("Now it is 10:01");
  });

  it("keeps the context in the same place while tool rounds pile up in the turn", () => {
    const pending = [
      {
        text: "",
        toolCalls: [{ id: "call_1", name: "calendar__list", input: {} }],
        toolResults: [{ toolCallId: "call_1", output: "2 events", isError: false }],
        native: null,
      },
    ];
    const before = toChatMessages(request("Now it is 10:01", []), "custom");
    const during = toChatMessages(request("Now it is 10:01", pending), "custom");
    expect(during.slice(0, before.length)).toEqual(before);
    expect(during.at(-1)?.role).toBe("tool");
  });
});
