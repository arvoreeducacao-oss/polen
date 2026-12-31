import { describe, expect, it } from "vitest";
import type { Conversation } from "@polen/shared";
import {
  freshChats,
  offlineChatLimit,
  offlineChatMaxAgeMs,
  rememberChat,
  shouldSaveOffline,
  type SavedChat,
} from "./offline-store.ts";

const now = 10 * offlineChatMaxAgeMs;

function chat(id: string, savedAt = now): SavedChat {
  return { id, title: id, updatedAt: "2026-01-01T00:00:00Z", savedAt };
}

function conversation(overrides: Partial<Conversation>): Conversation {
  return {
    id: "chat_1",
    title: "Quarterly plan",
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
    pinned: false,
    incognito: false,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("chats kept on this device", () => {
  it("keeps only chats, never incognito ones or other kinds", () => {
    expect(shouldSaveOffline(conversation({}))).toBe(true);
    expect(shouldSaveOffline(conversation({ incognito: true }))).toBe(false);
    expect(shouldSaveOffline(conversation({ kind: "code" }))).toBe(false);
  });

  it("keeps nothing when the company turned offline chats off", () => {
    expect(shouldSaveOffline(conversation({}), false)).toBe(false);
  });

  it("puts the chat just opened first, once", () => {
    const { kept, dropped } = rememberChat([chat("a"), chat("b")], chat("b"), now);
    expect(kept.map((item) => item.id)).toEqual(["b", "a"]);
    expect(dropped).toEqual([]);
  });

  it("keeps at most the limit and reports the ones that fall off", () => {
    const index = Array.from({ length: offlineChatLimit }, (_, position) => chat(`c${position}`));
    const { kept, dropped } = rememberChat(index, chat("new"), now);
    expect(kept).toHaveLength(offlineChatLimit);
    expect(kept[0]?.id).toBe("new");
    expect(dropped).toEqual([`c${offlineChatLimit - 1}`]);
  });

  it("forgets chats not opened for longer than the maximum age", () => {
    const old = chat("old", now - offlineChatMaxAgeMs - 1);
    expect(freshChats([old, chat("recent")], now).map((item) => item.id)).toEqual(["recent"]);
    expect(rememberChat([old], chat("recent"), now).dropped).toEqual(["old"]);
  });
});
