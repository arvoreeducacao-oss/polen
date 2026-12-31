import { describe, expect, it } from "vitest";
import type { Message } from "@polen/shared";
import { mergeSentMessages } from "./conversation-stream.ts";
import { handoffText, pendingView } from "./pending-turn.ts";

function message(id: string, role: Message["role"]): Message {
  return {
    id,
    conversationId: "chat_1",
    role,
    parts: [],
    status: role === "assistant" ? "streaming" : "done",
    errorCode: null,
    model: null,
    modelLabel: null,
    connectionLabel: null,
    usage: null,
    feedback: null,
    compareGroup: null,
    chosen: null,
    createdAt: "2026-11-25T10:00:00Z",
  };
}

describe("pendingView", () => {
  const earlier = [message("m1", "user"), message("m2", "assistant")];
  const pending = { conversationId: "chat_1", text: "Plan the Northwind migration", after: 2 };

  it("shows the sent text and the working row before the server answers", () => {
    expect(pendingView(earlier, "chat_1", pending)).toEqual({ userText: pending.text, waiting: true });
  });

  it("keeps the working row once the stored user message arrives", () => {
    expect(pendingView([...earlier, message("m3", "user")], "chat_1", pending)).toEqual({
      userText: null,
      waiting: true,
    });
  });

  it("steps aside when the assistant message exists", () => {
    const answered = [...earlier, message("m3", "user"), message("m4", "assistant")];
    expect(pendingView(answered, "chat_1", pending)).toEqual({ userText: null, waiting: false });
  });

  it("steps aside once the messages the send returned are merged, even when the stream lost them", () => {
    const conversation = {
      id: "chat_1",
      title: "Northwind migration",
      kind: "chat" as const,
      projectId: null,
      model: null,
      effort: null,
      pinned: false,
      incognito: false,
      archivedAt: null,
      createdAt: "2026-11-25T10:00:00Z",
      updatedAt: "2026-11-25T10:00:00Z",
    };
    const merged = mergeSentMessages({ conversation, messages: earlier, running: false }, [
      message("m3", "user"),
      message("m4", "assistant"),
    ]);
    expect(pendingView(merged.messages, "chat_1", pending)).toEqual({ userText: null, waiting: false });
  });

  it("ignores a pending turn from another conversation", () => {
    expect(pendingView(earlier, "chat_2", pending)).toEqual({ userText: null, waiting: false });
  });

  it("shows only the working row for a message without text", () => {
    expect(pendingView(earlier, "chat_1", { ...pending, text: "  " })).toEqual({ userText: null, waiting: true });
  });
});

describe("handoffText", () => {
  it("reads the first message handed over by the home screen", () => {
    expect(handoffText({ pendingText: "Hello" })).toBe("Hello");
    expect(handoffText(null)).toBeNull();
    expect(handoffText({ pendingText: 3 })).toBeNull();
  });
});
