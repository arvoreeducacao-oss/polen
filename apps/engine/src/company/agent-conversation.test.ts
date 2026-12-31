import { describe, expect, it } from "vitest";
import { agentConversation } from "./agent-conversation.ts";

describe("which conversations belong to an agent", () => {
  it("counts the personal agent's chats and every chat of a company agent's engine", async () => {
    const personal = agentConversation({
      personalAgentOwns: async (id) => id === "chat_agent",
      company: async () => ({ autonomous: false }),
    });
    expect(await personal("chat_agent")).toBe(true);
    expect(await personal("chat_person")).toBe(false);

    const companyAgent = agentConversation({ personalAgentOwns: null, company: async () => ({ autonomous: true }) });
    expect(await companyAgent("chat_slack")).toBe(true);

    const offline = agentConversation({
      personalAgentOwns: null,
      company: async () => {
        throw new Error("offline");
      },
    });
    expect(await offline("chat_person")).toBe(false);
  });
});
