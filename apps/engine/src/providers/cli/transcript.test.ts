import { describe, expect, it } from "vitest";
import type { ProviderTurn } from "../types.ts";
import { renderTranscript, turnsTheSessionMissed, withEarlierConversation } from "./transcript.ts";

const turns: ProviderTurn[] = [
  { role: "user", blocks: [{ type: "text", text: "First question" }], seq: 0 },
  {
    role: "assistant",
    rounds: [{ text: "First answer", toolCalls: [], toolResults: [], native: null }],
    seq: 1,
    connectionId: "con_other",
  },
  { role: "user", blocks: [{ type: "text", text: "Second question" }], seq: 2 },
  {
    role: "assistant",
    rounds: [{ text: "Second answer", toolCalls: [], toolResults: [], native: null }],
    seq: 3,
    connectionId: "con_plan",
  },
  { role: "user", blocks: [{ type: "text", text: "Third question" }], seq: 4 },
];

describe("turnsTheSessionMissed", () => {
  it("sends everything before the latest message to a new session", () => {
    const missed = turnsTheSessionMissed(turns, "con_plan", null);
    expect(missed.map((turn) => turn.seq)).toEqual([0, 1, 2, 3]);
  });

  it("skips what the session already saw and its own answers", () => {
    const missed = turnsTheSessionMissed(turns, "con_plan", 2);
    expect(missed).toEqual([]);
  });

  it("sends answers another model gave after the session last ran", () => {
    const missed = turnsTheSessionMissed(turns, "con_other", 0);
    expect(missed.map((turn) => turn.seq)).toEqual([2, 3]);
  });
});

describe("renderTranscript", () => {
  it("labels each side of the conversation", () => {
    const text = renderTranscript(turns.slice(0, 2));
    expect(text).toBe("User:\nFirst question\n\nAssistant:\nFirst answer");
  });

  it("shows what the agent sent as messages, and leaves its other calls out", () => {
    const text = renderTranscript([
      { role: "user", blocks: [{ type: "text", text: "[agent:check]" }], seq: 0 },
      {
        role: "assistant",
        rounds: [
          {
            text: "",
            toolCalls: [
              { id: "call_1", name: "gmail_read", input: { id: "1" } },
              { id: "call_2", name: "agent_message", input: { text: "Ana waits for the contract." } },
            ],
            toolResults: [],
            native: null,
          },
        ],
        seq: 1,
        connectionId: null,
      },
    ]);
    expect(text).toBe("User:\n[agent:check]\n\nAssistant:\n[sent with agent_message] Ana waits for the contract.");
  });

  it("leaves the prompt alone when nothing was missed", () => {
    expect(withEarlierConversation([], "Hello")).toBe("Hello");
  });
});
