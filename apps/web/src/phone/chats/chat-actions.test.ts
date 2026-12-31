import { describe, expect, it } from "vitest";
import type { ListedConversation } from "@polen/shared";
import { withoutChat, withPin } from "./chat-actions.tsx";

function chat(id: string, updatedAt: string, pinned = false): ListedConversation {
  return {
    id,
    title: id,
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
    pinned,
    incognito: false,
    archivedAt: null,
    createdAt: updatedAt,
    updatedAt,
  };
}

const chats = [
  chat("budget", "2026-03-01T09:00:00Z", true),
  chat("travel", "2026-03-02T11:00:00Z"),
  chat("slides", "2026-03-02T10:00:00Z"),
];

describe("the list while a chat changes", () => {
  it("brings a pinned chat to the top, the newest first", () => {
    expect(withPin(chats, "slides", true).map((item) => item.id)).toEqual(["slides", "budget", "travel"]);
  });

  it("puts an unpinned chat back in its time", () => {
    expect(withPin(chats, "budget", false).map((item) => item.id)).toEqual(["travel", "slides", "budget"]);
  });

  it("takes an archived chat out", () => {
    expect(withoutChat(chats, "travel").map((item) => item.id)).toEqual(["budget", "slides"]);
  });
});
