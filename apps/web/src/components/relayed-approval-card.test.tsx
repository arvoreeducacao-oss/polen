import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";

const request: Approval = {
  id: "apr_1",
  conversationId: "chat_1",
  messageId: null,
  kind: "command",
  title: "npm test",
  detail: "npm test -- --run src/quote.test.ts",
  source: "Quote builder",
  status: "pending",
  decision: null,
  sessionAllowed: true,
  alwaysAllowed: true,
  createdAt: "2026-11-27T10:00:00Z",
};

function render(allowOnlyOn: string | null, locale: "en" | "pt-BR" = "en"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale={locale}>
          <ApprovalCard approval={request} send={async () => undefined} allowOnlyOn={allowOnlyOn} />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a request from a linked desktop", () => {
  it("offers only Deny and says the desktop is where it can be allowed", () => {
    const html = render("Ada's laptop");

    expect(html).toContain('data-el="deny"');
    expect(html).not.toContain('data-el="allow-once"');
    expect(html).not.toContain('data-el="allow-session"');
    expect(html).not.toContain('data-el="allow-always"');
    expect(html).toContain("Only Ada&#x27;s laptop can allow this.");
    expect(render("Ada's laptop", "pt-BR")).not.toContain("Only Ada&#x27;s laptop can allow this.");
  });

  it("keeps every answer when the request can be allowed from here", () => {
    const html = render(null);

    expect(html).toContain('data-el="allow-once"');
    expect(html).toContain('data-el="allow-session"');
    expect(html).toContain('data-el="deny"');
  });
});
