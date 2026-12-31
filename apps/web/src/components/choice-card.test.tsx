import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { AgentMailExchange, Approval } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AgentApprovalCard } from "../screens/agents/personal/agent-approval-card.tsx";
import { LastExchange, MailRead } from "../screens/agents/personal/subject-mail.tsx";
import { ApprovalCard } from "./approval-card.tsx";

const asked: Approval = {
  id: "apr_choice",
  conversationId: "chat_1",
  messageId: null,
  kind: "tool",
  title: "Gmail · Get thread",
  detail: "Allow reading **4 messages** from teresa@example.org?",
  source: "Gmail",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  alwaysAllowed: false,
  choices: [
    { value: "ALLOW_ONCE", label: "Só desta vez" },
    { value: "ALLOW_OWNER_ALWAYS", label: "Sempre desta pessoa" },
  ],
  createdAt: "2026-12-18T10:00:00Z",
};

const exchange: AgentMailExchange = {
  threadId: "t_teresa",
  title: "Renovação 2027",
  url: "https://mail.example.com/1",
  messages: 4,
  readAt: "2026-12-18T11:40:00.000Z",
  sent: { name: "Teresa", at: "2026-12-17T20:42:00.000Z" },
  received: { name: "Teresa", at: "2026-12-18T00:14:00.000Z" },
  waitsFor: "person",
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

describe("a card with the options a service offers", () => {
  it("shows the service's message and options, in a chat and in the agent's conversation", () => {
    const ignore = () => undefined;
    for (const html of [
      render(<ApprovalCard approval={asked} />),
      render(
        <AgentApprovalCard approval={asked} sources={[]} onDecided={ignore} onReacted={ignore} onRedraft={ignore} />,
      ),
    ]) {
      expect(html).toContain("Gmail pede a sua autorização");
      expect(html).toContain("<strong>4 messages</strong>");
      expect(html).toMatch(/btn p sm"[^>]*data-el="choice-primary">Sempre desta pessoa/);
      expect(html.indexOf("Não autorizar")).toBeLessThan(html.indexOf("Só desta vez"));
      expect(html).not.toContain('data-el="allow-always"');
    }
  });

  it("asks in plain words to read what comes from outside, with one yes and one no", () => {
    const ignore = () => undefined;
    const outside: Approval = {
      ...asked,
      detail: "",
      choices: null,
      alwaysAllowed: true,
      message: { key: "approval.outsideReads.mail", params: { app: "Gmail" } },
    };
    for (const html of [
      render(<ApprovalCard approval={outside} />),
      render(
        <AgentApprovalCard approval={outside} sources={[]} onDecided={ignore} onReacted={ignore} onRedraft={ignore} />,
      ),
    ]) {
      expect(html).toContain("Ler os e-mails que vêm de fora da empresa?");
      expect(html).toContain("O Gmail só mostra esse conteúdo com a sua autorização.");
      expect(html).toContain("Vale só para ler");
      expect(html.match(/<button/g)).toHaveLength(2);
      expect(html.indexOf("Não pode ler")).toBeLessThan(html.lastIndexOf("Pode ler"));
    }
  });

  it("offers only this time where the option cannot be sent along", () => {
    const html = render(<ApprovalCard approval={asked} send={async () => undefined} />);
    expect(html).toContain("Só desta vez");
    expect(html).not.toContain("Sempre desta pessoa");
  });
});

describe("the mail of a subject", () => {
  it("says who wrote last and who owes the answer", () => {
    const html = render(<LastExchange exchange={exchange} />);
    expect(html.indexOf("Você escreveu para Teresa")).toBeLessThan(html.indexOf("Teresa respondeu"));
    expect(html).toContain("sem resposta sua");
    expect(render(<LastExchange exchange={{ ...exchange, received: null, waitsFor: "others" }} />)).toContain(
      '<b class="pa-mail-open">sem resposta</b>',
    );
    expect(render(<MailRead exchange={exchange} />)).toContain("4 mensagens, lida às");
  });
});
