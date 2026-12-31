import { describe, expect, it } from "vitest";
import type { WebSession } from "@polen/shared";
import { orderSessions } from "./sessions-card.tsx";

function session(id: string, overrides: Partial<WebSession> = {}): WebSession {
  return {
    id,
    agent: "iPhone · Safari",
    os: "iOS",
    mobile: true,
    createdAt: "2026-01-01T00:00:00Z",
    lastSeenAt: "2026-01-01T00:00:00Z",
    current: false,
    notifications: false,
    ...overrides,
  };
}

describe("where you're signed in", () => {
  it("puts this device first, then the most recently used", () => {
    const ordered = orderSessions([
      session("old", { lastSeenAt: "2026-01-01T08:00:00Z" }),
      session("recent", { lastSeenAt: "2026-01-02T08:00:00Z" }),
      session("here", { current: true, lastSeenAt: "2025-12-01T08:00:00Z" }),
      session("never", { lastSeenAt: null, createdAt: "2026-01-01T09:00:00Z" }),
    ]);
    expect(ordered.map((item) => item.id)).toEqual(["here", "recent", "never", "old"]);
  });
});
