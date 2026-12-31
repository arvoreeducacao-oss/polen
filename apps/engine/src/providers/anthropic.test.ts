import type { BetaContentBlockParam, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, it } from "vitest";
import { pushRounds, toAnthropicMessages } from "./anthropic.ts";
import type { ProviderRequest, ProviderRound } from "./types.ts";

const photo = { mime: "image/jpeg", base64: "/9j/4AAQSkZJRgABAQ==" };

function roundWith(result: ProviderRound["toolResults"][number]): ProviderRound {
  return {
    text: "",
    toolCalls: [{ id: result.toolCallId, name: "drive_read", input: {} }],
    toolResults: [result],
    native: null,
  };
}

describe("tool results sent to Anthropic", () => {
  it("puts the images inside the tool result, after its text", () => {
    const messages: BetaMessageParam[] = [];
    pushRounds(messages, [
      roundWith({ toolCallId: "toolu_1", output: "School visit", isError: false, images: [photo] }),
    ]);
    expect(messages[1]).toEqual({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_1",
          content: [
            { type: "text", text: "School visit" },
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: photo.base64 } },
          ],
          is_error: false,
        },
      ],
    });
  });

  it("keeps a result without images as plain text and never sends an empty text block", () => {
    const messages: BetaMessageParam[] = [];
    pushRounds(messages, [
      roundWith({ toolCallId: "toolu_1", output: "Nothing found", isError: false }),
      roundWith({ toolCallId: "toolu_2", output: " ", isError: false, images: [photo] }),
    ]);
    expect(messages[1]?.content).toEqual([
      { type: "tool_result", tool_use_id: "toolu_1", content: "Nothing found", is_error: false },
    ]);
    expect(messages[3]?.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: "toolu_2",
        content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: photo.base64 } }],
        is_error: false,
      },
    ]);
  });
});

function requestWith(turns: ProviderRequest["turns"], pendingRounds: ProviderRound[]): ProviderRequest {
  return {
    modelId: "claude-sonnet-5-5",
    system: "You are a company agent.",
    turns,
    pendingRounds,
    tools: [],
    effort: null,
    supportsEffort: false,
    webSearch: false,
    conversationId: "conversation-1",
    toolBridge: null,
    signal: new AbortController().signal,
  };
}

function cachedBlocks(messages: BetaMessageParam[]): string[] {
  return messages.flatMap((message, messageIndex) =>
    Array.isArray(message.content)
      ? (message.content as BetaContentBlockParam[]).flatMap((block, blockIndex) =>
          "cache_control" in block && block.cache_control ? [`${messageIndex}:${blockIndex}`] : [],
        )
      : [],
  );
}

describe("cache breakpoints sent to Anthropic", () => {
  const history: ProviderRequest["turns"] = [
    { role: "user", blocks: [{ type: "text", text: "Open PED-12" }], seq: 1 },
    {
      role: "assistant",
      rounds: [{ text: "Opened.", toolCalls: [], toolResults: [], native: null }],
      seq: 2,
      connectionId: null,
    },
    { role: "user", blocks: [{ type: "text", text: "Now check the logs" }], seq: 3 },
  ];

  it("marks the history before the latest message, the end of the previous request and the end of this one", () => {
    const messages = toAnthropicMessages(
      requestWith(history, [
        roundWith({ toolCallId: "toolu_1", output: "log one", isError: false }),
        roundWith({ toolCallId: "toolu_2", output: "log two", isError: false }),
        roundWith({ toolCallId: "toolu_3", output: "log three", isError: false }),
      ]),
    );
    expect(cachedBlocks(messages)).toEqual(["1:0", "6:0", "8:0"]);
  });

  it("marks the history before the latest message and the end of the request when nothing is pending", () => {
    expect(cachedBlocks(toAnthropicMessages(requestWith(history, [])))).toEqual(["1:0", "2:0"]);
  });

  it("puts the turn context after the last breakpoint, so the cached prefix never changes with it", () => {
    const pending = [roundWith({ toolCallId: "toolu_1", output: "log one", isError: false })];
    const first = toAnthropicMessages({ ...requestWith(history, []), context: "Now it is 10:01" });
    const second = toAnthropicMessages({ ...requestWith(history, pending), context: "Now it is 10:01" });
    expect(first[2]?.content).toEqual([
      { type: "text", text: "Now check the logs", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Now it is 10:01" },
    ]);
    expect(second[2]?.content).toEqual([
      { type: "text", text: "Now check the logs", cache_control: { type: "ephemeral" } },
    ]);
    expect(second[4]?.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: "toolu_1",
        content: "log one",
        is_error: false,
        cache_control: { type: "ephemeral" },
      },
      { type: "text", text: "Now it is 10:01" },
    ]);
  });

  it("leaves the context out of the messages when the request ends with the assistant", () => {
    const turns = history.slice(0, 2);
    const messages = toAnthropicMessages({ ...requestWith(turns, []), context: "Now it is 10:01" });
    expect(messages.at(-1)?.role).toBe("assistant");
    expect(JSON.stringify(messages)).not.toContain("Now it is");
  });

  it("skips thinking blocks and never changes the stored assistant content", () => {
    const native = [
      { type: "text", text: "Checking" },
      { type: "thinking", thinking: "plan", signature: "sig" },
    ];
    const turns: ProviderRequest["turns"] = [
      ...history.slice(0, 1),
      {
        role: "assistant",
        rounds: [
          {
            text: "Checking",
            toolCalls: [],
            toolResults: [],
            native: { provider: "anthropic", modelId: "claude-sonnet-5-5", content: native },
          },
        ],
        seq: 2,
        connectionId: null,
      },
    ];
    const messages = toAnthropicMessages(requestWith(turns, []));
    expect(cachedBlocks(messages)).toEqual(["1:0"]);
    expect(native[0]).toEqual({ type: "text", text: "Checking" });
  });
});
