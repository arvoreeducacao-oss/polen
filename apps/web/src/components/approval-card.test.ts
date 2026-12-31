import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { approvalHeading, pendingApprovals } from "./approval-card.tsx";

function approval(id: string, status: Approval["status"], createdAt: string): Approval {
  return {
    id,
    conversationId: "chat_1",
    messageId: null,
    kind: "tool",
    title: "Create an image",
    detail: "A lighthouse at dusk",
    source: "OpenAI",
    status,
    decision: null,
    sessionAllowed: true,
    createdAt,
  };
}

describe("pendingApprovals", () => {
  it("keeps only pending requests, newest state first wins, oldest shown first", () => {
    const loaded = [approval("a", "pending", "2026-11-25T10:00:00Z"), approval("b", "pending", "2026-11-25T09:00:00Z")];
    const streamed = [
      approval("a", "expired", "2026-11-25T10:00:00Z"),
      approval("c", "pending", "2026-11-25T11:00:00Z"),
    ];
    expect(pendingApprovals(loaded, streamed, new Set()).map((item) => item.id)).toEqual(["b", "c"]);
    expect(pendingApprovals(loaded, streamed, new Set(["c"])).map((item) => item.id)).toEqual(["b"]);
  });
});

describe("approvalHeading", () => {
  const t = (key: string, vars?: Record<string, string | number>) => `${key}:${JSON.stringify(vars ?? {})}`;

  it("shows only the translated message when there is one", () => {
    const item = {
      ...approval("a", "pending", "2026-11-25T10:00:00Z"),
      message: { key: "approval.allowOnce", params: { n: 1 } },
    };
    expect(approvalHeading(item, t)).toEqual({ title: 'approval.allowOnce:{"n":1}', subtitle: null });
  });

  it("asks by kind and keeps the server title below it otherwise", () => {
    const heading = approvalHeading(approval("b", "pending", "2026-11-25T10:00:00Z"), t);
    expect(heading.title.startsWith("approval.")).toBe(true);
    expect(heading.subtitle).toBe("Create an image");
  });
});
