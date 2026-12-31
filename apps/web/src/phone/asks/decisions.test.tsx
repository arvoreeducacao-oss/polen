import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { Decisions, decisionsIn, latestApprovals } from "./decisions.tsx";

const message = { id: "answer", createdAt: "2026-04-02T10:00:00.000Z", finishedAt: "2026-04-02T10:05:00.000Z" };

function approval(id: string, more: Partial<Approval> = {}): Approval {
  return {
    id,
    conversationId: "chat",
    messageId: null,
    kind: "tool",
    title: "Publish the freight plan",
    detail: "",
    source: "Drive",
    status: "allowed",
    decision: "allow_once",
    sessionAllowed: true,
    createdAt: "2026-04-02T10:01:00.000Z",
    ...more,
  };
}

const idsIn = (approvals: Approval[]) => decisionsIn(message, approvals).map(({ id }) => id);
const htmlOf = (decided: Approval[]) =>
  renderToStaticMarkup(
    <I18nProvider locale="en">
      <Decisions decided={decided} />
    </I18nProvider>,
  );

describe("decisionsIn", () => {
  it("takes what the person answered while the message was being written", () => {
    expect(
      idsIn([
        approval("during"),
        approval("denied", { status: "denied", decision: "deny" }),
        approval("before", { createdAt: "2026-04-02T09:59:00.000Z" }),
        approval("after", { createdAt: "2026-04-02T10:06:00.000Z" }),
      ]),
    ).toEqual(["during", "denied"]);
  });

  it("trusts the message the request names over the time", () => {
    expect(idsIn([approval("other", { messageId: "another" })])).toEqual([]);
    expect(idsIn([approval("named", { messageId: "answer", createdAt: "2026-04-02T11:00:00.000Z" })])).toEqual([
      "named",
    ]);
  });

  it("leaves out what nobody answered and what is not a permission", () => {
    expect(
      idsIn([
        approval("waiting", { status: "pending", decision: null }),
        approval("expired", { status: "expired", decision: null }),
        approval("automatic", { decidedBy: "allow_everything" }),
        approval("question", { kind: "question" }),
      ]),
    ).toEqual([]);
  });
});

describe("latestApprovals", () => {
  it("keeps the answer when an older copy still waits", () => {
    const waiting = approval("one", { status: "pending", decision: null });
    expect(latestApprovals([approval("one")], [waiting])[0]?.status).toBe("allowed");
    expect(latestApprovals([waiting], [approval("one")])[0]?.status).toBe("allowed");
  });
});

describe("Decisions", () => {
  it("names a single answer and counts the rest", () => {
    expect(htmlOf([approval("a")])).toContain("You allowed: Publish the freight plan");
    const denied = { status: "denied", decision: "deny" } as const;
    const html = htmlOf([approval("a"), approval("b"), approval("c", denied)]);
    expect(html).toContain("You allowed 2 requests");
    expect(html).toContain("You denied: Publish the freight plan");
    expect(htmlOf([])).toBe("");
  });
});
