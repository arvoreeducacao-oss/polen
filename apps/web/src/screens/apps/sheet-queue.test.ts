import { describe, expect, it, vi } from "vitest";
import type { Approval } from "@polen/shared";
import { maxQueuedApprovals, SheetQueue } from "./sheet-queue.ts";

const approval: Approval = {
  id: "apr_1",
  conversationId: "app:app_queue",
  messageId: null,
  kind: "tool",
  title: "Assign a ticket",
  detail: "",
  source: "Support queue",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  createdAt: "2026-11-29T14:30:00Z",
};
const call = { connectorId: "con_1", connectorName: "Helpdesk", tool: "assign_ticket", label: "Assign a ticket" };

describe("SheetQueue", () => {
  it("shows one permission at a time and counts them", async () => {
    const queue = new SheetQueue(vi.fn());
    const first = queue.askPermission("notifications");
    queue.queuePermission("menu_bar");
    expect(queue.current()).toMatchObject({ kind: "permission", permission: "notifications" });
    expect(queue.permissionStep()).toEqual({ current: 1, total: 2 });
    queue.finishPermission("allowed");
    expect(await first).toBe("allowed");
    expect(queue.permissionStep()).toEqual({ current: 2, total: 2 });
    queue.finishPermission("denied");
    expect(queue.current()).toBeNull();
    expect(queue.permissionStep()).toEqual({ current: 1, total: 0 });
  });

  it("answers every request for the same permission with one sheet", async () => {
    const queue = new SheetQueue(vi.fn());
    const first = queue.askPermission("notifications");
    const second = queue.askPermission("notifications");
    expect(queue.permissionStep().total).toBe(1);
    queue.finishPermission("allowed");
    expect(await Promise.all([first, second])).toEqual(["allowed", "allowed"]);
  });

  it("refuses to pile up approvals from an app that keeps asking", async () => {
    const queue = new SheetQueue(vi.fn());
    for (let index = 0; index < maxQueuedApprovals; index += 1) void queue.askApproval(approval, call);
    await expect(queue.askApproval(approval, call)).rejects.toThrow("too_many_approvals");
  });

  it("lists the approvals it still holds, and drops each one the person answers", () => {
    const queue = new SheetQueue(vi.fn());
    expect(queue.approvalIds()).toEqual([]);
    queue.queuePermission("notifications");
    void queue.askApproval(approval, call);
    void queue.askApproval({ ...approval, id: "apr_2" }, call);
    expect(queue.approvalIds()).toEqual(["apr_1", "apr_2"]);
    queue.finishPermission("allowed");
    queue.finishApproval("allow");
    expect(queue.approvalIds()).toEqual(["apr_2"]);
    queue.finishApproval("deny");
    expect(queue.approvalIds()).toEqual([]);
  });

  it("returns the person's decision on the approval", async () => {
    const queue = new SheetQueue(vi.fn());
    const decision = queue.askApproval(approval, call);
    queue.finishApproval("allow");
    expect(await decision).toBe("allow");
  });
});
