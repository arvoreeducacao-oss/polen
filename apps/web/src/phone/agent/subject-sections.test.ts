import { describe, expect, it } from "vitest";
import {
  defaultAgentCallChoices,
  defaultAgentSchedule,
  type AgentSubject,
  type AgentTheme,
  type AgentUpcoming,
  type PersonalAgentState,
} from "@polen/shared";
import { foundSubjects, nextBySubject, openSections, withSubjectState } from "./subject-sections.ts";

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

function theme(id: string, position: number): AgentTheme {
  return {
    id,
    conversationId: `chat_${id}`,
    name: `Theme ${id}`,
    emoji: "🎪",
    instructions: "",
    position,
    createdAt: "2026-03-01T08:00:00.000Z",
    updatedAt: "2026-03-01T08:00:00.000Z",
  };
}

const shape = (sections: ReturnType<typeof openSections>) =>
  sections.map((section) => [section.id, section.subjects.map((item) => item.id)]);

describe("openSections", () => {
  it("puts what waits for the person first, once, even with themes", () => {
    const sections = openSections(
      [
        subject("quote", { themeId: "fair", state: "needs_you" }),
        subject("rooms", { themeId: "fair" }),
        subject("trip", { themeId: "gone" }),
        subject("ended", { themeId: "fair", state: "done" }),
      ],
      [theme("fair", 1), theme("clients", 0)],
    );
    expect(shape(sections)).toEqual([
      ["needs", ["quote"]],
      ["fair", ["rooms"]],
      ["clients", []],
      ["loose", ["trip"]],
    ]);
    expect(sections[1]?.waiting).toBe(1);
  });

  it("has only two groups while there is no theme", () => {
    const sections = openSections([subject("rooms"), subject("quote", { waitingApprovals: 1 })], []);
    expect(shape(sections)).toEqual([
      ["needs", ["quote"]],
      ["moving", ["rooms"]],
    ]);
    expect(openSections([subject("ended", { state: "done" })], [])).toEqual([]);
  });
});

describe("foundSubjects", () => {
  const agent = {
    themes: [theme("fair", 0)],
    subjects: [
      subject("ended", { title: "Fair badges", state: "done" }),
      subject("rooms", { title: "Workshop room", themeId: "fair", people: [{ name: "Dana Reyes", detail: "" }] }),
      subject("trip", { title: "Trip to Lisbon", statusLine: "Waiting for Dana" }),
      subject("dana", { title: "Contract with Dana" }),
    ],
  };

  it("looks at the title, the line, the theme and the people, titles first", () => {
    expect(foundSubjects(agent, "dana").map((item) => item.id)).toEqual(["dana", "rooms", "trip"]);
  });

  it("keeps what is done at the end", () => {
    const named = { ...agent, themes: [{ ...theme("fair", 0), name: "Fair" }] };
    expect(foundSubjects(named, "fair").map((item) => item.id)).toEqual(["rooms", "ended"]);
  });

  it("finds nothing without a word", () => {
    expect(foundSubjects(agent, "  ")).toEqual([]);
  });
});

describe("nextBySubject", () => {
  it("keeps the earliest time of each subject", () => {
    const at = (hour: string, subjectId: string | null): AgentUpcoming => ({
      at: `2026-03-02T${hour}:00:00.000Z`,
      kind: "task",
      title: "",
      subjectId,
      taskId: null,
    });
    const next = nextBySubject([at("15", "quote"), at("11", "quote"), at("09", null)]);
    expect([...next].map(([id, item]) => [id, item.at])).toEqual([["quote", "2026-03-02T11:00:00.000Z"]]);
  });
});

describe("withSubjectState", () => {
  it("changes only that subject and stamps when it ended", () => {
    const agent: PersonalAgentState = {
      status: "on",
      schedule: defaultAgentSchedule,
      wakeOnEvents: false,
      calls: defaultAgentCallChoices,
      timeZone: "UTC",
      homeConversationId: "home",
      capMicros: 1,
      spentMicros: 0,
      postsAlone: [],
      overCap: false,
      subjects: [subject("a"), subject("b")],
      themes: [],
      themeProposal: null,
      suggestions: [],
      done: [],
      now: [],
      upcoming: [],
    };
    const ended = withSubjectState(agent, "a", "done", "2026-03-02T12:00:00.000Z");
    expect(ended.subjects.map((item) => [item.id, item.state, item.doneAt])).toEqual([
      ["a", "done", "2026-03-02T12:00:00.000Z"],
      ["b", "waiting", null],
    ]);
    expect(withSubjectState(ended, "a", "waiting", "2026-03-02T13:00:00.000Z").subjects[0]?.doneAt).toBeNull();
  });
});
