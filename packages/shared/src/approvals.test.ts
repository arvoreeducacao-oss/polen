import { describe, expect, it } from "vitest";
import { appConversationId, appIdOfConversation, approvalPath } from "./approvals.ts";

describe("where a waiting request opens", () => {
  it("opens a chat's request in that chat", () => {
    expect(approvalPath("chat_1")).toBe("/c/chat_1#approval");
    expect(approvalPath("chat one/two")).toBe("/c/chat%20one%2Ftwo#approval");
  });

  it("opens an installed app's request in the app's window", () => {
    expect(appIdOfConversation(appConversationId("app_quotes"))).toBe("app_quotes");
    expect(appIdOfConversation("chat_1")).toBeNull();
    expect(approvalPath(appConversationId("app_quotes"))).toBe("/apps/app_quotes");
  });
});
