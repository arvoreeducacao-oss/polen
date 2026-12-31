import { defaultAgentSchedule } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { agentContext, agentRunContext } from "./tools.ts";

function contextAt(iso: string, more: Partial<Parameters<typeof agentContext>[0]> = {}): string {
  return agentContext({
    timeZone: "America/Sao_Paulo",
    now: Date.parse(iso),
    subjects: [],
    done: [],
    current: null,
    currentTheme: null,
    themes: [],
    proposeThemes: false,
    suggestions: [],
    dismissed: [],
    notes: [],
    reactions: [],
    outcomes: [],
    wakes: [],
    schedule: defaultAgentSchedule,
    notebook: { text: "", updatedAt: null },
    unsent: null,
    ...more,
  });
}

describe("agentContext greeting", () => {
  it("follows the person's clock", () => {
    expect(contextAt("2026-12-14T11:00:00Z")).toContain("A greeting now is good morning");
    expect(contextAt("2026-12-14T15:00:00Z")).toContain("A greeting now is good afternoon");
    expect(contextAt("2026-12-13T22:10:00Z")).toContain("A greeting now is good evening");
  });
});

describe("agentContext memory of its own work", () => {
  it("brings the notebook, the times it set, and what came back from what it sent", () => {
    const context = contextAt("2026-12-14T14:00:00Z", {
      notebook: { text: "Watching the Northwind renewal.", updatedAt: "2026-12-14T11:05:00Z" },
      wakes: [{ at: "2026-12-14T18:00:00Z", reason: "See whether Ana answered" }],
      outcomes: [
        { at: "2026-12-11T11:00:00Z", text: "The build is red.", emoji: null, answer: null },
        { at: "2026-12-14T11:00:00Z", text: "Ana waits for the contract.", emoji: "👍", answer: "send it" },
        { at: "2026-12-14T13:30:00Z", text: "The prep doc is ready.", emoji: null, answer: null },
      ],
    });
    expect(context).toContain("Watching the Northwind renewal.");
    expect(context).toContain("See whether Ana answered");
    expect(context).toContain('"The build is red." · nothing came back\n');
    expect(context).toContain('"Ana waits for the contract." · they reacted 👍, they answered "send it"');
    expect(context).toContain('"The prep doc is ready." · nothing came back yet');
    expect(context).toContain("Your hours are 08:00 to 17:00, Monday to Friday.");
  });

  it("shows the note of a run that ended without a message only when there is one", () => {
    expect(contextAt("2026-12-14T14:00:00Z")).not.toContain("private note");
    expect(contextAt("2026-12-14T14:00:00Z", { unsent: "Ana needs the contract today." })).toContain(
      "Ana needs the contract today.",
    );
  });
});

describe("agentRunContext", () => {
  const timeZone = "America/Sao_Paulo";
  const apps = [
    { name: "Northwind Mail", openedAt: "2026-12-13T11:00:00Z" },
    { name: "Northwind Chat", openedAt: "2026-12-14T11:00:00Z" },
  ];

  it("asks a brief and a check only to open the apps, the one left the longest first", () => {
    const check = agentRunContext({ run: "check", apps, timeZone });
    expect(check).toContain("This is a check.");
    expect(check).toContain("- Northwind Mail: Sun, Dec 13, 08:00\n- Northwind Chat: Mon, Dec 14, 08:00");
    expect(check).toContain("Open every one of them in this run");
    expect(check).toContain("is up to you");
    expect(agentRunContext({ run: "brief", apps, timeZone })).toContain("This is the morning brief.");
  });

  it("names the mail, the chat and the calendar while nothing was opened", () => {
    expect(agentRunContext({ run: "check", apps: [], timeZone })).toContain("- The mail\n- The chat\n- The calendar");
  });

  it("stays out of every other turn", () => {
    for (const run of ["event", "wake", "unsent", "decided", "open", "start", null] as const)
      expect(agentRunContext({ run, apps, timeZone })).toBe("");
  });
});
