import { describe, expect, it } from "vitest";
import {
  DecisionsBody,
  agentMessageTriggerOf,
  agentRunOf,
  agentRunTimes,
  agentSubjectIdOfLink,
  agentSubjectLink,
  agentStartMessage,
  agentStartTitle,
  agentTriggerOf,
  agentWakeMessage,
  agentWakeReason,
  defaultAgentSchedule,
  isAgentOwnRun,
  isLockedAgentTool,
} from "./personal-agent.ts";

describe("personal agent schedule", () => {
  it("puts the morning brief first, a check every few hours and the last one of the day", () => {
    expect(agentRunTimes(defaultAgentSchedule)).toEqual([
      { kind: "brief", time: "08:00" },
      { kind: "check", time: "11:00" },
      { kind: "check", time: "14:00" },
      { kind: "check", time: "17:00" },
    ]);
    expect(agentRunTimes({ ...defaultAgentSchedule, briefTime: "07:30", everyHours: 4 })).toEqual([
      { kind: "brief", time: "07:30" },
      { kind: "check", time: "11:30" },
      { kind: "check", time: "15:30" },
      { kind: "check", time: "17:00" },
    ]);
    expect(agentRunTimes({ ...defaultAgentSchedule, briefTime: "18:00", lastTime: "17:00" })).toEqual([
      { kind: "brief", time: "18:00" },
    ]);
  });

  it("tells a scheduled run from a message the person typed", () => {
    expect(agentTriggerOf("[agent:brief]")).toBe("brief");
    expect(agentTriggerOf(" [agent:check]\n")).toBe("check");
    expect(agentTriggerOf("[agent:brief] and more")).toBeNull();
    expect(agentMessageTriggerOf("[agent:event]")).toBe("event");
    expect(agentMessageTriggerOf("[agent:open]")).toBe("open");
    expect(agentMessageTriggerOf("[agent:check]")).toBe("check");
    expect(agentTriggerOf("[agent:event]")).toBeNull();
  });

  it("carries what the person started in the message itself", () => {
    const text = agentStartMessage({ title: "Chase Wide World", reason: "No answer since Tuesday." });
    expect(agentMessageTriggerOf(text)).toBe("start");
    expect(agentStartTitle(text)).toBe("Chase Wide World");
    expect(agentMessageTriggerOf("[agent:start]")).toBeNull();
    expect(agentMessageTriggerOf("Read [agent:start]\nnow")).toBeNull();
  });

  it("carries why it comes back in the message itself, on one line", () => {
    const text = agentWakeMessage("See whether Ana\nanswered");
    expect(agentMessageTriggerOf(text)).toBe("wake");
    expect(agentWakeReason(text)).toBe("See whether Ana answered");
    expect(agentMessageTriggerOf("[agent:wake]")).toBeNull();
    expect(agentMessageTriggerOf("[agent:unsent]")).toBe("unsent");
    expect(agentMessageTriggerOf("[agent:decided]")).toBe("decided");
    expect(isAgentOwnRun("decided")).toBe(true);
  });

  it("knows which answer came from a run of its own", () => {
    const asked = (id: string, text: string) => ({
      id,
      role: "user" as const,
      parts: [{ type: "text" as const, text }],
    });
    const answer = (id: string) => ({ id, role: "assistant" as const, parts: [] });
    const messages = [
      asked("u1", "[agent:check]"),
      answer("a1"),
      asked("u2", "[agent:check]"),
      asked("u3", "and the renewal?"),
      answer("a2"),
      asked("u4", "[agent:open]"),
      answer("a3"),
    ];
    expect(agentRunOf(messages, "a1")).toBe("check");
    expect(agentRunOf(messages, "a2")).toBeNull();
    expect(agentRunOf(messages, "a3")).toBe("open");
    expect(agentRunOf(messages, "missing")).toBeNull();
    expect(["brief", "check", "event", "unsent", "wake"].every((run) => isAgentOwnRun(run as "brief"))).toBe(true);
    expect(isAgentOwnRun("open") || isAgentOwnRun("start") || isAgentOwnRun(null)).toBe(false);
  });

  it("keeps decision questions short, named and few", () => {
    const question = { name: "direct_request", instructions: "Does the sender ask for something?" };
    expect(DecisionsBody.safeParse({ input: "Hi", questions: [question] }).success).toBe(true);
    expect(DecisionsBody.safeParse({ input: "Hi", questions: [] }).success).toBe(false);
    expect(DecisionsBody.safeParse({ input: "Hi", questions: Array(9).fill(question) }).success).toBe(false);
    expect(DecisionsBody.safeParse({ input: "Hi", questions: [{ ...question, name: "Direct" }] }).success).toBe(false);
  });

  it("links a subject and reads the link back", () => {
    expect(agentSubjectIdOfLink(agentSubjectLink("subj_northwind"))).toBe("subj_northwind");
    expect(agentSubjectIdOfLink("/agents/me/subjects/a/b")).toBeNull();
    expect(agentSubjectIdOfLink("https://example.com/agents/me/subjects/x")).toBeNull();
  });

  it("locks paying, signing and deleting tools by their words, not by parts of words", () => {
    expect(isLockedAgentTool("gmail__delete_message")).toBe(true);
    expect(isLockedAgentTool("stripe__createPayment")).toBe(true);
    expect(isLockedAgentTool("docs__sign_contract")).toBe(true);
    expect(isLockedAgentTool("drive__trash_file")).toBe(true);
    expect(isLockedAgentTool("create_design")).toBe(false);
    expect(isLockedAgentTool("calendar__assign_room")).toBe(false);
    expect(isLockedAgentTool("gmail__send_message")).toBe(false);
    expect(isLockedAgentTool("gmail__remove_label")).toBe(false);
  });
});
