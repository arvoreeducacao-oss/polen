import type { Approval } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { ApprovalAlerts, approvalPageUrl, showsApproval } from "./approval-alerts.ts";

const origin = "http://127.0.0.1:4310";

function approval(id: string, conversationId = "chat_deploy", status: Approval["status"] = "pending"): Approval {
  return {
    id,
    conversationId,
    messageId: null,
    kind: "command",
    title: "npm test",
    detail: "npm test -- --run src/quote.test.ts",
    source: "Quote builder",
    status,
    decision: status === "pending" ? null : "deny",
    sessionAllowed: true,
    createdAt: "2026-12-02T10:00:00.000Z",
  };
}

function setup(options: { incognito?: Set<string>; watching?: string | null } = {}) {
  const shown: { id: string; title: string; body: string; closed: boolean; click: () => void }[] = [];
  const opened: string[] = [];
  const alerts = new ApprovalAlerts({
    describe: async (item) => ({ title: "Needs your OK", body: `Run ${item.title}?` }),
    show: (text, onClick) => {
      const entry = { id: String(shown.length), ...text, closed: false, click: onClick };
      shown.push(entry);
      return { close: () => void (entry.closed = true) };
    },
    incognito: async (conversationId) => options.incognito?.has(conversationId) ?? false,
    watching: (item) => item.conversationId === options.watching,
    open: (item) => opened.push(item.id),
  });
  return { alerts, shown, opened };
}

describe("system notifications on the desktop", () => {
  it("show one per waiting request and open it on click", async () => {
    const { alerts, shown, opened } = setup();
    await alerts.handle(approval("apr_1"));
    await alerts.handle(approval("apr_1"));
    expect(shown.map((item) => item.body)).toEqual(["Run npm test?"]);
    shown[0]?.click();
    expect(opened).toEqual(["apr_1"]);
    expect(shown[0]?.closed).toBe(true);
  });

  it("close the notification once the request is answered anywhere", async () => {
    const { alerts, shown } = setup();
    await alerts.handle(approval("apr_1"));
    await alerts.handle(approval("apr_1", "chat_deploy", "denied"));
    expect(shown[0]?.closed).toBe(true);
  });

  it("stay quiet for an incognito chat and for the chat on screen in the focused window", async () => {
    const { alerts, shown } = setup({ incognito: new Set(["chat_secret"]), watching: "chat_deploy" });
    await alerts.handle(approval("apr_1", "chat_secret"));
    await alerts.handle(approval("apr_2", "chat_deploy"));
    await alerts.handle(approval("apr_3", "chat_report"));
    expect(shown).toHaveLength(1);
  });

  it("stays quiet when the person opens the chat while the alert is being prepared", async () => {
    const options = { watching: "" };
    const { alerts, shown } = setup(options);
    const showing = alerts.handle(approval("apr_1"));
    options.watching = "chat_deploy";
    await showing;
    expect(shown).toEqual([]);
  });

  it("show nothing when the request was answered while the text was being prepared", async () => {
    const { alerts, shown } = setup();
    const showing = alerts.handle(approval("apr_1"));
    await alerts.handle(approval("apr_1", "chat_deploy", "allowed"));
    await showing;
    expect(shown).toEqual([]);
  });

  it("close every open notification when the app quits", async () => {
    const { alerts, shown } = setup();
    await alerts.handle(approval("apr_1"));
    await alerts.handle(approval("apr_2", "chat_report"));
    alerts.dispose();
    expect(shown.every((item) => item.closed)).toBe(true);
  });
});

describe("where a notification leads", () => {
  it("opens the request in the chat, keeping the desktop shell", () => {
    expect(approvalPageUrl(origin, "chat_deploy", "desktop-mac")).toBe(
      `${origin}/c/chat_deploy?shell=desktop-mac#approval`,
    );
  });

  it("knows when the focused window already shows that chat", () => {
    expect(showsApproval(`${origin}/c/chat_deploy?shell=desktop`, origin, "chat_deploy")).toBe(true);
    expect(showsApproval(`${origin}/c/chat_report`, origin, "chat_deploy")).toBe(false);
    expect(showsApproval("https://polen.example.com/c/chat_deploy", origin, "chat_deploy")).toBe(false);
    expect(showsApproval("about:blank", origin, "chat_deploy")).toBe(false);
  });
});
