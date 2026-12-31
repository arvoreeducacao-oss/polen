import type { AppConnectorTarget, AppGrantState, AppPermission, Approval } from "@polen/shared";

export type PermissionSheetItem = {
  kind: "permission";
  permission: AppPermission;
  resolvers: ((state: AppGrantState) => void)[];
};

export type ApprovalSheetItem = {
  kind: "approval";
  approval: Approval;
  connector: AppConnectorTarget;
  resolve: (decision: "allow" | "deny") => void;
};

export type SheetItem = PermissionSheetItem | ApprovalSheetItem;

export const maxQueuedApprovals = 3;

export class SheetQueue {
  private items: SheetItem[] = [];
  private permissionsDone = 0;
  private readonly changed: () => void;

  constructor(changed: () => void) {
    this.changed = changed;
  }

  current(): SheetItem | null {
    return this.items[0] ?? null;
  }

  approvalIds(): string[] {
    return this.items.flatMap((item) => (item.kind === "approval" ? [item.approval.id] : []));
  }

  permissionStep(): { current: number; total: number } {
    const waiting = this.items.filter((item) => item.kind === "permission").length;
    return { current: this.permissionsDone + 1, total: this.permissionsDone + waiting };
  }

  askPermission(permission: AppPermission): Promise<AppGrantState> {
    return new Promise((resolve) => {
      const queued = this.items.find(
        (item): item is PermissionSheetItem => item.kind === "permission" && item.permission === permission,
      );
      if (queued) {
        queued.resolvers.push(resolve);
        return;
      }
      this.items.push({ kind: "permission", permission, resolvers: [resolve] });
      this.changed();
    });
  }

  queuePermission(permission: AppPermission): void {
    void this.askPermission(permission);
  }

  askApproval(approval: Approval, connector: AppConnectorTarget): Promise<"allow" | "deny"> {
    const waiting = this.items.filter((item) => item.kind === "approval").length;
    if (waiting >= maxQueuedApprovals) return Promise.reject(new Error("too_many_approvals"));
    return new Promise((resolve) => {
      this.items.push({ kind: "approval", approval, connector, resolve });
      this.changed();
    });
  }

  finishPermission(state: AppGrantState): void {
    const head = this.items[0];
    if (head?.kind !== "permission") return;
    this.items.shift();
    this.permissionsDone += 1;
    for (const resolve of head.resolvers) resolve(state);
    this.settle();
  }

  finishApproval(decision: "allow" | "deny"): void {
    const head = this.items[0];
    if (head?.kind !== "approval") return;
    this.items.shift();
    head.resolve(decision);
    this.settle();
  }

  private settle(): void {
    if (!this.items.some((item) => item.kind === "permission")) this.permissionsDone = 0;
    this.changed();
  }
}
