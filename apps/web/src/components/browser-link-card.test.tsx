import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { Approval } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { ApprovalCard } from "./approval-card.tsx";
import { BrowserLinkCard } from "./browser-link-card.tsx";

const linkRequest: Approval = {
  id: "apr_link",
  conversationId: "chat_1",
  messageId: null,
  kind: "tool",
  title: "Pólen wants to use the browser you are in",
  message: { key: "code.userBrowser.approval.link", params: {} },
  detail: "ver os 4 primeiros vídeos do seu feed do YouTube",
  source: "browser",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  alwaysAllowed: false,
  createdAt: "2026-11-30T10:00:00Z",
};

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale="pt-BR">{node}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the card that links the browser the person is in", () => {
  it("asks to link this browser, says what for and what it promises", () => {
    const html = render(<BrowserLinkCard approval={linkRequest} send={async () => undefined} canLink />);

    expect(html).toContain("Deixar o Pólen usar este navegador?");
    expect(html).toContain("Neste navegador, pela extensão do Pólen");
    expect(html).toContain("Para: ver os 4 primeiros vídeos do seu feed do YouTube");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain('data-el="link-allow"');
    expect(html).toContain("Ligar este navegador");
    expect(html).toContain("Agora não");
  });

  it("tells the person on a phone or another browser to open Pólen in Chrome on the computer", () => {
    const html = render(<BrowserLinkCard approval={linkRequest} send={async () => undefined} canLink={false} />);

    expect(html).toContain("abra o Pólen no Chrome, Arc, Brave, Edge ou Helium do seu computador");
    expect(html).not.toContain('data-el="link-allow"');
    expect(html).toContain("Agora não");
  });

  it("is the card the chat shows for that request", () => {
    const html = render(<ApprovalCard approval={linkRequest} send={async () => undefined} />);

    expect(html).toContain('data-el="link-browser-card"');
  });
});
