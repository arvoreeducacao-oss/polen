import { describe, expect, it } from "vitest";
import { ApprovalGate, newsForModel, outcomeForModel } from "./agent-voice-talk.ts";

describe("what the live model hears", () => {
  it("passes the agent's answer and cards", () => {
    expect(
      outcomeForModel({
        messages: ["Done."],
        cards: [{ id: "apr_1", title: "Send an email to Ana Souza", detail: "" }],
        working: false,
      }),
    ).toEqual({
      agent_said: ["Done."],
      approval_cards: [{ id: "apr_1", title: "Send an email to Ana Souza", detail: "" }],
      still_working: false,
    });
  });

  it("falls back to the subject titles when the agent wrote nothing", () => {
    expect(
      newsForModel({ kind: "needs_you", messageId: "msg_1", titles: ["Northwind deal"], messages: [], cards: [] }),
    ).toContain("Northwind deal");
  });

  it("gives the model the id of a card that arrived during the call", () => {
    const told = newsForModel({
      kind: "needs_you",
      messageId: "msg_2",
      titles: ["Send an email to Ana Souza"],
      messages: [],
      cards: [{ id: "apr_7", title: "Send an email to Ana Souza", detail: "Subject: Northwind kickoff" }],
    });
    expect(told).toContain("- id apr_7: Send an email to Ana Souza. Subject: Northwind kickoff");
    expect(told).not.toContain("just wrote");
  });

  it("tells the model to send the person to the screen for a card voice cannot answer", () => {
    const told = newsForModel({
      kind: "needs_you",
      messageId: "msg_3",
      titles: [],
      messages: [],
      cards: [{ id: "apr_8", title: "Connect Northwind Mail", detail: "", needsScreen: true }],
    });
    expect(told).toContain("- id apr_8: Connect Northwind Mail.");
    expect(told).toContain("never call answer_approval with ok for it");
  });
});

describe("approval by voice", () => {
  it("lets an ok through only after the person spoke again", () => {
    const gate = new ApprovalGate();
    gate.heard();
    expect(gate.allows("apr_1")).toBe(false);
    expect(gate.allows("apr_1")).toBe(false);
    gate.heard();
    expect(gate.allows("apr_1")).toBe(true);
    expect(gate.allows("apr_1")).toBe(false);
  });

  it("keeps each card apart", () => {
    const gate = new ApprovalGate();
    expect(gate.allows("apr_1")).toBe(false);
    gate.heard();
    expect(gate.allows("apr_2")).toBe(false);
    expect(gate.allows("apr_1")).toBe(true);
  });
});
