import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";

function siteRequest(key: string, alwaysAllowed: boolean): Approval {
  return {
    id: "apr_site",
    conversationId: "chat_1",
    messageId: null,
    kind: "network",
    title: "Open shop.northwind.example",
    message: { key, params: { site: "shop.northwind.example" } },
    detail: "https://shop.northwind.example/",
    source: "browser",
    status: "pending",
    decision: null,
    sessionAllowed: false,
    alwaysAllowed,
    createdAt: "2026-11-30T10:00:00Z",
  };
}

function render(approval: Approval, locale: "en" | "pt-BR" = "pt-BR"): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale={locale}>
          <ApprovalCard approval={approval} send={async () => undefined} />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the card that asks to turn on the person's browser", () => {
  it("says what it is for and what it promises, with Turn on my browser and Not now", () => {
    const html = render({
      ...siteRequest("code.userBrowser.approval.setup", false),
      kind: "tool",
      detail: "ver os 4 primeiros vídeos do seu feed do YouTube",
    });

    expect(html).toContain("Deixar o Pólen usar o seu navegador?");
    expect(html).toContain("Para: ver os 4 primeiros vídeos do seu feed do YouTube");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain("Ligar meu navegador");
    expect(html).toContain("Agora não");
    expect(html).not.toContain('data-el="allow-always"');
  });
});

describe("the card that asks to open a site in the person's browser", () => {
  it("offers to allow once, to always allow the site, or to deny", () => {
    const html = render(siteRequest("code.userBrowser.approval.site", true));

    expect(html).toContain('data-el="allow-once"');
    expect(html).toContain('data-el="allow-always"');
    expect(html).toContain('data-el="deny"');
    expect(html).not.toContain('data-el="allow-session"');
    expect(html).toContain("Sempre permitir neste site");
  });

  it("offers only once when the address carries data from a page the chat read", () => {
    const html = render(siteRequest("code.userBrowser.approval.siteWithData", false));

    expect(html).toContain('data-el="allow-once"');
    expect(html).not.toContain('data-el="allow-always"');
    expect(html).not.toContain('data-el="allow-session"');
  });
});
