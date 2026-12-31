import { describe, expect, it } from "vitest";
import type { AgentDone, AgentUpcoming } from "@polen/shared";
import type { Glance } from "./subject-glance.ts";
import { headGlance, nextSteps, workSteps } from "./subject-work.ts";

function did(id: string, at: string, changes: Partial<AgentDone> = {}): AgentDone {
  return {
    id,
    subjectId: "trip",
    conversationId: "chat_trip",
    kind: "action",
    text: `Did ${id}`,
    at,
    undoneAt: null,
    ...changes,
  };
}

function next(title: string, at: string): AgentUpcoming {
  return { at, kind: "task", title, subjectId: "trip", taskId: null };
}

const busy: Glance = {
  tone: "busy",
  label: "personalAgent.state.working",
  line: "Comparing flights",
  progress: { done: 3, total: 5 },
};

const quiet: Glance = { tone: "plain", label: "personalAgent.state.idle", line: "Two hotels left", progress: null };

const ids = (steps: ReturnType<typeof workSteps>) => steps.map((step) => step.id);

describe("workSteps", () => {
  it("shows the last things done, then the step under way, then what is planned", () => {
    const steps = workSteps({
      done: [
        did("d", "2026-03-02T09:04:00.000Z"),
        did("a", "2026-03-02T09:01:00.000Z"),
        did("c", "2026-03-02T09:03:00.000Z"),
        did("b", "2026-03-02T09:02:00.000Z"),
      ],
      glance: busy,
      upcoming: [next("Book", "2026-03-02T12:00:00.000Z")],
    });
    expect(ids(steps)).toEqual(["b", "c", "d", "now", "2026-03-02T12:00:00.000Z-Book"]);
    expect(steps[3]).toMatchObject({ text: "Comparing flights", progress: { done: 3, total: 5 } });
  });

  it("leaves out what was undone and what the agent only wrote down", () => {
    const steps = workSteps({
      done: [
        did("undone", "2026-03-02T09:01:00.000Z", { undoneAt: "2026-03-02T10:00:00.000Z" }),
        did("note", "2026-03-02T09:02:00.000Z", { kind: "memory" }),
        did("kept", "2026-03-02T09:03:00.000Z"),
      ],
      glance: quiet,
      upcoming: [],
    });
    expect(ids(steps)).toEqual(["kept"]);
  });

  it("has no step under way when the agent did not say one", () => {
    expect(workSteps({ done: [], glance: { ...busy, line: null }, upcoming: [] })).toEqual([]);
  });
});

describe("nextSteps", () => {
  it("puts the soonest first and stops at five", () => {
    const steps = nextSteps(
      ["17", "12", "15", "13", "16", "14"].map((hour) => next(hour, `2026-03-02T${hour}:00:00.000Z`)),
    );
    expect(steps.map((step) => (step.state === "next" ? step.item.title : null))).toEqual([
      "12",
      "13",
      "14",
      "15",
      "16",
    ]);
  });
});

describe("headGlance", () => {
  it("leaves the step under way to the steps below", () => {
    expect(headGlance(busy)).toMatchObject({ tone: "busy", line: null, progress: null });
    expect(headGlance(quiet)).toBe(quiet);
  });
});
