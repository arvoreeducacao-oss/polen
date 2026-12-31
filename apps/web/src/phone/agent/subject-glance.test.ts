import { describe, expect, it } from "vitest";
import type { AgentNow, AgentSubject, AgentTheme } from "@polen/shared";
import { openSubjects, stripCards } from "./subject-glance.ts";

function subject(id: string, changes: Partial<AgentSubject> = {}): AgentSubject {
  return {
    id,
    conversationId: `chat_${id}`,
    title: `Subject ${id}`,
    icon: "mail",
    state: "waiting",
    statusLine: "",
    sources: [],
    people: [],
    waitingApprovals: 0,
    themeId: null,
    createdAt: "2026-03-02T08:00:00.000Z",
    updatedAt: "2026-03-02T08:00:00.000Z",
    doneAt: null,
    ...changes,
  };
}

function now(conversationId: string, changes: Partial<AgentNow> = {}): AgentNow {
  return {
    conversationId,
    subjectId: null,
    title: "",
    step: null,
    done: null,
    total: null,
    startedAt: "2026-03-02T09:00:00.000Z",
    ...changes,
  };
}

const theme: AgentTheme = {
  id: "fair",
  conversationId: "chat_fair",
  name: "Spring fair",
  emoji: "🎪",
  instructions: "",
  position: 0,
  createdAt: "2026-03-01T08:00:00.000Z",
  updatedAt: "2026-03-01T08:00:00.000Z",
};

describe("stripCards", () => {
  it("puts live work first, then what waits for the person, then the newest", () => {
    const cards = stripCards({
      subjects: [
        subject("old", { updatedAt: "2026-03-01T08:00:00.000Z" }),
        subject("asks", { waitingApprovals: 1, updatedAt: "2026-02-01T08:00:00.000Z" }),
        subject("new", { updatedAt: "2026-03-02T08:30:00.000Z" }),
        subject("runs", { state: "working", updatedAt: "2026-01-01T08:00:00.000Z" }),
        subject("ended", { state: "done" }),
      ],
      themes: [],
      now: [now("chat_runs")],
    });
    expect(cards.map((card) => card.id)).toEqual(["runs", "asks", "new", "old"]);
    expect(cards.map((card) => card.tone)).toEqual(["busy", "need", "plain", "plain"]);
    expect(cards.map((card) => card.to)).toEqual([
      "/agents/me/live/chat_runs",
      "/agents/me/subjects/asks",
      "/agents/me/subjects/new",
      "/agents/me/subjects/old",
    ]);
  });

  it("says that the subject waits for the person even while the agent keeps working on it", () => {
    const [card] = stripCards({
      subjects: [subject("asks", { waitingApprovals: 1, statusLine: "Draft ready" })],
      themes: [],
      now: [now("chat_asks", { step: "Reading mail" })],
    });
    expect(card).toMatchObject({ tone: "need", label: "personalAgent.state.needs_you", line: null });
  });

  it("shows the step and the count of live work", () => {
    const [card] = stripCards({
      subjects: [subject("trip", { title: "Trip to Lisbon" })],
      themes: [],
      now: [now("chat_trip", { title: "Trip to Lisbon", step: "Comparing flights", done: 3, total: 5 })],
    });
    expect(card).toMatchObject({ line: "Comparing flights", progress: { done: 3, total: 5 } });
  });

  it("does not repeat the title of the subject as its step", () => {
    const [card] = stripCards({
      subjects: [subject("trip", { title: "Trip to Lisbon" })],
      themes: [],
      now: [now("chat_trip", { title: "Trip to Lisbon" })],
    });
    expect(card?.line).toBeNull();
  });

  it("brings a theme only while the agent works in it", () => {
    expect(stripCards({ subjects: [], themes: [theme], now: [] })).toEqual([]);
    const [card] = stripCards({
      subjects: [],
      themes: [theme],
      now: [now("chat_fair", { title: "Looking for rooms" })],
    });
    expect(card).toMatchObject({ id: "fair", emoji: "🎪", tone: "busy", line: "Looking for rooms" });
  });
});

describe("openSubjects", () => {
  it("leaves out what is done", () => {
    expect(openSubjects({ subjects: [subject("a"), subject("b", { state: "done" })] })).toBe(1);
  });
});
