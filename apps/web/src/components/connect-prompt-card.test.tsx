import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval, ApprovalConnector } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";

function prompt(connector: Partial<ApprovalConnector>): Approval {
  return {
    id: "apr_1",
    conversationId: "chat_1",
    messageId: null,
    kind: "connector",
    title: "Linear",
    detail: "",
    source: "Linear",
    status: "pending",
    decision: null,
    sessionAllowed: false,
    connector: {
      connectorId: null,
      catalogId: "linear",
      name: "Linear",
      url: "https://mcp.linear.app/mcp",
      reason: "To read the open issues of the Billing team.",
      cause: "needed",
      state: "connect",
      ...connector,
    },
    createdAt: "2026-11-27T10:00:00Z",
  };
}

function render(approval: Approval, path = "/c/chat_1", relayed = false): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <ApprovalCard approval={approval} {...(relayed ? { send: async () => undefined } : {})} />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the connect card in a chat", () => {
  it("names the app, says why, and offers to connect or not now", () => {
    const html = render(prompt({}));
    expect(html).toContain("Connect Linear");
    expect(html).toContain("To read the open issues of the Billing team.");
    expect(html).toContain('data-el="connect"');
    expect(html).toContain("Not now");
    expect(html).not.toContain('data-el="ask-admin"');
  });

  it("offers a request to the admins when the company blocks the app", () => {
    const html = render(prompt({ state: "blocked" }));
    expect(html).toContain('data-el="ask-admin"');
    expect(html).not.toContain('data-el="connect"');
  });

  it("says the sign-in expired and shows a failed sign-in after coming back", () => {
    const html = render(prompt({ cause: "signed_out", reason: "" }), "/c/chat_1?signIn=failed");
    expect(html).toContain("sign-in expired");
    expect(html).toContain("did not connect");
  });

  it("says what wider access allows before the person gives it", () => {
    const html = render(prompt({ name: "Google Drive", cause: "wider_access", reason: "" }), "/c/chat_1?signIn=failed");
    expect(html).toContain("Give full access to Google Drive");
    expect(html).toContain("see, edit and delete all your files");
    expect(html).toContain("Give access");
    expect(html).toContain("The access did not change");
    expect(html).not.toContain("did not connect");
  });

  it("only offers not now on a screen that cannot run the sign-in", () => {
    const html = render(prompt({}), "/c/chat_1", true);
    expect(html).not.toContain('data-el="connect"');
    expect(html).toContain('data-el="not-now"');
  });
});
