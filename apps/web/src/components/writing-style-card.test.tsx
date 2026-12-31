import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { writingStyleApprovalSource, type Approval, type WritingStyleCard as Card } from "@polen/shared";
import { I18nProvider } from "../lib/i18n.tsx";
import { AgentApprovalCard } from "../screens/agents/personal/agent-approval-card.tsx";
import { ApprovalCard } from "./approval-card.tsx";
import { isWritingStyleApproval, WritingStyleCard, WritingStyleCheck } from "./writing-style-card.tsx";

function approval(card: Card): Approval {
  return {
    id: "apr_style",
    conversationId: "chat_1",
    messageId: null,
    kind: "tool",
    title: "Save your writing style",
    message: { key: "writingStyle.approval.save", params: {} },
    detail: JSON.stringify(card),
    source: writingStyleApprovalSource,
    status: "pending",
    decision: null,
    sessionAllowed: false,
    alwaysAllowed: false,
    createdAt: "2026-12-14T11:00:00Z",
  };
}

const proposal = approval({
  card: "save",
  traits: [
    { title: "Abre pelo nome, sem formalidade", detail: '"Oi, Renata!" no e-mail' },
    { title: "Fecha com Abraço, Iara", detail: "" },
  ],
  example: "Oi, Renata! Os kits saem no dia 6. Abraço, Iara",
  emails: 312,
  messages: 870,
  sources: ["gmail"],
});

const offer = approval({ card: "offer", sources: ["gmail", "slack", "whatsapp"] });

const check = approval({
  card: "check",
  step: 2,
  total: 6,
  channel: "email",
  context: "E-mail para a Renata · prazo dos kits",
  text: "Oi, Renata! Os kits saem no dia 6.\n\nAbraço, Iara",
});

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider locale="pt-BR">{node}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the writing style card", () => {
  it("asks whether one message sounds like the person, with its place in the six", () => {
    expect(isWritingStyleApproval(check)).toBe(true);
    const html = render(<WritingStyleCard approval={check} />);
    expect(html).toContain("Isso soa como você?");
    expect(html).toContain("2 de 6");
    expect(html).toContain('aria-valuenow="2"');
    expect(html).toContain("E-mail para a Renata · prazo dos kits");
    expect(html).toContain("Oi, Renata! Os kits saem no dia 6.");
    expect(html).toContain('data-el="writing-style-check-yes"');
    expect(html).toContain('data-el="writing-style-check-no"');
    expect(html).toContain("Pular para o resumo");
    expect(html).not.toContain("O que não soa como você?");
  });

  it("asks why when it is not the person, with reasons to tap and their own version", () => {
    const card = {
      card: "check" as const,
      step: 3,
      total: 6,
      channel: "chat" as const,
      context: "#comercial",
      text: "Prezado Diego",
    };
    const noop = () => undefined;
    const html = render(
      <WritingStyleCheck
        card={card}
        titleId="t"
        rewriteId="r"
        busy={false}
        failed={false}
        why
        reasons={["formal"]}
        rewrite="Diego, sai sexta"
        onRewrite={noop}
        onToggleReason={noop}
        onYes={noop}
        onNo={noop}
        onSkip={noop}
        onNext={noop}
      />,
    );
    expect(html).toContain("O que não soa como você?");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Formal demais");
    expect(html).toContain("Eu não diria isso");
    expect(html).toContain("Como você escreveria (opcional)");
    expect(html).toContain("Diego, sai sexta");
    expect(html).toContain('data-el="writing-style-check-next"');
    expect(html).not.toContain('data-el="writing-style-check-yes"');
  });

  it("shows the proposed traits and the example with save, adjust and discard", () => {
    const html = render(<WritingStyleCard approval={proposal} onAdjust={() => undefined} />);
    expect(html).toContain("Seu jeito de escrever");
    expect(html).toContain("Espera o seu ok");
    expect(html).toContain("Abre pelo nome, sem formalidade");
    expect(html).toContain("&quot;Oi, Renata!&quot; no e-mail");
    expect(html).toContain("Um exemplo no seu jeito");
    expect(html).toContain('data-el="writing-style-save"');
    expect(html).toContain('data-el="writing-style-adjust"');
    expect(html).toContain('data-el="writing-style-discard"');
  });

  it("offers to create it from the apps the agent can read", () => {
    const html = render(<WritingStyleCard approval={offer} />);
    expect(html).toContain("Crie o seu jeito de escrever");
    expect(html).toContain("E-mails que você enviou nos últimos 6 meses");
    expect(html).toContain("Mensagens que você escreveu em canais e conversas");
    expect(html).toContain("Mensagens que você enviou nas suas conversas");
    expect(html).toContain("WhatsApp");
    expect(html).toContain("Nada fica salvo sem você salvar");
    expect(html).toContain("Agora não");
    expect(html).toContain('data-el="writing-style-create"');
  });

  it("is the card both the chat and the personal agent show for it", () => {
    expect(isWritingStyleApproval(proposal)).toBe(true);
    expect(isWritingStyleApproval({ ...proposal, detail: "{}" })).toBe(false);
    expect(render(<ApprovalCard approval={proposal} />)).toContain('data-el="writing-style-card"');
    const agent = render(
      <AgentApprovalCard
        approval={offer}
        sources={[]}
        onDecided={() => undefined}
        onReacted={() => undefined}
        onRedraft={() => undefined}
      />,
    );
    expect(agent).toContain('data-el="writing-style-card"');
  });
});
