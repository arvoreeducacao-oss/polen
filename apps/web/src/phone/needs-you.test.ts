import { describe, expect, it } from "vitest";
import type { AgentSubject, Approval } from "@polen/shared";
import { needsYouItems, type AgentWaiting } from "./needs-you.ts";

function approval(id: string, conversationId: string, at: string, more: Partial<Approval> = {}): Approval {
  return {
    id,
    conversationId,
    messageId: null,
    kind: "tool",
    title: `Request ${id}`,
    detail: "",
    source: "",
    status: "pending",
    decision: null,
    sessionAllowed: false,
    createdAt: at,
    ...more,
  };
}

function subject(id: string, conversationId: string, at: string, more: Partial<AgentSubject> = {}): AgentSubject {
  return {
    id,
    conversationId,
    title: `Subject ${id}`,
    icon: "mail",
    state: "needs_you",
    statusLine: "",
    sources: [],
    people: [],
    waitingApprovals: 1,
    themeId: null,
    createdAt: at,
    updatedAt: at,
    doneAt: null,
    ...more,
  };
}

function list(agent: AgentWaiting | null, approvals: Approval[]) {
  return needsYouItems({
    agent,
    approvals,
    what: (item) => item.title,
    place: (item) => `Chat ${item.conversationId}`,
    stateOf: () => "Needs you",
    agentName: "Your agent",
  });
}

const agent: AgentWaiting = {
  conversationIds: new Set(["home", "subject_chat"]),
  subjects: [subject("subj_1", "subject_chat", "2026-03-02T09:00:00Z")],
};

describe("needsYouItems", () => {
  it("puts the agent first and counts its request once", () => {
    const items = list(agent, [
      approval("a1", "chat_1", "2026-03-02T10:00:00Z"),
      approval("a2", "subject_chat", "2026-03-02T09:00:00Z"),
    ]);
    expect(items.map((item) => item.id)).toEqual(["subj_1", "a1"]);
    expect(items[0]?.to).toBe("/agents/me/subjects/subj_1");
    expect(items[1]?.to).toBe("/c/chat_1#approval");
  });

  it("keeps a request of the agent's own chat, which has no subject", () => {
    const [first] = list({ ...agent, subjects: [] }, [approval("a3", "home", "2026-03-02T08:00:00Z")]);
    expect(first).toMatchObject({ id: "a3", from: "agent", to: "/agents", line: "Your agent" });
  });

  it("shows one line for each chat, the newest first, and leaves answered requests out", () => {
    const items = list(null, [
      approval("old", "chat_1", "2026-03-02T08:00:00Z"),
      approval("new", "chat_1", "2026-03-02T09:00:00Z"),
      approval("other", "chat_2", "2026-03-02T10:00:00Z", { kind: "question" }),
      approval("done", "chat_3", "2026-03-02T11:00:00Z", { status: "allowed" }),
    ]);
    expect(items.map((item) => item.id)).toEqual(["other", "new"]);
    expect(items[0]).toMatchObject({ from: "question", answers: true });
  });
});
