import { approvalPath, type Approval } from "@polen/shared";

export type AlertText = { title: string; body: string };
export type ShownAlert = { close: () => void };

type ApprovalAlertsOptions = {
  describe: (approval: Approval) => Promise<AlertText>;
  show: (text: AlertText, onClick: () => void) => ShownAlert;
  incognito: (conversationId: string) => Promise<boolean>;
  watching: (approval: Approval) => boolean;
  open: (approval: Approval) => void;
};

export function approvalPageUrl(origin: string, conversationId: string, shell: string): string {
  const url = new URL(approvalPath(conversationId), origin);
  url.searchParams.set("shell", shell);
  return url.toString();
}

export function showsApproval(pageUrl: string, origin: string, conversationId: string): boolean {
  try {
    const page = new URL(pageUrl);
    const target = new URL(approvalPath(conversationId), origin);
    return page.origin === target.origin && page.pathname === target.pathname;
  } catch {
    return false;
  }
}

export class ApprovalAlerts {
  private readonly options: ApprovalAlertsOptions;
  private readonly waiting = new Set<string>();
  private readonly shown = new Map<string, ShownAlert>();

  constructor(options: ApprovalAlertsOptions) {
    this.options = options;
  }

  async handle(approval: Approval): Promise<void> {
    if (approval.status !== "pending") {
      this.waiting.delete(approval.id);
      this.close(approval.id);
      return;
    }
    if (this.waiting.has(approval.id)) return;
    this.waiting.add(approval.id);
    if (this.options.watching(approval)) return;
    if (await this.options.incognito(approval.conversationId).catch(() => true)) return;
    const text = await this.options.describe(approval);
    if (!this.waiting.has(approval.id) || this.options.watching(approval)) return;
    const alert = this.options.show(text, () => {
      this.close(approval.id);
      this.options.open(approval);
    });
    this.shown.set(approval.id, alert);
  }

  dispose(): void {
    for (const alert of this.shown.values()) alert.close();
    this.shown.clear();
    this.waiting.clear();
  }

  private close(id: string): void {
    this.shown.get(id)?.close();
    this.shown.delete(id);
  }
}
