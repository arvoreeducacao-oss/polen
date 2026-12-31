import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval, Conversation } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { I18nProvider } from "../../lib/i18n.tsx";
import { alertChanges, canShowDesktopAlert } from "./desktop-alerts.ts";
import {
  WaitingNoticeView,
  approvalPlace,
  hasUnhidden,
  notifyOffer,
  viewedConversationId,
  waitingElsewhere,
  type NotifyOffer,
} from "./waiting-notice.tsx";

function approval(id: string, conversationId: string, overrides: Partial<Approval> = {}): Approval {
  return {
    id,
    conversationId,
    messageId: null,
    kind: "command",
    title: "npm test",
    detail: "npm test -- --run src/quote.test.ts",
    source: "Quote builder",
    status: "pending",
    decision: null,
    sessionAllowed: true,
    createdAt: "2026-12-02T10:00:00Z",
    ...overrides,
  };
}

const conversation = { id: "chat_deploy", title: "Deploy the quote builder" } as Conversation;

function render(
  props: { count: number; where?: string | null; offer?: NotifyOffer; questions?: boolean },
  locale: "en" | "pt-BR" = "en",
) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <I18nProvider locale={locale}>
        <WaitingNoticeView
          count={props.count}
          questions={props.questions ?? false}
          what="Run this command?"
          where={props.where === undefined ? "Deploy the quote builder" : props.where}
          to="/c/chat_deploy#approval"
          offer={props.offer ?? null}
          onHide={() => undefined}
          onTurnOn={() => undefined}
          onNotNow={() => undefined}
        />
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("the waiting notice", () => {
  it("says what one request waits for, where, and opens it", () => {
    const html = render({ count: 1 });
    expect(html).toContain(`${brand.name} needs your OK`);
    expect(html).toContain("Run this command? In “Deploy the quote builder”");
    expect(html).toContain('href="/c/chat_deploy#approval"');
    expect(html).toContain("Open request");
    expect(html).not.toContain("more");
    expect(html).toContain('aria-label="Hide until the next request"');
  });

  it("counts several requests and still opens the oldest one", () => {
    const html = render({ count: 3 });
    expect(html).toContain("3 requests need your OK");
    expect(html).toContain("and 2 more");
    expect(html.match(/href=/g)).toHaveLength(1);
  });

  it("calls a question a question and offers to answer it", () => {
    const html = render({ count: 1, questions: true });
    expect(html).toContain(`${brand.name} has a question`);
    expect(html).toContain(">Answer<");
    expect(html).not.toContain("needs your OK");
    const portuguese = render({ count: 2, questions: true }, "pt-BR");
    expect(portuguese).toContain("2 perguntas esperam você");
    expect(portuguese).toContain(">Responder<");
  });

  it("speaks Portuguese", () => {
    const html = render({ count: 2 }, "pt-BR");
    expect(html).toContain("2 pedidos precisam do seu ok");
    expect(html).toContain("Em “Deploy the quote builder”");
    expect(html).toContain("e mais 1");
    expect(html).toContain("Abrir pedido");
  });

  it("offers system notifications the first time, and says when the browser blocks them", () => {
    expect(render({ count: 1, offer: "offer" })).toContain("Turn on notifications");
    expect(render({ count: 1, offer: "offer" })).toContain("Not now");
    expect(render({ count: 1, offer: "working" })).toContain("disabled");
    expect(render({ count: 1, offer: "failed" })).toContain("Notifications could not be turned on");
    const blocked = render({ count: 1, offer: "blocked" });
    expect(blocked).toContain("Your browser blocks notifications");
    expect(blocked).not.toContain("Turn on notifications");
    expect(render({ count: 1 })).not.toContain("notifications");
  });

  it("leaves out the place when it knows none", () => {
    expect(render({ count: 1, where: null })).toContain("Run this command?</p>");
  });
});

describe("which requests the notice shows", () => {
  const waiting = [approval("apr_1", "chat_deploy"), approval("apr_2", "chat_report")];

  it("leaves out the chat on screen, which already shows the request", () => {
    expect(viewedConversationId("/c/chat_deploy")).toBe("chat_deploy");
    expect(viewedConversationId("/c/chat%20one/")).toBe("chat one");
    expect(viewedConversationId("/files")).toBeNull();
    expect(waitingElsewhere(waiting, "chat_deploy").map((item) => item.id)).toEqual(["apr_2"]);
    expect(waitingElsewhere(waiting, null)).toHaveLength(2);
  });

  it("comes back after Hide only when a new request arrives", () => {
    const hidden = new Set(["apr_1", "apr_2"]);
    expect(hasUnhidden(waiting, hidden)).toBe(false);
    expect(hasUnhidden([...waiting, approval("apr_3", "chat_deploy")], hidden)).toBe(true);
  });

  it("names the chat, or the app or folder when the chat is not in the list", () => {
    expect(approvalPlace(waiting[0] as Approval, [conversation])).toBe("Deploy the quote builder");
    expect(approvalPlace(approval("apr_9", "chat_incognito"), [conversation])).toBe("Quote builder");
    expect(approvalPlace(approval("apr_9", "app:app_quotes", { source: "Quotes" }), [conversation])).toBe("Quotes");
    expect(approvalPlace(approval("apr_9", "chat_gone", { source: "" }), [])).toBeNull();
  });
});

describe("the offer to turn on system notifications", () => {
  const base = { push: "off" as const, permission: "default" as const, dismissed: false, desktop: false };

  it("shows only while the browser has not been asked", () => {
    expect(notifyOffer(base)).toBe("offer");
    expect(notifyOffer({ ...base, permission: "granted" })).toBeNull();
    expect(notifyOffer({ ...base, push: "on", permission: "granted" })).toBeNull();
    expect(notifyOffer({ ...base, push: "hidden" })).toBeNull();
    expect(notifyOffer({ ...base, push: "install" })).toBeNull();
  });

  it("says when the browser blocks notifications, until the person says not now", () => {
    expect(notifyOffer({ ...base, push: "blocked", permission: "denied" })).toBe("blocked");
    expect(notifyOffer({ ...base, push: "blocked", permission: "denied", dismissed: true })).toBeNull();
    expect(notifyOffer({ ...base, dismissed: true })).toBeNull();
  });

  it("keeps showing the progress and the failure of a click, and never shows in the desktop app", () => {
    expect(notifyOffer({ ...base, push: "working", dismissed: true })).toBe("working");
    expect(notifyOffer({ ...base, push: "failed" })).toBe("failed");
    expect(notifyOffer({ ...base, desktop: true })).toBeNull();
  });
});

describe("system notifications in the desktop app linked to a company", () => {
  const first = approval("apr_1", "chat_deploy");
  const second = approval("apr_2", "chat_report");

  it("shows cloud alerts only for regular conversations and installed apps", async () => {
    await expect(canShowDesktopAlert(first, async () => ({ conversation: { incognito: false } }))).resolves.toBe(true);
    await expect(canShowDesktopAlert(first, async () => ({ conversation: { incognito: true } }))).resolves.toBe(false);
    const missing = async () => {
      throw new Error("Conversation unavailable");
    };
    await expect(canShowDesktopAlert(first, missing)).resolves.toBe(false);
    await expect(canShowDesktopAlert(approval("apr_app", "app:quotes"), missing)).resolves.toBe(true);
  });

  it("stay quiet for requests already waiting when the window opens", () => {
    const changes = alertChanges({ pending: [first], seen: null, shown: new Set(), viewing: null, watching: false });
    expect(changes.show).toEqual([]);
    expect([...changes.seen]).toEqual(["apr_1"]);
  });

  it("show each new request once and close the ones that were answered", () => {
    const opened = alertChanges({
      pending: [first, second],
      seen: new Set(["apr_1"]),
      shown: new Set(),
      viewing: null,
      watching: false,
    });
    expect(opened.show.map((item) => item.id)).toEqual(["apr_2"]);
    const again = alertChanges({
      pending: [first, second],
      seen: opened.seen,
      shown: new Set(["apr_2"]),
      viewing: null,
      watching: false,
    });
    expect(again.show).toEqual([]);
    const answered = alertChanges({
      pending: [first],
      seen: again.seen,
      shown: new Set(["apr_2"]),
      viewing: null,
      watching: false,
    });
    expect(answered.close).toEqual(["apr_2"]);
  });

  it("skip the chat the person is looking at in the focused window", () => {
    const changes = alertChanges({
      pending: [first, second],
      seen: new Set(),
      shown: new Set(),
      viewing: "chat_report",
      watching: true,
    });
    expect(changes.show.map((item) => item.id)).toEqual(["apr_1"]);
    const away = alertChanges({
      pending: [second],
      seen: new Set(),
      shown: new Set(),
      viewing: "chat_report",
      watching: false,
    });
    expect(away.show.map((item) => item.id)).toEqual(["apr_2"]);
  });
});
