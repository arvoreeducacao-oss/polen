import { describe, expect, it } from "vitest";
import type { Conversation } from "@polen/shared";
import { recentsForApp } from "./recents-for-app.ts";

function chat(id: string, updatedAt: string, more: Partial<Conversation> = {}): Conversation {
  return {
    id,
    title: id,
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
    pinned: false,
    incognito: false,
    archivedAt: null,
    createdAt: updatedAt,
    updatedAt,
    ...more,
  };
}

const minuteOf = (time: string) => Date.parse(time);

describe("the chats the phone app can share into", () => {
  it("lists the chats by their last move and says which one waits for the person", () => {
    const items = recentsForApp({
      conversations: [
        chat("trip", "2027-01-04T10:00:20.000Z"),
        chat("menu", "2027-01-04T12:30:40.000Z"),
        chat("code", "2027-01-04T13:00:00.000Z", { kind: "code" }),
        chat("secret", "2027-01-04T13:00:00.000Z", { incognito: true }),
        chat("old", "2027-01-04T13:00:00.000Z", { archivedAt: "2027-01-04T14:00:00.000Z" }),
      ],
      agent: null,
      agentTitle: "Your agent",
      waiting: new Set(["trip"]),
    });
    expect(items).toEqual([
      { id: "menu", title: "menu", at: minuteOf("2027-01-04T12:30:00.000Z") },
      { id: "trip", title: "trip", at: minuteOf("2027-01-04T10:00:00.000Z"), state: "waits" },
    ]);
  });

  it("puts the person's agent in the list once, under its own name", () => {
    const agent = { status: "on" as const, homeConversationId: "home", subjects: [], now: [] };
    const input = { conversations: [chat("home", "2027-01-04T10:00:00.000Z")], agentTitle: "Your agent" };
    expect(recentsForApp({ ...input, agent, waiting: new Set() })).toEqual([
      { id: "home", title: "Your agent", at: minuteOf("2027-01-04T10:00:00.000Z") },
    ]);
    expect(recentsForApp({ ...input, conversations: [], agent, waiting: new Set() })[0]?.at).toBe(0);
    expect(recentsForApp({ ...input, agent, waiting: new Set(["home"]) })[0]?.state).toBe("waits");
    expect(recentsForApp({ ...input, agent: { ...agent, status: "off" }, waiting: new Set() })[0]?.title).toBe("home");
  });
});
